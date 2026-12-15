// 새 서버(cf-server) 시험용 가짜 — node:sqlite로 Durable Object SQL 저장소, 메모리로 R2 버킷을 흉내 내고 요청을 보냄
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { BoardCore } from "../cf-server/src/board.mjs";
import { HO } from "../cf-server/src/rules.mjs";

export const NOW = Date.parse("2026-11-25T12:00:00+09:00");
export const DAY = 864e5;
export const enc = new TextEncoder();
const CHARS = HO.CODE_CHARS;

export function stamp(ms) { return new Date(ms + 9 * 3600e3).toISOString().slice(0, 19) + "+09:00"; }
export function sha(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
export function jpeg(n, seed = 1) {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + seed * 7) & 255;
  b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff;
  return b;
}
export function bytesOf(n, seed = 3) { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 13 + seed) & 255; return b; }
export function cat(...parts) {
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// Durable Object SQL 저장소 흉내 — exec(질의, ...값) → 커서(toArray·rowsRead·rowsWritten), transactionSync(되돌림·중첩·await 금지 확인),
// databaseSize(실제 크기, st.size를 주면 그 값)
export function fakeStorage() {
  const db = new DatabaseSync(":memory:");
  let depth = 0;
  const st = { reads: 0, writes: 0, txs: 0, size: null };
  const sql = {
    get databaseSize() {
      if (st.size !== null) return st.size;
      return db.prepare("PRAGMA page_count").get().page_count * db.prepare("PRAGMA page_size").get().page_size;
    },
    exec(query, ...args) {
      const s = db.prepare(query);
      let rows = [], written = 0;
      if (/^\s*(SELECT|WITH|PRAGMA)\b/i.test(query) || /\bRETURNING\b/i.test(query)) rows = s.all(...args).map(r => ({ ...r }));
      else written = Number(s.run(...args).changes) || 0;
      st.reads += rows.length;
      st.writes += written;
      return { toArray: () => rows, rowsRead: rows.length, rowsWritten: written };
    }
  };
  return {
    db, sql, st,
    transactionSync(fn) {
      if (depth) throw new Error("동기 구역 안에서 다시 동기 구역(가짜)");
      depth++;
      st.txs++;
      db.exec("BEGIN");
      try {
        const r = fn();
        if (r && typeof r.then === "function") throw new Error("동기 구역 안에서 await(가짜)");
        db.exec("COMMIT");
        return r;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      } finally {
        depth--;
      }
    }
  };
}

function shaBuf(hex) { return Uint8Array.from(Buffer.from(hex, "hex")).buffer; }

// R2 버킷 흉내 — put은 바이트 또는 스트림(끝까지 읽음 — 끊기면 거절), sha256이 틀리면 거절(원래 객체 그대로), 실패하면 스트림을 취소(실제 R2처럼 보내는 쪽 쓰기가 끝남).
// get은 크기·etag·sha256·스트림. hooks로 기다림 사이에 다른 일을 끼움
export function fakeBucket() {
  const m = new Map(), log = [];
  const b = {
    m, log, hooks: {},
    async put(key, data, opt = {}) {
      log.push(["put", key]);
      const stream = data instanceof ReadableStream ? data : null;
      let bytes;
      try {
        if (b.hooks.put) await b.hooks.put(key, data, opt);
        if (stream) {
          const parts = [], r = stream.getReader();
          for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(new Uint8Array(value)); }
          bytes = cat(...parts);
        } else bytes = new Uint8Array(data);
      } catch (e) {
        if (stream) stream.cancel(e).catch(() => {});
        throw e;
      }
      const h = sha(bytes);
      b.putBytes = (b.putBytes || 0) + bytes.length;
      if (opt.sha256 && opt.sha256 !== h) throw new Error("put: The SHA-256 checksum you specified did not match what we received.");
      const etag = createHash("md5").update(bytes).digest("hex");
      m.set(key, { bytes: bytes.slice(), sha: h, etag, type: opt.httpMetadata && opt.httpMetadata.contentType });
      return { key, size: bytes.length, etag, checksums: { sha256: shaBuf(h) } };
    },
    async get(key) {
      log.push(["get", key]);
      if (b.hooks.get) await b.hooks.get(key);
      const o = m.get(key);
      if (!o) return null;
      let cancelled = false;
      const body = new ReadableStream({ pull(c) { c.enqueue(o.bytes.slice()); c.close(); }, cancel() { cancelled = true; } });
      return { key, size: o.bytes.length, etag: o.etag, checksums: { sha256: shaBuf(o.sha) }, body, get cancelled() { return cancelled; } };
    },
    async delete(keys) {
      log.push(["delete", [].concat(keys)]);
      if (b.hooks.delete) await b.hooks.delete(keys);
      for (const k of [].concat(keys)) m.delete(k);
    }
  };
  return b;
}

export function codeFor(i) {
  let s = "";
  for (let k = 0; k < 12; k++) s += CHARS[(i * 11 + k * 5 + 3) % 32];
  return s.slice(0, 4) + "-" + s.slice(4, 8) + "-" + s.slice(8, 12);
}

export const SECRET = "test-code-secret-not-real-0123456789abcdef";
export const ADMIN = "test-admin-key-not-real-0123456789abcdef0123456789";

function decodeMeta(v) {
  const b64 = v.replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
}

// SHA-256 흘림 계산 흉내(Workers의 crypto.DigestStream 모양 — 쓰기 스트림 + digest 약속)
export function fakeDigest() {
  const h = createHash("sha256");
  let done;
  const digest = new Promise(r => { done = r; });
  const ws = new WritableStream({ write(c) { h.update(c); }, close() { done(Uint8Array.from(h.digest()).buffer); } });
  ws.digest = digest;
  return ws;
}

// 서버 하나 — 시계·저장소·R2·요청 보내기. waits: 응답 뒤 일(waitUntil)로 넘긴 약속
export function makeBoard(opt = {}) {
  const clock = { now: opt.now ?? NOW };
  const storage = opt.storage || fakeStorage(), bucket = opt.bucket || fakeBucket(), logs = [], waits = [];
  const mk = () => new BoardCore({
    storage, bucket, codeSecret: opt.secret ?? SECRET, adminKey: opt.admin ?? ADMIN, now: () => clock.now, log: m => logs.push(m),
    waitUntil: p => waits.push(p), fixed: () => new TransformStream(), digest: fakeDigest
  });
  const s = { clock, storage, bucket, logs, waits, core: mk(), staff: [] };
  // Durable Object가 다시 뜬 것처럼(메모리만 새로, 저장소는 그대로)
  s.restart = () => { s.core = mk(); return s.core; };
  s.rows = (q, ...a) => storage.db.prepare(q).all(...a).map(r => ({ ...r }));
  // 앱처럼 보냄 — head(객체면 proto 5를 앞에, 글 쓰기에 who가 없으면 코드 주인 ID), rest(바이트), len(본문 길이 머리글 — 기본은 실제 길이)
  s.send = async (head, rest, o = {}) => {
    if (typeof head === "object" && ["post", "ack", "act", "close", "addto", "withdraw"].includes(head.op) && !("who" in head)) {
      const norm = x => String(x ?? "").replace(/[\s-]/g, "").toUpperCase(), who = s.staff.find(x => norm(x.code) === norm(head.code));
      head = { ...head, who: who ? who.id : "" };
    }
    const h = typeof head === "string" ? enc.encode(head) : enc.encode(JSON.stringify("proto" in head ? head : { proto: 5, ...head }));
    const body = rest === undefined ? h : cat(h, enc.encode("\n"), typeof rest === "string" ? enc.encode(rest) : rest);
    // 길이 머리글 — 기본은 실제 길이, len: null이면 없음(길이 머리글 없이 온 일반 JSON)
    const headers = { "x-share-ip": o.ip ?? "203.0.113.7" };
    if (o.len !== null) headers["x-share-len"] = String(o.len ?? body.length);
    const stream = o.stream || new ReadableStream({ pull(c) { const step = o.chunk || body.length || 1; for (let i = 0; i < body.length; i += step) c.enqueue(body.slice(i, i + step)); c.close(); } });
    const req = new Request("https://board/", { method: "POST", headers, body: stream, duplex: "half" });
    const res = await s.core.handle(req);
    if (res.status !== 200) throw new Error("HTTP " + res.status);
    const type = res.headers.get("content-type") || "";
    if (type.startsWith("application/json")) {
      const r = JSON.parse(await res.text());
      if (r.proto !== 5) throw new Error("응답에 proto 5가 없습니다");
      delete r.proto;
      return r;
    }
    const meta = decodeMeta(res.headers.get("x-share-meta"));
    const bytes = new Uint8Array(await res.arrayBuffer());
    await new Promise(r => setTimeout(r, 0));
    return { bytes, meta, res };
  };
  s.call = (who, op, data, rest, o) => s.send({ op, code: typeof who === "number" ? s.staff[who].code : who, ...(data === undefined ? {} : { data }), ...(o && o.head) }, rest, o);
  s.admin = async (cmd, key = ADMIN, ip = "198.51.100.9") => {
    const req = new Request("https://board/admin", { method: "POST", headers: { authorization: "Bearer " + key, "x-share-ip": ip }, body: JSON.stringify(cmd) });
    return JSON.parse(await (await s.core.admin(req)).text());
  };
  return s;
}

// 명단 가져오기까지 — 이름 자리에 ["이름", "교사"]로 소속(기본 "사감"), 문장·분류는 처음 값
export async function boot(names = ["김사감", "이사감"], opt = {}) {
  const s = makeBoard(opt);
  const rows = names.map((n, i) => {
    const [name, team, st] = Array.isArray(n) ? n : [n, "사감"];
    return { id: "S" + String(i + 1).padStart(2, "0"), name, code: codeFor(i + 1), st: st || "사용", team: team ?? "사감", made: stamp(NOW - DAY) };
  });
  const r = await s.admin({ cmd: "import", rows });
  if (!r.ok) throw new Error("가져오기 실패: " + JSON.stringify(r));
  await s.admin({ cmd: "cats", list: HO.CATS_FIRST });
  await s.admin({ cmd: "phrases", rows: HO.PH_FIRST });
  s.staff = rows.map(r => ({ id: r.id, name: r.name, code: r.code, team: r.team, st: r.st }));
  return s;
}

let seq = 0;
export function hid() { seq++; return "h" + String(seq).padStart(6, "0") + "x"; }
export function rq() { seq++; return ("r" + String(seq).padStart(19, "0")).slice(0, 20); }
export const today = (ms = NOW) => stamp(ms).slice(0, 10);

// 글 올리기 도우미 — 기본은 S01이 S02에게 직접, 조치 필요
export async function post(s, by = 0, o = {}) {
  const id = o.id || hid();
  const data = { id, date: today(s.clock.now), time: "10:00", place: o.place ?? "1층", body: o.body ?? "내용 " + id, scope: o.scope ?? "직접",
    to: o.to ?? [s.staff[1].id], urgent: o.urgent ?? false, need: o.need ?? true };
  const r = await s.call(by, "post", data);
  if (!r.ok && !o.allowFail) throw new Error("글 올리기 실패: " + JSON.stringify(r));
  return { id, r, data };
}

// 사진 조치 본문 — 머리 photos + 바이트
export function photoBody(list) { return { photos: list.map(b => ({ size: b.length, sha: sha(b) })), rest: cat(...list) }; }
