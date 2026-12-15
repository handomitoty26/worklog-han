// 업무 공유 새 서버 본체 — Durable Object 하나 안에서 await 없는 동기 구역(transactionSync)으로 모든 판단·기록(지금 Apps Script 서버의 규칙 그대로)
import {
  HO, FID_RE, PUT_ID_RE, REQ_RE, SHA_RE, PAGE_RE, CODE_RE, HID_RE, SID_RE, TIME_RE, DAY_MS,
  isObj, stamp, day, realDate, dateOk, normCode, idList, memoOf, fileName, teamOf, staffMap, groupOf,
  postOf, postOk, shapeOf, access, recs, nrecOf, isOpen, item, byAt, cleanPhrases, cleanCats, bad, busy, MAINT, hex, metaHeader, unguard,
  newId, newCode, fmtCode, sidSort
} from "./rules.mjs";
import { readHead } from "./body.mjs";

const enc = new TextEncoder();
const WRITE_OPS = ["post", "ack", "act", "close", "addto", "withdraw"];
const auth = () => ({ ok: false, error: "auth" });
const maint = () => ({ ...MAINT });
const shaErr = e => /sha-?256|checksum|digest/i.test(String(e && e.message ? e.message : e));
const HOUR = 3600000;
const JPEG = [0xff, 0xd8, 0xff];
const NOT_JPEG = new Error("jpeg");
const ROWS_MSG = "오늘 서버 사용량이 무료 한도에 닿았습니다 — 오전 9시 뒤 다시 됩니다";
const R2_MSG = "이번 달 파일 저장소 무료 사용량에 닿았습니다 — 다음 달 1일 오전 9시 뒤 다시 됩니다";
const OVER_HOUR = "한 시간에 주고받을 수 있는 양(300MB)을 넘습니다 — 다음 정시 뒤에 하세요";
const OVER_GET = "한 시간에 받을 수 있는 양(300MB)을 넘습니다 — 다음 정시 뒤에 받으세요";
const LATE = "시간이 너무 오래 걸렸습니다 — 다시 누르세요";
const ACTIVE_MSG = "사용 중인 팀원은 51명까지입니다(전체 글 받는 사람 50명) — 다른 팀원을 중지한 뒤 하세요";
const PHOTO_DIFF = "같은 요청 번호로 다른 사진을 보냈습니다 — 사진을 다시 골라 주세요";
const utcDay = ms => new Date(ms).toISOString().slice(0, 10);
const utcMonth = ms => new Date(ms).toISOString().slice(0, 7);
const errText = e => String(e && e.message ? e.message : e).slice(0, 200);

// 저장소 판 2 — 표 모양이 바뀌면 HO.SCHEMA를 올림(옛 판 저장소에 행이 있으면 사용을 막음 — 감사 지적)
const TABLES = ["staff", "posts", "views", "photos", "files", "fcats", "holds", "usage", "dels", "reqs", "phrases", "cats"];
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS staff (id TEXT PRIMARY KEY, name TEXT NOT NULL, team TEXT NOT NULL, st TEXT NOT NULL, hash TEXT UNIQUE, made TEXT NOT NULL,
    exp_ms INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, at TEXT NOT NULL, at_ms INTEGER NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL,
    place TEXT NOT NULL, sid TEXT NOT NULL, name TEXT NOT NULL, body TEXT NOT NULL, st TEXT NOT NULL, st_at TEXT NOT NULL DEFAULT '',
    scope TEXT NOT NULL, to_ids TEXT NOT NULL, urgent INTEGER NOT NULL, need INTEGER NOT NULL,
    adds TEXT NOT NULL DEFAULT '[]', acks TEXT NOT NULL DEFAULT '[]', dones TEXT NOT NULL DEFAULT '[]', close TEXT NOT NULL DEFAULT '',
    rev INTEGER NOT NULL DEFAULT 0, open INTEGER NOT NULL DEFAULT 0, nrec INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS posts_open ON posts(open, at_ms, id)`,
  `CREATE INDEX IF NOT EXISTS posts_at ON posts(at_ms)`,
  // 목록 색인 — 살아 있는 글을 볼 수 있는 사람마다 한 줄(k: 1 미조치, 0 그 밖). 목록은 내 줄만 색인으로 읽어 다른 사람 글을 훑지 않음(설계 4, 제미나이 지적)
  `CREATE TABLE IF NOT EXISTS views (sid TEXT NOT NULL, hid TEXT NOT NULL, k INTEGER NOT NULL, at_ms INTEGER NOT NULL, PRIMARY KEY (sid, hid))`,
  `CREATE INDEX IF NOT EXISTS views_list ON views(sid, k, at_ms)`,
  `CREATE INDEX IF NOT EXISTS views_hid ON views(hid)`,
  // 사진 장부 — 열쇠는 줄마다 새 번호(늦게 끝난 옛 올리기가 새 사진을 덮지 않음), kept: R2에 있을 수 있거나 공간을 잡은 줄(감사 지적)
  `CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, hid TEXT NOT NULL, sid TEXT NOT NULL, req TEXT NOT NULL, n INTEGER NOT NULL,
    size INTEGER NOT NULL, sha TEXT NOT NULL, key TEXT NOT NULL UNIQUE, st TEXT NOT NULL, at_ms INTEGER NOT NULL,
    kept INTEGER NOT NULL DEFAULT 1, etag TEXT NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS photos_req ON photos(req, sid)`,
  `CREATE INDEX IF NOT EXISTS photos_hid ON photos(hid)`,
  `CREATE INDEX IF NOT EXISTS photos_st ON photos(st, at_ms)`,
  `CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, put TEXT NOT NULL UNIQUE, name TEXT NOT NULL, nh TEXT NOT NULL, cat TEXT NOT NULL,
    size INTEGER NOT NULL, sha TEXT NOT NULL, sid TEXT NOT NULL, by_name TEXT NOT NULL, at TEXT NOT NULL, at_ms INTEGER NOT NULL,
    key TEXT NOT NULL UNIQUE, etag TEXT NOT NULL DEFAULT '', st TEXT NOT NULL, kept INTEGER NOT NULL DEFAULT 1)`,
  `CREATE INDEX IF NOT EXISTS files_list ON files(st, at_ms, id)`,
  `CREATE INDEX IF NOT EXISTS files_cat ON files(st, cat, at_ms, id)`,
  // 분류별 공개 파일의 최신 시각 — 첫 쪽의 옛 분류 목록을 파일 표를 훑지 않고 만듦(공개 파일이 없는 분류는 줄이 없음)
  `CREATE TABLE IF NOT EXISTS fcats (cat TEXT PRIMARY KEY, m INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS holds (k TEXT PRIMARY KEY, token TEXT NOT NULL, sid TEXT NOT NULL, until_ms INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS usage (sid TEXT NOT NULL, hour INTEGER NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY (sid, hour))`,
  // R2 지우기 대기열 — 넣을 때마다 새 줄(세대). 처리한 줄만 빼고, 같은 열쇠의 더 새 줄이 있으면 장부를 확정하지 않음(감사 지적)
  `CREATE TABLE IF NOT EXISTS dels (seq INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, at_ms INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS dels_key ON dels(key)`,
  // 요청 번호의 첫 입력 지문(30일) — 같은 번호로 다른 내용을 막음(사진 없는 조치·끝내기 포함, 감사 지적)
  `CREATE TABLE IF NOT EXISTS reqs (k TEXT PRIMARY KEY, fp TEXT NOT NULL, at_ms INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS reqs_at ON reqs(at_ms)`,
  `CREATE TABLE IF NOT EXISTS phrases (n INTEGER PRIMARY KEY, cat TEXT NOT NULL, text TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS cats (n INTEGER PRIMARY KEY, name TEXT NOT NULL)`
];

// 동기 구역 안에서 쓴 것을 모두 되돌리고 이 응답을 돌려줌
class Undo {
  constructor(res) { this.res = res; }
}

// 조치 사진 머리 — 장마다 크기·지문. 바이트는 인증 뒤에 흘려 읽어 JPEG 표시를 보고, 지문은 R2가 확인
function photoMeta(meta, nl) {
  if (meta === undefined || (Array.isArray(meta) && !meta.length)) return nl ? bad("사진 형식이 맞지 않습니다") : { ok: true, list: [] };
  if (!Array.isArray(meta) || meta.length > HO.PHOTO_COUNT) return bad("사진은 3장까지입니다");
  if (!nl) return bad("사진 형식이 맞지 않습니다");
  const list = [];
  let total = 0;
  for (const m of meta) {
    if (!isObj(m) || typeof m.size !== "number" || !Number.isInteger(m.size) || m.size < 3 || m.size > HO.PHOTO_MAX) return bad("사진은 한 장 1.5MB까지입니다");
    if (typeof m.sha !== "string" || !SHA_RE.test(m.sha)) return bad("사진 지문 형식이 맞지 않습니다");
    total += m.size;
    list.push({ size: m.size, sha: m.sha });
  }
  return total <= HO.PHOTO_MAX * HO.PHOTO_COUNT ? { ok: true, list } : bad("사진이 너무 큽니다");
}

function fileItem(r) {
  const nm = fileName(r.name);
  return { id: r.id, name: nm.ok ? nm.name : r.name, cat: r.cat, size: r.size, sid: r.sid, by: r.by_name, at: r.at };
}

// 실패 기록(접속 주소마다 미끄러지는 10분) — 가득 차면 지난 기록부터 지우고, 그래도 차면 살아 있는 차단은 남긴 채
// 새 주소를 함께 쓰는 한 칸("*")으로 셈(차단된 주소가 새 주소를 몰아 넣어 자기 기록을 밀어내지 못함 — 감사 지적)
function failKey(map, ip) { return map.has(ip) || map.size < HO.IP_MAX ? ip : "*"; }

function failBlocked(map, ip, now, max) {
  const k = failKey(map, ip), a = map.get(k);
  if (!a) return false;
  while (a.length && a[0] <= now - HO.FAIL_WINDOW_MS) a.shift();
  if (!a.length) { map.delete(k); return false; }
  return a.length >= max;
}

function failAdd(map, ip, now, max) {
  if (!map.has(ip) && map.size >= HO.IP_MAX) {
    for (const [k, v] of map) if (!v.length || v[v.length - 1] <= now - HO.FAIL_WINDOW_MS) map.delete(k);
    if (map.size >= HO.IP_MAX) for (const [k, v] of map) if (k !== "*" && v.length < max) { map.delete(k); break; }
  }
  const k = failKey(map, ip);
  let a = map.get(k);
  if (!a) { a = []; map.set(k, a); }
  a.push(now);
  if (a.length > max) a.shift();
}

export class BoardCore {
  // storage: { sql, transactionSync }, bucket: R2 버킷, codeSecret·adminKey: Worker 비밀 값,
  // waitUntil: 응답 뒤 일을 객체 생명주기에 묶음, fixed(n): 길이 고정 스트림, digest(): SHA-256 흘림 계산(DigestStream 모양)
  constructor(o) {
    this.storage = o.storage;
    this.bucket = o.bucket;
    this.codeSecret = o.codeSecret;
    this.adminKey = o.adminKey;
    this.now = o.now || (() => Date.now());
    this.log = o.log || (m => console.error(m));
    this.waitUntil = o.waitUntil || (() => {});
    this.fixed = o.fixed || (n => new FixedLengthStream(n));
    this.digest = o.digest || (() => new crypto.DigestStream("SHA-256"));
    this.fails = new Map();
    this.adminFails = new Map();
    this.cleaning = Promise.resolve();
    this.sweeping = Promise.resolve();
    this.work = new Set();
    this.mgen = 0;
    this.tot = { r: 0, w: 0 };
    this.use = { d: "", read: 0, written: 0 };
    this.pp = { d: "", m: {} };
    this.saved = "";
    this.blocked = "";
    this.storage.sql.exec(`CREATE TABLE IF NOT EXISTS state (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
    this.migrate();
    this.maint = this.getState("maint") === "1";
    let u = null;
    try { u = JSON.parse(this.getState("use") || "null"); } catch { u = null; }
    if (isObj(u) && isObj(u.g) && typeof u.g.d === "string") this.use = { d: u.g.d, read: Number(u.g.read) || 0, written: Number(u.g.written) || 0 };
    if (isObj(u) && isObj(u.p) && typeof u.p.d === "string" && isObj(u.p.m)) this.pp = { d: u.p.d, m: u.p.m };
    this.rollDay();
  }

  // 저장소 판 확인 — 같으면 그대로, 표가 없거나 옛 판 표가 모두 비었으면 새로 만듦, 옛 판에 행이 있으면 사용을 막음(운영자 확인)
  migrate() {
    if (this.getState("schema") === String(HO.SCHEMA)) { for (const s of SCHEMA) this.storage.sql.exec(s); return; }
    const has = t => { try { this.storage.sql.exec(`SELECT 1 FROM ${t} LIMIT 1`).toArray(); return true; } catch { return false; } };
    const old = TABLES.filter(has);
    if (old.some(t => ["staff", "posts", "photos", "files", "dels"].includes(t) && this.storage.sql.exec(`SELECT 1 FROM ${t} LIMIT 1`).toArray().length)) {
      this.blocked = "서버 저장소 판이 맞지 않습니다 — 운영자에게 알려 주세요";
      return;
    }
    for (const t of old) this.storage.sql.exec(`DROP TABLE ${t}`);
    for (const s of SCHEMA) this.storage.sql.exec(s);
    this.setState("schema", String(HO.SCHEMA));
  }

  // ── 저장소 ──────────────────────────────────────────────

  // SQL 한 번 — 커서를 끝까지 읽고(await 전에) 읽기·쓰기 행 수를 오늘 사용량에 더함
  q(query, ...args) {
    const c = this.storage.sql.exec(query, ...args);
    const rows = c.toArray();
    const r = Number(c.rowsRead) || 0, w = Number(c.rowsWritten) || 0;
    this.use.read += r;
    this.use.written += w;
    this.tot.r += r;
    this.tot.w += w;
    return rows;
  }

  // 동기 구역 — 끝난 뒤(되돌림 포함) 사용량을 저장: 행을 쓴 구역은 매번, 읽기만 한 구역은 50번마다·읽기 2만 행마다(감사 지적 — 재시작 뒤 쓴 예산을
  // 다시 내주지 않음. 틀린 코드처럼 읽기만 하는 요청은 저장소에 쓰지 않음)
  tx(fn) {
    const w0 = this.tot.w;
    let out;
    try {
      out = this.storage.transactionSync(fn);
    } catch (e) {
      if (!(e instanceof Undo)) { this.saveUse(this.tot.w > w0); throw e; }
      out = e.res;
    }
    this.saveUse(this.tot.w > w0);
    return out;
  }

  saveUse(force) {
    this.pend = (this.pend || 0) + 1;
    if (!force && this.pend < 50 && this.tot.r - (this.savedR || 0) < 20000) return;
    const s = JSON.stringify({ g: this.use, p: this.pp });
    this.pend = 0;
    this.savedR = this.tot.r;
    if (s === this.saved) return;
    this.saved = s;
    this.q("INSERT INTO state (k, v) VALUES ('use', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", s);
  }

  getState(k) { const r = this.q("SELECT v FROM state WHERE k = ?", k)[0]; return r ? r.v : null; }

  setState(k, v) { this.q("INSERT INTO state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, String(v)); }

  stateJson(k) { try { const v = JSON.parse(this.getState(k) || "null"); return isObj(v) ? v : null; } catch { return null; } }

  // 하루 — 전체 행 수는 Cloudflare 날(UTC, 한국 오전 9시), 사람마다 횟수는 한국 날짜(결정 13)
  rollDay() {
    const now = this.now(), g = utcDay(now), p = day(now);
    if (this.use.d !== g) this.use = { d: g, read: 0, written: 0 };
    if (this.pp.d !== p) this.pp = { d: p, m: {} };
  }

  per(sid) { this.rollDay(); return this.pp.m[sid] || (this.pp.m[sid] = { l: 0, w: 0, p: 0, f: 0 }); }

  // 전체 행 한도 관문 — 이 일의 최악 행 수가 남았을 때만(사용자 < 새벽 정리 < 관리 명령 순으로 여유)
  room(tier, cost) {
    this.rollDay();
    const lim = HO.ROWS[tier];
    return this.use.read + cost[0] <= lim[0] && this.use.written + cost[1] <= lim[1];
  }

  dbSize() { const n = Number(this.storage.sql.databaseSize); return Number.isFinite(n) ? n : 0; }

  // R2 무료 작업(달마다, UTC 달) — 부르기 전에 세고 넘으면 거절(감사 지적). a: 쓰기(PUT), b: 읽기(GET). 지우기는 무료
  r2use(kind, n) {
    const m = utcMonth(this.now());
    let s = this.stateJson("r2");
    if (!s || s.m !== m) s = { m, a: 0, b: 0 };
    if ((Number(s[kind]) || 0) + n > (kind === "a" ? HO.R2_A_MONTH : HO.R2_B_MONTH)) return false;
    s[kind] = (Number(s[kind]) || 0) + n;
    this.setState("r2", JSON.stringify(s));
    return true;
  }

  // 사람마다 하루 횟수 — 넘으면 busy, 아니면 하나 셈
  spend(me, k) {
    const lim = { l: HO.DAY_LIST, w: HO.DAY_WRITE }[k], p = this.per(me.id);
    if (p[k] >= lim) {
      return k === "l" ? busy("오늘 목록을 너무 많이 받았습니다 — 자정 뒤 다시 됩니다") : busy("오늘 보낸 횟수(200번)를 다 썼습니다 — 자정 뒤 다시 됩니다");
    }
    p[k]++;
    return null;
  }

  // 요청 번호의 첫 입력(30일 — 감사 지적) — 처음이면 적고 null, 같은 지문이면 null, 다르면 적어 둔 지문
  reqDiff(k, fp) {
    const r = this.q("SELECT fp FROM reqs WHERE k = ?", k)[0];
    if (r) return r.fp === fp ? null : r.fp;
    this.q("INSERT INTO reqs (k, fp, at_ms) VALUES (?, ?, ?)", k, fp, this.now());
    return null;
  }

  // ── 인증 ──────────────────────────────────────────────

  async hash(code) {
    if (typeof this.codeSecret !== "string" || this.codeSecret.length < 32) throw new Error("코드 해시용 비밀 값이 없습니다");
    if (!this.hkey) this.hkey = await crypto.subtle.importKey("raw", enc.encode(this.codeSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return hex(await crypto.subtle.sign("HMAC", this.hkey, enc.encode(code)));
  }

  async sha(s) { return hex(await crypto.subtle.digest("SHA-256", enc.encode(s))); }

  // 검증 값(지금 서버 check_와 같음) — SHA-256 앞 16자
  async check(parts) { return (await this.sha(parts.join("\u001f"))).slice(0, 16); }

  // 허용 목록 — 표 전체(중지 포함)에서 이 해시가 한 줄, 그 줄 ID 모양·이름·상태 정확히 "사용"·시험 계정은 만료 전(ID는 기본 키라 하나뿐)
  findStaff(hash) {
    const rs = this.q("SELECT id, name, team, st, exp_ms FROM staff WHERE hash = ?", hash);
    if (rs.length !== 1) return null;
    const r = rs[0];
    if (!SID_RE.test(r.id) || !r.name || r.name.length > HO.NAME_MAX || r.st !== "사용" || (r.exp_ms && r.exp_ms <= this.now())) return null;
    return { id: r.id, name: r.name, team: teamOf(r.team), test: r.exp_ms > 0 };
  }

  // 명단 — 200줄까지만 읽음(감사 지적). on: 사용 중이고 만료 전, test: 시험 계정(정식 팀원과 서로 보내지 않음)
  staffAll() {
    const now = this.now();
    const rs = this.q("SELECT id, name, team, st, exp_ms FROM staff LIMIT ?", HO.STAFF_MAX).filter(r => SID_RE.test(r.id) && r.name && r.name.length <= HO.NAME_MAX);
    const order = sidSort(rs.map(r => r.id)), by = Object.create(null);
    rs.forEach(r => { by[r.id] = { id: r.id, name: r.name, on: r.st === "사용" && !(r.exp_ms && r.exp_ms <= now), team: teamOf(r.team), test: r.exp_ms > 0 }; });
    return order.map(id => by[id]);
  }

  // 요청 첫 동기 구역의 공통 확인 — 점검·인증·본문 모양·쓴 사람(who)·하루 전체 한도(이 요청의 최악 행 수)·저장 크기
  enter(c) {
    if (this.maint) return maint();
    // 틀린 코드 제한을 동기 구역에서 다시 봄 — 해시를 기다리는 사이 같은 주소의 요청이 몰려도 제한 뒤에는 명단을 보지 않음(제미나이 지적)
    if (failBlocked(this.fails, c.ip, this.now(), HO.FAIL_MAX)) return busy("틀린 코드가 많아 잠시 멈췄습니다 — 10분 뒤 다시 됩니다");
    const me = this.findStaff(c.hash);
    if (!me) { failAdd(this.fails, c.ip, this.now(), HO.FAIL_MAX); return auth(); }
    c.me = me;
    const op = c.op, nl = c.rd.nl;
    if (op === "file_put" ? !nl : op === "act" ? false : nl) return bad("요청 형식이 맞지 않습니다");
    if (WRITE_OPS.includes(op) && c.who !== me.id) return { ok: false, error: "who", message: "개인 코드의 주인이 바뀌었습니다 — 목록을 다시 받습니다" };
    if (!this.room("user", HO.COST[op] || HO.COST.list)) return busy(ROWS_MSG);
    if ((WRITE_OPS.includes(op) || op === "file_put") && this.dbSize() >= HO.DB_MAX) return busy("서버 저장 공간이 거의 찼습니다 — 운영자에게 알려 주세요");
    return null;
  }

  // 기다린 뒤 다시 들어올 때 — 점검·같은 사람(그사이 중지·코드 재발급·만료면 auth)
  again(c) {
    if (this.maint) return maint();
    const x = this.findStaff(c.hash);
    return x && x.id === c.me.id ? null : auth();
  }

  json(o, cost) {
    const h = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
    if (cost) h["x-share-cost"] = cost;
    return new Response(JSON.stringify({ ...o, proto: HO.PROTO }), { status: 200, headers: h });
  }

  // 받기 성공 — 바이트 + 메타 머리글. 자리 만료 시각에 끊고, 끝나거나 끊기면 자리를 풂(객체 생명주기에 묶음 — 감사 지적)
  bytes(stream, meta, done, until) {
    const { readable, writable } = new TransformStream();
    const p = stream.pipeTo(writable, { signal: AbortSignal.timeout(Math.max(1, until - this.now())) }).catch(() => {}).finally(() => {
      try { done(); } catch (e) { this.log("받기 자리 풀기 실패: " + errText(e)); }
    });
    this.waitUntil(p);
    return new Response(readable, { status: 200, headers: { "content-type": "application/octet-stream", "cache-control": "no-store", "x-share-meta": metaHeader(meta) } });
  }

  // ── 요청 입구 ───────────────────────────────────────────

  // 앞문(Worker)이 붙인 머리글: x-share-ip(접속 주소), x-share-len(확인한 본문 길이 — 길이 머리글이 없던 요청은 빈칸)
  async handle(request) {
    try {
      return await this.handle_(request);
    } catch (e) {
      this.log("요청 처리 실패: " + errText(e));
      return this.json({ ok: false, error: "server" });
    }
  }

  async handle_(request) {
    if (this.blocked) return this.json({ ok: false, error: "maint", message: this.blocked });
    if (this.maint) return this.json(maint());
    // 요청이 들어온 시각 — 시간당 양은 끝까지 이 정시로(감사 지적)
    const t0 = this.now(), r0 = this.tot.r, w0 = this.tot.w;
    const ip = request.headers.get("x-share-ip") || "", lh = request.headers.get("x-share-len");
    const len = lh === null || lh === "" ? NaN : Number(lh);
    const rd = await readHead(request.body, HO.REQ_MAX);
    if (!rd) return this.json(bad("요청 형식이 맞지 않습니다"));
    let c = null;
    try {
      let req = null;
      try { req = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rd.head)); } catch { req = null; }
      if (!isObj(req)) return this.json(bad("요청 형식이 맞지 않습니다"));
      if (req.proto !== HO.PROTO) return this.json(bad("앱을 새로 고쳐 주세요(옛 판에서 온 요청입니다)"));
      if (failBlocked(this.fails, ip, this.now(), HO.FAIL_MAX)) return this.json(busy("틀린 코드가 많아 잠시 멈췄습니다 — 10분 뒤 다시 됩니다"));
      const code = normCode(req.code);
      if (!CODE_RE.test(code)) { failAdd(this.fails, ip, this.now(), HO.FAIL_MAX); return this.json(auth()); }
      c = { ip, len, rd, op: req.op, who: req.who, d: req.data, hash: await this.hash(code), me: null, hour: Math.floor(t0 / HOUR) };
      const r = await this.dispatch(c);
      // 이 요청 동안 읽고 쓴 행 수(같은 때 다른 요청이 있으면 그 몫도 섞임 — 상한 확인용)
      const cost = (this.tot.r - r0) + "," + (this.tot.w - w0);
      if (r instanceof Response) { r.headers.set("x-share-cost", cost); return r; }
      if (r.ok) r.me = { id: c.me.id, name: c.me.name, team: c.me.team };
      return this.json(r, cost);
    } finally {
      // 인증된 요청은 일찍 답해도(재전송·busy·bad) 남은 본문을 끝까지 받은 뒤 답함, 인증 전 거절은 읽지 않고 닫음(설계 2 — 머리만 읽기)
      if (c && c.me) await rd.drain(HO.PUT_MAX); else rd.close();
    }
  }

  async dispatch(c) {
    const op = c.op;
    if (op === "act") return this.opAct(c);
    if (op === "close") return this.opClose(c);
    if (op === "file_put") return this.opFilePut(c);
    if (op === "file_get") return this.opFileGet(c);
    if (op === "photo_get") return this.opPhotoGet(c);
    return this.tx(() => {
      const e = this.enter(c);
      if (e) return e;
      const me = c.me;
      if (op === "list" || op === "files") {
        const b = this.spend(me, "l");
        if (b) return b;
        return op === "list" ? this.opList(me) : this.opFiles(me, c.d);
      }
      if (op === "post" || op === "ack" || op === "addto" || op === "withdraw") {
        const b = this.spend(me, "w");
        if (b) return b;
        if (op === "post") return this.opPost(me, c.d);
        if (op === "ack") return this.opAck(me, c.d);
        return op === "addto" ? this.opAddto(me, c.d) : this.opWithdraw(me, c.d);
      }
      return bad("알 수 없는 요청입니다");
    });
  }

  // ── 글 ──────────────────────────────────────────────────

  getPost(id) { const r = this.q("SELECT * FROM posts WHERE id = ?", id)[0]; return r ? postOf(r) : null; }

  // 글의 파생 칸 — 열림(미조치), 목록에 보일 사람(작성자, 깨지지 않은 글이면 받는 사람·맞는 더함, 전체 글은 지금 정식 팀원 모두 — 뒤에 들어온 팀원은 추가할 때 채움).
  // 기록을 바꾸는 쓰기와 같은 구역에서 다시 계산
  derived(p) {
    const s = shapeOf(p), who = s.owner ? [s.owner] : [];
    if (!s.bad) who.push(...(p.scope === "전체" ? this.q("SELECT id FROM staff WHERE exp_ms = 0 LIMIT ?", HO.STAFF_MAX).map(r => r.id) : s.all));
    return { open: isOpen(p, s, recs(p, s)) ? 1 : 0, who: [...new Set(who)] };
  }

  // 목록 색인 맞추기 — 정상 글만 줄을 두고(취소되면 지움), 열림이 바뀌면 고치고, 볼 사람이 늘 때(새 글·더함)만 줄을 더함(감사 지적)
  syncViews(p, x, grow) {
    if (p.st !== "정상") { this.q("DELETE FROM views WHERE hid = ?", p.id); return; }
    this.q("UPDATE views SET k = ? WHERE hid = ? AND k <> ?", x.open, p.id, x.open);
    if (grow) for (const sid of x.who) this.q("INSERT OR IGNORE INTO views (sid, hid, k, at_ms) VALUES (?, ?, ?, ?)", sid, p.id, x.open, p.atMs);
  }

  insertPost(p) {
    const x = this.derived(p);
    this.q(`INSERT INTO posts (id, at, at_ms, date, time, place, sid, name, body, st, st_at, scope, to_ids, urgent, need, adds, acks, dones, close, rev, open, nrec)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    p.id, p.at, p.atMs, p.date, p.time, p.place, p.sid, p.name, p.body, p.st, p.stAt, p.scope, p.to.join(","), p.urgent ? 1 : 0, p.need ? 1 : 0,
    JSON.stringify(p.adds), JSON.stringify(p.acks), JSON.stringify(p.dones), p.close ? JSON.stringify(p.close) : "", p.rev, x.open, nrecOf(p));
    this.syncViews(p, x, true);
  }

  savePost(p, grow) {
    const x = this.derived(p);
    this.q("UPDATE posts SET st = ?, st_at = ?, adds = ?, acks = ?, dones = ?, close = ?, rev = ?, open = ?, nrec = ? WHERE id = ?",
      p.st, p.stAt, JSON.stringify(p.adds), JSON.stringify(p.acks), JSON.stringify(p.dones), p.close ? JSON.stringify(p.close) : "", p.rev, x.open, nrecOf(p), p.id);
    this.syncViews(p, x, !!grow);
  }

  itemFor(p, me, staff) {
    const acc = access(p, me.id, me.test);
    return acc ? item(p, acc, recs(p, acc), staffMap(staff || this.staffAll()), me.id) : null;
  }

  // 목록 — 볼 수 있는 미조치(나이 상관없이 150, 넘으면 openMore) 먼저, 최근 14일로 합계 400(규칙 n·o). 한 구역에서 조립
  opList(me) {
    const now = this.now(), from = now - HO.LIST_DAYS * DAY_MS;
    const staff = this.staffAll(), sm = staffMap(staff);
    const pick = rows => rows.map(postOf).map(p => { const acc = access(p, me.id, me.test); return acc ? { p, acc, rc: recs(p, acc) } : null; }).filter(Boolean);
    let open = pick(this.q("SELECT p.* FROM views v JOIN posts p ON p.id = v.hid WHERE v.sid = ? AND v.k = 1 ORDER BY v.at_ms DESC LIMIT ?", me.id, HO.OPEN_MAX + 1))
      .filter(e => isOpen(e.p, e.acc, e.rc));
    const more = open.length > HO.OPEN_MAX;
    open = open.slice(0, HO.OPEN_MAX);
    const recent = pick(this.q("SELECT p.* FROM views v JOIN posts p ON p.id = v.hid WHERE v.sid = ? AND v.k = 0 AND v.at_ms >= ? ORDER BY v.at_ms DESC LIMIT ?",
      me.id, from, HO.LIST_TOTAL - open.length));
    const all = open.concat(recent).sort(byAt);
    const r = {
      ok: true,
      items: all.map(e => item(e.p, e.acc, e.rc, sm, me.id)),
      // 고를 수 있는 팀원 — 정식 팀원에게는 정식 팀원만, 시험 계정에게는 시험 계정만
      team: staff.filter(s => s.on && s.test === !!me.test).map(s => ({ id: s.id, name: s.name, team: s.team })),
      phrases: this.q("SELECT cat, text FROM phrases ORDER BY n").map(x => ({ cat: x.cat, text: x.text }))
    };
    if (more) r.openMore = true;
    return r;
  }

  // 올리기 — 같은 번호는 같은 작성자·같은 처음 값일 때만 ok. 새 글은 받는 사람을 지금 명단으로 다시 계산해 같을 때만(규칙 p)
  opPost(me, d) {
    if (!isObj(d)) return bad("글 형식이 맞지 않습니다");
    const { id, date, time, place, body, scope } = d;
    if (typeof id !== "string" || !HID_RE.test(id)) return bad("글 번호 형식이 맞지 않습니다");
    if (!realDate(date)) return bad("날짜는 14일 전부터 내일까지만 됩니다");
    if (typeof time !== "string" || !TIME_RE.test(time)) return bad("시각 형식이 맞지 않습니다");
    if (typeof place !== "string" || place.length > HO.PLACE_MAX) return bad("근무지는 30자까지입니다");
    if (typeof body !== "string" || !body.trim() || body.length > HO.BODY_MAX) return bad("내용은 1~2000자입니다");
    if (typeof scope !== "string" || !HO.SCOPES.includes(scope)) return bad("받는 사람을 고르세요");
    const to = idList(d.to, scope === "직접" ? HO.TO_MAX : HO.GROUP_MAX);
    if (!to) return bad("받는 사람 형식이 맞지 않습니다");
    if (typeof d.urgent !== "boolean" || typeof d.need !== "boolean") return bad("긴급·조치 필요 형식이 맞지 않습니다");
    const toS = to.join(","), ur = d.urgent ? "예" : "", nd = d.need ? "예" : "", now = this.now();
    const h = this.getPost(id);
    if (h) {
      if (h.sid !== me.id) return bad("글 번호가 겹칩니다 — 다시 써 주세요");
      if (h.body !== body || h.place !== place.trim() || h.scope !== scope || h.to.join(",") !== toS || h.urgent !== ur || h.need !== nd) {
        return bad("같은 번호로 다른 내용의 글이 이미 있습니다 — 다시 써 주세요");
      }
      const it = h.st === "정상" ? this.itemFor(h, me) : null;
      return it ? { ok: true, item: it } : { ok: true, gone: true };
    }
    if (!dateOk(date, now)) return bad("날짜는 14일 전부터 내일까지만 됩니다");
    if (!to.length) return bad("받는 사람이 없습니다 — 다시 골라 주세요");
    // 시험 계정(전환 점검)은 직접 고른 시험 계정에게만 — 정식 팀원에게 시험 글이 가지 않음(감사 지적)
    if (me.test && scope !== "직접") return bad("시험 계정은 직접 고른 시험 계정에게만 보냅니다");
    const staff = this.staffAll(), want = scope === "직접" ? null : groupOf(staff, scope, me.id);
    if (want && !want.length) return bad("받는 사람이 없습니다 — 다시 골라 주세요");
    const same = want ? want.join(",") === toS : to.every(x => x !== me.id && staff.some(s => s.id === x && s.on && s.test === !!me.test));
    if (!same) return bad("받는 사람이 바뀌었습니다 — 다시 골라 주세요");
    const p = {
      id, at: stamp(now), atMs: now, date, time, place: place.trim(), sid: me.id, name: me.name, body, st: "정상", stAt: "",
      scope, to, urgent: ur, need: nd, rev: 0, adds: [], acks: [], dones: [], close: null, broken: false
    };
    this.insertPost(p);
    return { ok: true, item: this.itemFor(p, me, staff) };
  }

  // 확인 — 볼 수 있는지 → 권한 → 취소된 글(ok·gone) → 중복((글, 사람) 한 건)
  opAck(me, d) {
    if (!isObj(d)) return bad("확인 형식이 맞지 않습니다");
    const hid = d.id;
    if (typeof hid !== "string" || !HID_RE.test(hid)) return bad("글 번호 형식이 맞지 않습니다");
    if (d.kind !== "ack") return bad("조치는 [조치했어요]로 보냅니다 — 앱을 새로 고쳐 주세요");
    if (d.memo !== undefined && (typeof d.memo !== "string" || d.memo.trim())) return bad("확인에는 메모를 쓰지 않습니다");
    const h = this.getPost(hid), acc = h ? access(h, me.id, me.test) : null;
    if (!acc) return bad("없는 글입니다");
    if (acc.mine) return bad("내 글은 확인하지 않습니다");
    if (acc.bad || !acc.all.includes(me.id)) return bad("받는 사람만 확인합니다");
    if (h.st !== "정상") return { ok: true, gone: true };
    if (recs(h, acc).ackBy[me.id]) return { ok: true };
    h.acks.push({ sid: me.id, name: me.name, at: stamp(this.now()) });
    h.rev++;
    this.savePost(h);
    return { ok: true };
  }

  // 받는 사람 더하기 — 작성자만, 같은 요청 번호는 같은 팀원일 때만 ok, 20명 총수는 같은 구역에서
  opAddto(me, d) {
    if (!isObj(d)) return bad("요청 형식이 맞지 않습니다");
    const hid = d.id, rq = d.req;
    if (typeof hid !== "string" || !HID_RE.test(hid)) return bad("글 번호 형식이 맞지 않습니다");
    if (typeof rq !== "string" || !REQ_RE.test(rq)) return bad("요청 번호 형식이 맞지 않습니다");
    const ids = idList(d.ids, HO.TO_MAX);
    if (!ids || !ids.length) return bad("더할 팀원을 고르세요");
    const idsS = ids.join(",");
    const h = this.getPost(hid), acc = h ? access(h, me.id, me.test) : null;
    if (!acc) return bad("없는 글입니다");
    if (!acc.mine) return { ok: false, error: "forbidden", message: "작성자만 받는 사람을 더할 수 있습니다" };
    if (h.st !== "정상") return { ok: true, gone: true };
    const sm = staffMap(this.staffAll());
    for (const a of acc.adds) {
      if (a.req !== rq) continue;
      return a.ids.join(",") === idsS ? { ok: true, item: item(h, acc, recs(h, acc), sm, me.id) } : bad("같은 요청 번호로 다른 팀원을 더했습니다 — 다시 골라 주세요");
    }
    if (acc.bad) return bad("받는 사람을 더할 수 없는 글입니다");
    if (h.scope === "전체") return bad("전체 글은 이미 팀원 모두가 봅니다");
    if (ids.some(y => y === me.id || !sm[y] || !sm[y].on || sm[y].test !== !!me.test)) return bad("더할 수 없는 팀원이 있습니다 — 다시 골라 주세요");
    if (ids.some(y => acc.all.includes(y))) return bad("이미 받는 사람인 팀원이 있습니다 — 다시 골라 주세요");
    if (acc.all.length - acc.to.length + ids.length > HO.TO_MAX) return bad("더하는 사람은 모두 20명까지입니다");
    h.adds.push({ req: rq, at: stamp(this.now()), ids });
    h.rev++;
    this.savePost(h, true);
    const acc2 = access(h, me.id, me.test);
    return { ok: true, item: item(h, acc2, recs(h, acc2), sm, me.id) };
  }

  // 삭제(공유 취소) — 볼 수 있는지부터, 작성자만. 글이 바뀌므로 rev 하나(감사 지적)
  opWithdraw(me, d) {
    if (!isObj(d)) return bad("취소 형식이 맞지 않습니다");
    const hid = d.id;
    if (typeof hid !== "string" || !HID_RE.test(hid)) return bad("글 번호 형식이 맞지 않습니다");
    const h = this.getPost(hid), acc = h ? access(h, me.id, me.test) : null;
    if (!acc) return bad("없는 글입니다");
    if (!acc.mine) return { ok: false, error: "forbidden", message: "작성자만 취소할 수 있습니다" };
    if (h.st === "취소") return { ok: true };
    h.st = "취소";
    h.stAt = stamp(this.now());
    h.rev++;
    this.savePost(h);
    return { ok: true };
  }

  // ── 조치·끝내기 ─────────────────────────────────────────

  // 공통 검사 — 볼 수 있는지 → 역할 → 조치 필요 → 취소된 글(ok·gone) → 같은 사람 기록(같은 요청이면 성공, 다르면 conflict) → 끝남
  writeState(me, hid, kind, rid) {
    const h = this.getPost(hid), acc = h ? access(h, me.id, me.test) : null;
    if (!acc) return { res: bad("없는 글입니다") };
    if (kind === "act") {
      if (acc.mine) return { res: bad("작성자는 [끝내기]를 씁니다") };
      if (acc.bad || !acc.all.includes(me.id)) return { res: bad("받는 사람만 조치를 적습니다") };
    } else {
      if (!acc.mine) return { res: { ok: false, error: "forbidden", message: "작성자만 끝낼 수 있습니다" } };
      if (acc.bad) return { res: bad("이 글은 끝낼 수 없습니다") };
    }
    if (h.need !== "예") return { res: bad("조치 필요 글이 아닙니다") };
    const rc = recs(h, acc), sm = staffMap(this.staffAll());
    const it = () => item(h, acc, rc, sm, me.id);
    const had = kind === "act" ? rc.doneBy[me.id] : rc.close;
    const same = !!had && had.rid === rid;
    if (h.st !== "정상") return { res: same ? { ok: true, gone: true, saved: true } : { ok: true, gone: true }, same };
    if (had) return { res: same ? { ok: true, item: it() } : { ok: false, error: "conflict", message: kind === "act" ? "이미 조치가 기록돼 있습니다" : "이미 끝낸 글입니다", item: it() }, same };
    if (rc.close) return { res: { ok: false, error: "closed", message: "작성자가 끝낸 글입니다", item: it() } };
    if (kind === "close" && rc.closed) return { res: { ok: false, error: "closed", message: "받는 사람이 모두 조치해 이미 끝난 글입니다", item: it() } };
    return { go: true, h, rc, sm };
  }

  // 확정 — [확인(내 확인이 없을 때만), 조치] 또는 [끝냄], 글 변경 하나에 rev 하나(감사 지적). 쓴 기록이 채택돼 읽힐 때만 성공(아니면 되돌림)
  commit(me, st, kind, memo, ids, rid) {
    const at = stamp(this.now()), h = st.h;
    if (kind === "act") {
      if (!st.rc.ackBy[me.id]) h.acks.push({ sid: me.id, name: me.name, at });
      h.dones.push({ sid: me.id, name: me.name, at, memo, ph: ids, rid });
    } else h.close = { sid: me.id, name: me.name, at, memo, rid };
    h.rev++;
    this.savePost(h);
    const acc = access(h, me.id, me.test), rc = recs(h, acc), mine = kind === "act" ? rc.doneBy[me.id] : rc.close;
    if (!mine || mine.rid !== rid) throw new Undo(bad("적은 기록을 확인하지 못했습니다 — 운영자에게 알려 주세요"));
    return { ok: true, item: item(h, acc, rc, st.sm, me.id) };
  }

  // 사진 한 장을 길이 고정 스트림으로 R2에 — 조각마다 흘려 보내며 JPEG 머리를 보고(조각 경계를 넘어도), 짧거나 JPEG가 아니면 끊음(감사 지적).
  // 돌려줌: { etag } 또는 { err: "short"|"jpeg"|"sha" } — 이 셋은 R2가 저장하지 않은 것이 확실함. 그 밖의 실패는 던짐(결과 모름)
  async putExact(rd, key, n, sha, type, jpeg) {
    const t = this.fixed(n), w = t.writable.getWriter();
    const put = this.bucket.put(key, t.readable, { sha256: sha, httpMetadata: { contentType: type } });
    put.catch(() => {});
    let pos = jpeg ? 0 : 3, got = 0, why = "";
    try {
      got = await rd.pump(n, async b => {
        for (let i = 0; pos < 3 && i < b.length; i++, pos++) if (b[i] !== JPEG[pos]) throw NOT_JPEG;
        await w.write(b);
      });
    } catch (e) {
      if (e !== NOT_JPEG) {
        // 쓰기가 실패함 — R2 쪽이 먼저 끊긴 경우(그 이유로 판단)
        w.abort(e).catch(() => {});
        try { await put; } catch (pe) { if (shaErr(pe)) return { err: "sha" }; throw pe; }
        throw e;
      }
      why = "jpeg";
    }
    if (!why && got !== n) why = "short";
    if (why) {
      await w.abort(new Error(why)).catch(() => {});
      try { await put; } catch { return { err: why }; }
      throw new Error("끊은 올리기가 저장됐습니다");
    }
    await w.close().catch(() => {});
    try {
      const o = await put;
      return { etag: o && o.etag ? String(o.etag) : "" };
    } catch (e) {
      if (shaErr(e)) return { err: "sha" };
      throw e;
    }
  }

  // 받은 바이트의 SHA-256만 흘려 계산(R2에 쓰지 않음 — 완료된 재전송 확인, 감사 지적). 짧으면 ""
  async digestPart(rd, n) {
    const ds = this.digest(), w = ds.getWriter();
    const got = await rd.pump(n, b => w.write(b));
    if (got !== n) { w.abort(new Error("short")).catch(() => {}); return ""; }
    await w.close();
    return hex(await ds.digest);
  }

  // 조치(받는 사람) — ① 구역: 요청 번호 지문·기록·끝남 먼저, (글, 사람) 예약·자리·공간·시간당 양·R2 횟수 ② 장마다 R2로 흘려 보냄(지문은 R2가 확인)
  // ③ 구역: 모두 다시 확인하고 확정. 이미 확정된 같은 요청의 재전송은 R2에 쓰지 않고 바이트 지문만 장부와 대조
  async opAct(c) {
    const d = c.d;
    const v = (() => {
      if (!isObj(d)) return { res: bad("조치 형식이 맞지 않습니다") };
      const hid = d.id, rq = d.req, memo = memoOf(d.memo);
      if (typeof hid !== "string" || !HID_RE.test(hid)) return { res: bad("글 번호 형식이 맞지 않습니다") };
      if (typeof rq !== "string" || !PUT_ID_RE.test(rq)) return { res: bad("요청 번호 형식이 맞지 않습니다") };
      if (memo === null) return { res: bad("조치 내용을 1~200자로 적어 주세요") };
      const ph = photoMeta(d.photos, c.rd.nl);
      if (!ph.ok) return { res: ph };
      // 본문 길이 = 머리 + 줄바꿈 + 장별 크기 합(정확히)
      if (ph.list.length && c.len !== c.rd.headLen + 1 + ph.list.reduce((t, p) => t + p.size, 0)) return { res: bad("사진 내용이 맞지 않습니다 — 다시 골라 주세요") };
      return { hid, rq, memo, list: ph.list };
    })();
    // 기록 번호 = 요청 번호 + 입력 지문(글·내용·장수·장별 크기와 지문 — 감사 지적). 요청 번호 장부에도 이 값을 적음
    const rid = v.res ? "" : v.rq + "." + await this.check(["조치", v.hid, v.memo, v.list.map(p => p.size + ":" + p.sha).join(",")]);
    // 요청 번호 장부의 지문 = 내용 지문 + "|" + 기록 번호 — 내용이 같고 사진만 다르면 사진 안내(앱이 사진을 다시 고르게 함)
    const mid = v.res ? "" : await this.check(["조치", v.hid, v.memo]);
    const rk = v.res ? "" : "act:" + v.hid + ":";
    const total = v.res ? 0 : v.list.reduce((t, p) => t + p.size, 0);
    const a = this.tx(() => {
      const e = this.enter(c);
      if (e) return { res: e };
      const me = c.me, b = this.spend(me, "w");
      if (b) return { res: b };
      if (v.res) return { res: v.res };
      const was = this.reqDiff("act:" + me.id + ":" + v.rq, mid + "|" + rid);
      if (was !== null) return { res: bad(was.split("|")[0] === mid ? PHOTO_DIFF : "같은 요청 번호로 다른 조치를 보냈습니다 — 다시 적어 주세요") };
      const st = this.writeState(me, v.hid, "act", rid);
      if (!st.go) {
        if (!st.same || !v.list.length) return { res: st.res };
        // 이미 확정된 같은 요청의 사진 재전송 — 장부(장수·순번·크기·지문)가 맞을 때만 바이트를 받아 확인(틀리면 거절 — 감사 지적)
        const rows = this.q("SELECT * FROM photos WHERE req = ? AND sid = ? ORDER BY n", v.rq, me.id);
        if (rows.length !== v.list.length || rows.some((r, n) => r.n !== n || r.st !== "used" || r.hid !== v.hid || r.sha !== v.list[n].sha || r.size !== v.list[n].size)) {
          return { res: bad(PHOTO_DIFF) };
        }
        if (this.per(me.id).p >= HO.DAY_PHOTO_ACT) return { res: busy("오늘 사진 조치(50번)를 다 썼습니다 — 사진 없이 적거나 자정 뒤 다시 하세요") };
        const slot = this.takeSlot(me);
        if (!slot.ok) return { res: slot };
        if (!this.bill(me.id, c.hour, total)) throw new Undo({ res: busy(OVER_HOUR) });
        this.per(me.id).p++;
        return { go: true, again: true, slot, rows };
      }
      if (this.holdLive(rk + me.id)) return { res: busy("앞선 보내기가 아직 끝나지 않았습니다 — 잠시 뒤 다시 누르세요") };
      if (!v.list.length) {
        try {
          return { res: this.commit(me, st, "act", v.memo, [], rid) };
        } catch (x) {
          if (x instanceof Undo) throw new Undo({ res: x.res });
          throw x;
        }
      }
      if (this.per(me.id).p >= HO.DAY_PHOTO_ACT) return { res: busy("오늘 사진 조치(50번)를 다 썼습니다 — 사진 없이 적거나 자정 뒤 다시 하세요") };
      // 같은 요청 번호로 앞서 만든 장 — 장부가 이번 입력과 같고 아직 예약 상태일 때만 다시 씀
      const old = this.q("SELECT * FROM photos WHERE req = ? AND sid = ? ORDER BY n", v.rq, me.id);
      if (old.length && (old.length !== v.list.length || old.some((r, n) => r.n !== n || r.hid !== v.hid || r.sha !== v.list[n].sha || r.size !== v.list[n].size))) {
        return { res: bad(PHOTO_DIFF) };
      }
      if (old.some(r => r.st !== "hold")) return { res: bad("앞서 올린 사진을 운영자가 지웠거나 옮겼거나 바꿨습니다 — 사진을 다시 골라 주세요") };
      // 이번에 새로 공간을 잡을 장 — 새 줄, 또는 앞선 실패로 공간을 돌려준 줄(kept 0)
      const add = old.length ? old.filter(r => !r.kept).reduce((t, r) => t + r.size, 0) : total;
      if (this.space() + add > HO.TOTAL_MAX) return { res: bad("공간이 찼습니다 — 운영자에게 알려 주세요") };
      const slot = this.takeSlot(me);
      if (!slot.ok) return { res: slot };
      if (!this.bill(me.id, c.hour, total)) throw new Undo({ res: busy(OVER_HOUR) });
      if (!this.r2use("a", v.list.length)) throw new Undo({ res: busy(R2_MSG) });
      const now = this.now(), mine = [];
      if (!old.length) {
        v.list.forEach((m, n) => {
          const id = newId();
          this.q("INSERT INTO photos (id, hid, sid, req, n, size, sha, key, st, at_ms, kept, etag) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'hold', ?, 1, '')",
            id, v.hid, me.id, v.rq, n, m.size, m.sha, "p/" + me.id + "/" + v.hid + "/" + id, now);
          mine.push(id);
        });
      } else {
        for (const r of old) if (!r.kept) { this.q("UPDATE photos SET kept = 1 WHERE id = ?", r.id); mine.push(r.id); }
      }
      if (add) this.addSpace(add);
      const token = newId();
      this.setHold(rk + me.id, token, me.id);
      this.per(me.id).p++;
      return { go: true, slot, token, mine, rows: this.q("SELECT * FROM photos WHERE req = ? AND sid = ? ORDER BY n", v.rq, me.id) };
    });
    if (!a.go) return a.res;
    let res = null, tried = false, fail = "";
    const stored = new Set(), etags = [];
    try {
      if (a.again) {
        for (const r of a.rows) {
          if ((await this.digestPart(c.rd, r.size)) !== r.sha) { res = bad("사진 내용이 맞지 않습니다 — 다시 골라 주세요"); break; }
        }
        if (!res && !(await c.rd.end())) res = bad("사진 내용이 맞지 않습니다 — 다시 골라 주세요");
        // 확인만 한 재전송 — 지금 상태로 답함(쓰지 않음)
        if (!res) res = this.tx(() => this.again(c) || this.writeState(c.me, v.hid, "act", rid).res || bad("적은 기록을 확인하지 못했습니다 — 운영자에게 알려 주세요"));
      } else {
        for (const r of a.rows) {
          tried = true;
          const o = await this.putExact(c.rd, r.key, r.size, r.sha, "image/jpeg", true);
          if (o.err) { fail = o.err; break; }
          stored.add(r.id);
          etags.push(o.etag);
        }
        if (fail) res = fail === "jpeg" ? bad("사진(JPEG)만 붙일 수 있습니다") : bad("사진 내용이 맞지 않습니다 — 다시 골라 주세요");
        else if (!(await c.rd.end())) res = bad("사진 내용이 맞지 않습니다 — 다시 골라 주세요");
        else {
          res = this.tx(() => {
            const e = this.again(c);
            if (e) return e;
            const st = this.writeState(c.me, v.hid, "act", rid);
            if (!st.go) return st.res;
            const hold = this.holdGet(rk + c.me.id);
            if (!hold || hold.token !== a.token) return busy("다른 보내기와 겹쳤습니다 — 잠시 뒤 다시 누르세요");
            if (!this.slotOk(c.me, a.slot)) return busy(LATE);
            const rows = this.q("SELECT * FROM photos WHERE req = ? AND sid = ? ORDER BY n", v.rq, c.me.id);
            const ok = rows.length === v.list.length && rows.every((r, n) => r.n === n && r.st === "hold" && r.id === a.rows[n].id && r.key === a.rows[n].key &&
              r.hid === v.hid && r.sha === v.list[n].sha && r.size === v.list[n].size);
            if (!ok) return bad("올린 사진을 확인하지 못했습니다 — 사진을 다시 골라 주세요");
            const out = this.commit(c.me, st, "act", v.memo, rows.map(r => r.id), rid);
            rows.forEach((r, n) => this.q("UPDATE photos SET st = 'used', etag = ? WHERE id = ?", etags[n], r.id));
            return out;
          });
        }
      }
    } finally {
      this.tx(() => {
        if (tried) this.requeue(a.rows);
        // R2가 저장하지 않은 것이 확실한 장의 공간은 바로 돌려줌 — 이번에 공간을 잡은 장 중 올리지 못한 것만, 예약이 아직 내 것일 때(감사 지적)
        if (fail && a.token) {
          const hold = this.holdGet(rk + c.me.id);
          if (hold && hold.token === a.token) {
            for (const r of a.rows) {
              if (!a.mine.includes(r.id) || stored.has(r.id)) continue;
              const cur = this.q("SELECT kept, st FROM photos WHERE id = ?", r.id)[0];
              if (cur && cur.kept && cur.st === "hold") { this.q("UPDATE photos SET kept = 0 WHERE id = ?", r.id); this.addSpace(-r.size); }
            }
          }
        }
        if (a.token) this.dropHold(rk + c.me.id, a.token);
        this.freeSlot(c.me, a.slot);
      });
    }
    return res;
  }

  // 방금 R2에 올리려 한 사진 중 그사이 장부에서 정리된 것(gone·없음)은 지우기 대기열로 — 올리기가 지운 객체를 되살렸을 수 있음(제미나이 지적)
  requeue(rows) {
    for (const r of rows) {
      const cur = this.q("SELECT st FROM photos WHERE id = ?", r.id)[0];
      if (!cur || cur.st === "gone") this.enqueue(r.key);
    }
  }

  // 끝내기(검증된 작성자) — 내용 필수·사진 없음, 한 구역에서 요청 번호 지문·검사·확정
  async opClose(c) {
    const d = c.d;
    const v = (() => {
      if (!isObj(d)) return { res: bad("끝내기 형식이 맞지 않습니다") };
      const hid = d.id, rq = d.req, memo = memoOf(d.memo);
      if (typeof hid !== "string" || !HID_RE.test(hid)) return { res: bad("글 번호 형식이 맞지 않습니다") };
      if (typeof rq !== "string" || !PUT_ID_RE.test(rq)) return { res: bad("요청 번호 형식이 맞지 않습니다") };
      if (memo === null) return { res: bad("끝내는 내용을 1~200자로 적어 주세요") };
      if (d.photos !== undefined) return { res: bad("끝내기에는 사진을 붙이지 않습니다") };
      return { hid, rq, memo };
    })();
    const rid = v.res ? "" : v.rq + "." + await this.check(["끝냄", v.hid, v.memo, ""]);
    return this.tx(() => {
      const e = this.enter(c);
      if (e) return e;
      const b = this.spend(c.me, "w");
      if (b) return b;
      if (v.res) return v.res;
      if (this.reqDiff("close:" + c.me.id + ":" + v.rq, rid) !== null) return bad("같은 요청 번호로 다른 내용을 보냈습니다 — 다시 적어 주세요");
      const st = this.writeState(c.me, v.hid, "close", rid);
      return st.go ? this.commit(c.me, st, "close", v.memo, [], rid) : st.res;
    });
  }

  // 사진 열람 자격 — 정상 글, 검증된 작성자·받는 사람, 채택된 조치의 사진 칸에 있고 장부(글·사람·요청·순번·채택)가 모두 맞을 때만
  photoCheck(me, hid, fid) {
    const h = this.getPost(hid);
    if (!h || h.st !== "정상") return null;
    const s = shapeOf(h);
    if (s.bad || !(s.owner === me.id || s.all.includes(me.id))) return null;
    const r = this.q("SELECT * FROM photos WHERE id = ?", fid)[0];
    if (!r || r.st !== "used" || r.hid !== hid || r.size < 1 || r.size > HO.PHOTO_MAX) return null;
    const ds = recs(h, s).dones.filter(e => e.sid === r.sid && e.ph[r.n] === fid && typeof e.rid === "string" && e.rid.startsWith(r.req + "."));
    return ds.length ? { key: r.key, size: r.size, sha: r.sha, etag: r.etag } : null;
  }

  // 사진 받기 — ① 구역: 시간당 양·자리·열람 자격·R2 횟수 ② R2 열기 ③ 첫 바이트 전 구역: 사람·자격·장부·자리 다시, 시간당 양 더하기
  async opPhotoGet(c) {
    const d = c.d;
    const v = !isObj(d) || typeof d.id !== "string" || !HID_RE.test(d.id) || typeof d.fid !== "string" || !FID_RE.test(d.fid) ? bad("사진 번호 형식이 맞지 않습니다") : null;
    const none = () => bad("사진이 없습니다");
    const a = this.tx(() => {
      const e = this.enter(c);
      if (e) return { res: e };
      if (v) return { res: v };
      if (this.hourUsed(c.me.id, c.hour) >= HO.HOUR_BYTES) return { res: busy("한 시간에 받을 수 있는 양(300MB)을 다 썼습니다 — 다음 정시 뒤에 받으세요") };
      const slot = this.takeSlot(c.me);
      if (!slot.ok) return { res: slot };
      const ck = this.photoCheck(c.me, d.id, d.fid);
      if (!ck) throw new Undo({ res: none() });
      if (!this.r2use("b", 1)) throw new Undo({ res: busy(R2_MSG) });
      return { go: true, slot, ck };
    });
    if (!a.go) return a.res;
    return this.serve(c, a, () => {
      const ck = this.photoCheck(c.me, d.id, d.fid);
      return ck && ck.key === a.ck.key && ck.size === a.ck.size && ck.sha === a.ck.sha && ck.etag === a.ck.etag ? null : none();
    }, none, { size: a.ck.size, sha256: a.ck.sha }, OVER_GET);
  }

  // 받기 공통(사진·파일) — R2를 연 뒤 첫 바이트 전에 동기 구역에서 다시 확인(크기·지문·etag·자리 — 감사 지적), 실패면 스트림 취소. 자리는 스트림이 끝날 때까지
  async serve(c, a, recheck, none, meta, over) {
    let handed = false;
    const free = () => this.tx(() => this.freeSlot(c.me, a.slot));
    try {
      const obj = await this.bucket.get(a.ck.key);
      const sha = obj && obj.checksums && obj.checksums.sha256 ? hex(obj.checksums.sha256) : "";
      if (!obj || obj.size !== a.ck.size || sha !== a.ck.sha || !a.ck.etag || String(obj.etag) !== a.ck.etag) {
        if (obj && obj.body) obj.body.cancel().catch(() => {});
        return none();
      }
      const r = this.tx(() => {
        const e = this.again(c);
        if (e) return e;
        const x = recheck();
        if (x) return x;
        if (!this.slotOk(c.me, a.slot)) return busy(LATE);
        return this.bill(c.me.id, c.hour, a.ck.size) ? null : busy(over);
      });
      if (r) { obj.body.cancel().catch(() => {}); return r; }
      handed = true;
      return this.bytes(obj.body, { proto: HO.PROTO, ok: true, me: { id: c.me.id, name: c.me.name, team: c.me.team }, ...meta }, free, a.slot.until);
    } finally {
      if (!handed) free();
    }
  }

  // ── 공용 파일 ───────────────────────────────────────────

  catList() { return this.q("SELECT name FROM cats ORDER BY n").map(r => r.name); }

  // 목록 — 분류를 주면 그 분류만, (시각, 번호) 최신순 100개씩. 첫 쪽에는 지금 분류에 없는 옛 분류(50개까지, 넘으면 oldMore — 읽는 줄 수도 상한, 감사 지적)
  opFiles(me, d) {
    if (d === undefined) d = {};
    if (!isObj(d)) return bad("요청 형식이 맞지 않습니다");
    const cat = d.cat === undefined ? "" : d.cat, page = d.page === undefined ? "" : d.page;
    if (typeof cat !== "string" || cat.length > HO.CAT_NAME_MAX) return bad("분류 형식이 맞지 않습니다");
    if (typeof page !== "string" || (page !== "" && !PAGE_RE.test(page))) return bad("쪽 표시가 맞지 않습니다");
    const m = page ? /^(\d{1,15})\.([A-Za-z0-9]{10,100})$/.exec(page) : null;
    if (page && !m) return bad("쪽 표시가 맞지 않습니다");
    const where = ["st = 'pub'"], args = [];
    if (cat) { where.push("cat = ?"); args.push(cat); }
    if (m) { where.push("(at_ms < ? OR (at_ms = ? AND id < ?))"); args.push(Number(m[1]), Number(m[1]), m[2]); }
    const rows = this.q(`SELECT * FROM files WHERE ${where.join(" AND ")} ORDER BY at_ms DESC, id DESC LIMIT ?`, ...args, HO.PAGE + 1);
    const last = rows.length > HO.PAGE ? rows[HO.PAGE - 1] : null;
    const cats = this.catList();
    const r = { ok: true, cats, items: rows.slice(0, HO.PAGE).map(fileItem), next: last ? last.at_ms + "." + last.id : "" };
    if (!page) {
      const have = new Set(cats), out = [];
      let more = false;
      for (const x of this.q("SELECT cat, m FROM fcats ORDER BY m DESC LIMIT ?", HO.OLD_CATS + HO.CAT_COUNT + 1)) {
        if (!x.cat || have.has(x.cat)) continue;
        if (out.length < HO.OLD_CATS) out.push(x.cat); else more = true;
      }
      r.oldCats = out;
      if (more) r.oldMore = true;
    }
    return r;
  }

  // 올리기 — ① 구역: 같은 번호 기록 먼저(공개된 파일의 재전송은 바이트 지문만 확인 — R2에 다시 쓰지 않음, 감사 지적), 자리·공간·R2 횟수 예약
  // ② R2로 흘려 보냄(지문 확인) ③ 구역: 사람·장부·예약·자리 다시, 공개
  async opFilePut(c) {
    const d = c.d;
    const v = (() => {
      if (!isObj(d)) return { res: bad("파일 형식이 맞지 않습니다") };
      const { id, cat, size, sha } = d, nm = fileName(d.name);
      if (typeof id !== "string" || !PUT_ID_RE.test(id)) return { res: bad("올리기 번호 형식이 맞지 않습니다") };
      if (typeof cat !== "string" || !cat || cat.length > HO.CAT_NAME_MAX) return { res: bad("분류를 고르세요") };
      if (!nm.ok) return { res: bad(nm.msg) };
      if (typeof size !== "number" || !Number.isInteger(size) || size < 1 || size > HO.FILE_MAX) return { res: bad("파일은 10MB까지입니다") };
      if (typeof sha !== "string" || !SHA_RE.test(sha)) return { res: bad("파일 지문 형식이 맞지 않습니다") };
      if (c.len !== c.rd.headLen + 1 + size) return { res: bad("파일 내용이 맞지 않습니다 — 다시 고르세요") };
      return { id, cat, size, sha, name: nm.name };
    })();
    const nh = v.res ? "" : (await this.sha(v.name)).slice(0, 16);
    const pk = v.res ? "" : "put:" + v.id;
    const a = this.tx(() => {
      const e = this.enter(c);
      if (e) return { res: e };
      const me = c.me, b = this.spend(me, "w");
      if (b) return { res: b };
      if (v.res) return { res: v.res };
      const ph = this.holdLive(pk);
      if (ph) return { res: ph.sid !== me.id ? bad("올리기 번호가 겹칩니다 — 새로 올리세요") : busy("앞선 올리기가 아직 끝나지 않았습니다 — 잠시 뒤 다시 누르세요") };
      const row = this.q("SELECT * FROM files WHERE put = ?", v.id)[0];
      if (row) {
        if (row.sid !== me.id || row.cat !== v.cat || row.sha !== v.sha || row.nh !== nh || row.size !== v.size) return { res: bad("같은 올리기 번호로 다른 파일을 보냈습니다 — 새로 올리세요") };
        if (row.st === "del") return { res: bad("이미 올린 파일을 운영자가 지웠거나 옮겼습니다 — 다시 올리려면 파일을 새로 고르세요") };
      } else if (!this.catList().includes(v.cat)) return { res: bad("없는 분류입니다 — 목록을 새로 받으세요") };
      // 하루 20번 — 새 올리기·끝나지 않은 올리기의 재시도·공개된 파일의 재전송 모두 셈(감사 지적)
      if (this.per(me.id).f >= HO.DAY_FILE_PUT) return { res: busy("오늘 파일 올리기(20개)를 다 썼습니다 — 자정 뒤 다시 올리세요") };
      const pub = !!row && row.st === "pub";
      const add = pub || (row && row.kept) ? 0 : v.size;
      if (add && this.space() + add > HO.TOTAL_MAX) return { res: bad("공간이 찼습니다 — 운영자에게 알려 주세요") };
      const slot = this.takeSlot(me);
      if (!slot.ok) return { res: slot };
      if (!this.bill(me.id, c.hour, v.size)) throw new Undo({ res: busy(OVER_HOUR) });
      this.per(me.id).f++;
      if (pub) return { go: true, again: true, slot, row };
      if (!this.r2use("a", 1)) throw new Undo({ res: busy(R2_MSG) });
      let fid = row ? row.id : "";
      if (!row) {
        fid = newId();
        const now = this.now();
        this.q(`INSERT INTO files (id, put, name, nh, cat, size, sha, sid, by_name, at, at_ms, key, etag, st, kept) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'hold', 1)`,
          fid, v.id, v.name, nh, v.cat, v.size, v.sha, me.id, me.name, stamp(now), now, "f/" + fid);
      } else if (!row.kept) this.q("UPDATE files SET kept = 1 WHERE id = ?", fid);
      if (add) this.addSpace(add);
      const token = newId();
      this.setHold(pk, token, me.id);
      return { go: true, slot, token, mine: add > 0, row: this.q("SELECT * FROM files WHERE id = ?", fid)[0] };
    });
    if (!a.go) return a.res;
    let res = null, tried = false, fail = "";
    try {
      if (a.again) {
        if ((await this.digestPart(c.rd, v.size)) !== a.row.sha || !(await c.rd.end())) res = bad("파일 내용이 맞지 않습니다 — 다시 고르세요");
        else {
          res = this.tx(() => {
            const e = this.again(c);
            if (e) return e;
            const r = this.q("SELECT * FROM files WHERE id = ?", a.row.id)[0];
            return r && r.st === "pub" ? { ok: true, file: fileItem(r) } : bad("이미 올린 파일을 운영자가 지웠거나 옮겼습니다 — 다시 올리려면 파일을 새로 고르세요");
          });
        }
      } else {
        tried = true;
        const o = await this.putExact(c.rd, a.row.key, v.size, v.sha, "application/octet-stream", false);
        if (o.err) { fail = o.err; res = bad("파일 내용이 맞지 않습니다 — 다시 고르세요"); }
        else if (!(await c.rd.end())) res = bad("파일 내용이 맞지 않습니다 — 다시 고르세요");
        else {
          res = this.tx(() => {
            const r = this.q("SELECT * FROM files WHERE id = ?", a.row.id)[0];
            // 6분이 지나 다른 요청이 예약을 잡았으면 공개·지우기 표시를 하지 않음(설계 6 — 예약 소유)
            const hold = this.holdGet(pk);
            if (!hold || hold.token !== a.token) return busy("다른 올리기와 겹쳤습니다 — 잠시 뒤 다시 누르세요");
            const e = this.again(c);
            if (e) {
              // 그사이 중지된 사감의 새 올리기는 공개하지 않고 지움 표시(열쇠는 아래 finally가 대기열로)
              if (e.error === "auth" && r && r.st === "hold") this.q("UPDATE files SET st = 'del' WHERE id = ?", r.id);
              return e;
            }
            if (!this.slotOk(c.me, a.slot)) return busy(LATE);
            if (!r || r.st === "del") return bad("이미 올린 파일을 운영자가 지웠거나 옮겼습니다 — 다시 올리려면 파일을 새로 고르세요");
            if (r.st === "hold") { this.q("UPDATE files SET st = 'pub', etag = ? WHERE id = ?", o.etag, r.id); this.fcat(r.cat); }
            return { ok: true, file: fileItem(r) };
          });
        }
      }
    } finally {
      this.tx(() => {
        // 올리는 사이 운영자가 지운 파일을 되살렸을 수 있음 — 지워진 행이면 열쇠를 다시 대기열로(제미나이 지적)
        if (tried) { const r = this.q("SELECT st FROM files WHERE id = ?", a.row.id)[0]; if (!r || r.st === "del") this.enqueue(a.row.key); }
        // R2가 저장하지 않은 것이 확실하면 이번에 잡은 공간을 바로 돌려줌(예약이 내 것일 때 — 감사 지적)
        if (fail && a.mine) {
          const hold = this.holdGet(pk), r = this.q("SELECT kept, st FROM files WHERE id = ?", a.row.id)[0];
          if (hold && hold.token === a.token && r && r.kept && r.st === "hold") { this.q("UPDATE files SET kept = 0 WHERE id = ?", a.row.id); this.addSpace(-a.row.size); }
        }
        if (a.token) this.dropHold(pk, a.token);
        this.freeSlot(c.me, a.slot);
      });
    }
    return res;
  }

  // 파일 받기 — ① 구역: 시간당 양·자리·공개 파일·이름·R2 횟수 ② R2 열기 ③ 첫 바이트 전 구역: 사람·파일·자리 다시, 시간당 양 더하기
  async opFileGet(c) {
    const d = c.d;
    const v = !isObj(d) || typeof d.id !== "string" || !FID_RE.test(d.id) ? bad("파일 번호 형식이 맞지 않습니다") : null;
    const none = () => bad("파일이 없습니다 — 목록을 새로 받으세요");
    const a = this.tx(() => {
      const e = this.enter(c);
      if (e) return { res: e };
      if (v) return { res: v };
      const used = this.hourUsed(c.me.id, c.hour);
      if (used >= HO.HOUR_BYTES) return { res: busy("한 시간에 받을 수 있는 양(300MB)을 다 썼습니다 — 다음 정시 뒤에 받으세요") };
      const slot = this.takeSlot(c.me);
      if (!slot.ok) return { res: slot };
      const r = this.q("SELECT * FROM files WHERE id = ? AND st = 'pub'", d.id)[0];
      if (!r) throw new Undo({ res: none() });
      if (used + r.size > HO.HOUR_BYTES) throw new Undo({ res: busy(OVER_GET) });
      const nm = fileName(r.name);
      if (!nm.ok) throw new Undo({ res: bad("받을 수 없는 파일 이름입니다 — 운영자에게 알려 주세요") });
      if (!this.r2use("b", 1)) throw new Undo({ res: busy(R2_MSG) });
      return { go: true, slot, ck: { key: r.key, size: r.size, sha: r.sha, etag: r.etag, name: nm.name } };
    });
    if (!a.go) return a.res;
    return this.serve(c, a, () => {
      const r = this.q("SELECT * FROM files WHERE id = ? AND st = 'pub'", d.id)[0];
      return r && r.key === a.ck.key && r.size === a.ck.size && r.sha === a.ck.sha && r.etag === a.ck.etag ? null : none();
    }, none, { name: a.ck.name, size: a.ck.size, sha256: a.ck.sha }, OVER_GET);
  }

  // ── 자리·예약·시간당 양·공간·지우기 대기열 ───────────────

  holdGet(k) { return this.q("SELECT * FROM holds WHERE k = ?", k)[0] || null; }

  holdLive(k) { const h = this.holdGet(k); return h && h.until_ms > this.now() ? h : null; }

  setHold(k, token, sid) {
    this.q("INSERT INTO holds (k, token, sid, until_ms) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET token = excluded.token, sid = excluded.sid, until_ms = excluded.until_ms",
      k, token, sid, this.now() + HO.SLOT_MS);
  }

  // 자기 토큰일 때만 풂(6분이 지나 다른 작업이 잡은 자리를 늦게 끝난 작업이 풀지 않게)
  dropHold(k, token) { this.q("DELETE FROM holds WHERE k = ? AND token = ?", k, token); }

  // 파일 작업 자리 — 사감마다 하나, 전체 4개, 6분 지나면 빈자리(받기 스트림도 이 시각에 끊음)
  takeSlot(me) {
    if (this.holdLive("sid:" + me.id)) return busy("다른 파일을 올리거나 받는 중입니다 — 끝난 뒤 다시 누르세요");
    for (let i = 0; i < HO.SLOTS; i++) {
      if (this.holdLive("slot:" + i)) continue;
      const token = newId();
      this.setHold("slot:" + i, token, me.id);
      this.setHold("sid:" + me.id, token, me.id);
      return { ok: true, i, token, until: this.now() + HO.SLOT_MS };
    }
    return busy("지금 파일을 주고받는 사람이 많습니다 — 잠시 뒤 다시 누르세요");
  }

  // 자리가 아직 내 것이고 만료 전인지(첫 바이트 전·올리기 확정 때 — 감사 지적)
  slotOk(me, s) {
    const now = this.now(), x = this.holdGet("slot:" + s.i), y = this.holdGet("sid:" + me.id);
    return !!x && !!y && x.token === s.token && y.token === s.token && x.until_ms > now && y.until_ms > now;
  }

  freeSlot(me, s) {
    if (!s) return;
    this.dropHold("slot:" + s.i, s.token);
    this.dropHold("sid:" + me.id, s.token);
  }

  // 시간당 양 — 열쇠는 (사람, 요청이 들어온 정시), 사진·파일·올리기·받기가 같은 합계
  hourUsed(sid, hour) { const r = this.q("SELECT bytes FROM usage WHERE sid = ? AND hour = ?", sid, hour)[0]; return r ? r.bytes : 0; }

  bill(sid, hour, n) {
    const cur = this.hourUsed(sid, hour);
    if (cur + n > HO.HOUR_BYTES) return false;
    this.q("INSERT INTO usage (sid, hour, bytes) VALUES (?, ?, ?) ON CONFLICT(sid, hour) DO UPDATE SET bytes = excluded.bytes", sid, hour, cur + n);
    return true;
  }

  // 공간 — 공간을 잡은 사진·파일 장부(kept 1). R2에서 지운 것이 확인되거나 저장 안 된 것이 확실할 때 뺌
  space() { return Number(this.getState("space")) || 0; }

  addSpace(n) { this.setState("space", String(this.space() + n)); }

  // 분류 요약 다시 — 그 분류의 공개 파일 최신 시각(색인 끝 한 줄), 없으면 줄을 지움
  fcat(cat) {
    const m = this.q("SELECT MAX(at_ms) AS m FROM files WHERE st = 'pub' AND cat = ?", cat)[0].m;
    if (m === null || m === undefined) this.q("DELETE FROM fcats WHERE cat = ?", cat);
    else this.q("INSERT INTO fcats (cat, m) VALUES (?, ?) ON CONFLICT(cat) DO UPDATE SET m = excluded.m", cat, m);
  }

  // 지우기 대기열에 새 줄(같은 열쇠라도 넣을 때마다 새 세대)
  enqueue(key) { this.q("INSERT INTO dels (key, at_ms) VALUES (?, ?)", key, this.now()); }

  // 진행 중인 R2 지우기·정리 — 점검을 켤 때 이것들이 끝나기를 기다림
  track(p) {
    const t = p.catch(() => {}).finally(() => this.work.delete(t));
    this.work.add(t);
    return p;
  }

  // 지우기 대기열 — 한 번에 하나씩(겹치면 차례로). 묶음마다 점검 확인(같은 구역) 뒤 R2에서 지우고, 처리한 줄만 빼며
  // 같은 열쇠의 더 새 줄이 없을 때만 장부를 확정(감사 지적). 실패는 이유·남은 수를 기록(새벽 재시도·상태 경고)
  sweepDels(limit) {
    const run = this.sweeping.catch(() => {}).then(() => this.sweep_(limit));
    this.sweeping = run;
    return this.track(run);
  }

  async sweep_(limit) {
    let n = 0, err = "";
    while (n < limit) {
      const rows = this.tx(() => (this.maint ? null : this.q("SELECT seq, key FROM dels ORDER BY seq LIMIT 100")));
      if (!rows || !rows.length) break;
      const keys = [...new Set(rows.map(r => r.key))];
      try {
        await this.bucket.delete(keys);
      } catch (e) {
        err = errText(e);
        this.log("R2 지우기 실패: " + err);
        break;
      }
      this.tx(() => {
        for (const r of rows) this.q("DELETE FROM dels WHERE seq = ?", r.seq);
        for (const k of keys) if (!this.q("SELECT seq FROM dels WHERE key = ? LIMIT 1", k).length) this.confirmDel(k);
      });
      n += rows.length;
    }
    this.tx(() => this.setState("sweep", JSON.stringify({ at: stamp(this.now()), err, swept: n, left: this.q("SELECT COUNT(*) AS n FROM dels")[0].n })));
    return { n, err };
  }

  confirmDel(key) {
    const p = this.q("SELECT id, size, st, kept FROM photos WHERE key = ?", key)[0];
    if (p && p.st === "gone") { this.q("DELETE FROM photos WHERE id = ?", p.id); if (p.kept) this.addSpace(-p.size); }
    const f = this.q("SELECT id, size, st, kept FROM files WHERE key = ?", key)[0];
    if (f && f.st === "del" && f.kept) { this.q("UPDATE files SET kept = 0 WHERE id = ?", f.id); this.addSpace(-f.size); }
  }

  // ── 새벽 정리(알람, 03:00 KST) ──────────────────────────

  // 알람 — 그날 정리가 아직이고 새벽 3시가 지났으면 정리, 아니면 지우기 대기열만. 대기열이 남았거나 지우기가 실패하면 retry(1시간 뒤 다시)
  async alarm() {
    if (this.blocked) return { retry: false };
    const now = this.now(), today = day(now), c = this.tx(() => this.stateJson("clean"));
    if (now >= Date.parse(today + "T03:00:00+09:00") && !(c && c.day === today)) await this.cleanup(false);
    else await this.sweepDels(2000);
    const sw = this.tx(() => this.stateJson("sweep"));
    return { retry: !!sw && (!!sw.err || sw.left > 0) };
  }

  // 정리는 한 번에 하나씩(겹치면 앞선 정리가 끝난 뒤 차례로)
  cleanup(force) {
    const run = this.cleaning.catch(() => {}).then(() => this.cleanup_(force === true));
    this.cleaning = run;
    return this.track(run);
  }

  // 1년 지난 끝난 글(취소·조치 필요 아님·끝남)과 그 사진 — 글·기록·사진마다 10%를 넘으면 멈춤(강제 정리는 그대로), 하루 150글.
  // 같은 날 다시 돌아도 하루 한 예산 — 그날 지운 누적과 그날 처음 잰 분모(base)로 판정하고, 점검 중 건너뛸 때도 누적을 지우지 않음(설계 7, 제미나이 지적).
  // 후보는 열림 색인(open = 0)으로 200개씩만 읽고 진행 위치(ccur)를 남겨 다음에 이어 감(감사 지적)
  async cleanup_(force) {
    const now = this.now(), today = day(now);
    const out = this.tx(() => {
      const prev = this.stateJson("clean"), same = prev && prev.day === today ? prev : null;
      const skip = why => { this.setState("clean", JSON.stringify({ ...(same || {}), at: stamp(now), day: today, skip: why })); return null; };
      if (this.maint) return skip("점검 중이라 정리하지 않았습니다");
      if (!this.room("clean", HO.CLEAN_COST)) return skip("오늘 서버 사용량이 한도에 가까워 정리를 미뤘습니다");
      const used = same ? Number(same.posts) || 0 : 0, usedR = same ? Number(same.records) || 0 : 0, usedP = same ? Number(same.photos) || 0 : 0;
      const o = { at: stamp(now), day: today, posts: used, records: usedR, photos: usedP, base: same && isObj(same.base) ? same.base : null, stopped: "", force };
      const left = HO.CLEAN_MAX - used, cutoff = now - HO.KEEP_DAYS * DAY_MS;
      if (left > 0) {
        if (!o.base) {
          const tot = this.q("SELECT COUNT(*) AS n, COALESCE(SUM(nrec), 0) AS r FROM posts")[0];
          o.base = { posts: tot.n, records: tot.r, photos: this.q("SELECT COUNT(*) AS n FROM photos WHERE st = 'used'")[0].n };
        }
        const start = this.stateJson("ccur");
        let cur = start && Number.isFinite(start.at) && typeof start.id === "string" ? start : null, scanned = 0;
        const del = [];
        while (del.length < left && scanned < HO.CLEAN_BATCH * 5) {
          const rows = cur
            ? this.q("SELECT * FROM posts WHERE open = 0 AND at_ms < ? AND (at_ms > ? OR (at_ms = ? AND id > ?)) ORDER BY at_ms, id LIMIT ?", cutoff, cur.at, cur.at, cur.id, HO.CLEAN_BATCH)
            : this.q("SELECT * FROM posts WHERE open = 0 AND at_ms < ? ORDER BY at_ms, id LIMIT ?", cutoff, HO.CLEAN_BATCH);
          for (const r of rows) {
            scanned++;
            cur = { at: r.at_ms, id: r.id };
            const p = postOf(r);
            if (!postOk(p)) continue;
            const s = shapeOf(p);
            if (s.bad) continue;
            if (p.st === "취소" || p.need !== "예" || recs(p, s).closed) del.push(p);
            if (del.length >= left) break;
          }
          // 끝까지 읽었으면 다음 정리는 처음부터
          if (rows.length < HO.CLEAN_BATCH && del.length < left) { cur = null; break; }
        }
        const b = o.base;
        const phDel = [];
        for (const p of del) phDel.push(...this.q("SELECT id, key, st FROM photos WHERE hid = ?", p.id));
        const recDel = del.reduce((t, p) => t + nrecOf(p), 0), phUsed = phDel.filter(r => r.st === "used").length;
        if (!force) {
          if (used + del.length > b.posts * 0.1) o.stopped = "글 " + (used + del.length) + "/" + b.posts;
          else if (usedR + recDel > b.records * 0.1) o.stopped = "기록 " + (usedR + recDel) + "/" + b.records;
          else if (usedP + phUsed > b.photos * 0.1) o.stopped = "사진 " + (usedP + phUsed) + "/" + b.photos;
        }
        if (o.stopped) o.stopped = "지울 것이 너무 많아 멈췄습니다(" + o.stopped + ") — 확인한 뒤 강제 정리를 실행하세요";
        else {
          for (const p of del) { this.q("DELETE FROM posts WHERE id = ?", p.id); this.q("DELETE FROM views WHERE hid = ?", p.id); }
          for (const r of phDel) { this.q("UPDATE photos SET st = 'gone' WHERE id = ?", r.id); this.enqueue(r.key); }
          o.posts = used + del.length;
          o.records = usedR + recDel;
          o.photos = usedP + phUsed;
          this.setState("ccur", cur ? JSON.stringify(cur) : "");
        }
      }
      // 만료 행 — 예약, 이틀 지난 시간당 양, 30일 지난 요청 번호, 하루 넘게 확정되지 않은 사진·파일 예약(지금 재시도 중인 예약은 남김 — 감사 지적),
      // 만료 하루 지난 시험 계정과 그 목록 색인
      this.q("DELETE FROM holds WHERE until_ms < ?", now - HOUR);
      this.q("DELETE FROM usage WHERE hour < ?", Math.floor(now / HOUR) - 48);
      this.q("DELETE FROM reqs WHERE at_ms < ?", now - HO.REQ_KEEP_DAYS * DAY_MS);
      for (const r of this.q("SELECT id, key, hid, sid FROM photos WHERE st = 'hold' AND at_ms < ?", now - DAY_MS)) {
        if (this.holdLive("act:" + r.hid + ":" + r.sid)) continue;
        this.q("UPDATE photos SET st = 'gone' WHERE id = ?", r.id);
        this.enqueue(r.key);
      }
      for (const r of this.q("SELECT id, key, put FROM files WHERE st = 'hold' AND at_ms < ?", now - DAY_MS)) {
        if (this.holdLive("put:" + r.put)) continue;
        this.q("UPDATE files SET st = 'del' WHERE id = ?", r.id);
        this.enqueue(r.key);
      }
      for (const r of this.q("SELECT id FROM staff WHERE exp_ms > 0 AND exp_ms < ?", now - DAY_MS)) {
        this.q("DELETE FROM views WHERE sid = ?", r.id);
        this.q("DELETE FROM staff WHERE id = ?", r.id);
      }
      // 공간 다시 셈(하루 한 번 — 어긋남을 바로잡음)
      const sp = this.q("SELECT COALESCE(SUM(size), 0) AS s FROM photos WHERE kept = 1")[0].s + this.q("SELECT COALESCE(SUM(size), 0) AS s FROM files WHERE kept = 1")[0].s;
      this.setState("space", String(sp));
      this.setState("clean", JSON.stringify(o));
      return o;
    });
    if (out) out.swept = (await this.sweepDels(2000)).n;
    return out;
  }

  // ── 관리 입구(로사 — 관리 열쇠) ─────────────────────────

  async keyOk(key) {
    if (typeof this.adminKey !== "string" || this.adminKey.length < 32 || typeof key !== "string" || !key) return false;
    const a = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(key)));
    const b = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(this.adminKey)));
    let x = 0;
    for (let i = 0; i < a.length; i++) x |= a[i] ^ b[i];
    return x === 0;
  }

  async admin(request) {
    try {
      return await this.admin_(request);
    } catch (e) {
      this.log("관리 명령 실패: " + errText(e));
      return this.json({ ok: false, error: "server" });
    }
  }

  // 관리 열쇠 실패는 접속 주소마다 10분 10번(다른 곳의 실패가 운영 PC를 막지 않음 — 감사 지적). 하루 행 한도는 관리 몫까지(점검·중지·상태는 늘 됨)
  async admin_(request) {
    if (this.blocked) return this.json({ ok: false, error: "schema", message: this.blocked });
    const ip = request.headers.get("x-share-ip") || "";
    const locked = () => this.json({ ok: false, error: "locked", message: "관리 열쇠가 여러 번 틀려 10분 동안 멈췄습니다" });
    if (failBlocked(this.adminFails, ip, this.now(), HO.ADMIN_FAIL_MAX)) return locked();
    const m = /^Bearer (.+)$/.exec(request.headers.get("authorization") || "");
    const ok = await this.keyOk(m ? m[1] : "");
    if (failBlocked(this.adminFails, ip, this.now(), HO.ADMIN_FAIL_MAX)) return locked();
    if (!ok) { failAdd(this.adminFails, ip, this.now(), HO.ADMIN_FAIL_MAX); return this.json({ ok: false, error: "admin" }); }
    const text = await request.text();
    let o = null;
    try { o = text.length <= 2000000 ? JSON.parse(text) : null; } catch { o = null; }
    if (!isObj(o) || typeof o.cmd !== "string") return this.json(bad("관리 명령 형식이 맞지 않습니다"));
    if (!["maint", "stop", "status"].includes(o.cmd) && !this.room("admin", HO.ADMIN_COST)) return this.json(busy(ROWS_MSG));
    const f = {
      import: () => this.aImport(o), add: () => this.aAdd(o), stop: () => this.aState(o, "중지"), start: () => this.aState(o, "사용"),
      team: () => this.aTeam(o), recode: () => this.aRecode(o), phrases: () => this.aPhrases(o), cats: () => this.aCats(o),
      files: () => this.aFiles(), file_del: () => this.aFileDel(o), maint: () => this.aMaint(o), status: () => this.aStatus(),
      export: () => this.aExport(), cleanup: () => this.aCleanup(o), sweep: () => this.aSweep()
    }[o.cmd];
    return this.json(f ? await f() : bad("모르는 관리 명령입니다"));
  }

  // 지우기 대기열을 지금 — R2 지우기가 실패하면 server(대기열에 남고 알람이 1시간 뒤 다시)
  async aSweep() {
    const r = await this.sweepDels(2000);
    return r.err ? { ok: false, error: "server", message: "R2 지우기가 실패했습니다 — 대기열에 남았고 다시 합니다", swept: r.n } : { ok: true, swept: r.n };
  }

  // 강제 정리는 불리언 true일 때만(문자열 "false"가 강제가 되지 않게 — 감사 지적)
  async aCleanup(o) {
    if (o.force !== undefined && typeof o.force !== "boolean") return bad("force는 true 또는 false로 적으세요");
    return { ok: true, clean: await this.cleanup(o.force === true) };
  }

  // 사용 중인 정식 팀원 수(시험 계정 뺌) — 전체 글 받는 사람 50명 상한과 맞춤
  activeCount() { return this.q("SELECT COUNT(*) AS n FROM staff WHERE st = '사용' AND exp_ms = 0")[0].n; }

  // 다음 사감 번호 — S9999를 넘으면 null(감사 지적)
  nextId() {
    const n = (Number(this.getState("next")) || 0) + 1;
    if (n > HO.SID_MAX) return null;
    this.setState("next", String(n));
    return "S" + (n < 10 ? "0" + n : String(n));
  }

  // 명단 가져오기(처음 한 번) — 코드는 정규화해 해시만 둠. 모든 줄(중지 포함)의 코드·ID·이름 겹침을 검사하고, 하나라도 틀리면 아무것도 쓰지 않음(원문 없이 줄 번호만).
  // 다음 번호는 옛 서버의 발급 최댓값(next)과 명단 ID 중 큰 값. 같은 명단을 다시 보내면 already(응답을 잃은 뒤 이어 하기 — 감사 지적)
  async aImport(o) {
    const rows = Array.isArray(o.rows) ? o.rows : null;
    if (!rows || rows.length > 500) return bad("명단 형식이 맞지 않습니다");
    if (o.next !== undefined && !(Number.isInteger(o.next) && o.next >= 0 && o.next <= HO.SID_MAX)) return bad("다음 번호 형식이 맞지 않습니다");
    const probs = [], ids = new Set(), names = new Set(), codes = new Set(), list = [];
    rows.forEach((r, i) => {
      const line = (Number.isInteger(r && r.line) ? r.line : i + 2) + "번째 줄: ";
      if (!isObj(r)) { probs.push(line + "형식이 맞지 않습니다"); return; }
      // 시트 칸 — 앞글자 막기 작은따옴표를 벗긴 뒤 앞뒤 빈칸 정리(지금 서버 staffTable_과 같음 — 제미나이 지적)
      const t = k => (typeof r[k] === "string" ? unguard(r[k]).trim() : "");
      const id = t("id"), name = t("name"), code = normCode(t("code")), st = t("st"), team = t("team"), made = t("made");
      if (!id && !name && !code && !st && !team && !made) return;
      if (!SID_RE.test(id) || ids.has(id)) probs.push(line + "사감 ID가 이상하거나 겹칩니다");
      if (!name || name.length > HO.NAME_MAX || names.has(name)) probs.push(line + "이름이 비었거나 40자를 넘거나 다른 줄과 겹칩니다");
      if (!CODE_RE.test(code) || codes.has(code)) probs.push(line + "코드가 이상하거나 겹칩니다");
      if (st !== "사용" && st !== "중지") probs.push(line + "상태는 '사용' 또는 '중지'만 됩니다");
      if (team && !HO.TEAMS.includes(team)) probs.push(line + "소속은 '사감'·'교사'·빈칸만 됩니다");
      ids.add(id); names.add(name); codes.add(code);
      list.push({ id, name, code, st, team, made: made.slice(0, 40) || stamp(this.now()) });
    });
    if (probs.length) return { ok: false, error: "bad", message: "명단에 고칠 줄이 있습니다 — 시트를 고친 뒤 다시 하세요", problems: probs };
    if (!list.length) return bad("명단이 비었습니다");
    if (list.length > HO.STAFF_MAX) return bad("명단은 200명까지입니다");
    if (list.filter(x => x.st === "사용").length > HO.ACTIVE_MAX) return bad(ACTIVE_MSG);
    for (const x of list) x.hash = await this.hash(x.code);
    return this.tx(() => {
      const have = this.q("SELECT id, name, team, st, hash, exp_ms FROM staff");
      const next = Math.max(Number.isInteger(o.next) ? o.next : 0, ...list.map(x => Number(x.id.slice(1))));
      const on = list.filter(x => x.st === "사용").length;
      if (have.length) {
        if (have.some(h => h.exp_ms > 0)) return bad("시험 계정이 남아 있습니다 — 정리한 뒤 다시 하세요");
        const same = have.length === list.length && list.every(x => have.some(h => h.id === x.id && h.name === x.name && h.team === x.team && h.st === x.st && h.hash === x.hash));
        return same ? { ok: true, already: true, count: list.length, on, next: Number(this.getState("next")) || 0 } : bad("이미 다른 명단이 있습니다 — 가져오기는 처음 한 번만 합니다");
      }
      for (const x of list) this.q("INSERT INTO staff (id, name, team, st, hash, made, exp_ms) VALUES (?, ?, ?, ?, ?, ?, 0)", x.id, x.name, x.team, x.st, x.hash, x.made);
      this.setState("next", String(next));
      return { ok: true, count: list.length, on, next };
    });
  }

  // 새 코드 — 서버가 만들어 이 응답에만 한 번(관리 스크립트가 사용자 파일 하나에만 씀)
  async freshCode() {
    for (let t = 0; t < 5; t++) {
      const code = newCode(), hash = await this.hash(code);
      if (!this.q("SELECT id FROM staff WHERE hash = ?", hash).length) return { code, hash };
    }
    throw new Error("코드를 만들지 못했습니다");
  }

  // 팀원 추가 — test(분, 1~120)를 주면 시험 계정(그 시간 뒤 만료, 정식 팀원과 서로 보내지 않음 — 감사 지적).
  // 정식 팀원은 살아 있는 전체 글의 목록 색인을 새 사람 줄만 채움(미조치 1000·최근 14일 400까지 — 감사 지적)
  async aAdd(o) {
    const name = typeof o.name === "string" ? o.name.trim() : "", team = typeof o.team === "string" ? o.team.trim() : "";
    if (!name || name.length > HO.NAME_MAX) return bad("이름은 1~40자입니다");
    if (team && !HO.TEAMS.includes(team)) return bad("소속은 '사감'·'교사'·빈칸만 됩니다");
    if (o.test !== undefined && !(Number.isInteger(o.test) && o.test >= 1 && o.test <= HO.TEST_MS / 60000)) return bad("시험 계정 시간은 1~120분입니다");
    const k = await this.freshCode();
    return this.tx(() => {
      if (this.q("SELECT COUNT(*) AS n FROM staff")[0].n >= HO.STAFF_MAX) return bad("명단은 200명까지입니다");
      if (!o.test && this.activeCount() >= HO.ACTIVE_MAX) return bad(ACTIVE_MSG);
      if (this.q("SELECT id FROM staff WHERE name = ?", name).length) return bad("이름이 다른 팀원과 겹칩니다 — 구분되게 적으세요");
      if (this.q("SELECT id FROM staff WHERE hash = ?", k.hash).length) return bad("코드가 겹쳤습니다 — 다시 하세요");
      const id = this.nextId();
      if (!id) return bad("사감 번호(S9999)를 다 썼습니다");
      const now = this.now(), exp = o.test ? now + o.test * 60000 : 0;
      this.q("INSERT INTO staff (id, name, team, st, hash, made, exp_ms) VALUES (?, ?, ?, '사용', ?, ?, ?)", id, name, team, k.hash, stamp(now), exp);
      if (!exp) {
        const rows = this.q("SELECT * FROM posts WHERE open = 1 ORDER BY at_ms DESC LIMIT ?", HO.ADD_OPEN)
          .concat(this.q("SELECT * FROM posts WHERE open = 0 AND at_ms >= ? ORDER BY at_ms DESC LIMIT ?", now - HO.LIST_DAYS * DAY_MS, HO.LIST_TOTAL));
        for (const r of rows) {
          if (r.scope !== "전체" || r.st !== "정상") continue;
          if (shapeOf(postOf(r)).bad) continue;
          this.q("INSERT OR IGNORE INTO views (sid, hid, k, at_ms) VALUES (?, ?, ?, ?)", id, r.id, r.open ? 1 : 0, r.at_ms);
        }
      }
      const out = { ok: true, id, name, code: fmtCode(k.code) };
      if (exp) out.until = stamp(exp);
      return out;
    });
  }

  aState(o, st) {
    return this.tx(() => {
      const r = typeof o.id === "string" ? this.q("SELECT id, st, exp_ms FROM staff WHERE id = ?", o.id)[0] : null;
      if (!r) return bad("없는 팀원입니다");
      if (st === "사용" && r.st !== "사용" && !r.exp_ms && this.activeCount() >= HO.ACTIVE_MAX) return bad(ACTIVE_MSG);
      this.q("UPDATE staff SET st = ? WHERE id = ?", st, r.id);
      return { ok: true, id: r.id, st };
    });
  }

  aTeam(o) {
    const team = typeof o.team === "string" ? o.team.trim() : "";
    if (team && !HO.TEAMS.includes(team)) return bad("소속은 '사감'·'교사'·빈칸만 됩니다");
    return this.tx(() => {
      const r = typeof o.id === "string" ? this.q("SELECT id FROM staff WHERE id = ?", o.id)[0] : null;
      if (!r) return bad("없는 팀원입니다");
      this.q("UPDATE staff SET team = ? WHERE id = ?", team, r.id);
      return { ok: true, id: r.id, team };
    });
  }

  async aRecode(o) {
    const k = await this.freshCode();
    return this.tx(() => {
      const r = typeof o.id === "string" ? this.q("SELECT id, name FROM staff WHERE id = ?", o.id)[0] : null;
      if (!r) return bad("없는 팀원입니다");
      if (this.q("SELECT id FROM staff WHERE hash = ?", k.hash).length) return bad("코드가 겹쳤습니다 — 다시 하세요");
      this.q("UPDATE staff SET hash = ? WHERE id = ?", k.hash, r.id);
      return { ok: true, id: r.id, name: r.name, code: fmtCode(k.code) };
    });
  }

  aPhrases(o) {
    const list = cleanPhrases(o.rows);
    return this.tx(() => {
      this.q("DELETE FROM phrases");
      list.forEach((p, n) => this.q("INSERT INTO phrases (n, cat, text) VALUES (?, ?, ?)", n, p.cat, p.text));
      return { ok: true, count: list.length };
    });
  }

  aCats(o) {
    const list = cleanCats(o.list);
    return this.tx(() => {
      this.q("DELETE FROM cats");
      list.forEach((c, n) => this.q("INSERT INTO cats (n, name) VALUES (?, ?)", n, c));
      return { ok: true, count: list.length };
    });
  }

  aFiles() {
    return this.tx(() => ({ ok: true, files: this.q("SELECT id, name, cat, size, sid, by_name, at, etag, st FROM files ORDER BY at_ms DESC") }));
  }

  // 파일 지우기 — 파일 ID + etag(그사이 바뀌었으면 멈춤), 점검 중이면 거절(감사 지적), 장부에 삭제 상태를 남기고 대기열로
  async aFileDel(o) {
    const r = this.tx(() => {
      if (this.maint) return maint();
      const f = typeof o.id === "string" ? this.q("SELECT * FROM files WHERE id = ?", o.id)[0] : null;
      if (!f) return bad("없는 파일입니다");
      if (f.st === "del") return { ok: true, already: true };
      if (f.st !== "pub") return bad("아직 올리는 중인 파일입니다 — 잠시 뒤 다시 하세요");
      if (o.etag !== f.etag) return bad("파일이 바뀌었습니다 — 목록을 다시 보세요");
      this.q("UPDATE files SET st = 'del' WHERE id = ?", f.id);
      this.fcat(f.cat);
      this.enqueue(f.key);
      return { ok: true };
    });
    if (r.ok) r.swept = (await this.sweepDels(100)).n;
    return r;
  }

  // 점검 — 켜면 진행 중이던 정리·지우기 묶음이 끝난 것을 확인한 뒤에 답함. 기다리는 사이 다른 점검 명령이 들어왔으면 changed(지금 상태와 함께 — 감사 지적)
  async aMaint(o) {
    if (typeof o.on !== "boolean") return bad("점검 켜기·끄기는 on: true 또는 false로 적으세요");
    const on = o.on, g = ++this.mgen;
    this.tx(() => { this.setState("maint", on ? "1" : "0"); this.maint = on; });
    if (on) await Promise.all([...this.work]);
    if (g !== this.mgen) return { ok: false, error: "changed", message: "그사이 다른 점검 명령이 들어왔습니다 — 상태를 다시 보세요", maint: this.maint };
    return { ok: true, maint: this.maint };
  }

  // 상태 — 운영자 확인용 경고(warn)를 함께: 점검·지우기 실패·오래 남은 대기열·정리 멈춤·저장 크기·행 수·R2 횟수(감사 지적)
  aStatus() {
    return this.tx(() => {
      const n = sql => this.q(sql)[0].n, now = this.now();
      const clean = this.stateJson("clean"), sweep = this.stateJson("sweep"), r2 = this.stateJson("r2");
      const db = this.dbSize(), dels = n("SELECT COUNT(*) AS n FROM dels"), old = this.q("SELECT MIN(at_ms) AS m FROM dels")[0].m;
      const warn = [];
      if (this.maint) warn.push("점검 중입니다");
      if (sweep && sweep.err) warn.push("R2 지우기 실패: " + sweep.err);
      if (dels && old !== null && old < now - DAY_MS) warn.push("하루 넘은 지우기 대기 " + dels + "건");
      if (clean && clean.stopped) warn.push(clean.stopped);
      if (clean && clean.skip) warn.push("정리: " + clean.skip);
      if (db >= HO.DB_MAX * 0.8) warn.push("저장 크기 " + db + "바이트(한도 " + HO.DB_MAX + ")");
      if (this.use.read >= HO.ROWS.user[0] * 0.8 || this.use.written >= HO.ROWS.user[1] * 0.8) warn.push("오늘 행 수가 한도의 80%를 넘었습니다");
      if (r2 && r2.m === utcMonth(now) && (r2.a >= HO.R2_A_MONTH * 0.8 || r2.b >= HO.R2_B_MONTH * 0.8)) warn.push("이번 달 R2 작업이 한도의 80%를 넘었습니다");
      return {
        ok: true, maint: this.maint, now: stamp(now), schema: HO.SCHEMA,
        staff: this.q("SELECT id, name, team, st, made, exp_ms FROM staff").sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)))
          .map(s => ({ id: s.id, name: s.name, team: s.team, st: s.st, made: s.made, test: s.exp_ms > 0, expired: s.exp_ms > 0 && s.exp_ms <= now })),
        posts: n("SELECT COUNT(*) AS n FROM posts"), live: n("SELECT COUNT(*) AS n FROM posts WHERE st = '정상'"),
        // 정식 팀원의 살아 있는 글(시험 계정 글 제외) — 점검 스크립트가 사용 중인 서버에서 돌지 않게(감사 지적 22)
        liveReal: n("SELECT COUNT(*) AS n FROM posts WHERE st = '정상' AND sid IN (SELECT id FROM staff WHERE exp_ms = 0)"), open: n("SELECT COUNT(*) AS n FROM posts WHERE open = 1"),
        photos: n("SELECT COUNT(*) AS n FROM photos"), files: n("SELECT COUNT(*) AS n FROM files WHERE st = 'pub'"), dels,
        space: this.space(), db, next: Number(this.getState("next")) || 0, use: { d: this.use.d, read: this.use.read, written: this.use.written },
        r2: r2 && r2.m === utcMonth(now) ? r2 : { m: utcMonth(now), a: 0, b: 0 }, clean, sweep, warn
      };
    });
  }

  // 글 내보내기 — JSON만(수식으로 해석될 길이 없음)
  aExport() {
    return this.tx(() => ({
      ok: true, at: stamp(this.now()),
      posts: this.q("SELECT * FROM posts ORDER BY at_ms").map(r => {
        const p = postOf(r);
        return { id: p.id, at: p.at, date: p.date, time: p.time, place: p.place, sid: p.sid, name: p.name, body: p.body, st: p.st, stAt: p.stAt,
          scope: p.scope, to: p.to, urgent: p.urgent === "예", need: p.need === "예", adds: p.adds, acks: p.acks, dones: p.dones, close: p.close };
      }),
      staff: this.q("SELECT id, name, team, st, made FROM staff"),
      files: this.q("SELECT id, name, cat, size, sid, by_name, at, st FROM files")
    }));
  }
}
