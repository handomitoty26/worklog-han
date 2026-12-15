// 업무 공유 모듈(handover.js) 시험 — 순수 함수·글 쓰기·보낼 목록·동기화·못 보낸 글·공용 파일·화면·두 사감 끝까지(가짜 서버)
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { boot, NOW, DAY, stamp } from "./gas-fake.mjs";
import { boot as cfBoot } from "./cf-fake.mjs";
import { front } from "../cf-server/src/front.mjs";

const require = createRequire(import.meta.url);
// 이번 판 업무 공유 스크립트 — 서비스 워커 RELEASE.script의 파일(새 파일 이름으로 바꾸면 동작 시험·코드 검사도 그 파일로)
const HO_FILE = new URL(/script:\s*\['([^']+)'/.exec(readFileSync(new URL("../service-worker.js", import.meta.url), "utf8"))[1], "https://h.test/").pathname.split("/").pop();
const H = require("../" + HO_FILE);
const { pure: P, LIM, K } = H;

const URL1 = "https://worklog-share.test-one.workers.dev";
const URL2 = "https://worklog-share.test-two.workers.dev";
// 다른 연결 번호(설정을 바꿀 때마다 새로 만드는 무작위 20자 — 설계 표 24)
const OTHER_CF = "OTHERCONNECTION00000";
const svOf = u => createHash("sha256").update(u).digest("hex").slice(0, 16);
const SV1 = svOf(URL1), SV2 = svOf(URL2);
const READ_FAIL = "못 보낸 글을 읽지 못했습니다 — 급한 일은 말로 전달하세요";
const REJECTED = "보내지 못한 글이 있습니다 — 업무 공유에서 확인하세요";
const WD_FAIL = "삭제 예약 실패 — 다시 시도하거나 말로 전달하세요";
const ACK_FAIL = "확인 저장 실패 — 다시 시도하거나 말로 전달하세요";
const WAIT_ME = "연결을 확인하는 중입니다 — 잠시 뒤 다시 누르세요";
const NO_LOCKS = "이 브라우저에서는 글을 쓸 수 없습니다 — 크롬을 최신으로 업데이트해 주세요";
const FILE_BUSY = "다른 파일을 주고받는 중입니다 — 끝난 뒤 다시 누르세요";
const COMPOSE_BUSY = "다른 창에서 글을 쓰고 있습니다 — 그 창에서 이어 쓰거나 그 창을 닫은 뒤 다시 누르세요";
const UP_OPEN = "파일 올리기를 하는 중입니다 — 올리기를 끝내거나 취소한 뒤 받으세요";
const SAVE_FAIL = "글을 저장하지 못했습니다(저장 공간) — 쓰던 글은 그대로 둡니다";
const OTHER_BIND = "다른 서버나 다른 사감용 글이라 보내지 않았습니다";
const ID20 = /^[A-Za-z0-9]{20}$/;
const J = x => JSON.parse(JSON.stringify(x));
const raw = code => code.replace(/-/g, "");
const sha = b => createHash("sha256").update(b).digest("hex");
// 판 5 번역층(DORM-SHARE-CF) — 새 앱의 요청(머리 + 바이트)을 옛 서버 가짜(gas-fake, 판 4 — 새 서버가 규칙을 그대로 옮김)에 base64로 넘기고, 응답을 판 5 모양으로
// (받기 성공은 바이트 + X-Share-Meta). 앱 동작 시험은 이 층 위에서 그대로, 새 서버와 끝까지 주고받기는 이 파일 끝 "새 서버와 끝까지" 시험(cfFetch)
const metaOf = o => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
function binResp(status, bytes, meta, metaRaw) {
  const h = { "content-type": "application/octet-stream", "x-share-meta": metaRaw ?? metaOf(meta) };
  const b = new Uint8Array(bytes);
  return { status, headers: { get: k => h[String(k).toLowerCase()] ?? null }, arrayBuffer: () => Promise.resolve(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) };
}
function v5call(srv, req, rest) {
  const head = req.proto === 5 ? { ...req, proto: 4 } : req;
  let tail = "";
  if (rest) {
    const sizes = req.op === "act" && Array.isArray(req.data?.photos) ? req.data.photos.map(p => p?.size) : [rest.length];
    let parts = [rest];
    if (sizes.every(Number.isInteger) && sizes.reduce((a, b) => a + b, 0) === rest.length) { parts = []; let o = 0; for (const n of sizes) { parts.push(rest.subarray(o, o + n)); o += n; } }
    tail = "\n" + parts.map(p => Buffer.from(p).toString("base64")).join(".");
  }
  const text = srv.callRaw(JSON.stringify(head) + tail);
  let o; try { o = JSON.parse(text); } catch { return { status: 200, text }; }
  if (o && o.proto === 4) o.proto = 5;
  if (o && o.ok === true && (req.op === "photo_get" || req.op === "file_get") && typeof o.b64 === "string") {
    const bytes = Buffer.from(o.b64, "base64"), { b64, ...meta } = o;
    return { status: 200, bin: bytes, meta: { ...meta, sha256: sha(bytes) } };
  }
  return { status: 200, text: JSON.stringify(o) };
}
// 새 서버에 앱 요청 그대로 — 브라우저처럼 출처·길이 머리글을 붙여 앞문(front) → Durable Object 본체(BoardCore.handle)
const CF_ORIGIN = "https://app.example";
function cfFetch(srv, url, o) {
  const body = typeof o.body === "string" ? Buffer.from(o.body, "utf8") : o.body;
  const req = new Request(url, { method: "POST", body, headers: { origin: CF_ORIGIN, "content-type": o.headers["Content-Type"], "content-length": String(body.length), "cf-connecting-ip": "203.0.113.7" } });
  return front(req, { ALLOWED_ORIGIN: CF_ORIGIN }, () => ({ fetch: (u, init) => srv.core.handle(new Request(u, { ...init, duplex: "half" })) }));
}
const hoRows = s => s.sheet("인계").rowsOf(10);
const ackRows = s => s.sheet("확인").rowsOf(6);
// 영숫자 20자 번호(앞은 알아보기 쉬운 표시)
const id20 = tag => (tag + "0".repeat(20)).slice(0, 20);
const file = (name, bytes) => ({ name, size: bytes.length, bytes: new Uint8Array(bytes) });
let idSeq = 0;
const nextId = () => "N" + String(++idSeq).padStart(19, "0");

// 보낼 목록 항목을 손으로 만듦(sv를 주면 새 판 항목). 글은 판 3 모양(범위·받는 사람·긴급·조치 필요), o.v2면 옛 판(v2) 모양
function ox(op, id, o = {}) {
  const kind = o.kind || "ack";
  const x = { op, id, cf: o.cf || OTHER_CF, me: o.me === undefined ? null : o.me, at: o.at ?? NOW, tries: o.tries ?? 0 };
  if (o.sv !== undefined) x.sv = o.sv;
  if (op === "post") Object.assign(x, { oid: "p:" + id, data: { id, date: o.date || "2026-11-25", time: "13:30", place: o.place || "", body: o.body || "본문 " + id,
    ...(o.v2 ? {} : { scope: o.scope || "전체", to: o.to || ["S02"], urgent: !!o.urgent, need: !!o.need }) } });
  else if (op === "ack") Object.assign(x, { oid: `a:${id}:${kind}`, data: { id, kind, memo: "" } });
  else Object.assign(x, { oid: "w:" + id, data: { id } });
  return x;
}

function memStore(init = {}) {
  const m = new Map(Object.entries(init));
  const st = {
    m, failGet: false, failSet: null,
    blocked: k => st.failSet === true || (st.failSet instanceof Set && st.failSet.has(k)),
    get(k) { if (st.failGet) throw new Error("읽기 실패"); return m.has(k) ? m.get(k) : null; },
    set(k, v) {
      if (st.blocked(k)) throw new Error("저장 공간 부족");
      // quota — 열쇠·값 글자 수 합의 한도(넘으면 쓰기 실패, 실제 브라우저의 저장 공간 가득 참 흉내)
      if (st.quota && [...m].reduce((n, [a, b]) => n + (a === k ? 0 : a.length + b.length), 0) + k.length + String(v).length > st.quota) throw new Error("저장 공간 부족");
      m.set(k, String(v));
    },
    remove(k) { if (st.blocked(k)) throw new Error("지우기 실패"); m.delete(k); },
    json: k => (m.has(k) ? JSON.parse(m.get(k)) : null)
  };
  return st;
}

function fakeTimers(clock) {
  let seq = 0;
  const q = new Map();
  return {
    setTimeout: (f, ms) => { const id = ++seq; q.set(id, { f, at: clock.now + ms, every: 0 }); return id; },
    clearTimeout: id => { q.delete(id); },
    setInterval: (f, ms) => { const id = ++seq; q.set(id, { f, at: clock.now + ms, every: ms }); return id; },
    clearInterval: id => { q.delete(id); },
    // 시계를 옮기며 때가 된 타이머를 순서대로 부름
    advance(ms) {
      const end = clock.now + ms;
      for (;;) {
        let id = null, t = null;
        for (const [k, v] of q) if (v.at <= end && (!t || v.at < t.at)) { id = k; t = v; }
        if (!t) break;
        clock.now = t.at;
        if (t.every) t.at += t.every; else q.delete(id);
        t.f();
      }
      clock.now = end;
    },
    // 기기가 잠든 것처럼 시계만 옮김(타이머도 같이 밀림)
    jump(ms) { clock.now += ms; for (const v of q.values()) v.at += ms; },
    get size() { return q.size; }
  };
}

function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }
async function flush(n = 5) { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); }

// 탭 사이 잠금(navigator.locks) 흉내 — 이름마다 따로 줄을 세움, mode로 고장 난 잠금도 만듦, hold로 한 이름을 잡아 둠
// request(이름, [옵션], 함수) — ifAvailable이면 잡혀 있거나 기다리는 것이 있을 때 바로 함수(null)
function mutex(mode = "") {
  const tails = new Map(), active = new Map(), queued = new Map();
  const inc = name => queued.set(name, (queued.get(name) || 0) + 1), dec = name => queued.set(name, queued.get(name) - 1);
  const m = {
    names: [], max: {},
    held: name => (active.get(name) || 0) > 0,
    busy: name => (queued.get(name) || 0) > 0,
    hold(name) {
      const d = deferred();
      inc(name);
      const run = (tails.get(name) || Promise.resolve()).then(() => d.promise).finally(() => dec(name));
      tails.set(name, run);
      return d.resolve;
    },
    request(name, a, b) {
      const fn = typeof a === "function" ? a : b, o = typeof a === "function" ? {} : a || {};
      m.names.push(name);
      if (mode === "throw") throw new Error("잠금 고장");
      if (mode === "reject") return Promise.reject(new Error("잠금 거부"));
      if (mode === "after") return Promise.resolve(fn({ name })).then(() => { throw new Error("늦은 오류"); });
      if (o.ifAvailable && m.busy(name)) return Promise.resolve().then(() => fn(null));
      inc(name);
      const run = (tails.get(name) || Promise.resolve()).then(async () => {
        active.set(name, (active.get(name) || 0) + 1);
        m.max[name] = Math.max(m.max[name] || 0, active.get(name));
        try { return await fn({ name }); } finally { active.set(name, active.get(name) - 1); dec(name); }
      });
      tails.set(name, run.catch(() => {}));
      return run;
    }
  };
  return m;
}

// 탭 사이 방송(BroadcastChannel) 흉내 — 같은 bus·같은 이름의 다른 채널에만 다음 차례에 전달(보낸 채널은 받지 않음), 닫은 채널은 받지 않음
function bcBus() {
  const chans = new Set();
  const bus = {
    chans, sent: [],
    make(name) {
      const c = {
        name, onmessage: null, closed: false,
        postMessage(m) {
          if (c.closed) throw new Error("닫힌 채널");
          const data = JSON.parse(JSON.stringify(m));
          bus.sent.push(data);
          for (const o of [...chans]) if (o !== c && o.name === name) setImmediate(() => { if (!o.closed && o.onmessage) o.onmessage({ data }); });
        },
        close() { c.closed = true; chans.delete(c); }
      };
      chans.add(c);
      return c;
    }
  };
  return bus;
}

// 가짜 서버(gas-fake)에 붙은 앱 하나(탭 하나) — opt.bus를 같이 주면 탭 사이 방송을 나눔, opt.bc가 null이면 방송 없는 브라우저
function makeClient(s, opt = {}) {
  const clock = s.clock;
  const store = opt.store || memStore();
  const timers = fakeTimers(clock);
  const net = { down: false, hang: false, gate: null, drop: 0, raw: null, onFetch: null, calls: [] };
  const servers = opt.servers || { [URL1]: s };
  const log = { notify: [], alert: [], confirm: [], urls: [], dropped: [] };
  const answers = [];
  const saved = [];
  const doc = opt.doc || null;
  // 다른 창이 저장소를 바꿨을 때 오는 알림(storage 이벤트) 흉내
  const listeners = new Set();
  const env = {
    test: true, store, now: () => clock.now, mono: () => clock.now - (clock.shift || 0),
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, setInterval: timers.setInterval, clearInterval: timers.clearInterval,
    AbortController, doc, locks: "locks" in opt ? opt.locks : mutex(),
    listen: f => { listeners.add(f); return () => { listeners.delete(f); }; },
    bc: "bc" in opt ? opt.bc : (opt.bus || bcBus()).make,
    confirm: m => { log.confirm.push(m); return answers.length ? answers.shift() : true; },
    alert: m => { log.alert.push(m); },
    prompt: () => null,
    notify: m => { log.notify.push(m); },
    showOv: id => { const e = doc && doc.getElementById(id); if (e) e.classList.add("show"); },
    closeOv: id => { const e = doc && doc.getElementById(id); if (e) e.classList.remove("show"); },
    randomId: opt.randomId || nextId,
    sha256: x => Promise.resolve(createHash("sha256").update(typeof x === "string" ? Buffer.from(x, "utf8") : Buffer.from(x)).digest("hex")),
    readFile: f => (f.read ? f.read() : Promise.resolve(f.bytes)),
    save: (bytes, name) => { if (net.saveFail) return false; saved.push({ name, bytes: Buffer.from(bytes) }); return true; },
    // 조치 사진 — 고른 파일의 shrink(줄인 결과를 돌려주는 함수, 없으면 bytes 그대로), 임시 주소는 번호로 흉내 내고 만들고 지운 것을 적음
    shrinkPhoto: f => (f.shrink ? f.shrink() : Promise.resolve(f.bytes)),
    photoUrl: b => { const u = "blob:photo-" + (log.urls.length + 1) + "-" + b.length; log.urls.push(u); return u; },
    dropUrl: u => { log.dropped.push(u); },
    fetch(url, o) {
      const bin = o.body instanceof Uint8Array;
      const nl = bin ? o.body.indexOf(10) : o.body.indexOf("\n");
      const req = JSON.parse(bin ? Buffer.from(o.body.subarray(0, nl)).toString("utf8") : nl < 0 ? o.body : o.body.slice(0, nl));
      const call = { url, op: req.op, req, rest: bin ? o.body.subarray(nl + 1) : nl < 0 ? null : o.body.slice(nl + 1), o };
      net.calls.push(call);
      if (net.onFetch) net.onFetch(call);
      const srv = servers[url];
      if (net.down || !srv) return Promise.reject(new TypeError("Failed to fetch"));
      const hold = net.hang ? new Promise(() => {}) : net.gate ? net.gate.promise : Promise.resolve();
      const drop = net.drop > 0 ? (net.drop--, true) : false;
      const fixed = net.raw ? net.raw(req) : null;
      return new Promise((resolve, reject) => {
        const sig = o.signal;
        if (sig) sig.addEventListener("abort", () => reject(new Error("AbortError")), { once: true });
        // 앱이 포기해도 서버는 늦게라도 요청을 처리함
        // 고정 응답(net.raw)은 { status, text } 또는 받기 성공 바이트 { status, bin, meta | metaRaw }
        hold.then(async () => {
          let res = fixed;
          // 새 서버(cf-fake의 BoardCore) — 앞문(front)을 거친 진짜 응답(Response) 그대로
          if (!res && srv.core) {
            srv.clock.now = clock.now;
            let r;
            try { r = await cfFetch(srv, url, o); } catch (e) { return reject(e); }
            if (drop) return reject(new TypeError("Failed to fetch"));
            return resolve(r);
          }
          if (!res) { srv.clock.now = clock.now; res = v5call(srv, req, bin ? call.rest : null); }
          if (drop) return reject(new TypeError("Failed to fetch"));
          resolve(res.bin ? binResp(res.status ?? 200, res.bin, res.meta, res.metaRaw) : { status: res.status, text: () => Promise.resolve(res.text) });
        });
      });
    }
  };
  const ho = H.create(env);
  const t = ho._t;
  return {
    ho, t, S: t.S, store, net, log, answers, timers, env, flush, listeners, saved,
    // newValue를 주면 저장소 알림에 바뀐 값을 함께 실음(브라우저 storage 이벤트처럼)
    fire(key, newValue) { [...listeners].forEach(f => f(newValue === undefined ? { key } : { key, newValue })); },
    async tick(ms) { timers.advance(ms); await flush(); },
    async jump(ms) { timers.jump(ms); await flush(); },
    // 기기 시계만 고침(앞·뒤로) — 역행하지 않는 시계와 타이머의 남은 시간은 그대로
    async wall(ms) { clock.shift = (clock.shift || 0) + ms; timers.jump(ms); await flush(); },
    async connect(code, o = {}) {
      assert.equal(t.saveCfg({ url: o.url || URL1, code, place: o.place || "" }), "저장했습니다");
      assert.equal(t.setEnabled(true), "켰습니다");
      ho.start();
      await flush();
    },
    // 글 쓰기 칸으로 한 건 올림 — 글 번호를 돌려줌. 받는 사람은 기본 "전체"(o.scope·o.pick으로 바꿈, o.scope가 null이면 안 고름), o.urgent·o.need
    async post(body, o = {}) {
      assert.equal(await t.openCompose(), "");
      const id = t.S.draft.id;
      t.editDraft(o.place === undefined ? { body } : { body, place: o.place });
      if (o.scope !== null) t.editDraft({ scope: o.scope || "전체" });
      for (const p of o.pick || []) t.editDraft({ toggle: p });
      if (o.urgent) t.editDraft({ urgent: true });
      if (o.need) t.editDraft({ need: true });
      assert.equal(await t.submitPost(), o.expect ?? "");
      await flush();
      return id;
    },
    ops: () => net.calls.map(x => x.op)
  };
}

// 코드가 알림·저장소(설정 밖)·주소에 새지 않음
function noLeak(c, code) {
  const r = raw(code);
  for (const m of [...c.log.notify, ...c.log.alert, ...c.log.confirm]) assert.ok(!m.includes(r), "알림에 코드: " + m);
  for (const [k, v] of c.store.m) if (k !== K.cfg) assert.ok(!v.includes(r), "저장소에 코드: " + k);
  for (const x of c.net.calls) assert.ok(!x.url.includes(r), "주소에 코드");
}

// 화면 흉내 — 만들기·붙이기·글자·속성·이벤트만(브라우저 없이 그리기 경로를 돌림)
function fakeDoc() {
  class N {
    constructor(tag, text) {
      this.tagName = tag; this.kids = []; this.parentNode = null; this.attrs = {}; this.on = {};
      this.style = { cssText: "", display: "" }; this.className = ""; this.value = ""; this.checked = false; this.disabled = false; this.scrollTop = 0; this._t = text ?? "";
      const n = this;
      this.classList = {
        contains: c => n.className.split(" ").includes(c),
        add: c => { if (!n.classList.contains(c)) n.className = (n.className + " " + c).trim(); },
        remove: c => { n.className = n.className.split(" ").filter(x => x !== c).join(" "); }
      };
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.kids.push(c); return c; }
    insertBefore(c, ref) { if (c.parentNode) c.parentNode.removeChild(c); const i = this.kids.indexOf(ref); c.parentNode = this; this.kids.splice(i < 0 ? this.kids.length : i, 0, c); return c; }
    removeChild(c) { const i = this.kids.indexOf(c); if (i >= 0) this.kids.splice(i, 1); c.parentNode = null; return c; }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
    get textContent() { return this.tagName === "#text" ? this._t : this.kids.map(k => k.textContent).join(""); }
    set textContent(v) {
      if (this.tagName === "#text") { this._t = String(v); return; }
      for (const k of this.kids) k.parentNode = null;
      this.kids = [];
      if (String(v)) this.appendChild(new N("#text", String(v)));
    }
    addEventListener(ty, f) { (this.on[ty] ||= []).push(f); }
    removeEventListener(ty, f) { this.on[ty] = (this.on[ty] || []).filter(x => x !== f); }
    fire(ty) { for (const f of [...(this.on[ty] || [])]) f({ target: this }); }
    click() { this.fire("click"); }
    *walk() { yield this; for (const k of this.kids) yield* k.walk(); }
  }
  const head = new N("head"), body = new N("body");
  const doc = {
    head, body, visibilityState: "visible",
    createElement: tg => new N(tg),
    createTextNode: tx => new N("#text", tx),
    getElementById(id) { for (const r of [head, body]) for (const n of r.walk()) if (n.attrs.id === id) return n; return null; },
    querySelector(sel) { const c = sel.replace(/^\./, ""); for (const n of body.walk()) if (n.classList.contains(c)) return n; return null; },
    addEventListener() {}, removeEventListener() {},
    text: id => { const e = doc.getElementById(id); return e ? e.textContent : null; },
    buttons: (root, label) => [...root.walk()].filter(n => n.tagName === "button" && n.textContent === label),
    byClass: (root, c) => [...root.walk()].filter(n => n.classList.contains(c)),
    allText: () => [...head.walk(), ...body.walk()].filter(n => n.tagName === "#text").map(n => n._t).join("\n")
  };
  return doc;
}

test("순수 함수 — 자르기·코드·주소·설정·날짜·모양 검사", () => {
  assert.equal(P.cut("가나다", 2), "가나");
  assert.equal(P.cut("a\u{1F600}", 2), "a");
  assert.equal(P.cut(5, 3), "");
  assert.equal(P.cut("abc", 5), "abc");
  assert.equal(P.normCode(" abcd-efgh 2345 "), "ABCDEFGH2345");
  assert.equal(P.normCode(null), "");
  // 새 서버 주소(DORM-SHARE-CF) — Worker 이름 worklog-share까지 정확히, https·끝 빗금 없음·경로·물음표 없음(규칙 qq)
  for (const u of [URL1, URL2, "https://worklog-share.a.workers.dev", "https://worklog-share.ab-9.workers.dev"]) assert.ok(P.validUrl(u), u);
  const OLD = "https://script.google.com/macros/s/AKfycbTEST1234567890/exec";
  for (const u of ["http://worklog-share.test-one.workers.dev", URL1 + "/", URL1 + "?x=1", URL1 + "/x", URL1 + ".evil.example", "https://worklog-share2.test-one.workers.dev",
    "https://other.test-one.workers.dev", "https://worklog-share.-x.workers.dev", "https://worklog-share.x-.workers.dev", "https://worklog-share.Test.workers.dev",
    "https://worklog-share.test-one.workers.dev.evil.example", "https://evil.example/worklog-share.test-one.workers.dev", OLD, 5]) assert.equal(P.validUrl(u), false, String(u));
  // 옛 Apps Script 주소는 저장된 설정을 읽을 때만 알아봄(새로 적는 주소로는 받지 않음 — 설계 10)
  assert.deepEqual([P.oldUrl(OLD), P.storedUrl(OLD), P.storedUrl(URL1), P.oldUrl(URL1), P.storedUrl("https://evil.example/macros/s/AKfycbTEST1234567890/exec")], [true, true, true, false, false]);
  // 적은 주소 정리 — 앞뒤 빈칸·끝 빗금 하나·대문자만(그 밖은 그대로 두어 검사에서 거름)
  assert.deepEqual([P.normUrl("  HTTPS://Worklog-Share.Test-One.workers.dev/ "), P.normUrl(URL1 + "//"), P.normUrl("ftp://X"), P.normUrl(5)],
    [URL1, URL1 + "/", "ftp://X", ""]);
  // 보내는 본문 — 머리 한 줄 + 줄바꿈 + 바이트 조각을 그대로 이어 붙임
  assert.deepEqual([...P.joinBody('{"a":"가"}', [new Uint8Array([1, 2]), new Uint8Array([10, 255])])], [...Buffer.from('{"a":"가"}\n'), 1, 2, 10, 255]);
  // 받기 메타 머리글 — base64url UTF-8 JSON만, 틀리면 undefined
  assert.deepEqual(P.readMeta(Buffer.from(JSON.stringify({ name: "가.pdf", size: 3 })).toString("base64url")), { name: "가.pdf", size: 3 });
  for (const v of [null, "", "a", "!!!!", Buffer.from("{").toString("base64url"), Buffer.from([0xff, 0xfe]).toString("base64url"), "A".repeat(4001)]) assert.equal(P.readMeta(v), undefined, String(v));
  // 표준 base64의 +·/ 글자(base64url 아님)와, 문자열 칸 안의 잘못된 UTF-8 바이트도 받지 않음
  const std = Buffer.from(JSON.stringify({ name: "~~~?>>>", size: 3 })).toString("base64");
  assert.match(std, /[+/]/);
  assert.equal(P.readMeta(std.replace(/=+$/, "")), undefined);
  const badUtf = Buffer.concat([Buffer.from('{"name":"'), Buffer.from([0xc3, 0x28]), Buffer.from('.pdf","size":3}')]).toString("base64url");
  assert.equal(P.readMeta(badUtf), undefined);
  assert.ok(P.validCode("ABCDEFGH2345"));
  for (const c of ["ABCDEFGHI345", "ABCDEFGHO345", "ABCDEFGH0345", "ABCDEFGH1345", "abcdefgh2345", "ABCDEFGH234"]) assert.equal(P.validCode(c), false, c);
  // 지문 함수(fnv·cfOf)는 없어짐 — 연결 번호는 무작위 20자(설계 표 24)
  assert.equal(P.fnv, undefined);
  assert.equal(P.cfOf, undefined);

  const def = { enabled: false, url: "", code: "", place: "", cid: "", sid: "", en: 0 };
  for (const r of [null, undefined, "{", "[1]", "5"]) assert.deepEqual(P.parseCfg(r), def);
  assert.deepEqual(P.parseCfg(JSON.stringify({ enabled: true, url: URL1, code: "" })), { enabled: false, url: URL1, code: "", place: "", cid: "", sid: "", en: 0 });
  // 연결 번호 — 영숫자 20자만 받음
  assert.equal(P.parseCfg(JSON.stringify({ url: URL1, code: "ABCDEFGH2345", cid: OTHER_CF })).cid, OTHER_CF);
  for (const cid of ["short", OTHER_CF + "1", "OTHERCONNECTION0000-", 5, null]) assert.equal(P.parseCfg(JSON.stringify({ url: URL1, cid })).cid, "", String(cid));
  assert.equal(P.parseCfg(JSON.stringify({ enabled: "true", url: URL1, code: "ABCDEFGH2345" })).enabled, false);
  assert.equal(P.parseCfg(JSON.stringify({ enabled: true, url: "http://x", code: "ABCDEFGH2345" })).enabled, false);
  const full = P.parseCfg(JSON.stringify({ enabled: true, url: URL1, code: "ABCDEFGH2345", place: "가".repeat(40) }));
  assert.equal(full.enabled, true);
  assert.equal(full.place.length, 30);

  assert.ok(P.validDate("2026-11-25"));
  assert.ok(P.validDate("2028-02-29"));
  for (const d of ["2026-02-29", "2026-13-01", "2026-1-01", "", null]) assert.equal(P.validDate(d), false, String(d));
  assert.equal(P.kstStamp(NOW), "2026-11-25T12:00:00+09:00");
  assert.equal(P.kstStamp(NOW), stamp(NOW));
  assert.equal(P.kstDay(Date.parse("2026-11-25T23:59:59+09:00")), "2026-11-25");
  assert.equal(P.kstDay(Date.parse("2026-11-26T00:00:00+09:00")), "2026-11-26");
  assert.equal(P.dayAdd("2026-12-31", 1), "2027-01-01");
  assert.equal(P.stampMs(stamp(NOW)), NOW);
  assert.ok(Number.isNaN(P.stampMs("2026-11-25T12:00:00Z")));
  assert.ok(P.meOk({ id: "S01", name: "김" }));
  // 소속(team)은 없거나 ""·사감·교사만(설계 — 소속 칸)
  for (const team of ["", "사감", "교사"]) assert.ok(P.meOk({ id: "S01", name: "김", team }), team);
  for (const m of [null, { id: "S1", name: "김" }, { id: "S01", name: "" }, { id: "S01", name: "가".repeat(41) }, { id: "S01" },
    { id: "S01", name: "김", team: "행정" }, { id: "S01", name: "김", team: 5 }]) assert.equal(P.meOk(m), false, JSON.stringify(m));
  // 사감 ID 번호순(서버 sidSort_와 같음) · 와/과
  assert.deepEqual(P.sidSort(["S10", "S02", "S1", "S01", "T01"]), ["S01", "S1", "T01", "S02", "S10"]);
  assert.deepEqual(["김사감", "이교사", "박", "A"].map(P.wa), ["과", "와", "과", "와"]);

  // 보낼 목록 항목 — 서버 주소 지문·사감 ID 필수(옛 v1 항목은 다른 열쇠, 결정 11), 새 글은 20자 번호, 확인·삭제는 옛 짧은 번호 글에도
  const good = ox("post", id20("abcd1"), { sv: SV1, me: "S01" });
  assert.ok(P.validOx(good));
  const cases = [
    [{ oid: "p:zzzzz" }, false], [{ data: { ...good.data, id: "zzzzz" } }, false], [{ tries: -1 }, false], [{ tries: 1.5 }, false],
    [{ me: "S02" }, true], [{ me: "X01" }, false], [{ me: undefined }, false], [{ me: null }, false], [{ firstFail: NOW }, true], [{ firstFail: NaN }, false],
    [{ msg: 5 }, false], [{ msg: "바쁨" }, true], [{ cf: "XYZ" }, false], [{ op: "delete" }, false], [{ at: -1 }, false],
    [{ data: { ...good.data, body: 5 } }, false], [{ id: "a-b" }, false],
    [{ att: true }, true], [{ att: 1 }, false], [{ att: false }, false],
    [{ sv: "ABCDEF0123456789" }, false], [{ sv: "abc" }, false], [{ sv: 5 }, false], [{ sv: undefined }, false], [{ sv: "" }, false],
    // [다시 쓰기]로 쓴 글의 원문 표시(결정 13)
    [{ from: { id: id20("old"), at: NOW } }, true], [{ from: { id: "abcd1", at: 1 } }, true], [{ from: { id: "a-b", at: NOW } }, false],
    [{ from: { id: id20("old"), at: -1 } }, false], [{ from: { id: id20("old") } }, false], [{ from: null }, false], [{ from: "x" }, false]
  ];
  for (const [ch, want] of cases) assert.equal(P.validOx({ ...good, ...ch }), want, JSON.stringify(ch));
  // 판 3 글 — 범위·받는 사람(번호순·겹침 없음·1~50명)·긴급·조치 필요는 꼭 있어야 함, 연결 번호는 20자
  const dcases = [
    [{ scope: "사감" }, true], [{ scope: "직접" }, true], [{ scope: "태하관" }, false], [{ scope: undefined }, false],
    [{ to: ["S02", "S10"] }, true], [{ to: ["S10", "S02"] }, false], [{ to: ["S02", "S02"] }, false], [{ to: [] }, false], [{ to: ["X01"] }, false],
    [{ to: "S02" }, false], [{ to: Array.from({ length: 50 }, (_, i) => "S" + String(i + 1).padStart(2, "0")) }, true],
    [{ to: Array.from({ length: 51 }, (_, i) => "S" + String(i + 1).padStart(2, "0")) }, false],
    [{ urgent: true, need: true }, true], [{ urgent: 1 }, false], [{ need: undefined }, false]
  ];
  for (const [ch, want] of dcases) assert.equal(P.validOx({ ...good, data: { ...good.data, ...ch } }), want, JSON.stringify(ch).slice(0, 60));
  assert.equal(P.validOx({ ...good, cf: "aaaa1111" }), false);
  assert.equal(P.validOx(ox("post", "abcd1", { sv: SV1, me: "S01" })), false);
  // 옛 판(v2) 글 모양 — 새 검사는 받지 않고 옮기기 검사(validOx2)만 받음
  const old2 = ox("post", id20("old2"), { sv: SV1, me: "S01", v2: true });
  assert.deepEqual([P.validOx(old2), P.validOx2(old2), P.validOx2({ ...old2, sv: undefined }), P.validOx2(ox("ack", "abcd1", { kind: "done", sv: SV1, me: "S01" }))], [false, true, false, true]);
  const ack = ox("ack", "abcd1", { kind: "done", sv: SV1, me: "S01" });
  assert.ok(P.validOx(ack));
  assert.equal(P.validOx({ ...ack, oid: "a:abcd1:ack" }), false);
  assert.equal(P.validOx({ ...ack, data: { ...ack.data, kind: "seen" }, oid: "a:abcd1:seen" }), false);
  assert.equal(P.validOx({ ...ack, data: { ...ack.data, memo: 5 } }), false);
  assert.ok(P.validOx({ ...ack, data: { id: "abcd1", kind: "done" } }));
  const wd = ox("withdraw", "abcd1", { sv: SV1, me: "S01" });
  assert.ok(P.validOx(wd));
  assert.equal(P.validOx({ ...wd, oid: "p:abcd1" }), false);
  assert.equal(P.validOx(null), false);
  // 옛 판(v1) 모양 — 서버 지문이 없거나 사감을 모름 → 새 보낼 목록에서는 깨진 항목
  for (const x of [ox("post", "abcd1"), ox("post", id20("v1"), { me: "S01" }), ox("ack", "abcd1", { kind: "done", me: "S01" }), ox("withdraw", "abcd1", { sv: SV1 })])
    assert.equal(P.validOx(x), false, x.oid);

  // 글 쓰기 칸 검사
  assert.equal(P.postCheck("본문", ""), "");
  assert.equal(P.postCheck("  \n ", ""), "내용을 적어 주세요");
  assert.equal(P.postCheck(5, ""), "내용을 적어 주세요");
  assert.equal(P.postCheck("가".repeat(2000), "나".repeat(30)), "");
  assert.equal(P.postCheck("가".repeat(2001), ""), "글은 2000자까지입니다");
  assert.equal(P.postCheck("가", "나".repeat(31)), "근무지는 30자까지입니다");
  assert.equal(P.postCheck("가", " " + "나".repeat(30) + " "), "");
  assert.equal(P.postCheck("가", null), "근무지는 30자까지입니다");

  // 공용 파일 한 줄·분류·크기 표시
  const f = { id: "drv00000001XyZ", name: "가.hwp", cat: "양식", size: 10, by: "김사감", at: stamp(NOW), sid: "S01" };
  assert.deepEqual(P.cleanFile(f), { id: f.id, name: "가.hwp", cat: "양식", size: 10, by: "김사감", at: stamp(NOW) });
  for (const ch of [{ id: "short" }, { id: "a/b0000000000" }, { name: "" }, { name: "가".repeat(101) }, { cat: 5 }, { cat: "가".repeat(21) }, { size: 0 }, { size: 1.5 },
    { size: LIM.file + 1 }, { size: "10" }, { by: 5 }, { by: "가".repeat(41) }, { at: "어제" }, { at: 5 }])
    assert.equal(P.cleanFile({ ...f, ...ch }), null, JSON.stringify(ch).slice(0, 40));
  assert.ok(P.cleanFile({ ...f, at: "" }));
  assert.ok(P.cleanFile({ ...f, name: "\u{1F600}".repeat(100) }));
  assert.equal(P.cleanFile(null), null);
  assert.deepEqual(P.cleanCats(["양식", "양식", "", 5, "가".repeat(21), "명단"], 20), ["양식", "명단"]);
  assert.deepEqual(P.cleanCats(["a", "b", "c"], 2), ["a", "b"]);
  assert.deepEqual(P.cleanCats("x", 5), []);
  assert.deepEqual([0, 1023, 1024, 1536, 1048576, 1572864, LIM.file].map(P.fmtSize), ["0B", "1023B", "1KB", "2KB", "1MB", "1.5MB", "10MB"]);

  // 보낼 곳 묶기 — 서버 지문·사감 ID 둘 다 같아야 "mine", 아직 모르면 "wait"(옛 규칙 "legacy"는 없음 — 결정 11)
  const me = { id: "S01", name: "김" }, cf = "aaaa1111";
  assert.equal(P.bindOf({ cf, me: null }, cf, "", null), "wait");
  assert.equal(P.bindOf({ cf, me: "S01" }, cf, SV1, me), "other");
  assert.equal(P.bindOf({ cf, me: null }, cf, SV1, me), "other");
  assert.equal(P.bindOf({ cf, me: "S01", sv: SV1 }, cf, "", me), "wait");
  assert.equal(P.bindOf({ cf, me: "S01", sv: SV1 }, cf, SV1, null), "wait");
  assert.equal(P.bindOf({ cf: "bbbb2222", me: "S01", sv: SV1 }, cf, SV1, me), "mine");
  assert.equal(P.bindOf({ cf, me: "S01", sv: SV2 }, cf, SV1, me), "other");
  assert.equal(P.bindOf({ cf, me: "S02", sv: SV1 }, cf, SV1, me), "other");

  // 못 보낸 글 한 항목
  const fp = { op: "post", id: id20("f"), body: "본문", place: "", msg: "m", at: NOW };
  assert.ok(P.validFail(fp));
  for (const ch of [{ body: "가".repeat(2001) }, { body: 5 }, { place: 5 }, { place: "가".repeat(31) }, { at: -1 }, { id: "a-b" }, { msg: 5 }, { op: "x" },
    { cid: "short" }, { cid: 5 }, { chk: -1 }, { chk: "x" }])
    assert.equal(P.validFail({ ...fp, ...ch }), false, JSON.stringify(ch).slice(0, 40));
  // 연결 번호(cid)·옮긴 옛 글의 확인 시각(chk)
  assert.ok(P.validFail({ ...fp, cid: OTHER_CF, chk: NOW }));
  assert.ok(P.validFail({ op: "ack", id: "abcd1", kind: "done", snip: "s", msg: "m", at: 1 }));
  assert.equal(P.validFail({ op: "ack", id: "abcd1", kind: "seen", snip: "s", msg: "m", at: 1 }), false);
  assert.ok(P.validFail({ op: "withdraw", id: "abcd1", snip: "", msg: "m", at: 1 }));
  assert.equal(P.validFail({ op: "withdraw", id: "abcd1", msg: "m", at: 1 }), false);
  assert.equal(P.validFail(null), false);
});

test("파일 이름 규칙 — 앱(fileName)과 서버(fileName_)가 같은 결과", () => {
  const s = boot();
  const inputs = ["주간 계획.hwp", " 주간 계획.HWPX ", "a/b\\c.pdf", "줄\n바꿈.docx", ".hwp", "이름없음", "확장자.", "a.exe", "a.hwp.exe", "a.exe.hwp",
    "가".repeat(200) + ".xlsx", "\u{1F600}".repeat(120) + ".png", "  .pdf", "점..pdf", "\u0000\u001f.txt", "보고서 .pdf", "x".repeat(1000), "x".repeat(1001) + ".pdf",
    5, null, "", "사진.JPEG", "a\u007f.csv", "a.Pdf", "가 / 나.pdf", "탭\t이름.txt"];
  for (const r of inputs) {
    const c = P.fileName(r), v = s.ctx.fileName_(r);
    assert.deepEqual({ ok: c.ok, name: c.name, msg: c.msg }, { ok: v.ok, name: v.name, msg: v.msg }, String(r).slice(0, 30));
  }
  assert.deepEqual(P.fileName(" 주간 계획.HWPX "), { ok: true, name: "주간 계획.HWPX" });
  const long = P.fileName("가".repeat(200) + ".xlsx");
  assert.deepEqual([Array.from(long.name).length, long.name.endsWith(".xlsx")], [100, true]);
  assert.equal(P.fileName("a.exe").ok, false);
  assert.equal(P.fileName(".hwp").ok, false);
});

test("서버 응답 판정", () => {
  const me = { id: "S01", name: "김사감" };
  // 판 3 서버 응답(proto 칸을 붙임) · 판을 그대로 넣는 raw
  const raw3 = (body, status = 200) => ({ kind: "resp", status, body });
  const resp = (body, status = 200) => raw3(body && typeof body === "object" && !Array.isArray(body) ? { proto: 5, ...body } : body, status);
  const ODD = { k: "retry", msg: "서버 응답이 이상합니다" };
  // 판이 다르면(없음·2·3·4·"5") 다른 판정보다 먼저 "proto" — 옛 서버의 거절도 글마다 영구 거절로 받지 않음(설계 표 28·36)
  const PROTO = { k: "proto", msg: "앱을 새로 고쳐 주세요 — 서버 판이 바뀌었습니다(보낼 글은 그대로 남아 있습니다)" };
  // 다른 정수 판은 확정(hard — BGSEND), 없거나 정수가 아니면 확정 아님. 4 = 옛 Apps Script 서버(DORM-SHARE-CF)
  for (const pv of [undefined, 2, 3, 4, "5", 6, 5.5]) {
    const want = Number.isInteger(pv) ? { ...PROTO, hard: true } : PROTO;
    assert.deepEqual(P.judge(raw3({ ok: true, me, items: [], proto: pv })), want, String(pv));
    assert.deepEqual(P.judge(raw3({ ok: false, error: "bad", message: "없는 글", proto: pv })), want, String(pv));
    assert.deepEqual(P.judge(raw3({ ok: false, error: "auth", proto: pv })), want, String(pv));
  }
  // 상태가 200이 아니거나 객체가 아니면 판보다 먼저 "이상함"
  assert.deepEqual(P.judge(raw3({ ok: true, me }, 500)), ODD);
  // 점검 중 — 다시 해 볼 일(바쁨처럼), 서버 문구를 그대로
  assert.deepEqual(P.judge(resp({ ok: false, error: "maint", message: "점검 중입니다 — 잠시 뒤 다시 됩니다" })),
    { k: "retry", msg: "점검 중입니다 — 잠시 뒤 다시 됩니다", busy: true, maint: true, smsg: "점검 중입니다 — 잠시 뒤 다시 됩니다" });
  assert.deepEqual(P.judge(resp({ ok: false, error: "maint" })), { k: "retry", msg: "점검 중입니다", busy: true, maint: true, smsg: "점검 중입니다" });
  // 소속은 me에 함께(없으면 "")
  assert.deepEqual(P.judge(resp({ ok: true, me: { ...me, team: "교사" } })).me, { ...me, team: "교사" });
  assert.equal(P.judge(resp({ ok: true, me: { ...me, team: "행정" } })).k, "retry");
  assert.deepEqual(P.judge(null), { k: "net" });
  assert.deepEqual(P.judge({ kind: "net" }), { k: "net" });
  assert.deepEqual(P.judge(resp({ ok: true, me }, 500)), ODD);
  assert.deepEqual(P.judge(resp(undefined)), ODD);
  assert.deepEqual(P.judge(resp([1])), ODD);
  assert.deepEqual(P.judge(resp({ ok: true })), ODD);
  assert.deepEqual(P.judge(resp({ ok: true, me: { id: "S01", name: "" } })), ODD);
  assert.deepEqual(P.judge(resp({ ok: true, me }), b => Array.isArray(b.items)), ODD);
  assert.deepEqual(P.judge(resp({ ok: true, me, items: [] }), () => { throw new Error("x"); }), ODD);
  const ok = P.judge(resp({ ok: true, me: { ...me, code: "비밀" }, items: [] }), b => Array.isArray(b.items));
  assert.equal(ok.k, "ok");
  assert.deepEqual(ok.me, { ...me, team: "" });
  assert.deepEqual(P.judge(resp({ ok: false, error: "auth" })), { k: "auth" });
  assert.deepEqual(P.judge(resp({ ok: false, error: "bad", message: "  없는 글입니다 " })), { k: "reject", err: "bad", msg: "없는 글입니다" });
  assert.deepEqual(P.judge(resp({ ok: false, error: "forbidden", message: "작성자만 취소할 수 있습니다" })), { k: "reject", err: "forbidden", msg: "작성자만 취소할 수 있습니다" });
  assert.deepEqual(P.judge(resp({ ok: false, error: "bad" })), { k: "reject", err: "bad", msg: "서버가 받지 않았습니다" });
  assert.deepEqual(P.judge(resp({ ok: false, error: "bad", message: 5 })), { k: "reject", err: "bad", msg: "서버가 받지 않았습니다" });
  assert.equal(P.judge(resp({ ok: false, error: "bad", message: "가".repeat(100) })).msg.length, 80);
  assert.deepEqual(P.judge(resp({ ok: false, error: "busy" })), { k: "retry", msg: "서버가 바쁩니다", busy: true, smsg: "" });
  assert.deepEqual(P.judge(resp({ ok: false, error: "busy", message: " 지금 파일을 주고받는 사람이 많습니다 " })),
    { k: "retry", msg: "서버가 바쁩니다", busy: true, smsg: "지금 파일을 주고받는 사람이 많습니다" });
  assert.deepEqual(P.judge(resp({ ok: false, error: "server" })), { k: "retry", msg: "서버 오류" });
  assert.deepEqual(P.judge(resp({ ok: "true", me })), { k: "retry", msg: "서버 오류" });
  // 옛 Apps Script 주소 — 보내지 않은 요청(다시 보낼 수 있는 실패, 안내는 smsg — DORM-SHARE-CF)
  const OLD_MSG = "새 서버 주소로 바꿔 주세요 — 설정에서 새 주소와 개인 코드를 적으세요";
  assert.deepEqual(P.judge({ kind: "old" }), { k: "retry", old: true, msg: OLD_MSG, busy: true, smsg: OLD_MSG });
  // 받기 성공(바이트) — 메타가 판·ok·me를 갖추면 ok, 메타가 없거나 깨졌으면 이상한 응답
  assert.equal(P.judge({ kind: "resp", status: 200, body: { proto: 5, ok: true, me, size: 3, sha256: "a".repeat(64) }, bytes: new Uint8Array(3) }).k, "ok");
  assert.deepEqual(P.judge({ kind: "resp", status: 200, body: undefined, bytes: new Uint8Array(3) }), ODD);
});

test("받은 항목 정리 — 판 3 모양·옛 글(v2)·확인은 사감마다 한 건·조치(받는 사람마다)·끝냄·끝남·받는 사람·400건(미조치 먼저)·명단·문장·받는 사람 계산", () => {
  const at = stamp(NOW);
  const good = { id: "abcd1", at, date: "2026-11-25", time: "13:30", place: "태하관", sid: "S01", name: "김사감", body: "본문", v: 3, bad: false, scope: "전체",
    urgent: false, need: false, to: [{ id: "S02", name: "이사감", on: true }], adds: [], acks: [], dones: [], close: null, rev: 0 };
  assert.deepEqual(P.cleanItem(good), good);
  // 변경 순서(rev) — 없으면 0, 0 이상 정수만(아니면 itemOk가 받지 않음)
  assert.equal(P.cleanItem({ ...good, rev: 7 }).rev, 7);
  assert.equal(P.cleanItem({ ...good, rev: undefined }).rev, 0);
  for (const r of [-1, 1.5, "3", null]) assert.equal(P.itemOk({ ...good, rev: r }), false, String(r));
  assert.equal(P.cleanItem(null), null);
  for (const ch of [{ id: "a" }, { at: "2026-11-25 12:00" }, { sid: "X01" }, { body: 5 }, { id: undefined }, { v: 1 }, { v: undefined }, { v: "3" },
    { scope: "태하관" }, { scope: undefined }]) assert.equal(P.cleanItem({ ...good, ...ch }), null, JSON.stringify(ch));
  // 옛 글(v2) — 범위·받는 사람·긴급·조치 필요가 없음(와도 버림), bad 표시도 판 3에만
  const o2 = P.cleanItem({ ...good, v: 2, bad: true, scope: "사감", urgent: true, need: true, adds: [{ at, ids: ["S03"] }] });
  assert.deepEqual([o2.v, o2.bad, o2.scope, o2.urgent, o2.need, o2.to, o2.adds], [2, false, "", false, false, [], []]);
  // 망가진 판 3 글(bad) — 범위가 없어도 받되 받는 사람·긴급·조치 필요는 없음(누구에게도 "나에게"로 세지 않음)
  const b3 = P.cleanItem({ ...good, bad: true, scope: "", urgent: true, need: true });
  assert.deepEqual([b3.v, b3.bad, b3.scope, b3.urgent, b3.need, b3.to], [3, true, "", false, false, []]);
  // 긴급·조치 필요는 true만
  const t3 = P.cleanItem({ ...good, urgent: "true", need: 1 });
  assert.deepEqual([t3.urgent, t3.need], [false, false]);
  // 받는 사람 — 겹침·모양 틀린 사람 뺌, on은 true만
  const to = [{ id: "S03", name: "박", on: true }, { id: "S03", name: "박2", on: true }, { id: "X1", name: "x" }, { id: "S04", name: "최", on: "true" }, { id: "S05", name: 5 }, "x"];
  assert.deepEqual(P.cleanItem({ ...good, to }).to, [{ id: "S03", name: "박", on: true }, { id: "S04", name: "최", on: false }]);
  // 더한 기록 — 모양 맞는 ID만
  const adds = [{ at, ids: ["S03", "X", 5, "S04"] }, { at: "어제", ids: ["S05"] }, { at, ids: [] }, { at, ids: "S06" }];
  assert.deepEqual(P.cleanItem({ ...good, adds }).adds, [{ at, ids: ["S03", "S04"] }]);
  // 조치 — 받는 사람마다 한 건(먼저 온 것), 내용 200자(옛 빈 내용도 받음), 사진 번호 3장까지·겹침 없음
  const done = { sid: "S02", name: "이사감", at, memo: "라".repeat(200), ph: ["drv00000001XyZ", "drv00000002XyZ"] };
  assert.deepEqual(P.cleanItem({ ...good, dones: [{ ...done, kind: "done", rid: "x" }, { ...done, memo: "두 번째" }] }).dones, [done]);
  assert.deepEqual(P.cleanItem({ ...good, dones: [{ ...done, memo: "", ph: [] }] }).dones, [{ ...done, memo: "", ph: [] }]);
  for (const ch of [{ memo: "라".repeat(201) }, { memo: 5 }, { memo: undefined }, { sid: "X" }, { at: "어제" }, { name: 5 }, { ph: undefined }, { ph: "drv00000001XyZ" },
    { ph: ["drv00000001XyZ", "drv00000001XyZ"] }, { ph: ["drv0000000aXyZ", "drv0000000bXyZ", "drv0000000cXyZ", "drv0000000dXyZ"] }, { ph: ["../x/drv00001"] }])
    assert.deepEqual(P.cleanItem({ ...good, dones: [{ ...done, ...ch }] }).dones, [], JSON.stringify(ch).slice(0, 40));
  assert.deepEqual(P.cleanItem({ ...good, dones: "x" }).dones, []);
  // 끝냄 — 글마다 한 건(사진 없음)
  const fin = { sid: "S01", name: "김사감", at, memo: "마무리" };
  assert.deepEqual(P.cleanItem({ ...good, close: { ...fin, ph: ["drv00000001XyZ"] } }).close, fin);
  for (const ch of [{ memo: 5 }, { memo: "라".repeat(201) }, { sid: "X" }]) assert.equal(P.cleanItem({ ...good, close: { ...fin, ...ch } }).close, null);
  // 옛 글(v2)·망가진 글은 조치·끝냄을 붙이지 않음
  assert.deepEqual([P.cleanItem({ ...good, v: 2, dones: [done], close: fin }).dones, P.cleanItem({ ...good, bad: true, dones: [done], close: fin }).close], [[], null]);
  // 끝남 — 작성자의 끝냄, 또는 받는 사람(처음 + 더한 사람) 모두의 조치(서버 recs_와 같은 계산 — 결정 12)
  const two = P.cleanItem({ ...good, need: true, to: [{ id: "S02", name: "이사감", on: true }, { id: "S03", name: "박", on: false }] });
  const d2 = { ...done, ph: [] }, d3 = { ...d2, sid: "S03", name: "박" };
  assert.deepEqual([P.closedOf(two), P.closedOf({ ...two, dones: [d2] }), P.closedOf({ ...two, dones: [d2, d3] }), P.closedOf({ ...two, close: fin }),
    P.closedOf({ ...two, to: [], dones: [] }), P.closedOf({ ...two, dones: [d2, { ...d3, sid: "S04" }] })], [false, false, true, true, false, false]);
  // 미조치 — 판 3 정상·조치 필요·끝나지 않음
  assert.deepEqual([P.isOpen(two), P.isOpen({ ...two, dones: [d2] }), P.isOpen({ ...two, dones: [d2, d3] }), P.isOpen({ ...two, close: fin }),
    P.isOpen(P.cleanItem({ ...good, v: 2, need: true })), P.isOpen(P.cleanItem({ ...good, bad: true, need: true })), P.isOpen(P.cleanItem(good))],
    [true, true, false, false, false, false, false]);
  // 받는 사람 ID
  assert.deepEqual([P.rcpts(P.cleanItem(good)), P.rcpts(o2), P.rcpts(b3)], [["S02"], [], []]);
  // 어긋난 항목은 잘라 보여 주지 않고 버림(감사실장 P3-16)
  for (const ch of [{ date: "2026-02-30" }, { date: "" }, { time: "25:00" }, { time: "9:30" }, { place: "가".repeat(31) }, { place: 5 },
    { name: "나".repeat(41) }, { name: 5 }, { body: "다".repeat(2001) }])
    assert.equal(P.cleanItem({ ...good, ...ch }), null, JSON.stringify(ch).slice(0, 40));
  const c = P.cleanItem({ ...good, place: "가".repeat(30), name: "나".repeat(40), body: "다".repeat(2000), extra: "<script>" });
  assert.deepEqual([c.place.length, c.name.length, c.body.length, "extra" in c], [30, 40, 2000, false]);
  // 확인 — 사감마다 한 건(먼저 온 것), 종류·메모 칸은 없음, 모양이 틀리면 뺌
  const acks = [
    { sid: "S02", name: "이사감", at, kind: "ack", memo: "x" },
    { sid: "S02", name: "이사감", at },
    { sid: "bad", name: "x", at },
    { sid: "S03", name: "박", at: "어제" },
    { sid: "S04", name: "최".repeat(41), at },
    { sid: "S05", at },
    { sid: "S06", name: "정", at },
    "문자"
  ];
  assert.deepEqual(P.cleanItem({ ...good, acks }).acks, [{ sid: "S02", name: "이사감", at }, { sid: "S06", name: "정", at }]);
  assert.deepEqual(P.cleanItem({ ...good, acks: "x" }).acks, []);

  assert.deepEqual(P.cleanList(null), []);
  const mk = (i, ms, o = {}) => ({ ...good, id: "item" + i, at: stamp(ms), ...o });
  const list = P.cleanList([mk(1, NOW - 3e3), { junk: 1 }, mk(2, NOW), { ...mk(1, NOW - 1e3), body: "두 번째" }, mk(3, NOW - 2e3)]);
  assert.deepEqual(list.map(x => x.id), ["item2", "item3", "item1"]);
  assert.equal(list[2].body, "본문");
  // 400건 — 최신 먼저
  const many = Array.from({ length: 500 }, (_, i) => mk(i, NOW - i * 1000));
  const capped = P.cleanList(many);
  assert.deepEqual([capped.length, capped[0].id, capped[399].id], [400, "item0", "item399"]);
  // 오래된 미조치 50건은 나이와 상관없이 남고, 나머지 350칸은 최근 글로(결과는 최신 먼저)
  const withOpen = P.cleanList(many.map((x, i) => (i >= 450 ? { ...x, need: true } : x)));
  assert.deepEqual(withOpen.map(x => x.id), [...Array.from({ length: 350 }, (_, i) => "item" + i), ...Array.from({ length: 50 }, (_, i) => "item" + (450 + i))]);
  // 미조치는 최대 150건(최신 것부터), 그다음 최근 글로 400건까지
  const manyOpen = P.cleanList(many.map((x, i) => (i >= 300 ? { ...x, need: true } : x)));
  assert.deepEqual([manyOpen.length, manyOpen.filter(P.isOpen).length], [400, 150]);
  assert.deepEqual(["item449", "item450", "item249", "item250"].map(id => manyOpen.some(x => x.id === id)), [true, false, true, false]);
  // keepList는 받은 목록과 같은 기준(앱이 합친 뒤 다시 줄일 때)
  assert.deepEqual(P.keepList(manyOpen).map(x => x.id), manyOpen.map(x => x.id));

  // 팀 명단 — 모양 맞는 사람만, 번호순, 소속은 사감·교사 말고는 ""
  assert.deepEqual(P.cleanTeam([{ id: "S10", name: "가", team: "교사" }, { id: "S02", name: "나", team: "사감" }, { id: "S02", name: "중복" }, { id: "X1", name: "x" },
    { id: "S03", name: "" }, { id: "S04", name: "다", team: "행정" }, "x"]),
  [{ id: "S02", name: "나", team: "사감" }, { id: "S04", name: "다", team: "" }, { id: "S10", name: "가", team: "교사" }]);
  assert.deepEqual(P.cleanTeam("x"), []);
  // 자주 쓰는 문장 — 앞뒤 공백 정리, 분류 10자·문장 100자, 겹침 빼기, 분류 8개·문장 40개
  assert.deepEqual(P.cleanPhrases([{ cat: " 점호 ", text: " 점호 끝 " }, { cat: "점호", text: "점호 끝" }, { cat: "가".repeat(11), text: "x" }, { cat: "a", text: "나".repeat(101) },
    { cat: "", text: "x" }, { cat: "a", text: 5 }, "x"]), [{ cat: "점호", text: "점호 끝" }]);
  assert.deepEqual(P.cleanPhrases(Array.from({ length: 9 }, (_, i) => ({ cat: "c" + i, text: "t" }))).map(p => p.cat), ["c0", "c1", "c2", "c3", "c4", "c5", "c6", "c7"]);
  assert.equal(P.cleanPhrases(Array.from({ length: 50 }, (_, i) => ({ cat: "c", text: "t" + i }))).length, 40);
  assert.deepEqual(P.cleanPhrases("x"), []);

  // 글 쓰기의 받는 사람 — 서버 groupOf_와 같은 계산(작성자 뺌·번호순), 직접은 지금 명단에 있는 사람만
  const team = [{ id: "S01", name: "김", team: "사감" }, { id: "S02", name: "이", team: "사감" }, { id: "S03", name: "박", team: "교사" }, { id: "S10", name: "최", team: "" }];
  assert.deepEqual(P.toOf(team, "S01", "전체", []), ["S02", "S03", "S10"]);
  assert.deepEqual(P.toOf(team, "S01", "사감", []), ["S02"]);
  assert.deepEqual(P.toOf(team, "S03", "교사", []), []);
  assert.deepEqual(P.toOf(team, "S01", "직접", ["S10", "S03", "S01", "S99", "S03"]), ["S03", "S10"]);
  assert.deepEqual(P.toOf(team, "S01", "직접", "x"), []);
  assert.equal(P.toOf(team, "S01", "태하관", []), null);
});

test("받는 사람 계산 — 앱(toOf)과 서버(groupOf_)가 같은 결과", () => {
  const s = boot();
  // 서버 명단(중지 포함) → 앱이 받는 명단(사용 중인 사람만)
  const staff = [["S10", "교사", true], ["S02", "사감", true], ["S03", "사감", false], ["S01", "사감", true], ["S04", "교사", true], ["S05", "", true], ["S100", "사감", true], ["S09", "교사", true]]
    .map(([id, team, on]) => ({ id, name: "이름" + id, team, on }));
  const team = P.cleanTeam(staff.filter(x => x.on).map(({ id, name, team: tm }) => ({ id, name, team: tm })));
  for (const scope of ["전체", "사감", "교사"]) for (const meId of ["S01", "S04", "S03", "S05", "S99"])
    assert.deepEqual(P.toOf(team, meId, scope, []), J(s.ctx.groupOf_(staff, scope, meId)), scope + " " + meId);
  assert.deepEqual(P.sidSort(staff.map(x => x.id)), J(s.ctx.sidSort_(staff.map(x => x.id))));
});

test("화면 목록 합치기·확인 안 한 것 판정(칩·나에게·툴바·켤 때 알림이 모두 이 규칙 하나)", () => {
  const me = { id: "S01", name: "김사감", team: "사감" };
  const cf = OTHER_CF;
  const team = [{ id: "S01", name: "김사감", team: "사감" }, { id: "S02", name: "이사감", team: "사감" }, { id: "S03", name: "박교사", team: "교사" }];
  const it = (id, sid, ms, o = {}) => P.cleanItem({ id, at: stamp(ms), date: "2026-11-25", time: "10:00", place: "", sid, name: sid === "S01" ? "김사감" : "이사감", body: id,
    v: 3, scope: "전체", to: [{ id: sid === "S01" ? "S02" : "S01", name: "x", on: true }], acks: [], ...o });
  const cache = { items: [it("itemA", "S02", NOW - DAY), it("itemB", "S01", NOW - 2 * DAY), it("itemOld", "S02", NOW - 15 * DAY), it("itemOpen", "S02", NOW - 30 * DAY, { need: true })], team };
  const snapshot = J(cache);
  const post = (id, o = {}) => { const x = ox("post", id, { cf, me: "S01", sv: SV1, to: ["S02", "S03", "S09"], need: true }); x.data.place = " 태하관 "; return { ...x, ...o }; };
  const box = [
    post("itemP"),
    post("itemA"),
    ox("withdraw", "itemB", { cf, me: "S01", sv: SV1 }),
    ox("ack", "itemA", { cf, me: "S01", sv: SV1 }),
    post("itemF", { me: "S03" }),
    post("itemG", { cf: "bbbb2222" }),
    ox("ack", "itemOpen", { kind: "done", cf, me: "S01", sv: SV1 })
  ];
  const v = P.mergeView(cache, box, cf, me, NOW, SV1);
  // 14일 넘은 글은 빠지지만 미조치는 나이와 상관없이 남음, 삭제 예약은 바로 안 보임, 다른 사감 항목은 안 보임
  assert.deepEqual(v.map(x => x.id), ["itemP", "itemG", "itemA", "itemOpen"]);
  const p = v[0];
  assert.deepEqual([p.pending, p.name, p.sid, p.place, p.at, p.seq, p.v, p.scope, p.need, p.urgent], [true, "김사감", "S01", "태하관", stamp(NOW), 0, 3, "전체", true, false]);
  // 받는 사람 이름은 받아 둔 명단에서(명단에 없으면 빈 이름)
  assert.deepEqual(p.to, [{ id: "S02", name: "이사감", on: true }, { id: "S03", name: "박교사", on: true }, { id: "S09", name: "", on: true }]);
  assert.equal(v[1].seq, 5);
  assert.deepEqual(v[2].acks, [{ sid: "S01", name: "김사감", at: stamp(NOW), pending: true }]);
  // 판 4 전에 남은 내 조치 완료(kind done)는 화면에 그리지 않음(못 보낸 글로 옮김 — 조치는 [조치했어요]로 바로 보냄) — 미조치 그대로
  assert.deepEqual([v[3].dones, v[3].close, v[3].acks], [[], null, []]);
  assert.equal(P.isOpen(v[3]), true);
  assert.deepEqual(cache, snapshot);
  // 사감을 아직 모르면 보내는 중 글도 보이지 않음(누구 글인지 확인한 뒤에만)
  assert.deepEqual(P.mergeView(null, [post("itemP")], cf, null, NOW, SV1), []);
  const already = { items: [it("itemA", "S02", NOW, { acks: [{ sid: "S01", name: "김사감", at: stamp(NOW) }] })] };
  assert.equal(P.mergeView(already, [ox("ack", "itemA", { cf, me: "S01", sv: SV1 })], cf, me, NOW, SV1)[0].acks.length, 1);
  // 받아 둔 조치·끝냄은 복사본으로(화면 쪽을 고쳐도 받아 둔 목록은 그대로)
  const fin = { sid: "S02", name: "이사감", at: stamp(NOW), memo: "끝", ph: ["drv00000001XyZ"] };
  const doneItem = { items: [it("itemD", "S01", NOW, { need: true, dones: [fin], close: { sid: "S01", name: "김사감", at: stamp(NOW), memo: "마무리" } })] };
  const dv = P.mergeView(doneItem, [ox("ack", "itemD", { kind: "done", cf, me: "S01", sv: SV1 })], cf, me, NOW, SV1)[0];
  assert.deepEqual([dv.dones, dv.close.memo], [[fin], "마무리"]);
  dv.dones[0].ph.push("drv00000009XyZ");
  dv.close.memo = "바꿈";
  assert.deepEqual([doneItem.items[0].dones[0].ph, doneItem.items[0].close.memo], [["drv00000001XyZ"], "마무리"]);
  // 새 판 항목은 서버 지문·사감이 맞을 때만 보이고, 서버 지문을 아직 모르면 안 보임
  const nb = [ox("post", id20("sv1"), { cf, me: "S01", sv: SV1 }), ox("post", id20("sv2"), { cf, me: "S01", sv: SV2 }), ox("post", id20("sv3"), { cf, me: "S02", sv: SV1 })];
  assert.deepEqual(P.mergeView(null, nb, cf, me, NOW, SV1).map(x => [x.id, x.seq]), [[id20("sv1"), 0]]);
  assert.deepEqual(P.mergeView(null, nb, cf, me, NOW, ""), []);

  // 판 3 — 내가 받는 사람이고 내 확인이 없으면(날짜·조치 완료와 상관없음)
  const fresh = it("itemU", "S02", NOW - 3600e3);
  assert.equal(P.isUnread(fresh, me, NOW), true);
  assert.equal(P.isUnread(fresh, null, NOW), false);
  assert.equal(P.isUnread({ ...fresh, pending: true }, me, NOW), false);
  assert.equal(P.isUnread(it("itemM", "S01", NOW), me, NOW), false);
  assert.equal(P.isUnread(it("itemOld", "S02", NOW - 60 * DAY), me, NOW), true);
  assert.equal(P.isUnread(it("itemN", "S02", NOW, { to: [{ id: "S03", name: "박교사", on: true }] }), me, NOW), false);
  assert.equal(P.isUnread(it("itemAdd", "S02", NOW, { to: [{ id: "S03", name: "박교사", on: true }, { id: "S01", name: "김사감", on: false }] }), me, NOW), true);
  assert.equal(P.isUnread({ ...fresh, acks: [{ sid: "S03", name: "박", at: stamp(NOW) }] }, me, NOW), true);
  assert.equal(P.isUnread({ ...fresh, acks: [{ sid: "S01", name: "김사감", at: stamp(NOW) }] }, me, NOW), false);
  assert.equal(P.isUnread(it("itemDone", "S02", NOW, { need: true, close: { sid: "S02", name: "이사감", at: stamp(NOW), memo: "끝" } }), me, NOW), true);
  assert.equal(P.isUnread(it("itemBad", "S02", NOW, { bad: true, scope: "" }), me, NOW), false);
  // 옛 글(v2) — 작성자 말고 모두, 7일 안, 내 확인이 없으면
  const o2 = (ms, o = {}) => it("itemV2", "S02", ms, { v: 2, ...o });
  assert.equal(P.isUnread(o2(NOW - 7 * DAY - 1000), me, NOW), false);
  assert.equal(P.isUnread(o2(NOW - 7 * DAY + 1000), me, NOW), true);
  assert.equal(P.isUnread({ ...o2(NOW), at: "어제" }, me, NOW), false);
  assert.equal(P.isUnread(o2(NOW, { acks: [{ sid: "S03", name: "박", at: stamp(NOW) }] }), me, NOW), true);
  assert.equal(P.isUnread(o2(NOW, { acks: [{ sid: "S01", name: "김사감", at: stamp(NOW) }] }), me, NOW), false);
  assert.equal(P.isUnread(it("itemV2m", "S01", NOW, { v: 2 }), me, NOW), false);
});

test("꺼져 있으면 아무것도 하지 않음 — 타이머·호출·저장·잠금 없음", async () => {
  const s = boot();
  const c = makeClient(s);
  const t = c.t;
  c.ho.start();
  c.ho.start();
  await c.flush();
  assert.equal(c.timers.size, 0);
  c.ho.open();
  c.ho.renderSettings();
  await c.ho.sync();
  assert.equal(await t.openCompose(), "");
  assert.equal(t.S.draft, null);
  assert.equal(await t.submitPost(), "");
  assert.equal(await t.ack("abcd1234", "ack"), "");
  assert.equal(await t.withdraw("abcd1234"), "");
  await t.filesLoad(false);
  t.pickCat("양식");
  assert.equal(t.startUpload(), "");
  assert.equal(t.S.F.att, null);
  assert.equal(await t.doUpload(), "");
  assert.equal(await t.doDownload("drv00000001XyZ"), "");
  assert.equal(c.ho.freeSpace(), true);
  await c.tick(LIM.interval * 3);
  assert.equal(c.net.calls.length, 0);
  assert.equal(c.store.m.size, 0);
  assert.deepEqual(c.env.locks.names, []);
  assert.deepEqual([...c.log.alert, ...c.log.notify, ...c.log.confirm], []);
  // 주소·코드를 저장했지만 켜지 않음
  assert.equal(t.saveCfg({ url: URL1, code: s.staff[0].code }), "저장했습니다");
  await c.tick(LIM.interval);
  assert.equal(c.net.calls.length, 0);
  assert.deepEqual([...c.store.m.keys()], [K.cfg]);
  // 켰다가 끄면 타이머가 모두 멈춤
  assert.equal(t.setEnabled(true), "켰습니다");
  await c.flush();
  assert.deepEqual(c.ops(), ["list"]);
  assert.equal(t.setEnabled(false), "껐습니다");
  assert.equal(c.timers.size, 0);
  await c.tick(LIM.interval * 3);
  assert.equal(c.net.calls.length, 1);
  assert.equal(c.S.on, false);
  assert.equal(await t.openCompose(), "");
  assert.equal(c.store.m.has(K.draft), false);
  assert.equal(c.store.m.has(K.outbox), false);
});

test("두 사감 끝까지 — 글 올리기(받는 사람·조치 필요)·받기·확인·조치 완료(글마다 한 건)·삭제", async () => {
  const s = boot(["김사감", "이사감", ["박교사", "교사"]]);
  const A = makeClient(s), B = makeClient(s), C = makeClient(s);
  await A.connect(s.staff[0].code, { place: "태하관 1층" });
  await B.connect(s.staff[1].code);
  await C.connect(s.staff[2].code);
  assert.deepEqual(A.S.me, { id: s.staff[0].id, name: "김사감", team: "사감" });
  assert.deepEqual(B.S.me, { id: s.staff[1].id, name: "이사감", team: "사감" });
  assert.deepEqual(C.S.me, { id: s.staff[2].id, name: "박교사", team: "교사" });
  assert.equal(A.S.sv, SV1);
  const c0 = A.net.calls[0];
  assert.deepEqual([c0.url, c0.op, c0.req.code, c0.req.proto, c0.rest], [URL1, "list", raw(s.staff[0].code), 5, null]);
  assert.equal(c0.o.body, JSON.stringify({ proto: 5, op: "list", code: raw(s.staff[0].code), data: {} }));
  // 리다이렉트는 따라가지 않음(코드를 엉뚱한 서버로 보내지 않음 — 규칙 qq)
  assert.deepEqual([c0.o.method, c0.o.credentials, c0.o.cache, c0.o.redirect], ["POST", "omit", "no-store", "error"]);
  assert.deepEqual(c0.o.headers, { "Content-Type": "text/plain;charset=utf-8" });
  // 받아 둔 팀 명단(번호순·소속)
  assert.deepEqual(A.S.cache.team, s.staff.map(x => ({ id: x.id, name: x.name, team: x.team })));

  // 사감에게만, 조치 필요
  const body = "내일 아침 302호 점검 부탁드립니다";
  const id = await A.post(body, { scope: "사감", need: true });
  assert.match(id, ID20);
  assert.deepEqual(A.ops(), ["list", "post", "list"]);
  const pc = A.net.calls[1];
  assert.deepEqual(Object.keys(pc.req.data).sort(), ["body", "date", "id", "need", "place", "scope", "time", "to", "urgent"]);
  assert.deepEqual([pc.req.data.scope, pc.req.data.to, pc.req.data.urgent, pc.req.data.need], ["사감", [s.staff[1].id], false, true]);
  assert.equal(pc.rest, null);
  const rows = s.sheet("인계").rowsOf(15);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], [id, stamp(s.clock.now), P.kstDay(s.clock.now), P.kstStamp(s.clock.now).slice(11, 16), "태하관 1층", s.staff[0].id, "김사감", body, "정상", "",
    "3", "사감", s.staff[1].id, "", "예"]);
  assert.deepEqual([A.store.m.has(K.outbox), A.store.m.has(K.draft), A.S.draft], [false, false, null]);
  assert.equal(A.t.unreadCount(), 0);
  assert.deepEqual(A.t.view().map(x => [x.id, !!x.pending]), [[id, false]]);

  await B.ho.sync();
  await C.ho.sync();
  const bv = B.t.view();
  assert.equal(bv.length, 1);
  assert.deepEqual([bv[0].name, bv[0].place, bv[0].body, bv[0].scope, bv[0].need, bv[0].to], ["김사감", "태하관 1층", body, "사감", true, [{ id: s.staff[1].id, name: "이사감", on: true }]]);
  assert.equal(B.t.unreadCount(), 1);
  // 교사는 받는 사람이 아니라 글이 보이지 않음(서버가 거름)
  assert.deepEqual([C.t.view().length, C.t.unreadCount()], [0, 0]);

  assert.equal(await B.t.ack(id, "ack"), "");
  assert.equal(B.t.unreadCount(), 0);
  await B.flush();
  const a1 = ackRows(s);
  assert.equal(a1.length, 1);
  assert.deepEqual(a1[0].slice(0, 4), [id, s.staff[1].id, "이사감", s.ctx.labelOf_("ack")]);
  // 받는 사람의 조치 — 내용을 적어 바로 보냄(보낼 목록을 쓰지 않음 — 결정 13)
  B.t.openAct(id, "act");
  B.t.setActMemo("  302호 확인함  ");
  assert.equal(await B.t.sendAct(), "");
  assert.equal(B.S.act, null);
  const ac = B.net.calls.at(-1);
  assert.deepEqual([ac.op, ac.req.who, ac.req.data.id, ac.req.data.memo, ac.req.data.photos, ac.rest], ["act", s.staff[1].id, id, "302호 확인함", undefined, null]);
  assert.match(ac.req.data.req, ID20);
  assert.equal(B.store.m.has(K.outbox), false);
  const a2 = s.sheet("확인").rowsOf(8);
  assert.equal(a2.length, 2);
  assert.deepEqual([a2[1][3], a2[1][5], a2[1][6]], [s.ctx.labelOf_("done"), "302호 확인함", ""]);
  // 응답의 조치가 바로 받아 둔 목록에
  assert.deepEqual(B.S.cache.items[0].dones, [{ sid: s.staff[1].id, name: "이사감", at: a2[1][4], memo: "302호 확인함", ph: [] }]);

  // 받는 사람(이사감) 모두 조치 — 끝난 글. 작성자의 끝내기는 거절되고 지금 글로 바뀜, 적은 내용은 남김
  await A.ho.sync();
  const av = A.t.view()[0];
  assert.deepEqual(av.acks.map(a => [a.sid, a.name]), [[s.staff[1].id, "이사감"]]);
  assert.deepEqual([av.dones.map(d => [d.name, d.memo]), av.close, P.isOpen(av)], [[["이사감", "302호 확인함"]], null, false]);
  A.t.openAct(id, "close");
  A.t.setActMemo("내가 끝냄");
  assert.equal(await A.t.sendAct(), "받는 사람이 모두 조치해 이미 끝난 글입니다");
  assert.equal(ackRows(s).length, 2);
  assert.deepEqual([A.S.act.memo, A.S.act.msg], ["내가 끝냄", "받는 사람이 모두 조치해 이미 끝난 글입니다"]);
  A.answers.push(true);
  A.t.closeAct();
  assert.equal(A.S.act, null);

  assert.equal(await A.t.withdraw(id), "");
  assert.equal(A.t.view().length, 0);
  await A.flush();
  const after = hoRows(s)[0];
  assert.equal(after[8], "취소");
  assert.match(after[9], /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);
  await B.ho.sync();
  assert.equal(B.t.view().length, 0);
  noLeak(A, s.staff[0].code);
  noLeak(B, s.staff[1].code);
});

test("응답만 잃어버린 경우 — 다시 보내도 서버에는 한 번만(멱등)", async () => {
  const s = boot();
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  A.net.drop = 1;
  const id = await A.post("멱등 시험");
  assert.equal(hoRows(s).length, 1);
  const x = A.t.peekOutbox();
  assert.deepEqual([x.length, x[0].tries, x[0].att], [1, 0, true]);
  assert.equal(A.S.lastErr, "연결 안 됨");
  await A.tick(LIM.interval);
  assert.equal(A.t.peekOutbox().length, 0);
  assert.equal(hoRows(s).length, 1);
  assert.equal(A.ops().filter(o => o === "post").length, 2);

  await B.ho.sync();
  B.net.drop = 1;
  assert.equal(await B.t.ack(id, "ack"), "");
  await B.flush();
  assert.equal(ackRows(s).length, 1);
  await B.tick(LIM.interval);
  assert.equal(B.t.peekOutbox().length, 0);
  assert.equal(ackRows(s).length, 1);

  A.net.drop = 1;
  assert.equal(await A.t.withdraw(id), "");
  await A.flush();
  const cancelAt = hoRows(s)[0][9];
  assert.equal(hoRows(s)[0][8], "취소");
  await A.tick(LIM.interval);
  assert.equal(A.t.peekOutbox().length, 0);
  assert.equal(hoRows(s)[0][9], cancelAt);
  assert.deepEqual(A.t.readFailed2(), []);
});

test("글 쓰기 — 초안 바로 저장·잘림·다시 열어도 그대로·저장 실패에도 글 유지·두 번 눌러도 한 건·취소", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code, { place: "서현관" });
  const t = A.t;
  assert.equal(await t.openCompose(), "");
  const d = t.S.draft;
  assert.match(d.id, ID20);
  assert.deepEqual([d.body, d.place, d.from, d.scope, d.pick, d.urgent, d.need], ["", "서현관", null, "", [], false, false]);
  // 초안 v2 — 받는 사람 범위·직접 고른 사람·긴급·조치 필요·연결 번호·쓴 사람(서버 주소 지문·사감 ID)까지
  assert.deepEqual(A.store.json(K.draft), { id: d.id, body: "", place: "서현관", scope: "", pick: [], urgent: false, need: false, from: null, cid: A.S.cid, sv: A.S.sv, sid: A.S.me.id });
  assert.equal(await t.submitPost(), "내용을 적어 주세요");
  assert.equal(t.S.cmsg, "내용을 적어 주세요");
  // 2000자·30자에서 잘리고 바로 저장
  t.editDraft({ body: "가".repeat(2001), place: "나".repeat(31) });
  assert.deepEqual([t.S.draft.body.length, t.S.draft.place.length, t.S.cmsg], [2000, 30, ""]);
  assert.equal(A.store.json(K.draft).body.length, 2000);
  t.editDraft({ body: "점호 전 302호 확인 부탁", place: " 태하관 " });
  // 받는 사람을 고르기 전에는 올리지 않음(기본값 없음 — 결정 2)
  assert.equal(await t.submitPost(), "받는 사람을 고르세요");
  t.editDraft({ scope: "전체", need: true });
  t.editDraft({ scope: "엉뚱", urgent: "예" });
  assert.deepEqual([t.S.draft.scope, t.S.draft.urgent, t.S.draft.need], ["전체", false, true]);
  // 동기화·다시 열기에도 같은 초안
  await A.ho.sync();
  assert.equal(await t.openCompose(), "");
  assert.deepEqual([t.S.draft.id, t.S.draft.body, t.S.draft.scope], [d.id, "점호 전 302호 확인 부탁", "전체"]);
  // 앱을 다시 열어도(같은 저장소) 같은 글 번호·내용·받는 사람
  const A2 = makeClient(s, { store: A.store, locks: A.env.locks });
  assert.deepEqual(A2.t.readDraft(), { id: d.id, body: "점호 전 302호 확인 부탁", place: " 태하관 ", scope: "전체", pick: [], urgent: false, need: true, from: null, cid: A.S.cid, sv: A.S.sv, sid: A.S.me.id });

  // 보낼 목록 저장 실패 — 쓰던 글은 화면·저장소에 그대로
  A.store.failSet = new Set([K.outbox]);
  assert.equal(await t.submitPost(), SAVE_FAIL);
  assert.deepEqual([t.S.draft.body, t.S.cmsg, t.S.posting], ["점호 전 302호 확인 부탁", SAVE_FAIL, false]);
  assert.equal(A.store.json(K.draft).id, d.id);
  assert.equal(t.peekOutbox().length, 0);
  A.store.failSet = null;

  // 두 번 눌러도 한 건(두 번째 누름은 기다리지 않고 바로 무시), 올리는 중에는 고치지 않음
  const release = A.env.locks.hold("handover-outbox");
  const settled = [false, false];
  const p1 = t.submitPost(), p2 = t.submitPost();
  p1.then(() => { settled[0] = true; });
  p2.then(() => { settled[1] = true; });
  await A.flush();
  assert.deepEqual([t.S.posting, settled], [true, [false, true]]);
  t.editDraft({ body: "올리는 중에 고침" });
  assert.deepEqual([t.S.draft.body, A.store.json(K.draft).body], ["점호 전 302호 확인 부탁", "점호 전 302호 확인 부탁"]);
  release();
  assert.deepEqual(await Promise.all([p1, p2]), ["", ""]);
  await A.flush();
  const rows = hoRows(s).filter(r => r[0] === d.id);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0][4], rows[0][7]], ["태하관", "점호 전 302호 확인 부탁"]);
  assert.equal(A.ops().filter(o => o === "post").length, 1);
  assert.deepEqual([t.S.draft, A.store.m.has(K.draft), t.S.posting], [null, false, false]);
  // 다음 글은 새 번호, 근무지는 설정 값, 받는 사람·조치 필요는 다시 비움
  assert.equal(await t.openCompose(), "");
  assert.notEqual(t.S.draft.id, d.id);
  assert.deepEqual([t.S.draft.place, t.S.draft.scope, t.S.draft.need], ["서현관", "", false]);

  // 취소 — 글이 있으면 묻고, 아니오면 그대로
  t.editDraft({ body: "버릴 글" });
  A.answers.push(false);
  assert.equal(t.cancelCompose(), "");
  assert.equal(t.S.draft.body, "버릴 글");
  assert.equal(A.log.confirm.at(-1), "쓰던 글을 버릴까요?");
  assert.equal(t.cancelCompose(), "");
  assert.deepEqual([t.S.draft, A.store.m.has(K.draft)], [null, false]);
  // 빈 초안은 묻지 않고 닫음
  const nc = A.log.confirm.length;
  await A.flush();
  assert.equal(await t.openCompose(), "");
  assert.equal(t.cancelCompose(), "");
  assert.equal(A.log.confirm.length, nc);
  await A.flush();

  // 초안을 저장하지 못하면 알림 문구(글은 화면에 남음)
  assert.equal(await t.openCompose(), "");
  A.store.failSet = new Set([K.draft]);
  t.editDraft({ body: "저장 안 되는 초안" });
  assert.equal(t.S.draftWarn, "쓰던 글을 저장하지 못했습니다(저장 공간) — 올리기 전에 앱을 닫지 마세요");
  assert.equal(t.S.draft.body, "저장 안 되는 초안");
  A.store.failSet = null;
  t.editDraft({ body: "다시 저장됨" });
  assert.equal(t.S.draftWarn, "");
  assert.equal(A.store.json(K.draft).body, "다시 저장됨");
  t.editDraft({ scope: "전체" });

  // 같은 글 번호를 다시 올려도(지우기 실패 뒤 앱을 다시 엶) 서버에는 한 줄
  const did = t.S.draft.id;
  const rm0 = A.store.remove;
  A.store.remove = k => { if (k === K.draft) throw new Error("지우기 실패"); rm0(k); };
  assert.equal(await t.submitPost(), "");
  await A.flush();
  A.store.remove = rm0;
  assert.equal(A.store.json(K.draft).id, did);
  const A3 = makeClient(s, { store: A.store, locks: A.env.locks });
  A3.ho.start();
  await A3.flush();
  assert.equal(await A3.t.openCompose(), "");
  assert.equal(A3.t.S.draft.id, did);
  assert.equal(await A3.t.submitPost(), "");
  await A3.flush();
  assert.equal(hoRows(s).filter(r => r[0] === did).length, 1);
  assert.equal(A.store.m.has(K.draft), false);

  // 날짜·시각은 누른 순간의 한국 시간 — 자정 직전에 누르면 그날, 서버 날짜 검사를 늘 통과
  s.clock.now = Date.parse("2026-11-25T23:59:59+09:00");
  const late = await A.post("자정 직전 글");
  const lr = hoRows(s).find(r => r[0] === late);
  assert.deepEqual([lr[2], lr[3]], ["2026-11-25", "23:59"]);
  // 아침 9시 전(세계 표준시로는 전날)에 눌러도 한국 날짜
  s.clock.now = Date.parse("2026-11-26T08:30:00+09:00");
  const early = await A.post("아침 글");
  const er = hoRows(s).find(r => r[0] === early);
  assert.deepEqual([er[2], er[3]], ["2026-11-26", "08:30"]);
  for (const at of [Date.parse("2026-11-26T00:00:00+09:00"), Date.parse("2026-12-31T23:59:59+09:00"), Date.parse("2028-02-29T10:00:00+09:00")]) {
    s.clock.now = at;
    assert.equal(s.ctx.dateOk_(P.kstDay(at)), true);
  }
});

test("글 쓰기 — 잠금 없는 브라우저·연결 확인 전·코드 막힘은 올리지 않음", async () => {
  const s = boot();
  const N = makeClient(s, { locks: null });
  await N.connect(s.staff[0].code);
  assert.equal(await N.t.openCompose(), NO_LOCKS);
  assert.equal(N.t.S.draft, null);
  assert.deepEqual(N.ops(), ["list"]);

  const A = makeClient(s);
  A.net.down = true;
  await A.connect(s.staff[0].code);
  assert.equal(A.S.sv, SV1);
  assert.equal(A.S.me, null);
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "연결 전 글" });
  assert.equal(await A.t.submitPost(), WAIT_ME);
  assert.equal(A.t.S.cmsg, WAIT_ME);
  assert.equal(A.t.peekOutbox().length, 0);
  assert.equal(await A.t.ack("abcd1234", "ack"), WAIT_ME);
  assert.equal(await A.t.withdraw("abcd1234"), WAIT_ME);
  A.net.down = false;
  await A.tick(LIM.interval);
  assert.equal(A.S.me.name, "김사감");
  assert.equal(await A.t.submitPost(), "받는 사람을 고르세요");
  A.t.editDraft({ scope: "전체" });
  assert.equal(await A.t.submitPost(), "");
  await A.flush();
  assert.equal(hoRows(s)[0][7], "연결 전 글");
});

test("인터넷 끊김 — 한 번 연결된 뒤에는 끊겨도 써 두고(다시 열어도) 다시 연결되면 보냄", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  A.net.down = true;
  const id = await A.post("끊김 시험");
  const x = A.t.peekOutbox()[0];
  assert.deepEqual([x.id, x.tries, x.me, x.sv, x.att, x.cf], [id, 0, s.staff[0].id, SV1, true, A.S.cid]);
  assert.equal(A.t.view().find(i => i.id === id).pending, true);
  assert.equal(A.S.lastErr, "연결 안 됨");
  assert.equal(A.timers.size, 1);
  // 앱을 다시 열어도(인터넷 없이) 받아 둔 이름과 서버 지문으로 쓸 수 있음
  const A2 = makeClient(s, { store: A.store, locks: A.env.locks });
  A2.net.down = true;
  A2.ho.start();
  await A2.flush();
  assert.deepEqual([A2.S.me.name, A2.S.sv], ["김사감", SV1]);
  assert.equal(A2.t.statusText().endsWith("— 연결 안 됨"), true);
  const id2 = await A2.post("다시 연 뒤 쓴 글");
  assert.deepEqual(A2.t.peekOutbox().map(y => y.id), [id, id2]);
  A.net.down = false;
  await A.tick(LIM.interval);
  assert.equal(A.t.peekOutbox().length, 0);
  assert.deepEqual(hoRows(s).map(r => r[0]), [id, id2]);
  assert.equal(A.S.lastErr, "");
  assert.equal(A.t.statusText(), "받음 " + P.kstStamp(s.clock.now).slice(11, 16));
});

test("못 보낸 글 — 원문 전체 보관, [다시 쓰기]는 새 번호로 채우고 올리면 지움, [버리기], 20건 한도, 깨진 목록", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  A.net.down = true;
  const body = "오래 못 보낸 글\n둘째 줄";
  const id = await A.post(body, { place: "태하관", scope: "사감", urgent: true, need: true });
  // 15일 뒤에야 연결 — 서버가 날짜로 거절
  await A.jump(15 * DAY);
  A.net.down = false;
  await A.ho.sync();
  assert.equal(A.t.peekOutbox().length, 0);
  assert.equal(hoRows(s).length, 0);
  const f = A.t.readFailed2();
  assert.equal(f.length, 1);
  // 원문·근무지·긴급·조치 필요·연결 번호를 남김(받는 사람은 다시 고르게 — 남기지 않음)
  assert.deepEqual([f[0].op, f[0].id, f[0].body, f[0].place, f[0].msg, f[0].urgent, f[0].need, f[0].cid, "to" in f[0], "scope" in f[0]],
    ["post", id, body, "태하관", "날짜는 14일 전부터 내일까지만 됩니다", true, true, A.S.cid, false, false]);
  assert.ok(P.validFail(f[0]));
  assert.ok(A.log.notify.includes(REJECTED));

  // [다시 쓰기] — 쓰던 글이 있으면 묻고, 아니오면 그대로
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "쓰던 글" });
  const pre = { body: f[0].body, place: f[0].place, urgent: f[0].urgent, need: f[0].need, from: { id: f[0].id, at: f[0].at } };
  A.answers.push(false);
  assert.equal(await A.t.openCompose(pre), "");
  assert.equal(A.t.S.draft.body, "쓰던 글");
  assert.equal(A.log.confirm.at(-1), "쓰던 글이 있습니다 — 그 글을 지우고 이 글로 다시 쓸까요?");
  assert.equal(await A.t.openCompose(pre), "");
  const d = A.t.S.draft;
  assert.notEqual(d.id, id);
  assert.deepEqual([d.body, d.place, d.from, d.urgent, d.need, d.scope, d.pick], [body, "태하관", { id, at: f[0].at }, true, true, "", []]);
  assert.deepEqual(A.store.json(K.draft).from, { id, at: f[0].at });
  // 받는 사람은 다시 골라야 올림
  assert.equal(await A.t.submitPost(), "받는 사람을 고르세요");
  A.t.editDraft({ scope: "전체" });
  assert.equal(await A.t.submitPost(), "");
  await A.flush();
  assert.deepEqual(hoRows(s).map(r => [r[0], r[7]]), [[d.id, body]]);
  assert.deepEqual(A.t.readFailed2(), []);

  // 20건이면 새 글을 막고, [버리기]로 줄이면 다시 올림
  const many = Array.from({ length: 20 }, (_, i) => ({ op: "post", id: id20("old" + String(i).padStart(2, "0")), body: "본문" + i, place: "", msg: "m", at: 1000 + i }));
  A.store.m.set(K.failed2, JSON.stringify(many));
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "21번째", scope: "전체" });
  assert.equal(await A.t.submitPost(), "못 보낸 글이 20건입니다 — 못 보낸 글을 먼저 정리해 주세요");
  assert.equal(A.t.S.draft.body, "21번째");
  assert.equal(await A.t.dropFailed(many[3].id, 999), true);
  assert.equal(A.t.readFailed2().length, 20);
  assert.equal(await A.t.dropFailed(many[3].id, many[3].at), true);
  assert.equal(A.t.readFailed2().length, 19);
  assert.equal(A.t.readFailed2().some(e => e.id === many[3].id), false);
  assert.equal(await A.t.submitPost(), "");
  await A.flush();
  assert.equal(hoRows(s).at(-1)[7], "21번째");
  // 확인·삭제 기록은 20건에 세지 않음
  A.store.m.set(K.failed2, JSON.stringify(many.slice(0, 19).concat([{ op: "ack", id: "abcd1", kind: "ack", snip: "", msg: "m", at: 1 }])));
  await A.post("확인 기록은 세지 않음");

  // 못 보낸 글 목록이 깨져도 새 글은 막지 않음, 깨진 목록은 덮어쓰지 않음
  A.store.m.set(K.failed2, "{깨짐");
  await A.post("깨진 목록 뒤 글");
  assert.equal(A.store.m.get(K.failed2), "{깨짐");
  assert.equal(A.t.readFailed2(), null);
  assert.equal(await A.t.dropFailed(id, 1), false);
});

test("서버가 받지 않은 글(겹친 번호) — 못 보낸 글로, 가득 차거나 못 적거나 지우지 못하면 보낼 목록에 남김", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const idA = await A.post("김사감 글");
  // 같은 번호의 글을 다른 사감 보낼 목록에 직접 넣음(보내기 시작 표식까지)
  const put = (C, b) => C.store.m.set(K.outbox, JSON.stringify(C.t.peekOutbox().concat([{ ...ox("post", idA, { cf: C.S.cid, me: C.S.me.id, sv: SV1, body: b }), att: true }])));
  const longB = "B가   쓴\n\n글 " + "긴 내용 ".repeat(300);
  put(B, longB);
  await B.ho.sync();
  const f = B.t.readFailed2();
  assert.deepEqual([f.length, f[0].op, f[0].id, f[0].body, f[0].msg], [1, "post", idA, longB, "글 번호가 겹칩니다 — 다시 써 주세요"]);
  assert.equal(B.t.peekOutbox().length, 0);
  assert.ok(B.log.notify.includes(REJECTED));
  assert.equal(hoRows(s).length, 1);

  // 못 보낸 글이 20건이면 옛 기록을 밀어내지 않고 보낼 목록에 남김(횟수·문구만)
  const old = Array.from({ length: 20 }, (_, i) => ({ op: "post", id: id20("old" + String(i).padStart(2, "0")), body: "b", place: "", msg: "m", at: 1 }));
  const C = makeClient(s, { store: memStore({ [K.failed2]: JSON.stringify(old) }) });
  await C.connect(s.staff[2].code);
  put(C, "C가 쓴 글");
  await C.ho.sync();
  const cx = C.t.peekOutbox();
  assert.deepEqual([cx.length, cx[0].tries, cx[0].msg], [1, 1, "글 번호가 겹칩니다 — 다시 써 주세요"]);
  assert.deepEqual(C.t.readFailed2(), old.map(e => ({ ...e, cid: C.S.cid })));
  assert.ok(C.log.notify.includes(REJECTED));
  // 사용자가 하나 버리면 다음 보내기 때 옮겨 적음
  assert.equal(await C.t.dropFailed(old[0].id, 1), true);
  await C.tick(LIM.interval);
  assert.equal(C.t.readFailed2().at(-1).id, idA);
  assert.equal(C.t.peekOutbox().length, 0);

  // 전체 50건(확인·삭제 포함)이 차도 남김
  const fifty = Array.from({ length: 50 }, (_, i) => ({ op: "ack", id: "ack" + String(i).padStart(4, "0"), kind: "ack", snip: "", msg: "m", at: 1 }));
  B.store.m.set(K.failed2, JSON.stringify(fifty));
  put(B, "꽉 찬 뒤 글");
  await B.ho.sync();
  assert.deepEqual([B.t.peekOutbox().length, B.t.readFailed2().length], [1, 50]);
  // 못 보낸 글을 적지 못함 → 남김
  B.store.m.delete(K.failed2);
  B.store.failSet = new Set([K.failed2]);
  await B.ho.sync();
  assert.deepEqual([B.t.peekOutbox().length, B.t.peekOutbox()[0].tries], [1, 2]);
  B.store.failSet = null;
  // 적었지만 보낼 목록에서 지우지 못함 → 적은 것을 되돌림(두 곳에 겹쳐 남지 않음)
  B.store.m.set(K.failed2, JSON.stringify([fifty[0]]));
  B.store.failSet = new Set([K.outbox]);
  await B.ho.sync();
  B.store.failSet = null;
  // 연결 번호 없는 옛 기록은 동기화마다 지금 연결 것으로 적힘(결정 12 — 옛 기록 정리를 동기화마다 다시 함)
  assert.deepEqual(B.t.readFailed2(), [{ ...fifty[0], cid: B.S.cid }]);
  assert.equal(B.t.peekOutbox().length, 1);
  // 못 보낸 글 목록이 깨졌으면 덮어쓰지 않고 남김
  B.store.m.set(K.failed2, "[깨짐");
  await B.ho.sync();
  assert.equal(B.store.m.get(K.failed2), "[깨짐");
  assert.equal(B.t.peekOutbox().length, 1);
  B.store.m.delete(K.failed2);
  await B.ho.sync();
  assert.deepEqual([B.t.peekOutbox().length, B.t.readFailed2().length], [0, 1]);
});

test("깨진 보낼 목록 — 따로 보관하고 나머지는 살림", () => {
  const s = boot();
  const good = ox("post", id20("good"), { sv: SV1, me: "S01" });
  const st = memStore({ [K.outbox]: JSON.stringify([good, { junk: 1 }, good, 7]) });
  const c = makeClient(s, { store: st });
  assert.deepEqual(c.t.readOutbox(), [good]);
  assert.deepEqual(st.json(K.outbox), [good]);
  const bad = st.json(K.bad);
  assert.deepEqual(bad.map(b => b.raw), [JSON.stringify({ junk: 1 }), JSON.stringify(good), "7"]);
  assert.ok(bad.every(b => b.at === NOW));
  assert.deepEqual(c.log.notify, ["못 보낸 글 일부가 깨져 따로 보관했습니다 — 급한 일은 말로 전달하세요"]);
  assert.deepEqual(c.t.readOutbox(), [good]);
  assert.equal(c.log.notify.length, 1);

  const st2 = memStore({ [K.outbox]: "{{{", [K.bad]: "옛것" });
  const c2 = makeClient(s, { store: st2 });
  assert.deepEqual(c2.t.readOutbox(), []);
  assert.equal(st2.m.has(K.outbox), false);
  assert.deepEqual(st2.json(K.bad), [{ at: 0, raw: "옛것" }, { at: NOW, raw: "{{{" }]);

  const prev = Array.from({ length: 4 }, (_, i) => ({ at: 1, raw: "p" + i }));
  const st3 = memStore({ [K.outbox]: JSON.stringify([1, 2, 3]), [K.bad]: JSON.stringify(prev) });
  makeClient(s, { store: st3 }).t.readOutbox();
  // 옛 보관을 밀어내지 않고 모두 남김(감사실장 P2-10)
  assert.deepEqual(st3.json(K.bad).map(b => b.raw), ["p0", "p1", "p2", "p3", "1", "2", "3"]);
  const many = Array.from({ length: 8 }, (_, i) => ({ junk: i }));
  const st5 = memStore({ [K.outbox]: JSON.stringify([good, ...many]) });
  assert.deepEqual(makeClient(s, { store: st5 }).t.readOutbox(), [good]);
  assert.equal(st5.json(K.bad).length, 8);

  // 보관할 자리가 없으면 받아 둔 목록(가장 덜 중요)을 비우고 다시 씀
  const st6 = memStore({ [K.outbox]: JSON.stringify([good, { junk: 9 }]), [K.cache]: "받아 둔 목록" });
  let room = false;
  const set6 = st6.set;
  st6.set = (k, v) => { if (k === K.bad && st6.m.has(K.cache)) throw new Error("저장 공간 부족"); room = true; set6(k, v); };
  assert.deepEqual(makeClient(s, { store: st6 }).t.readOutbox(), [good]);
  assert.deepEqual([room, st6.m.has(K.cache), st6.json(K.bad).length], [true, false, 1]);

  // 보관을 못 쓰면 원래 목록을 건드리지 않음(잃지 않음), 알림은 한 번
  const orig = JSON.stringify([good, { junk: 2 }]);
  const st4 = memStore({ [K.outbox]: orig });
  st4.failSet = new Set([K.bad]);
  const c4 = makeClient(s, { store: st4 });
  assert.equal(c4.t.readOutbox(), null);
  assert.equal(st4.m.get(K.outbox), orig);
  assert.equal(c4.t.readOutbox(), null);
  assert.deepEqual(c4.log.alert, [READ_FAIL]);
});

test("응답이 없으면 15초 뒤 끊고 다음에 다시 — 늦게 닿은 요청도 한 번만 기록", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  A.net.hang = true;
  await A.post("멈춤 시험");
  assert.equal(A.S.inflight.size, 1);
  await A.tick(LIM.timeout);
  assert.equal(A.S.inflight.size, 0);
  assert.equal(A.net.calls.at(-1).o.signal.aborted, true);
  assert.equal(A.S.lastErr, "연결 안 됨");
  assert.equal(A.t.peekOutbox().length, 1);
  A.net.hang = false;

  A.net.gate = deferred();
  await A.tick(LIM.interval);
  assert.equal(A.S.inflight.size, 1);
  await A.tick(LIM.timeout);
  assert.equal(A.t.peekOutbox().length, 1);
  assert.equal(hoRows(s).length, 0);
  A.net.gate.resolve();
  A.net.gate = null;
  await A.flush();
  assert.equal(hoRows(s).length, 1);
  assert.equal(A.t.peekOutbox().length, 1);
  await A.tick(LIM.interval);
  assert.equal(A.t.peekOutbox().length, 0);
  assert.equal(hoRows(s).length, 1);
  assert.equal(A.S.lastErr, "");
});

test("서버가 바쁨(잠금 실패) — 횟수만 늘리고 다음에 다시", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  s.lock.ok = false;
  await A.post("바쁨 시험");
  const t0 = s.clock.now;
  let x = A.t.peekOutbox()[0];
  assert.deepEqual([x.tries, x.msg, x.firstFail], [1, "서버가 바쁩니다", t0]);
  assert.equal(A.S.lastErr, "");
  assert.deepEqual(A.ops().slice(-2), ["post", "list"]);
  await A.tick(LIM.interval);
  x = A.t.peekOutbox()[0];
  assert.deepEqual([x.tries, x.firstFail], [2, t0]);
  s.lock.ok = true;
  await A.tick(LIM.interval);
  assert.equal(A.t.peekOutbox().length, 0);
  assert.equal(hoRows(s).length, 1);
  assert.equal(s.lock.held, s.lock.released);
});

test("삭제 — 없는 글은 조용히 지움, 남의 글은 못 보낸 글로, 보내기 전 삭제는 목록에서만, 저장 실패", async () => {
  const s = boot();
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  assert.equal(await A.t.withdraw("nope1234"), "");
  await A.flush();
  assert.equal(A.t.peekOutbox().length, 0);
  assert.deepEqual(A.t.readFailed2(), []);
  assert.equal(A.log.notify.includes(REJECTED), false);

  const body = "김사감이 쓴 글 ".repeat(5);
  const id = await A.post(body);
  await B.ho.sync();
  assert.deepEqual(await Promise.all([B.t.withdraw(id), B.t.withdraw(id)]), ["", ""]);
  await B.flush();
  const bf = B.t.readFailed2();
  assert.equal(bf.length, 1);
  // 확인·삭제 기록에는 남의 글 본문을 남기지 않음(설계 표 26)
  assert.deepEqual([bf[0].op, bf[0].msg, bf[0].snip, bf[0].cid], ["withdraw", "작성자만 취소할 수 있습니다", "", B.S.cid]);
  assert.equal(JSON.stringify(B.store.json(K.failed2)).includes("김사감이 쓴 글"), false);
  assert.ok(B.log.notify.includes(REJECTED));
  assert.equal(B.ops().filter(o => o === "withdraw").length, 1);
  assert.equal(hoRows(s)[0][8], "정상");

  // 서버에 간 적 없는 글은 목록에서 지우기만 함 — 본문이 서버에 올라가지 않음(감사실장 P1-2)
  const release = A.env.locks.hold("handover-sync");
  const id2 = await A.post("바로 지울 글");
  assert.equal(A.t.peekOutbox()[0].att, undefined);
  assert.equal(await A.t.withdraw(id2), "");
  assert.deepEqual(A.t.peekOutbox(), []);
  assert.equal(A.t.view().some(x => x.id === id2), false);
  release();
  await A.flush();
  assert.equal(hoRows(s).some(x => x[0] === id2), false);
  assert.equal(A.net.calls.some(c => c.req.data && c.req.data.id === id2), false);

  // 보내기를 한 번이라도 시작한 글(응답을 못 받음)은 서버에 닿았을 수 있으므로 삭제를 덧붙임
  A.net.down = true;
  const id3 = await A.post("보내다 끊긴 글");
  const p3 = A.t.peekOutbox();
  assert.deepEqual([p3.length, p3[0].att, p3[0].tries], [1, true, 0]);
  assert.equal(await A.t.withdraw(id3), "");
  assert.deepEqual(A.t.peekOutbox().map(x => x.oid), ["p:" + id3, "w:" + id3]);
  assert.equal(A.t.view().some(x => x.id === id3), false);
  A.net.down = false;
  await A.ho.sync();
  assert.equal(hoRows(s).find(x => x[0] === id3)[8], "취소");
  assert.equal(A.t.peekOutbox().length, 0);

  // 서버가 바빠 횟수가 오른 글도 서버에 닿은 것으로 봄
  s.lock.ok = false;
  await A.post("바쁠 때 쓴 글");
  assert.equal(A.t.peekOutbox()[0].tries, 1);
  assert.equal(await A.t.withdraw(A.t.peekOutbox()[0].id), "");
  assert.equal(A.t.peekOutbox().length, 2);
  s.lock.ok = true;
  await A.ho.sync();
  assert.equal(A.t.peekOutbox().length, 0);

  A.store.failSet = new Set([K.outbox]);
  assert.equal(await A.t.withdraw(id), WD_FAIL);
  assert.equal(await A.t.ack(id, "ack"), ACK_FAIL);
  // 조치는 보낼 목록에 넣지 않음(판 4 — [조치했어요]로 바로 보냄)
  assert.equal(await A.t.ack(id, "done", "x"), "");
  A.store.failSet = null;
  // 삭제 예약 100건 한도
  A.net.down = true;
  for (let i = 0; i < 100; i++) assert.equal(await A.t.withdraw("wd" + String(i).padStart(4, "0")), "");
  assert.equal(await A.t.withdraw("wd9999"), WD_FAIL);
  assert.equal(A.t.peekOutbox().length, 100);
});

test("한도 — 보낼 글 50건(삭제 예약은 따로 100건까지)·같은 확인은 겹쳐 넣지 않음", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  A.net.down = true;
  assert.equal(await A.t.ack("abcd1234", "ack"), "");
  assert.equal(await A.t.ack("abcd1234", "ack"), "");
  assert.equal(A.t.peekOutbox().length, 1);
  for (let i = 1; i < 50; i++) await A.post("한도 " + i);
  assert.equal(A.t.peekOutbox().length, 50);
  const FULL = "못 보낸 글이 50건이라 더 올릴 수 없습니다 — 인터넷 연결을 확인해 주세요";
  await A.post("51번째", { expect: FULL });
  assert.equal(A.t.S.draft.body, "51번째");
  assert.equal(await A.t.ack("abcd9999", "ack"), ACK_FAIL);
  for (let i = 0; i < 50; i++) assert.equal(await A.t.withdraw("wd" + String(i).padStart(4, "0")), "");
  assert.equal(A.t.peekOutbox().length, 100);
});

test("코드 틀림·중지된 사감 — 받은 목록·이름을 지워 글을 못 쓰고, 보낼 목록은 남겨 풀리면 보냄", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect("ABCD-EFGH-JKLM");
  assert.equal(A.S.authBlocked, A.S.cid);
  assert.equal(A.S.lastErr, "개인 코드를 확인하세요");
  assert.equal(A.t.statusText(), "개인 코드를 확인하세요 — 설정에서 코드를 다시 적어 주세요");
  assert.equal(A.store.m.has(K.cache), false);
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "틀린 코드일 때 쓴 글" });
  assert.equal(await A.t.submitPost(), WAIT_ME);
  await A.tick(LIM.interval);
  assert.deepEqual([...new Set(A.ops())], ["list"]);
  assert.equal(await A.t.testConnection(), "개인 코드를 확인하세요 — 코드가 틀렸거나 중지된 사감입니다");
  // 코드를 고치면 새 연결 번호 — 앞 연결에서 쓰던 글은 본문을 숨기고 버리기만(결정 12)
  const cid0 = A.S.cid;
  assert.equal(A.t.saveCfg({ url: URL1, code: s.staff[0].code }), "저장했습니다");
  await A.flush();
  assert.notEqual(A.S.cid, cid0);
  assert.equal(A.S.authBlocked, "");
  assert.deepEqual(A.S.me, { id: s.staff[0].id, name: "김사감", team: "사감" });
  A.answers.push(false);
  assert.equal(await A.t.openCompose(), "");
  assert.equal(A.log.confirm.at(-1), "다른 개인 코드로 쓰던 글이 있습니다(내용은 숨김 — 그 코드로 돌아오면 보입니다). 버리고 새로 쓸까요?");
  assert.equal(A.t.S.draft, null);
  assert.deepEqual([A.store.json(K.draft).body, A.store.json(K.draft).cid], ["틀린 코드일 때 쓴 글", cid0]);
  assert.equal(await A.t.openCompose(), "");
  assert.deepEqual([A.t.S.draft.body, A.t.S.draft.cid, A.store.json(K.draft).cid], ["", A.S.cid, A.S.cid]);
  A.t.editDraft({ body: "고친 코드로 쓴 글", scope: "전체" });
  assert.equal(await A.t.submitPost(), "");
  await A.flush();
  assert.equal(hoRows(s).length, 1);

  const B = makeClient(s);
  await B.connect(s.staff[1].code);
  assert.equal(B.t.view().length, 1);
  B.net.down = true;
  const rb = await B.post("중지 전에 써 둔 글");
  B.net.down = false;
  const st = s.staff[1];
  s.sheet("사감").put(3, [st.id, st.name, st.code, "중지", st.made]);
  await B.tick(LIM.interval);
  assert.equal(B.S.authBlocked, B.S.cid);
  assert.deepEqual([B.S.me, B.S.cache, B.store.m.has(K.cache)], [null, null, false]);
  assert.deepEqual(B.t.view(), []);
  assert.equal(await B.t.openCompose(), "");
  B.t.editDraft({ body: "중지된 동안 쓴 글" });
  assert.equal(await B.t.submitPost(), WAIT_ME);
  const posts = () => B.ops().filter(o => o === "post").length;
  const n = posts();
  await B.tick(LIM.interval);
  assert.equal(posts(), n);
  assert.equal(B.t.peekOutbox().length, 1);
  s.sheet("사감").put(3, [st.id, st.name, st.code, "사용", st.made]);
  await B.tick(LIM.interval);
  await B.flush();
  assert.equal(B.S.authBlocked, "");
  assert.equal(B.S.me.name, "이사감");
  // 풀리면 바로 모아 둔 글을 보냄
  assert.equal(posts(), n + 1);
  assert.equal(B.t.peekOutbox().length, 0);
  assert.equal(hoRows(s).find(x => x[0] === rb)[5], st.id);
  assert.equal(B.t.view().length, 2);
});

test("보낼 곳 묶기 — 다른 서버·다른 사감용 새 항목은 보내지 않고 못 보낸 글로, 이름을 알기 전에는 기다림", async () => {
  const s = boot(), s2 = boot();
  const servers = { [URL1]: s, [URL2]: s2 };
  // 이름을 모르는 첫 연결 — 기다렸다가 이름을 알면 보냄(코드가 바뀌어도 같은 서버·같은 사감이면 보냄)
  const idw = id20("wait");
  const st = memStore({ [K.outbox]: JSON.stringify([{ ...ox("post", idw, { cf: OTHER_CF, me: s.staff[0].id, sv: SV1 }), att: true }]) });
  const A = makeClient(s, { servers, store: st });
  await A.connect(s.staff[0].code);
  assert.deepEqual(A.ops(), ["list", "post", "list"]);
  assert.equal(hoRows(s)[0][0], idw);

  // 보내지 못한 글이 있는 채로 서버를 바꿈 — 묻고, 바꾸면 그 글은 못 보낸 글로
  A.net.down = true;
  const idx = await A.post("서버 바꾸기 전 글");
  A.net.down = false;
  A.answers.push(false);
  assert.equal(A.t.saveCfg({ url: URL2, code: s2.staff[0].code }), "바꾸지 않았습니다");
  assert.equal(A.log.confirm.at(-1), "아직 보내지 못한 글이 있을 수 있습니다 — 다른 서버나 다른 사감으로 바꾸면 그 글은 보내지 않고 '못 보낸 글'로 옮깁니다. 바꿀까요?");
  assert.equal(A.t.saveCfg({ url: URL2, code: s2.staff[0].code }), "저장했습니다");
  await A.flush();
  assert.equal(A.S.sv, SV2);
  assert.equal(A.t.peekOutbox().length, 0);
  const f = A.t.readFailed2();
  assert.deepEqual([f.length, f[0].id, f[0].body, f[0].msg], [1, idx, "서버 바꾸기 전 글", OTHER_BIND]);
  assert.equal(hoRows(s2).length, 0);
  assert.equal(A.net.calls.some(c => c.url === URL2 && c.op === "post"), false);
  assert.ok(A.log.notify.includes(REJECTED));

  // 같은 서버라도 다른 사감이면 보내지 않음 — [다시 쓰기]로 이 사감의 새 글로
  const ido = id20("other");
  const B = makeClient(s, { servers, store: memStore({ [K.outbox]: JSON.stringify([{ ...ox("post", ido, { cf: OTHER_CF, me: s.staff[0].id, sv: SV1 }), att: true }]) }) });
  await B.connect(s.staff[1].code);
  assert.equal(B.ops().includes("post"), false);
  const e = B.t.readFailed2()[0];
  assert.deepEqual([e.id, e.msg], [ido, OTHER_BIND]);
  assert.equal(await B.t.openCompose({ body: e.body, place: e.place, from: { id: e.id, at: e.at } }), "");
  const nid = B.t.S.draft.id;
  B.t.editDraft({ scope: "전체" });
  assert.equal(await B.t.submitPost(), "");
  await B.flush();
  const row = hoRows(s).find(r => r[0] === nid);
  assert.deepEqual([row[5], row[7]], [s.staff[1].id, "본문 " + ido]);
  assert.deepEqual(B.t.readFailed2(), []);
  assert.equal(hoRows(s).some(r => r[0] === ido), false);
});

test("옛 판(v1) 보낼 항목 — 자동으로 보내지 않고 못 보낸 글로 한 번 옮김, 깨진 것은 따로 보관, 끊겨도 한 번만, 옛 공유 표시는 지움(결정 11)", async () => {
  const s = boot();
  const code = s.staff[0].code, me = s.staff[0].id, cf = OTHER_CF;
  const MOVED = n => `예전 판에서 보내지 못한 것 ${n}건을 '못 보낸 글'로 옮겼습니다 — 업무 공유에서 확인하세요`;
  const v1 = [
    ox("post", "fa000001", { cf: OTHER_CF, me, body: "옛 글 본문\n둘째 줄" }),
    ox("ack", "fa000002", { cf: OTHER_CF, me: null, kind: "done" }),
    ox("withdraw", "fa000003", { cf: OTHER_CF, me: "S99" }),
    { junk: 1 }
  ];
  const st = memStore({ [K.outbox1]: JSON.stringify(v1), [K.shared]: "{}" });
  const doc = toolbarDoc();
  const A = makeClient(s, { store: st, doc });
  await A.connect(code);
  await A.flush();
  // 같은 사감 글이어도 서버로 보내지 않음 — 옛 열쇠는 지우고, 새 보낼 목록에도 넣지 않음
  assert.deepEqual(A.ops().filter(o => o !== "list"), []);
  assert.equal(hoRows(s).length, 0);
  assert.equal(st.m.has(K.outbox1), false);
  assert.equal(st.m.has(K.shared), false);
  assert.equal(A.t.peekOutbox().length, 0);
  const f = A.t.readFailed2();
  assert.deepEqual(f.map(e => [e.op, e.id, e.oid, e.sv, e.sid, e.cid]), [
    ["post", "fa000001", "v1:p:fa000001", "", me, A.S.cid],
    ["ack", "fa000002", "v1:a:fa000002:done", "", "", A.S.cid],
    ["withdraw", "fa000003", "v1:w:fa000003", "", "S99", A.S.cid]]);
  assert.ok(f.every(P.validFail));
  assert.deepEqual([f[0].body, f[0].place, f[0].msg], ["옛 글 본문\n둘째 줄", "", "예전 판에서 보내지 못한 글입니다 — 받는 사람을 골라 다시 쓰거나 버려 주세요"]);
  assert.deepEqual([f[1].kind, f[1].msg], ["done", "예전 판에서 보내지 못한 것입니다 — 목록에서 다시 누르거나 버려 주세요"]);
  // 모양을 모르는 것은 버리지 않고 깨진 항목 보관으로
  assert.deepEqual(st.json(K.bad).map(b => b.raw), [JSON.stringify({ junk: 1 })]);
  assert.deepEqual(A.log.notify.filter(m => m.startsWith("예전 판")), [MOVED(3)]);
  // 화면 — 옛 항목은 "다른 서버·사감용" 표시 없이, 글은 [다시 쓰기]·[버리기]
  doc.getElementById("ho-btn").click();
  await A.flush();
  A.t.renderInbox();
  assert.ok(doc.allText().includes("보내지 못한 것 3건"));
  assert.equal(doc.allText().includes("(다른 서버·사감용이었음)"), false);
  assert.equal(doc.buttons(doc.body, "다시 쓰기").length, 1);

  // 옮긴 글을 [다시 쓰기] — 지금 사감의 새 글로 올라가고, 원문은 서버에 닿은 뒤 지워짐
  assert.equal(await A.t.openCompose({ body: f[0].body, place: f[0].place, from: { id: f[0].id, at: f[0].at } }), "");
  const nid = A.S.draft.id;
  assert.notEqual(nid, f[0].id);
  A.t.editDraft({ scope: "전체" });
  assert.equal(await A.t.submitPost(), "");
  await A.flush();
  assert.deepEqual(hoRows(s).map(r => [r[0], r[7]]), [[nid, "옛 글 본문\n둘째 줄"]]);
  assert.deepEqual(A.t.readFailed2().map(e => e.id), ["fa000002", "fa000003"]);

  // 옛 판 탭이 그 뒤에 옛 열쇠에 또 써도 — 알림을 받으면 다시 옮김(보내지 않음), 확인·삭제 기록에는 글 본문을 남기지 않음(설계 표 26)
  st.set(K.outbox1, JSON.stringify([ox("ack", nid, { cf, me, kind: "ack" })]));
  A.fire(K.outbox1);
  await A.flush();
  assert.equal(st.m.has(K.outbox1), false);
  const late = A.t.readFailed2().find(e => e.oid === "v1:a:" + nid + ":ack");
  assert.equal(late.snip, "");
  assert.equal(A.ops().includes("ack"), false);
  assert.deepEqual(A.log.notify.filter(m => m.startsWith("예전 판")), [MOVED(3), MOVED(1)]);

  // 옛 열쇠를 지우지 못하면 남지만, 다시 옮겨도 같은 항목은 한 번만(알림도 한 번)
  const st2 = memStore({ [K.outbox1]: JSON.stringify([ox("post", "fb000001", { cf: OTHER_CF, me })]) });
  st2.failSet = new Set([K.outbox1]);
  const B = makeClient(s, { store: st2 });
  await B.connect(code);
  await B.flush();
  assert.equal(st2.m.has(K.outbox1), true);
  assert.deepEqual(B.t.readFailed2().map(e => e.oid), ["v1:p:fb000001"]);
  st2.failSet = null;
  await B.t.loadBox();
  assert.equal(st2.m.has(K.outbox1), false);
  assert.deepEqual(B.t.readFailed2().map(e => e.oid), ["v1:p:fb000001"]);
  assert.equal(B.log.notify.filter(m => m.startsWith("예전 판")).length, 1);
  assert.equal(B.ops().includes("post"), false);

  // 못 보낸 글에 적지 못하면 옛 열쇠를 지우지 않음(잃지 않음)
  const orig = JSON.stringify([ox("post", "fc000001", { cf: OTHER_CF, me })]);
  const st3 = memStore({ [K.outbox1]: orig });
  st3.failSet = new Set([K.failed2]);
  const C = makeClient(s, { store: st3 });
  await C.connect(code);
  await C.flush();
  assert.equal(st3.m.get(K.outbox1), orig);
  assert.equal(st3.m.has(K.failed2), false);
  assert.equal(C.ops().includes("post"), false);
  assert.equal(hoRows(s).some(x => x[0] === "fc000001"), false);

  // 옛 열쇠가 통째로 깨졌으면 원문 그대로 깨진 항목 보관으로
  const st4 = memStore({ [K.outbox1]: "{{{" });
  const D = makeClient(s, { store: st4 });
  await D.connect(code);
  await D.flush();
  assert.equal(st4.m.has(K.outbox1), false);
  assert.deepEqual(st4.json(K.bad).map(b => b.raw), ["{{{"]);
  assert.deepEqual(D.t.readFailed2(), []);
});

test("[다시 쓰기] 원문은 고친 글이 서버에 닿은 뒤에만 지움 — 그 사이엔 '보내는 중' 표시, 거절·보내기 전 삭제면 원문이 남음(결정 13)", async () => {
  const s = boot();
  const me = s.staff[0].id;
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  doc.getElementById("ho-btn").click();
  await A.flush();
  const fail = tag => ({ op: "post", id: id20(tag), body: "원문 " + tag, place: "태하관", msg: "거절", at: NOW - 1000, oid: "p:" + id20(tag), sv: SV1, sid: me });
  const rewrite = async (e, body) => {
    assert.equal(await A.t.openCompose({ body: e.body, place: e.place, from: { id: e.id, at: e.at } }), "");
    const nid = A.S.draft.id;
    A.t.editDraft({ body, scope: "전체" });
    assert.equal(await A.t.submitPost(), "");
    await A.flush();
    return nid;
  };
  const SENDING = "다시 쓴 글을 보내는 중(보내지면 지워집니다)";

  // (1) 연결이 끊긴 채 고쳐 올림 — 원문은 남고, [다시 쓰기] 없이 "보내는 중"
  const o1 = fail("one");
  A.store.m.set(K.failed2, JSON.stringify([o1]));
  A.net.down = true;
  const n1 = await rewrite(o1, "고친 글 하나");
  assert.deepEqual(A.t.peekOutbox().map(x => [x.id, x.from]), [[n1, { id: o1.id, at: o1.at }]]);
  assert.deepEqual(A.t.readFailed2().map(e => e.id), [o1.id]);
  A.t.renderInbox();
  assert.ok(doc.allText().includes(SENDING));
  assert.equal(doc.buttons(doc.body, "다시 쓰기").length, 0);
  assert.equal(doc.buttons(doc.body, "버리기").length, 1);
  // 연결되면 고친 글이 서버에 닿고 그때 원문을 지움
  A.net.down = false;
  await A.ho.sync();
  await A.flush();
  assert.deepEqual(hoRows(s).map(r => [r[0], r[7]]), [[n1, "고친 글 하나"]]);
  assert.deepEqual(A.t.readFailed2(), []);
  A.t.renderInbox();
  assert.equal(doc.allText().includes(SENDING), false);

  // (2) 고친 글도 서버가 거절 — 원문과 고친 글 둘 다 못 보낸 글에 남고 둘 다 [다시 쓰기]
  const o2 = fail("two");
  A.store.m.set(K.failed2, JSON.stringify([o2]));
  A.net.down = true;
  const n2 = await rewrite(o2, "고친 글 둘");
  await A.jump(15 * DAY);
  A.net.down = false;
  await A.ho.sync();
  await A.flush();
  assert.equal(A.t.peekOutbox().length, 0);
  assert.deepEqual(A.t.readFailed2().map(e => e.id).sort(), [o2.id, n2].sort());
  assert.equal(hoRows(s).some(r => r[0] === n2), false);
  A.t.renderInbox();
  assert.equal(doc.buttons(doc.body, "다시 쓰기").length, 2);
  assert.equal(doc.allText().includes(SENDING), false);

  // (3) 보내기 전에 고친 글을 삭제 — 보낼 목록에서 빠지고 원문은 그대로, 다시 [다시 쓰기]
  const o3 = fail("three");
  A.store.m.set(K.failed2, JSON.stringify([o3]));
  const n3 = id20("pend3");
  const x3 = { ...ox("post", n3, { cf: A.S.cid, me, sv: SV1, body: "고친 글 셋" }), from: { id: o3.id, at: o3.at } };
  A.store.m.set(K.outbox, JSON.stringify([x3]));
  await A.t.loadBox();
  A.t.renderInbox();
  assert.ok(doc.allText().includes(SENDING));
  assert.equal(await A.t.withdraw(n3), "");
  await A.flush();
  assert.equal(A.t.peekOutbox().length, 0);
  assert.equal(hoRows(s).some(r => r[0] === n3), false);
  assert.deepEqual(A.t.readFailed2().map(e => e.id), [o3.id]);
  A.t.renderInbox();
  assert.equal(doc.buttons(doc.body, "다시 쓰기").length, 1);
  assert.equal(doc.allText().includes(SENDING), false);
});

test("보내는 중에 끄면 멈추고 저장하지 않음 — 다시 켜면 이어서 보냄", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  A.net.gate = deferred();
  const id = await A.post("끄기 시험");
  assert.equal(A.S.inflight.size, 1);
  const pc = A.net.calls.at(-1);
  assert.equal(pc.op, "post");
  assert.equal(A.t.setEnabled(false), "껐습니다");
  assert.equal(pc.o.signal.aborted, true);
  assert.equal(A.S.inflight.size, 0);
  // 끄는 순간 진행 중 요청을 바로 끝내 요청별 15초 타이머도 함께 지움
  assert.equal(A.timers.size, 0);
  const n = A.net.calls.length;
  A.net.gate.resolve();
  await A.flush();
  assert.equal(hoRows(s).length, 1);
  assert.equal(A.t.peekOutbox().length, 1);
  await A.tick(LIM.interval * 2);
  assert.equal(A.net.calls.length, n);
  A.net.gate = null;
  assert.equal(A.t.setEnabled(true), "켰습니다");
  await A.flush();
  assert.equal(A.t.peekOutbox().length, 0);
  assert.equal(hoRows(s).length, 1);
  assert.deepEqual(A.t.view().map(x => x.id), [id]);
});

test("응답이 막 닿은 순간에 끄면 — 그 응답도 반영하지 않음", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  A.net.gate = deferred();
  await A.post("응답 직후 끄기");
  assert.equal(A.S.inflight.size, 1);
  // 응답을 받아 요청 타이머를 지우는 순간 끄기를 예약 — 응답 처리보다 먼저 돎
  const clear = A.env.clearTimeout;
  let armed = true;
  A.env.clearTimeout = id => { if (armed) { armed = false; queueMicrotask(() => A.t.setEnabled(false)); } clear(id); };
  A.net.gate.resolve();
  await A.flush();
  assert.equal(armed, false);
  assert.equal(A.S.on, false);
  assert.equal(hoRows(s).length, 1);
  assert.equal(A.t.peekOutbox().length, 1);
});

test("이상한 응답은 받지 않음·판이 다르면 띠만·다시 켜면 받아 둔 목록으로 시작", async () => {
  const s = boot();
  const A = makeClient(s);
  const me = { id: s.staff[0].id, name: "김사감", team: "사감" };
  const j3 = o => JSON.stringify({ proto: 5, ...o });
  const cases = [
    { status: 200, text: "<html>로그인</html>" },
    { status: 500, text: j3({ ok: true, me, items: [], team: [], phrases: [] }) },
    { status: 200, text: j3({ ok: true, items: [], team: [], phrases: [] }) },
    { status: 200, text: j3({ ok: true, me }) },
    // 판 3 목록 응답에는 팀 명단·자주 쓰는 문장 칸이 꼭 있어야 함
    { status: 200, text: j3({ ok: true, me, items: [], phrases: [] }) },
    { status: 200, text: j3({ ok: true, me, items: [], team: [] }) },
    { status: 200, text: j3({ ok: true, me: { id: me.id, name: "가".repeat(41) }, items: [], team: [], phrases: [] }) },
    // 글·팀 명단의 칸이 하나라도 빠지거나 틀리면 그 응답 전체를 받지 않음(볼 수 있는 범위·미조치 판단 — 감사 지적)
    { status: 200, text: j3({ ok: true, me, items: [{ junk: 1 }], team: [], phrases: [] }) },
    ...["bad", "urgent", "need", "scope", "to", "adds", "acks", "dones", "close"].map(k => {
      const it = { id: "miss0001", at: stamp(NOW), date: "2026-11-25", time: "10:00", place: "", sid: "S99", name: "이", body: "b", v: 3, bad: false, scope: "사감",
        urgent: false, need: true, to: [{ id: me.id, name: me.name, on: true }], adds: [], acks: [], dones: [], close: null };
      delete it[k];
      return { status: 200, text: j3({ ok: true, me, items: [it], team: [], phrases: [] }) };
    }),
    { status: 200, text: j3({ ok: true, me, items: [{ id: "miss0002", at: stamp(NOW), date: "2026-11-25", time: "10:00", place: "", sid: "S99", name: "이", body: "b", v: 3, bad: false,
      scope: "사감", urgent: false, need: true, to: [{ id: "X1", name: "틀린 ID", on: true }], adds: [], acks: [], dones: [], close: null }], team: [], phrases: [] }) },
    // 조치 한 건이라도 모양이 틀리면(사진 번호·내용) — 미조치 판단이 바뀌므로 응답 전체를 받지 않음
    ...[{ dones: [{ sid: me.id, name: me.name, at: stamp(NOW), memo: "끝", ph: ["../x"] }] }, { dones: [{ sid: me.id, name: me.name, at: stamp(NOW), memo: "끝" }] },
      { close: { sid: "S99", name: "이", at: stamp(NOW), memo: 5 } }, { close: "끝" }].map(o => ({ status: 200, text: j3({ ok: true, me, items: [{ id: "miss0003", at: stamp(NOW),
      date: "2026-11-25", time: "10:00", place: "", sid: "S99", name: "이", body: "b", v: 3, bad: false, scope: "사감", urgent: false, need: true,
      to: [{ id: me.id, name: me.name, on: true }], adds: [], acks: [], dones: [], close: null, ...o }], team: [], phrases: [] }) })),
    { status: 200, text: j3({ ok: true, me, items: [], team: [{ id: "S99", name: "" }], phrases: [] }) }
  ];
  A.net.raw = () => cases[0];
  await A.connect(s.staff[0].code);
  for (const cs of cases) {
    A.net.raw = () => cs;
    await A.ho.sync();
    assert.equal(A.S.lastErr, "서버 응답이 이상합니다", cs.text);
    assert.equal(A.S.me, null);
    assert.equal(A.store.m.has(K.cache), false);
  }
  A.net.raw = () => ({ status: 200, text: j3({ ok: false, error: "server" }) });
  await A.ho.sync();
  assert.equal(A.S.lastErr, "서버 오류");
  // 점검 중 — 서버 문구 그대로, 받아 둔 것은 그대로
  A.net.raw = () => ({ status: 200, text: j3({ ok: false, error: "maint", message: "점검 중입니다 — 잠시 뒤 다시 됩니다" }) });
  await A.ho.sync();
  assert.deepEqual([A.S.lastErr, A.S.protoBad], ["점검 중입니다 — 잠시 뒤 다시 됩니다", false]);
  // 판이 다른 서버(옛 서버·새 서버) — "앱을 새로 고쳐 주세요" 띠, 받아 둔 것·보낼 것은 그대로
  for (const text of [JSON.stringify({ ok: true, me, items: [] }), JSON.stringify({ proto: 2, ok: false, error: "bad", message: "옛 판 거절" }),
    JSON.stringify({ proto: 3, ok: true, me, items: [], team: [], phrases: [] }), JSON.stringify({ proto: 6, ok: true, me, items: [], team: [], phrases: [] }), JSON.stringify({ proto: 4, ok: true, me, items: [], team: [], phrases: [] })]) {
    A.net.raw = () => ({ status: 200, text });
    await A.ho.sync();
    assert.deepEqual([A.S.lastErr, A.S.protoBad, A.S.me], ["앱을 새로 고쳐 주세요 — 서버 판이 바뀌었습니다(보낼 글은 그대로 남아 있습니다)", true, null], text);
  }
  const xss = '<img src=x onerror="alert(1)"> \'따옴표\'';
  const item = { id: "xss00001", at: stamp(NOW), date: "2026-11-25", time: "10:00", place: "", sid: "S99", name: "<b>이</b>", body: xss, v: 3, bad: false, scope: "전체",
    urgent: false, need: false, to: [{ id: me.id, name: me.name, on: true }], adds: [], acks: [], dones: [], close: null };
  A.net.raw = () => ({ status: 200, text: j3({ ok: true, me, items: [item], team: [{ id: "S99", name: "<i>팀</i>", team: "교사" }], phrases: [{ cat: "<b>", text: "<script>x</script>" }] }) });
  await A.ho.sync();
  // 확정 판 다름(2·3·5) 뒤에는 목록을 받아도 새로 고칠 때까지 띠가 남음(BGSEND 감사 지적)
  assert.deepEqual([A.S.lastErr, A.S.protoBad, A.S.protoHard], ["앱을 새로 고쳐 주세요 — 서버 판이 바뀌었습니다(보낼 글은 그대로 남아 있습니다)", true, true]);
  assert.deepEqual(A.S.cache.items.map(x => [x.id, x.body, x.name]), [["xss00001", xss, "<b>이</b>"]]);
  assert.deepEqual([A.S.cache.team, A.S.cache.phrases], [[{ id: "S99", name: "<i>팀</i>", team: "교사" }], [{ cat: "<b>", text: "<script>x</script>" }]]);

  A.net.raw = null;
  await A.ho.sync();
  const id = await A.post("다시 켜기 시험");
  const at = A.S.lastOk;
  const A2 = makeClient(s, { store: A.store });
  A2.net.down = true;
  A2.ho.start();
  await A2.flush();
  assert.deepEqual(A2.S.me, me);
  assert.deepEqual(A2.t.view().map(x => x.id), [id]);
  assert.deepEqual(A2.S.cache.team.map(x => x.id), s.staff.map(x => x.id));
  assert.equal(A2.t.statusText(), `마지막 받음 ${P.kstStamp(at).slice(11, 16)} — 연결 안 됨`);

  // 다른 연결 번호의 받아 둔 목록은 쓰지 않음
  const other = JSON.parse(A.store.m.get(K.cache));
  other.cid = OTHER_CF;
  const A3 = makeClient(s, { store: memStore({ [K.cfg]: A.store.m.get(K.cfg), [K.cache]: JSON.stringify(other) }) });
  A3.net.down = true;
  A3.ho.start();
  await A3.flush();
  assert.equal(A3.S.me, null);
  assert.deepEqual(A3.t.view(), []);

  const A4 = makeClient(s, { store: memStore({ [K.cfg]: A.store.m.get(K.cfg), [K.cache]: "{" }) });
  A4.net.down = true;
  A4.ho.start();
  await A4.flush();
  assert.deepEqual([A4.S.on, A4.S.cache], [true, null]);
});

test("여러 탭 — 동기화는 한 번에 하나씩, 잠금이 고장 나도 목록은 받음", async () => {
  const s = boot();
  const L = mutex();
  const T1 = makeClient(s, { locks: L });
  const T2 = makeClient(s, { locks: L, store: T1.store });
  await T1.connect(s.staff[0].code);
  T1.net.gate = deferred();
  await T1.post("탭 시험");
  T2.ho.start();
  await T2.flush();
  assert.equal(T2.net.calls.length, 0);
  T1.net.gate.resolve();
  T1.net.gate = null;
  await T1.flush();
  await T2.flush();
  assert.deepEqual(T2.ops(), ["list"]);
  assert.equal(hoRows(s).length, 1);
  assert.equal(L.max["handover-sync"], 1);
  assert.equal(L.max["handover-outbox"], 1);
  assert.deepEqual([...new Set(L.names)].sort(), ["handover-compose", "handover-outbox", "handover-sync"]);
  for (const mode of ["throw", "reject", "after"]) {
    const c = makeClient(s, { locks: mutex(mode) });
    await c.connect(s.staff[1].code);
    assert.deepEqual(c.ops(), ["list"], mode);
    // 늦게 오류를 내는 잠금(이미 돌았음)은 글도 올림, 아예 안 도는 잠금이면 글 쓰기를 열지 않음(다른 창 탓으로 알리지 않음)
    if (mode === "after") await c.post("잠금 " + mode);
    else {
      assert.equal(await c.t.openCompose(), "글 쓰기를 열지 못했습니다(탭 사이 잠금 오류) — 앱을 다시 열어 주세요", mode);
      assert.equal(c.t.S.draft, null);
    }
  }
});

test("두 탭 — 보낼 목록·못 보낸 글은 언제나 handover-outbox 잠금 안에서 고치고, 동시에 넣은 것이 모두 남음", async () => {
  const s = boot();
  const L = mutex();
  const st = memStore();
  const T1 = makeClient(s, { locks: L, store: st });
  const T2 = makeClient(s, { locks: L, store: st });
  await T1.connect(s.staff[0].code);
  T2.ho.start();
  await T2.flush();
  // 다른 사감이 모두에게 올린 조치 필요 글 — 두 탭(같은 사감)이 받는 사람으로 확인·조치 완료
  const B = makeClient(s);
  await B.connect(s.staff[1].code);
  await B.post("먼저 올린 글", { need: true });
  const known = hoRows(s)[0][0];
  await T1.ho.sync();
  // 잠금 밖에서 보낼 목록·못 보낸 글을 쓰면 기록
  const outside = [];
  const set0 = st.set, rm0 = st.remove;
  const guard = k => { if ((k === K.outbox || k === K.failed2) && !L.held("handover-outbox")) outside.push(k); };
  st.set = (k, v) => { guard(k); set0(k, v); };
  st.remove = k => { guard(k); rm0(k); };
  T1.net.down = T2.net.down = true;
  assert.equal(await T1.t.openCompose(), "");
  T1.t.editDraft({ body: "탭1 글", scope: "전체" });
  // 탭1이 쓰는 동안 탭2는 글 쓰기를 열지 못함(같은 초안 열쇠를 덮지 않음) — 새 글도 [다시 쓰기]도
  assert.equal(await T2.t.openCompose(), COMPOSE_BUSY);
  assert.equal(await T2.t.openCompose({ body: "탭2 글", place: "" }), COMPOSE_BUSY);
  assert.equal(T2.t.S.draft, null);
  assert.equal(JSON.parse(st.m.get(K.draft)).body, "탭1 글");
  const all = await Promise.all([T1.t.submitPost(), T1.t.ack(known, "ack"), T2.t.ack(known, "ack"), T2.t.withdraw("wd000001")]);
  assert.deepEqual(all, ["", "", "", ""]);
  await T1.flush();
  // 탭1이 올린 뒤에는 탭2가 열 수 있음
  assert.equal(await T2.t.openCompose({ body: "탭2 글", place: "" }), "");
  T2.t.editDraft({ scope: "전체" });
  assert.equal(await T2.t.submitPost(), "");
  await T1.flush();
  const box = T1.t.peekOutbox();
  assert.deepEqual(box.filter(x => x.op === "post").map(x => x.data.body).sort(), ["탭1 글", "탭2 글"]);
  // 두 탭이 같은 확인을 눌러도 한 건
  assert.deepEqual(box.filter(x => x.op !== "post").map(x => x.oid).sort(), [`a:${known}:ack`, "w:wd000001"]);
  T1.net.down = T2.net.down = false;
  await T1.ho.sync();
  await T2.ho.sync();
  assert.deepEqual(hoRows(s).map(r => r[7]).sort(), ["먼저 올린 글", "탭1 글", "탭2 글"]);
  assert.equal(T1.t.peekOutbox().length, 0);
  // 없는 글 삭제는 조용히 지움(못 보낸 글로 가지 않음)
  assert.deepEqual(T1.t.readFailed2(), []);

  // 같은 글 번호가 이미 보낼 목록에 있으면(잠금을 모르는 옛 판 창이 같은 초안을 올림) — 내용이 같으면 한 건, 다르면 쓰던 글을 남기고 새 번호로
  T1.net.down = T2.net.down = true;
  await T1.flush();
  assert.equal(await T1.t.openCompose(), "");
  T1.t.editDraft({ body: "같은 초안", scope: "전체" });
  const same = T1.t.S.draft.id;
  assert.equal(await T1.t.submitPost(), "");
  await T1.flush();
  assert.equal(await T1.t.openCompose(), "");
  T1.t.S.draft.id = same;
  T1.t.editDraft({ body: "같은 초안", scope: "전체" });
  assert.equal(await T1.t.submitPost(), "");
  assert.equal(JSON.parse(st.m.get(K.outbox)).filter(x => x.oid === "p:" + same).length, 1);
  await T1.flush();
  // 본문이 같아도 받는 사람·조치 필요가 다르면 다른 글
  assert.equal(await T1.t.openCompose(), "");
  T1.t.S.draft.id = same;
  T1.t.editDraft({ body: "같은 초안", scope: "전체", need: true });
  assert.equal(await T1.t.submitPost(), "같은 글이 다른 창에서 먼저 올라갔습니다 — 지금 내용을 새 글로 올리려면 다시 누르세요");
  T1.t.cancelCompose();
  await T1.flush();
  assert.equal(await T1.t.openCompose(), "");
  T1.t.S.draft.id = same;
  T1.t.editDraft({ body: "다른 내용", scope: "전체" });
  assert.equal(await T1.t.submitPost(), "같은 글이 다른 창에서 먼저 올라갔습니다 — 지금 내용을 새 글로 올리려면 다시 누르세요");
  const nid = T1.t.S.draft.id;
  assert.notEqual(nid, same);
  assert.deepEqual([T1.t.S.draft.body, JSON.parse(st.m.get(K.draft)).id], ["다른 내용", nid]);
  assert.deepEqual(JSON.parse(st.m.get(K.outbox)).filter(x => x.oid === "p:" + same).map(x => x.data.body), ["같은 초안"]);
  assert.equal(await T1.t.submitPost(), "");
  assert.equal(st.m.has(K.bad), false);
  T1.net.down = T2.net.down = false;
  await T1.ho.sync();
  assert.deepEqual(hoRows(s).filter(r => r[0] === same).map(r => r[7]), ["같은 초안"]);
  assert.deepEqual(hoRows(s).filter(r => r[0] === nid).map(r => r[7]), ["다른 내용"]);
  assert.deepEqual(outside, []);
  assert.equal(L.max["handover-outbox"], 1);

  // 쓴 직후 잠금을 모르는 다른 창(옛 판)이 보낼 목록을 덮어쓰면 — 다시 읽어 확인하고 쓰던 글은 남김
  T1.net.down = true;
  await T1.flush();
  assert.equal(await T1.t.openCompose(), "");
  T1.t.editDraft({ body: "덮인 글", scope: "전체" });
  const did = T1.t.S.draft.id;
  const set1 = st.set, get1 = st.get;
  let pend = null;
  st.set = (k, v) => { if (k === K.outbox && !pend) pend = { prev: st.m.has(k) ? st.m.get(k) : null }; set1(k, v); };
  st.get = k => {
    const v = get1(k);
    if (k === K.outbox && pend && !pend.done) { pend.done = true; if (pend.prev === null) st.m.delete(k); else st.m.set(k, pend.prev); }
    return v;
  };
  assert.equal(await T1.t.submitPost(), SAVE_FAIL);
  st.set = set1;
  st.get = get1;
  assert.equal(pend.done, true);
  assert.deepEqual([T1.t.S.draft.id, T1.t.S.draft.body, st.json(K.draft).id], [did, "덮인 글", did]);
});

test("저장소 읽기 실패 — 처음부터면 꺼진 것으로, 켜진 중이면 한 번 알리고 글은 남기고 목록 받기는 계속", async () => {
  const s = boot();
  const st = memStore();
  const A = makeClient(s, { store: st });
  await A.connect(s.staff[0].code);
  const c1 = makeClient(s, { store: st });
  st.failGet = true;
  c1.ho.start();
  await c1.flush();
  assert.deepEqual([c1.S.on, c1.net.calls.length], [false, 0]);

  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "읽기 실패 시험", scope: "전체" });
  assert.equal(await A.t.submitPost(), SAVE_FAIL);
  assert.deepEqual(A.log.alert, [READ_FAIL]);
  assert.equal(await A.t.submitPost(), SAVE_FAIL);
  assert.deepEqual(A.log.alert, [READ_FAIL]);
  assert.equal(A.t.S.draft.body, "읽기 실패 시험");
  const lists = () => A.ops().filter(o => o === "list").length;
  const n = lists();
  await A.ho.sync();
  assert.equal(lists(), n + 1);
  st.failGet = false;
  assert.equal(await A.t.submitPost(), "");
  await A.flush();
  assert.equal(hoRows(s).length, 1);
});

test("다른 창에서 끄거나 바꾸면 이 창도 멈춤 — 알림으로, 알림을 놓쳐도 요청 직전에(감사실장 P2-6)", async () => {
  const s = boot();
  const st = memStore();
  const A = makeClient(s, { store: st });
  const code = s.staff[0].code, code2 = s.staff[1].code;
  await A.connect(code);
  assert.equal(A.listeners.size, 1);
  // 같은 태블릿의 다른 창에서 끔 → 알림을 받고 멈춤
  const W = makeClient(s, { store: st });
  assert.equal(W.t.setEnabled(false), "껐습니다");
  assert.equal(A.S.on, true);
  A.fire(K.cfg);
  assert.deepEqual([A.S.on, A.listeners.size, A.timers.size], [false, 0, 0]);
  assert.equal(W.net.calls.length, 0);
  // 다시 켜면 다른 열쇠·전체 지우기 알림에는 그대로
  assert.equal(A.t.setEnabled(true), "켰습니다");
  await A.flush();
  A.fire("dormJournalData_v1");
  A.fire(null);
  assert.deepEqual([A.S.on, A.listeners.size], [true, 1]);

  // 알림 없이 설정이 꺼져 있으면 보내기 직전에 멈추고, 보낼 항목은 남김
  const cfgOn = st.get(K.cfg);
  st.set(K.cfg, JSON.stringify({ ...JSON.parse(cfgOn), enabled: false }));
  const n = A.net.calls.length;
  const id = await A.post("다른 창에서 끈 뒤 글");
  assert.equal(A.net.calls.length, n);
  assert.deepEqual([A.S.on, A.listeners.size, A.timers.size], [false, 0, 0]);
  assert.deepEqual(A.t.peekOutbox().map(x => x.id), [id]);

  // 알림 없이 코드가 바뀌어 있으면 옛 코드로 보내지 않고 새 연결로 다시 켬
  st.set(K.cfg, cfgOn);
  assert.equal(A.t.setEnabled(true), "켰습니다");
  await A.flush();
  assert.equal(hoRows(s).length, 1);
  st.set(K.cfg, JSON.stringify({ ...JSON.parse(cfgOn), code: raw(code2) }));
  const m = A.net.calls.length;
  await A.ho.sync();
  await A.flush();
  const after = A.net.calls.slice(m);
  assert.ok(after.length > 0);
  assert.equal(after.every(c => c.req.code === raw(code2)), true);
  assert.equal(A.S.me.name, "이사감");
  assert.equal(A.listeners.size, 1);
});

test("저장 공간이 모자라면 받아 둔 목록을 비워 보낼 목록을 저장", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  assert.ok(A.store.m.has(K.cache));
  const set0 = A.store.set;
  A.store.set = (k, v) => { if (k === K.outbox && A.store.m.has(K.cache)) throw new Error("저장 공간 부족"); set0(k, v); };
  A.net.down = true;
  const id = await A.post("공간 부족 때 글");
  assert.equal(A.store.m.has(K.cache), false);
  assert.deepEqual(A.t.peekOutbox().map(x => x.id), [id]);
  // 화면의 목록·팀 명단은 남아 끊긴 채로도 다음 글을 씀(받는 사람 계산에 명단이 필요)
  assert.deepEqual(A.S.cache.team.map(x => x.id), [s.staff[0].id, s.staff[1].id]);
  const id2 = await A.post("공간 부족 때 둘째 글");
  assert.deepEqual(A.t.peekOutbox().map(x => x.id), [id, id2]);
  A.store.set = set0;
  A.net.down = false;
  await A.ho.sync();
  assert.equal(hoRows(s).length, 2);
  assert.equal(A.t.peekOutbox().length, 0);
  assert.equal(A.store.m.has(K.cache), true);
});

test("받는 중에 다시 요청이 오면 이어서 돌되 최대 4번", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const before = A.ops().length;
  A.net.onFetch = x => { if (x.op === "list") A.ho.sync(); };
  await A.ho.sync();
  await A.flush();
  assert.deepEqual(A.ops().slice(before), ["list", "list", "list", "list"]);
  assert.equal(A.S.syncing, null);
  A.net.onFetch = null;
  await A.ho.sync();
  assert.equal(A.ops().length, before + 5);
});

test("공용 파일 — 올리기·받기 바이트 같음, 분류·파일을 바꾸면 새 번호, 응답을 잃어도 다시 누르면 한 파일", async () => {
  const s = boot();
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const t = A.t;
  await t.filesLoad(false);
  assert.deepEqual([t.S.F.cats, t.S.F.items, t.S.F.loaded, t.S.F.msg], [["양식", "명단", "규정", "공문", "기타"], [], true, ""]);
  assert.deepEqual(A.net.calls.at(-1).req.data, { cat: "" });
  // 올리기 시도 — 번호는 분류나 파일을 바꿀 때만 새로
  assert.equal(t.startUpload(), "");
  const a = t.S.F.att;
  assert.match(a.id, ID20);
  const id0 = a.id;
  t.setUpCat("양식");
  assert.notEqual(a.id, id0);
  const id1 = a.id;
  t.setUpCat("양식");
  assert.equal(a.id, id1);
  const bytes = Buffer.from(Array.from({ length: 70001 }, (_, i) => (i * 7) % 256));
  assert.equal(await t.setUpFile(file(" 주간 계획.hwp ", bytes)), "");
  assert.notEqual(a.id, id1);
  // 태블릿은 base64를 만들지 않고 읽은 바이트를 그대로 둠(DORM-SHARE-CF)
  assert.deepEqual([a.name, a.size, a.sha, Buffer.from(a.bytes).equals(bytes), "b64" in a, a.msg], ["주간 계획.hwp", bytes.length, sha(bytes), true, false, ""]);
  assert.equal(t.startUpload(), "");
  assert.equal(t.S.F.att, a);
  // 응답을 잃음 → 같은 시도로 다시 누르면 서버에는 한 파일
  A.net.drop = 1;
  assert.equal(await t.doUpload(), "올리지 못했습니다 — 다시 누르세요");
  assert.deepEqual([t.S.F.att, a.msg, t.S.F.busy], [a, "올리지 못했습니다 — 다시 누르세요", ""]);
  assert.equal(await t.doUpload(), "");
  const puts = A.net.calls.filter(c => c.op === "file_put");
  assert.deepEqual(puts.map(c => c.req.data), [0, 1].map(() => ({ id: a.id, cat: "양식", name: "주간 계획.hwp", size: bytes.length, sha: sha(bytes) })));
  // 본문 = 머리 한 줄 + 줄바꿈 + 파일 바이트 그대로
  assert.ok(puts[0].o.body instanceof Uint8Array);
  assert.equal(Buffer.from(puts[0].rest).equals(bytes), true);
  assert.equal(puts[0].o.body.length, Buffer.byteLength(JSON.stringify(puts[0].req)) + 1 + bytes.length);
  const live = [...s.drive.files.values()].filter(x => x.parents.includes(s.props.get("fileFolder")) && !x.trashed);
  assert.equal(live.length, 1);
  assert.equal(t.S.F.att, null);
  assert.equal(A.log.notify.at(-1), "올렸습니다 — 「주간 계획.hwp」");
  await A.flush();
  assert.deepEqual(t.S.F.items.map(i => [i.name, i.cat, i.size, i.by]), [["주간 계획.hwp", "양식", bytes.length, "김사감"]]);
  // 다른 사감이 받음 — 바이트 같음, 요청은 머리 한 줄
  await B.t.filesLoad(false);
  const it = B.t.S.F.items[0];
  assert.equal(await B.t.doDownload(it.id), "");
  const gc = B.net.calls.at(-1);
  assert.deepEqual([gc.op, gc.req.data, gc.rest], ["file_get", { id: it.id }, null]);
  assert.equal(B.saved.length, 1);
  assert.deepEqual([B.saved[0].name, B.saved[0].bytes.equals(bytes)], ["주간 계획.hwp", true]);
  assert.equal(B.log.notify.at(-1), "내려받기를 시작했습니다 — 「주간 계획.hwp」 태블릿의 내려받기 폴더를 확인하세요");
  assert.deepEqual([B.S.F.msg, B.S.F.busy], ["", ""]);
  // 분류 고르기 — 그 분류만 받음
  B.t.pickCat("명단");
  await B.flush();
  assert.deepEqual(B.net.calls.at(-1).req.data, { cat: "명단" });
  assert.deepEqual([B.S.F.cat, B.S.F.items], ["명단", []]);
  // 목록은 저장소에 남기지 않음
  assert.equal([...B.store.m.keys()].some(k => B.store.m.get(k).includes(it.id)), false);
  noLeak(A, s.staff[0].code);
  noLeak(B, s.staff[1].code);
});

test("공용 파일 — 고르기 검사(10MB·형식·빈 파일·읽기 실패), 분류·파일 없이 안 올림, 주고받는 중에는 다른 파일 작업을 막음", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const t = A.t;
  await t.filesLoad(false);
  assert.equal(t.startUpload(), "");
  assert.equal(await t.doUpload(), "분류를 고르세요");
  t.setUpCat("없는 분류");
  assert.equal(await t.doUpload(), "분류를 고르세요");
  t.setUpCat("명단");
  assert.equal(await t.doUpload(), "파일을 고르세요");
  assert.equal(await t.setUpFile(file("큰 파일.pdf", Buffer.alloc(LIM.file + 1))), "파일은 10MB까지입니다");
  assert.equal(t.S.F.att.bytes, null);
  assert.equal(await t.setUpFile(file("실행.exe", Buffer.from("x"))), "허용하는 형식이 아닙니다(한글·PDF·워드·엑셀·파워포인트·글·사진만)");
  assert.equal(await t.setUpFile(file(".pdf", Buffer.from("x"))), "허용하는 형식이 아닙니다(한글·PDF·워드·엑셀·파워포인트·글·사진만)");
  assert.equal(await t.setUpFile(file("빈.txt", Buffer.alloc(0))), "빈 파일은 올릴 수 없습니다");
  assert.equal(await t.setUpFile({ name: "짧음.txt", size: 10, bytes: new Uint8Array(5) }), "파일을 읽지 못했습니다 — 다시 고르세요");
  assert.equal(await t.setUpFile({ name: "오류.txt", size: 3, read: () => Promise.reject(new Error("x")) }), "파일을 읽지 못했습니다 — 다시 고르세요");
  // 읽은 것이 바이트 배열이 아니거나 지문 모양이 어긋나면 올리지 않음
  const sha0 = A.env.sha256;
  assert.equal(await t.setUpFile({ name: "배열.pdf", size: 3, read: () => Promise.resolve([1, 2, 3]) }), "파일을 읽지 못했습니다 — 다시 고르세요");
  A.env.sha256 = () => Promise.resolve("xyz");
  assert.equal(await t.setUpFile(file("지문 이상.pdf", Buffer.from("변환 내용"))), "파일을 읽지 못했습니다 — 다시 고르세요");
  A.env.sha256 = sha0;
  assert.equal(t.S.F.att.bytes, null);
  assert.equal(await t.doUpload(), "파일을 고르세요");
  assert.equal(await t.setUpFile(file("딱 10MB.pdf", Buffer.alloc(LIM.file, 1))), "");
  assert.equal(t.S.F.att.size, LIM.file);
  // 고른 파일을 지움(빈 선택)
  assert.equal(await t.setUpFile(null), "");
  assert.deepEqual([t.S.F.att.name, t.S.F.att.bytes], ["", null]);
  // 고르는 사이 다른 파일을 고르면 먼저 것은 버림(늦게 끝난 읽기가 덮지 않음)
  const slow = deferred();
  const p1 = t.setUpFile({ name: "늦게.pdf", size: 3, read: () => slow.promise });
  assert.equal(await t.setUpFile(file("가.pdf", Buffer.from("가 내용"))), "");
  slow.resolve(new Uint8Array([1, 2, 3]));
  assert.equal(await p1, "");
  assert.equal(t.S.F.att.name, "가.pdf");
  // 올리는 중 — 다른 파일 작업·취소·바꾸기를 막음
  A.net.gate = deferred();
  const up = t.doUpload();
  assert.equal(t.S.F.busy, "put");
  assert.equal(await t.doUpload(), FILE_BUSY);
  assert.equal(await t.doDownload("drv00000001XyZ"), FILE_BUSY);
  assert.equal(t.startUpload(), FILE_BUSY);
  assert.equal(t.cancelUpload(), "");
  assert.ok(t.S.F.att);
  t.setUpCat("양식");
  assert.equal(t.S.F.att.cat, "명단");
  assert.equal(await t.setUpFile(file("나.pdf", Buffer.from("나"))), "");
  assert.equal(t.S.F.att.name, "가.pdf");
  A.net.gate.resolve();
  A.net.gate = null;
  assert.equal(await up, "");
  await A.flush();
  assert.equal(t.S.F.items[0].name, "가.pdf");
  // 받는 중에도 막음
  A.net.gate = deferred();
  const dl = t.doDownload(t.S.F.items[0].id);
  assert.equal(t.S.F.busy, "get");
  assert.equal(t.startUpload(), FILE_BUSY);
  assert.equal(await t.doDownload(t.S.F.items[0].id), FILE_BUSY);
  A.net.gate.resolve();
  A.net.gate = null;
  assert.equal(await dl, "");
  assert.equal(A.saved.length, 1);
  assert.equal(A.saved[0].bytes.toString(), "가 내용");
  // 시도는 [취소]로 버림
  assert.equal(t.startUpload(), "");
  assert.equal(t.cancelUpload(), "");
  assert.equal(t.S.F.att, null);
  // 없는 파일 받기는 아무것도 하지 않음
  const n = A.net.calls.length;
  assert.equal(await t.doDownload("drv99999999XyZ"), "");
  assert.equal(A.net.calls.length, n);
});

test("공용 파일 — 서버 문구·이상한 받은 파일·저장 실패, 끄거나 코드가 막히면 결과를 버림", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const t = A.t;
  await t.filesLoad(false);
  assert.equal(t.startUpload(), "");
  t.setUpCat("양식");
  await t.setUpFile(file("서식.hwp", Buffer.from("서식 내용")));
  assert.equal(await t.doUpload(), "");
  await A.flush();
  const it = t.S.F.items[0];
  const me = { id: s.staff[0].id, name: "김사감" };
  const resp = o => () => ({ status: 200, text: JSON.stringify({ proto: 5, ...o }) });
  // 받기 성공 — 바이트 + 메타 머리글(DORM-SHARE-CF)
  const getResp = (meta, bytes = Buffer.from("abc"), metaRaw) => () => ({ status: 200, bin: bytes, meta: { proto: 5, ...meta }, metaRaw });
  const okGet = { ok: true, me, name: "서식.hwp", size: 3, sha256: sha("abc") };
  A.net.raw = resp({ ok: false, error: "busy", message: "지금 파일을 주고받는 사람이 많습니다 — 잠시 뒤 다시 누르세요" });
  assert.equal(await t.doDownload(it.id), "지금 파일을 주고받는 사람이 많습니다 — 잠시 뒤 다시 누르세요");
  A.net.raw = resp({ ok: false, error: "busy" });
  assert.equal(await t.doDownload(it.id), "받지 못했습니다 — 잠시 뒤 다시 누르세요");
  A.net.raw = resp({ ok: false, error: "bad", message: "파일이 없습니다 — 목록을 새로 받으세요" });
  assert.equal(await t.doDownload(it.id), "파일이 없습니다 — 목록을 새로 받으세요");
  assert.equal(t.S.F.msg, "파일이 없습니다 — 목록을 새로 받으세요");
  A.net.raw = null;
  A.net.down = true;
  assert.equal(await t.doDownload(it.id), "받지 못했습니다 — 연결을 확인하고 다시 누르세요");
  A.net.down = false;
  const ODD = "받은 파일이 이상합니다 — 다시 누르세요";
  // 메타와 바이트가 어긋나면(이름·크기·지문) 저장하지 않음
  for (const [bad, bytes] of [[{ name: "서식.exe" }], [{ name: " 서식.hwp" }], [{ size: 4 }], [{ size: 0, sha256: sha("") }, Buffer.alloc(0)], [{ sha256: sha("abd") }],
    [{}, Buffer.from("abd")], [{ size: LIM.file + 1 }]]) {
    A.net.raw = getResp({ ...okGet, ...bad }, bytes);
    assert.equal(await t.doDownload(it.id), ODD, JSON.stringify(bad));
  }
  // 메타 모양이 틀림(지문 아님·머리글 깨짐) · 바이트 없는 성공 JSON — 이상한 응답
  for (const raw of [getResp({ ...okGet, sha256: "xyz" }), getResp(okGet, undefined, "!!!!"), resp(okGet), resp({ ...okGet, b64: Buffer.from("abc").toString("base64") })]) {
    A.net.raw = raw;
    assert.equal(await t.doDownload(it.id), "받지 못했습니다 — 잠시 뒤 다시 누르세요");
  }
  // 메타에 판이 없으면 판 안내(확정 아님 — 연결은 그대로)
  A.net.raw = () => ({ status: 200, bin: Buffer.from("abc"), meta: { ...okGet } });
  assert.equal(await t.doDownload(it.id), "앱을 새로 고쳐 주세요 — 서버 판이 바뀌었습니다(보낼 글은 그대로 남아 있습니다)");
  assert.equal(A.saved.length, 0);
  A.net.raw = getResp(okGet);
  A.net.saveFail = true;
  assert.equal(await t.doDownload(it.id), "저장하지 못했습니다 — 다시 누르세요");
  A.net.saveFail = false;
  assert.equal(await t.doDownload(it.id), "");
  assert.deepEqual([A.saved.length, A.saved[0].bytes.toString()], [1, "abc"]);
  A.net.raw = resp({ ok: false, error: "bad", message: "공간이 찼습니다 — 운영자에게 알려 주세요" });
  assert.equal(t.startUpload(), "");
  t.setUpCat("양식");
  await t.setUpFile(file("또.pdf", Buffer.from("또")));
  assert.equal(await t.doUpload(), "공간이 찼습니다 — 운영자에게 알려 주세요");
  A.net.raw = resp({ ok: false, error: "busy", message: "앞선 올리기가 아직 끝나지 않았습니다 — 잠시 뒤 다시 누르세요" });
  assert.equal(await t.doUpload(), "앞선 올리기가 아직 끝나지 않았습니다 — 잠시 뒤 다시 누르세요");
  A.net.raw = resp({ ok: true, me, file: { id: "x" } });
  assert.equal(await t.doUpload(), "올리지 못했습니다 — 다시 누르세요");
  A.net.raw = null;
  assert.ok(t.S.F.att);
  // 올리기 창이 열려 있으면 받기를 막음(두 파일 작업이 겹치지 않게) — 닫으면 받을 수 있음
  assert.equal(await t.doDownload(it.id), UP_OPEN);
  assert.equal(t.cancelUpload(), "");
  assert.equal(t.S.F.att, null);

  // 받는 중 끄면 저장하지 않음
  A.net.gate = deferred();
  const dl = t.doDownload(it.id);
  assert.equal(t.setEnabled(false), "껐습니다");
  A.net.gate.resolve();
  A.net.gate = null;
  assert.equal(await dl, "");
  assert.equal(A.saved.length, 1);
  assert.equal(t.S.F.att, null);
  assert.equal(t.setEnabled(true), "켰습니다");
  await A.flush();
  await t.filesLoad(false);
  // 올리는 중 끄면 — 늦게 온 성공도 반영·알림·목록 다시 받기를 하지 않음
  assert.equal(t.startUpload(), "");
  t.setUpCat("양식");
  await t.setUpFile(file("끄기 전.pdf", Buffer.from("y")));
  A.net.gate = deferred();
  const up0 = t.doUpload();
  assert.equal(t.setEnabled(false), "껐습니다");
  const n0 = A.net.calls.length, say0 = A.log.notify.length;
  A.net.gate.resolve();
  A.net.gate = null;
  assert.equal(await up0, "");
  await A.flush();
  assert.deepEqual([A.net.calls.length, A.log.notify.slice(say0), t.S.F.items, t.S.F.att], [n0, [], [], null]);
  assert.equal(t.setEnabled(true), "켰습니다");
  await A.flush();
  await t.filesLoad(false);
  // 올리는 중 사감이 중지되면 — 받은 목록·파일 목록·시도를 버림
  assert.equal(t.startUpload(), "");
  t.setUpCat("양식");
  await t.setUpFile(file("중지 전.pdf", Buffer.from("x")));
  A.net.gate = deferred();
  const up = t.doUpload();
  const x = s.staff[0];
  s.sheet("사감").put(2, [x.id, x.name, x.code, "중지", x.made]);
  A.net.gate.resolve();
  A.net.gate = null;
  assert.equal(await up, "");
  assert.deepEqual([t.S.me, t.S.F.att, t.S.F.items, t.S.F.loaded, A.S.authBlocked === A.S.cid], [null, null, [], false, true]);
  // 목록 받기 중 코드가 막혀도 같음
  s.sheet("사감").put(2, [x.id, x.name, x.code, "사용", x.made]);
  await A.ho.sync();
  await t.filesLoad(false);
  assert.equal(t.S.F.loaded, true);
  s.sheet("사감").put(2, [x.id, x.name, x.code, "중지", x.made]);
  await t.filesLoad(false);
  assert.deepEqual([t.S.me, t.S.F.loaded, t.S.F.cats], [null, false, []]);
});

test("공용 파일 목록 — 100개씩 [더 보기], 옛 분류, 늦게 온 목록은 버림, 이상한 항목은 뺌", async () => {
  const s = boot();
  const fid = s.props.get("fileFolder");
  for (let i = 0; i < 130; i++) s.drive.addFile({ parents: [fid], size: 5, name: `f${i}.pdf`, appProperties: { hoId: "h" + i, cat: "양식", by: "S01" } });
  s.drive.addFile({ parents: [fid], size: 5, name: "옛 파일.pdf", appProperties: { hoId: "y", cat: "옛 분류", by: "S09" } });
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const t = A.t;
  await t.filesLoad(true);
  assert.equal(A.ops().includes("files"), false);
  await t.filesLoad(false);
  assert.equal(t.S.F.items.length, 100);
  assert.ok(t.S.F.next);
  assert.deepEqual(t.S.F.old, ["옛 분류"]);
  await t.filesLoad(true);
  assert.equal(A.net.calls.at(-1).req.data.page.length > 0, true);
  assert.equal(t.S.F.items.length, 131);
  assert.equal(new Set(t.S.F.items.map(i => i.id)).size, 131);
  assert.equal(t.S.F.next, "");
  assert.deepEqual(t.S.F.old, ["옛 분류"]);
  // 늦게 온 목록은 버림 — 분류를 바꾼 뒤 앞 요청이 늦게 닿아도 새 분류 목록이 남음
  A.net.gate = deferred();
  t.pickCat("양식");
  const g = A.net.gate;
  A.net.gate = null;
  t.pickCat("옛 분류");
  await A.flush();
  assert.deepEqual(t.S.F.items.map(i => i.name), ["옛 파일.pdf"]);
  g.resolve();
  await A.flush();
  assert.deepEqual([t.S.F.cat, t.S.F.items.map(i => i.name)], ["옛 분류", ["옛 파일.pdf"]]);
  // 이상한 항목·분류는 빼고 보여 줌
  const me = { id: s.staff[0].id, name: "김사감" };
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ proto: 5, ok: true, me, cats: ["양식", "", 5, "양식"], oldCats: ["양식", "옛것"], next: "bad page!", items: [{ id: "drv00000001XyZ", name: "가.pdf", cat: "양식", size: 3, by: "김", at: "" }, { id: "x" }, null] }) });
  await t.filesLoad(false);
  assert.deepEqual([t.S.F.cats, t.S.F.old, t.S.F.next, t.S.F.items.map(i => i.name)], [["양식"], ["옛것"], "", ["가.pdf"]]);
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ proto: 5, ok: true, me, cats: [] }) });
  await t.filesLoad(false);
  assert.equal(t.S.F.msg, "서버 응답이 이상합니다");
  A.net.raw = null;
  A.net.down = true;
  await t.filesLoad(false);
  assert.equal(t.S.F.msg, "연결 안 됨");
});

test("화면 — 업무 공유 단추·알림 창·전체 화면 보드(머리줄·거르기·팀원 판·카드), 쓰는 글은 다시 그려도 같은 칸, 보내는 중 글은 맨 위, 못 보낸 글, 파일 탭", async () => {
  const s = boot();
  const fid = s.props.get("fileFolder");
  for (let i = 0; i < 101; i++) s.drive.addFile({ parents: [fid], size: 5, name: `f${i}.pdf`, appProperties: { hoId: "h" + i, cat: "양식", by: "S02" } });
  s.drive.addFile({ parents: [fid], size: 5, name: "옛 파일.pdf", appProperties: { hoId: "y", cat: "옛 분류", by: "S02" } });
  const B = makeClient(s);
  await B.connect(s.staff[1].code);
  await B.post("이사감이 먼저 쓴 글");
  const doc = fakeDoc();
  const tb = doc.createElement("div");
  tb.className = "toolbar";
  doc.body.appendChild(tb);
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  const hb = doc.getElementById("ho-btn");
  assert.equal(hb.parentNode, tb);
  assert.equal(hb.textContent, "📨 업무 공유1");
  assert.equal(doc.getElementById("ho-badge").className, "ho-badge show");
  // 첫 받기 뒤 확인 안 한 글 알림 창
  await A.tick(LIM.popupDelay);
  const pop = doc.getElementById("ho-pop");
  assert.ok(pop.classList.contains("show"));
  assert.equal(doc.text("ho-pop-text"), "확인 안 한 글 1건");
  doc.buttons(pop, "나중에")[0].click();
  assert.equal(pop.classList.contains("show"), false);
  // 보드 열기 — 전체 화면, 머리줄(나·소속·받은 시각), 거르기 줄(전체 켜짐·나에게 수), 파일 쪽은 숨김
  hb.click();
  await A.flush();
  const ov = doc.getElementById("ho-inbox");
  assert.ok(ov.classList.contains("show"));
  assert.equal(ov.className.split(" ").includes("ho-full"), true);
  assert.equal(doc.text("ho-who"), "김사감 · 사감");
  assert.match(doc.text("ho-stat"), /^받음 \d{2}:\d{2}$/);
  assert.equal(doc.text("ho-band"), "");
  assert.deepEqual(["ho-f-all", "ho-f-me", "ho-f-open", "ho-tab-file"].map(doc.text), ["전체", "나에게 1", "미조치", "📁 공용 파일"]);
  assert.deepEqual(["ho-f-all", "ho-f-me", "ho-tab-file"].map(id => doc.getElementById(id).className), ["ho-fbtn on", "ho-fbtn", "ho-fbtn"]);
  assert.equal(doc.getElementById("ho-file-pane").style.display, "none");
  assert.equal(doc.getElementById("ho-c-open").style.display, "");
  // 팀원 판 — 소속 줄, 나는 (나), 나에게 보낸 확인 안 한 수
  const team = doc.getElementById("ho-team");
  assert.deepEqual(doc.byClass(team, "ho-trow").map(r => r.textContent), ["사감김사감(나)이사감1"]);
  // 카드 — 작성자 → 받는 곳 · 날짜, 확인 현황
  const inBody = doc.getElementById("ho-in-body");
  const c0 = doc.byClass(inBody, "ho-card")[0];
  assert.match(doc.byClass(c0, "ho-from")[0].textContent, /^이사감 → 전체 1명 · \d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(doc.byClass(c0, "ho-acks")[0].textContent, "확인 0/1 · 대기 1");
  assert.equal(c0.className, "ho-card unread");
  doc.buttons(inBody, "확인했어요")[0].click();
  await A.flush();
  assert.equal(doc.getElementById("ho-badge").className, "ho-badge");
  assert.equal(doc.text("ho-f-me"), "나에게");
  assert.equal(doc.byClass(doc.byClass(doc.getElementById("ho-in-body"), "ho-card")[0], "ho-acks")[0].textContent, "확인 1/1");
  // 글 쓰기 — 쓰는 동안은 목록 대신 쓰기 칸(떠 있는 단추·찾기 칸은 숨김), 입력은 초안으로, 다시 그려도 같은 칸
  doc.getElementById("ho-c-open").click();
  await A.flush();
  assert.deepEqual([doc.getElementById("ho-in-body").style.display, doc.getElementById("ho-c-open").style.display, doc.getElementById("ho-q").style.display], ["none", "none", "none"]);
  assert.equal(doc.getElementById("ho-f-all").className, "ho-fbtn");
  const ta = doc.getElementById("ho-c-text");
  ta.value = "쓰는 중인 글";
  ta.fire("input");
  assert.equal(A.S.draft.body, "쓰는 중인 글");
  await A.ho.sync();
  A.t.renderInbox();
  assert.equal(doc.getElementById("ho-c-text"), ta);
  // 받는 사람 — 고르기 전에는 안내 줄과 꺼진 단추, 고르면 몇 명에게 가는지
  assert.deepEqual([doc.text("ho-c-note"), doc.getElementById("ho-c-send").disabled], ["받는 사람을 고르세요", true]);
  // 직접 고르기 — 아직 아무도 안 고름, 묶음(교사)에 다른 팀원이 없음
  doc.getElementById("ho-c-s-직접").click();
  assert.deepEqual([doc.text("ho-c-note"), doc.getElementById("ho-c-send").disabled, doc.byClass(doc.getElementById("ho-c-to"), "ho-pc").map(c => c.textContent)], ["받는 사람을 골라 주세요", true, ["이사감"]]);
  assert.equal(await A.t.submitPost(), "받는 사람을 골라 주세요");
  // 고르면 누가 보는지 — 새 서버에는 시트가 없음, 운영자(서버 기록)
  const chip = () => doc.byClass(doc.getElementById("ho-c-to"), "ho-pc")[0];
  chip().click();
  assert.equal(doc.text("ho-c-note"), "이사감과 나만 봅니다(운영자는 열람 가능). 1명에게 확인을 요청합니다.");
  chip().click();
  assert.equal(doc.text("ho-c-note"), "받는 사람을 골라 주세요");
  doc.getElementById("ho-c-s-교사").click();
  assert.deepEqual([doc.text("ho-c-note"), doc.getElementById("ho-c-send").disabled], ["받는 사람이 없습니다 — 다시 골라 주세요", true]);
  doc.getElementById("ho-c-s-전체").click();
  await A.flush();
  assert.deepEqual([doc.text("ho-c-note"), doc.text("ho-c-send"), doc.getElementById("ho-c-send").disabled], ["팀원 모두(1명)가 봅니다. 1명에게 확인을 요청합니다.", "1명에게 올리기", false]);
  assert.equal(doc.getElementById("ho-c-text"), ta);
  // 보내는 중 글 두 개 — 나중에 넣은 것이 위, 다른 사람 글보다 위
  A.net.down = true;
  doc.getElementById("ho-c-send").click();
  await A.flush();
  assert.equal(doc.getElementById("ho-c-text"), null);
  assert.deepEqual([doc.getElementById("ho-in-body").style.display, doc.getElementById("ho-c-open").style.display], ["", ""]);
  await A.post("둘째 글");
  const cards = () => doc.byClass(doc.getElementById("ho-in-body"), "ho-card").map(c => doc.byClass(c, "ho-body")[0].textContent);
  assert.deepEqual(cards(), ["둘째 글", "쓰는 중인 글", "이사감이 먼저 쓴 글"]);
  assert.match(doc.byClass(doc.getElementById("ho-in-body"), "ho-card")[0].textContent, /보내는 중/);
  // 못 보낸 글 — [다시 쓰기]는 쓰기 칸을 채우고(쓰는 동안 목록은 숨김), [버리기]는 묻고 지움, 옛 기록은 [지우기]만
  A.store.m.set(K.failed2, JSON.stringify([{ op: "post", id: id20("fail"), body: "못 보낸 원문", place: "태하관", urgent: true, need: false, msg: "날짜는 14일 전부터 내일까지만 됩니다", at: 5, cid: A.S.cid }]));
  A.store.m.set(K.failed, JSON.stringify([{ op: "post", id: "old00001", kind: "", snip: "예전 글", msg: "m", at: 1 }]));
  A.t.renderInbox();
  const ib = doc.getElementById("ho-in-body");
  assert.match(ib.textContent, /보내지 못한 것 1건 — 다시 쓰거나 버려 주세요/);
  assert.match(ib.textContent, /글 「못 보낸 원문」 — 날짜는 14일 전부터 내일까지만 됩니다/);
  assert.match(ib.textContent, /예전에 보내지 못한 것 1건 — 말로 전달하세요/);
  doc.buttons(ib, "다시 쓰기")[0].click();
  await A.flush();
  assert.equal(doc.getElementById("ho-c-text").value, "못 보낸 원문");
  assert.equal(doc.getElementById("ho-c-place").value, "태하관");
  assert.deepEqual([A.S.draft.urgent, A.S.draft.scope, doc.text("ho-c-urg")], [true, "", "✔ 긴급"]);
  assert.equal(doc.getElementById("ho-in-body").style.display, "none");
  A.answers.push(true);
  assert.equal(A.t.cancelCompose(), "");
  await A.flush();
  A.answers.push(true);
  doc.buttons(doc.getElementById("ho-in-body"), "버리기")[0].click();
  await A.flush();
  assert.equal(A.log.confirm.at(-1), "이 글을 버릴까요? 되돌릴 수 없습니다.");
  assert.doesNotMatch(doc.getElementById("ho-in-body").textContent, /보내지 못한 것 1건 — 다시 쓰거나/);
  assert.deepEqual(A.t.readFailed2(), []);
  doc.buttons(doc.getElementById("ho-in-body"), "지우기")[0].click();
  assert.doesNotMatch(doc.getElementById("ho-in-body").textContent, /예전에 보내지 못한/);
  assert.equal(A.store.m.has(K.failed), false);
  // 파일 탭 — 분류 칩(옛 분류는 점선), 100개 뒤 [더 보기], 올리기 칸, 받기, 떠 있는 [글 쓰기]는 숨김
  A.net.down = false;
  doc.getElementById("ho-tab-file").click();
  await A.flush();
  assert.deepEqual([doc.getElementById("ho-post-pane").style.display, doc.getElementById("ho-tab-file").className, doc.getElementById("ho-f-all").className, doc.getElementById("ho-c-open").style.display],
    ["none", "ho-fbtn on", "ho-fbtn", "none"]);
  const fl = () => doc.getElementById("ho-files");
  const chips = doc.byClass(fl(), "ho-chip");
  assert.deepEqual(chips.map(c => c.textContent), ["전체", "양식", "명단", "규정", "공문", "기타", "옛 분류"]);
  assert.deepEqual([chips[0].className, chips[6].className], ["ho-chip on", "ho-chip old"]);
  assert.equal(doc.byClass(fl(), "ho-file").length, 100);
  assert.equal(doc.byClass(fl(), "ho-status")[0].textContent, "파일 100개 이상");
  doc.buttons(fl(), "더 보기")[0].click();
  await A.flush();
  assert.equal(doc.byClass(fl(), "ho-file").length, 102);
  assert.equal(doc.buttons(fl(), "더 보기").length, 0);
  // 파일 목록 다시 받기는 머리줄 [새로 받기] 하나(파일 칸 안에 따로 두지 않음)
  assert.equal(doc.buttons(fl(), "새로 받기").length, 0);
  const nFiles = A.ops().filter(o => o === "files").length;
  doc.getElementById("ho-refresh").click();
  await A.flush();
  assert.equal(A.ops().filter(o => o === "files").length, nFiles + 1);
  doc.buttons(fl(), "＋ 파일 올리기")[0].click();
  const sel = doc.getElementById("ho-up-cat");
  assert.deepEqual(sel.kids.map(o => o.textContent), ["분류 고르기", "양식", "명단", "규정", "공문", "기타"]);
  sel.value = "공문";
  sel.fire("change");
  const inp = doc.getElementById("ho-up-file");
  assert.equal(inp.getAttribute("accept"), H.EXTS.map(e => "." + e).join(","));
  // 기본 파일 칸은 숨기고 같은 칸을 여는 단추로 고름
  assert.equal(inp.style.cssText, "display:none");
  const pick = () => doc.getElementById("ho-up-pick");
  assert.deepEqual([pick().tagName, pick().getAttribute("for"), pick().textContent], ["label", "ho-up-file", "📎 파일 고르기"]);
  inp.files = [file("공문 양식.pdf", Buffer.from("공문 내용"))];
  inp.fire("change");
  await A.flush();
  assert.match(fl().textContent, /공문 양식\.pdf · 13B/);
  assert.equal(pick().textContent, "📎 다른 파일 고르기");
  const upBtn = doc.buttons(fl(), "올리기")[0];
  assert.equal(upBtn.getAttribute("disabled"), null);
  upBtn.click();
  await A.flush();
  assert.equal(A.log.notify.at(-1), "올렸습니다 — 「공문 양식.pdf」");
  const row = doc.byClass(fl(), "ho-file")[0];
  assert.equal(doc.byClass(row, "ho-fname")[0].textContent, "공문 양식.pdf");
  doc.buttons(row, "받기")[0].click();
  await A.flush();
  assert.deepEqual([A.saved.length, A.saved[0].name, A.saved[0].bytes.toString()], [1, "공문 양식.pdf", "공문 내용"]);
  // 거르기를 누르면 글 쪽으로 돌아옴
  doc.getElementById("ho-f-all").click();
  await A.flush();
  assert.deepEqual([doc.getElementById("ho-post-pane").style.display, doc.getElementById("ho-file-pane").style.display, doc.getElementById("ho-f-all").className], ["", "none", "ho-fbtn on"]);
  // 내 글의 [삭제] — 묻는 말은 시트가 아니라 서버 기록, 취소하면 아무것도 보내지 않음
  await A.ho.sync();
  A.t.renderInbox();
  const myCard = doc.byClass(doc.getElementById("ho-in-body"), "ho-card").find(c => doc.byClass(c, "ho-body")[0].textContent === "둘째 글");
  A.answers.push(false);
  const nc0 = A.net.calls.length;
  doc.buttons(myCard, "삭제")[0].click();
  await A.flush();
  assert.deepEqual([A.log.confirm.at(-1), A.net.calls.length], ["이 글을 모두에게서 지울까요? 서버에는 기록이 남습니다.", nc0]);
  // 설정 화면 — 끊긴 동안과 다시 연결된 뒤
  A.net.down = true;
  await A.ho.sync();
  const host = doc.createElement("div");
  host.setAttribute("id", "ho-settings");
  doc.body.appendChild(host);
  A.ho.renderSettings();
  assert.equal(doc.text("ho-set-status"), "상태: 김사감 님 — 연결 안 됨");
  A.net.down = false;
  await A.ho.sync();
  assert.match(host.textContent, /^📨 업무 공유/);
  assert.match(host.textContent, /글은 올릴 때 고른 사람만 봅니다\(전체를 고르면 모두\)\. 공용 파일은 팀원 모두가 보고, 운영자는 서버 기록에서 모두 봅니다/);
  assert.match(host.textContent, /업무 공유 켜기/);
  assert.equal(doc.text("ho-set-status"), "상태: 김사감 님으로 연결됨");
  assert.equal(doc.text("ho-code-hint"), "저장됨 — 주소나 코드를 바꿀 때 새로 적으세요");
  // 화면 어디에도 '인계'가 없음
  assert.equal(doc.allText().includes("인계"), false);
  // 끄면 단추·창이 사라짐
  assert.equal(A.t.setEnabled(false), "껐습니다");
  assert.deepEqual([doc.getElementById("ho-btn"), doc.getElementById("ho-inbox"), doc.getElementById("ho-pop")], [null, null, null]);
});

test("설정 — 저장 검사·켜고 끄기·연결 바꾸기·지우기·연결 시험", async () => {
  const s = boot();
  const A = makeClient(s);
  const t = A.t;
  const code = s.staff[0].code;
  assert.equal(t.setEnabled(true), "주소와 개인 코드를 먼저 저장하세요");
  assert.equal(t.setEnabled(false), "껐습니다");
  assert.equal(A.store.m.size, 0);
  assert.equal(await t.testConnection(), "주소와 개인 코드를 먼저 저장하세요");
  const URL_MSG = "서버 주소가 맞지 않습니다 — https://worklog-share.○○○.workers.dev 모양이어야 합니다";
  assert.equal(t.saveCfg({ url: "http://x", code }), URL_MSG);
  assert.equal(t.saveCfg(null), URL_MSG);
  // 옛 Apps Script 주소·이름이 다른 Worker는 새로 저장하지 않음(DORM-SHARE-CF)
  for (const u of ["https://script.google.com/macros/s/AKfycbTEST1234567890/exec", "https://other.test-one.workers.dev", URL1 + "/x"]) assert.equal(t.saveCfg({ url: u, code }), URL_MSG, u);
  assert.equal(t.saveCfg({ url: URL1, code: "" }), "개인 코드를 적어 주세요");
  assert.equal(t.saveCfg({ url: URL1, code: "ABC-DEF" }), "개인 코드는 12자입니다(줄표는 빼도 됩니다)");
  assert.equal(t.saveCfg({ url: URL1, code: "ABCD-EFGH-IJKL" }), "개인 코드에 쓰지 않는 글자가 있습니다(영문 I·O, 숫자 0·1은 없습니다)");
  assert.equal(t.saveCfg({ url: URL1, code, place: "가".repeat(31) }), "근무지는 30자까지입니다");
  assert.equal(A.store.m.size, 0);
  // 앞뒤 빈칸·끝 빗금·대문자는 정리해서 저장
  assert.equal(t.saveCfg({ url: ` ${URL1.toUpperCase()}/ `, code: code.toLowerCase(), place: " 태하관 " }), "저장했습니다");
  // 연결 번호(무작위 20자)를 함께 저장 — 받아 둔 목록·초안·못 보낸 글을 이 연결로 묶음(설계 표 24)
  const cfg1 = A.store.json(K.cfg);
  assert.match(cfg1.cid, ID20);
  assert.deepEqual(cfg1, { enabled: false, url: URL1, code: raw(code), place: "태하관", cid: cfg1.cid, sid: "", en: 0 });
  // 꺼진 채로 연결 시험 — 켜지 않고 이름만 확인
  assert.equal(await t.testConnection(), "김사감 님으로 연결됨");
  assert.deepEqual([A.S.on, A.timers.size], [false, 0]);
  // 같은 주소·코드로 근무지만 바꾸면 연결 번호는 그대로, 켜고 꺼도 그대로
  assert.equal(t.saveCfg({ url: URL1, code: "", place: "서현관" }), "저장했습니다");
  assert.deepEqual([A.store.json(K.cfg).code, A.store.json(K.cfg).cid], [raw(code), cfg1.cid]);
  // 주소를 바꿀 때는 코드를 다시 적어야 함(저장된 코드를 새 주소로 보내지 않음 — 결정 10, 규칙 qq)
  assert.equal(t.saveCfg({ url: URL2, code: "", place: "서현관" }), "서버 주소를 바꾸면 개인 코드를 다시 적어 주세요");
  assert.deepEqual([A.store.json(K.cfg).url, A.store.json(K.cfg).cid], [URL1, cfg1.cid]);
  assert.equal(t.setEnabled(true), "켰습니다");
  await A.flush();
  assert.deepEqual([A.S.on, A.S.cid, A.store.json(K.cfg).cid], [true, cfg1.cid, cfg1.cid]);

  A.net.down = true;
  assert.equal(await t.testConnection(), "연결 안 됨 — 인터넷과 서버 주소를 확인하세요");
  A.net.down = false;
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "busy" }) });
  assert.equal(await t.testConnection(), "서버가 바쁩니다 — 잠시 뒤 다시 시험하세요");
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "maint", message: "점검 중입니다 — 잠시 뒤 다시 됩니다" }) });
  assert.equal(await t.testConnection(), "점검 중입니다 — 잠시 뒤 다시 됩니다");
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "bad", message: "요청 형식이 맞지 않습니다" }) });
  assert.equal(await t.testConnection(), "서버가 받지 않았습니다 — 요청 형식이 맞지 않습니다");
  // 판이 다른 서버(옛 서버의 거절 포함)
  for (const o of [{ ok: false, error: "bad", message: "앱을 새로 고쳐 주세요(옛 판에서 온 요청입니다)" }, { proto: 2, ok: true, me: { id: "S01", name: "김사감" }, items: [] }]) {
    A.net.raw = () => ({ status: 200, text: JSON.stringify(o) });
    assert.equal(await t.testConnection(), "앱을 새로 고쳐 주세요 — 서버 판이 바뀌었습니다(보낼 글은 그대로 남아 있습니다)");
  }
  A.net.raw = () => ({ status: 200, text: "<html>" });
  assert.equal(await t.testConnection(), "서버 응답이 이상합니다 — 운영자에게 알려 주세요");
  // 켜진 연결의 코드가 막혔다고 나오면 받은 목록·이름을 바로 지움(감사실장 P3-13)
  assert.ok(A.S.me && A.S.cache && A.store.m.has(K.cache));
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "auth" }) });
  assert.equal(await t.testConnection(), "개인 코드를 확인하세요 — 코드가 틀렸거나 중지된 사감입니다");
  assert.deepEqual([A.S.me, A.S.cache, A.store.m.has(K.cache), A.S.authBlocked === A.S.cid], [null, null, false, true]);
  A.net.raw = null;
  await A.ho.sync();
  assert.deepEqual([A.S.authBlocked, A.S.me.name, A.store.m.has(K.cache)], ["", "김사감", true]);

  // 저장 공간이 없을 때 — 저장·켜기는 실패, 끄기는 먼저 멈추고 공간을 만들어 봄(감사실장 P2-7)
  A.store.failSet = new Set([K.cfg]);
  assert.equal(t.saveCfg({ url: URL1, code }), "설정을 저장하지 못했습니다(저장 공간)");
  assert.equal(t.setEnabled(false), "끄지 못했습니다(저장 공간) — 지금은 멈췄지만 앱을 다시 열면 켜집니다");
  assert.deepEqual([A.S.on, A.timers.size, A.listeners.size, A.S.inflight.size], [false, 0, 0, 0]);
  assert.equal(A.store.json(K.cfg).enabled, true);
  A.store.failSet = null;
  assert.equal(t.setEnabled(true), "켰습니다");
  await A.flush();
  assert.deepEqual([A.S.on, A.listeners.size], [true, 1]);
  assert.ok(A.store.m.has(K.cache));
  // 받은 목록을 비우면 저장되는 경우 — 끄기가 끝까지 됨
  const set0 = A.store.set;
  A.store.set = (k, v) => { if (k === K.cfg && A.store.m.has(K.cache)) throw new Error("저장 공간 부족"); set0(k, v); };
  assert.equal(t.setEnabled(false), "껐습니다");
  assert.deepEqual([A.S.on, A.store.m.has(K.cache), A.store.json(K.cfg).enabled], [false, false, false]);
  A.store.set = set0;
  assert.equal(t.setEnabled(true), "켰습니다");
  await A.flush();
  // 그래도 안 되면 설정을 지워서라도 끔
  A.store.set = (k, v) => { if (k === K.cfg) throw new Error("저장 공간 부족"); set0(k, v); };
  assert.equal(t.setEnabled(false), "껐습니다 — 저장 공간이 부족해 설정을 지웠습니다(다시 켜려면 주소·코드를 다시 적으세요)");
  assert.deepEqual([A.S.on, A.store.m.has(K.cfg), A.timers.size], [false, false, 0]);
  A.store.set = set0;
  assert.equal(t.saveCfg({ url: URL1, code }), "저장했습니다");
  assert.equal(t.setEnabled(true), "켰습니다");
  await A.flush();
  assert.equal(A.S.on, true);

  // 못 보낸 글이 있을 때 연결 바꾸기 — 묻고, 거절하면 그대로
  A.net.down = true;
  await A.post("바꾸기 전 글");
  const code2 = s.staff[1].code;
  A.answers.push(false);
  assert.equal(t.saveCfg({ url: URL1, code: code2 }), "바꾸지 않았습니다");
  assert.equal(A.store.json(K.cfg).code, raw(code));
  assert.match(A.log.confirm.at(-1), /아직 보내지 못한 글이 있을 수 있습니다/);
  assert.ok(A.store.m.has(K.cache));
  const cidBefore = A.store.json(K.cfg).cid;
  A.answers.push(true);
  assert.equal(t.saveCfg({ url: URL1, code: code2 }), "저장했습니다");
  assert.equal(A.store.m.has(K.cache), false);
  // 코드를 바꾸면 새 연결 번호
  assert.match(A.store.json(K.cfg).cid, ID20);
  assert.notEqual(A.store.json(K.cfg).cid, cidBefore);

  // 지우기 — 못 보낸 건수를 알리고, 보낼 목록은 남김
  A.answers.push(false);
  assert.equal(t.clearSettings(), "");
  assert.ok(A.store.m.has(K.cfg));
  assert.match(A.log.confirm.at(-1), /아직 보내지 못한 글이 있으면 남겨 두지만/);
  A.answers.push(true);
  assert.equal(t.clearSettings(), "지웠습니다");
  assert.equal(A.store.m.has(K.cfg), false);
  assert.equal(t.peekOutbox().length, 1);
  assert.deepEqual([A.S.on, A.timers.size], [false, 0]);

  // 꺼진 채 연결 시험 중에 연결을 바꾸거나 지우면 시험 요청을 끊음(감사실장 P2-8)
  A.net.down = false;
  assert.equal(t.saveCfg({ url: URL1, code }), "저장했습니다");
  A.net.hang = true;
  const pt1 = t.testConnection();
  assert.equal(A.S.inflight.size, 1);
  assert.equal(t.saveCfg({ url: URL1, code: code2 }), "저장했습니다");
  assert.equal(A.S.inflight.size, 0);
  assert.match(await pt1, /^연결 안 됨/);
  const pt2 = t.testConnection();
  assert.equal(A.S.inflight.size, 1);
  assert.equal(t.clearSettings(), "지웠습니다");
  assert.equal(A.S.inflight.size, 0);
  assert.match(await pt2, /^연결 안 됨/);
  A.net.hang = false;

  assert.equal(t.saveCfg({ url: URL1, code: "ABCD-EFGH-JKLM" }), "저장했습니다");
  assert.equal(await t.testConnection(), "개인 코드를 확인하세요 — 코드가 틀렸거나 중지된 사감입니다");
  noLeak(A, code);
});

test("연결 시험 단추 — 기다리는 사이 다른 설정 문구가 나오면 늦게 온 결과는 버림", async () => {
  const s = boot();
  const els = { "ho-set-msg": { textContent: "" } };
  const doc = { getElementById: id => els[id] || null, addEventListener() {}, removeEventListener() {}, querySelector: () => null, createElement() { throw new Error("화면 없음"); } };
  const A = makeClient(s, { doc });
  const t = A.t;
  const msg = () => els["ho-set-msg"].textContent;
  assert.equal(t.saveCfg({ url: URL1, code: s.staff[0].code }), "저장했습니다");
  await t.runTest();
  assert.equal(msg(), "김사감 님으로 연결됨");
  // 응답을 기다리는 사이 "지웠습니다"가 나오면 늦게 온 "연결됨"이 덮지 않음
  A.net.gate = deferred();
  const p = t.runTest();
  assert.equal(msg(), "연결 시험 중…");
  t.setMsg("지웠습니다");
  A.net.gate.resolve();
  await p;
  assert.equal(msg(), "지웠습니다");
  // 연결 끊김 결과도 같음
  const g2 = deferred();
  A.net.gate = g2;
  const p2 = t.runTest();
  t.setMsg("");
  A.net.down = true;
  g2.resolve();
  await p2;
  assert.equal(msg(), "");
  A.net.gate = null;
  A.net.down = false;
  // 두 번 눌러도 마지막 시험 결과만
  const g3 = deferred();
  A.net.gate = g3;
  const p3 = t.runTest();
  A.net.gate = null;
  await t.runTest();
  assert.equal(msg(), "김사감 님으로 연결됨");
  t.setMsg("저장했습니다");
  g3.resolve();
  await p3;
  assert.equal(msg(), "저장했습니다");
});

test("브라우저 환경 — 저장소·알림·잠금·번호·지문·내려받기, 시험 손잡이는 시험 때만, 공개 함수는 던지지 않음", async () => {
  const calls = [];
  const ls = new Map();
  const win = {
    localStorage: { getItem: k => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, v), removeItem: k => ls.delete(k) },
    fetch: () => Promise.reject(new Error("x")), setTimeout, clearTimeout, setInterval, clearInterval, AbortController,
    document: null, navigator: {}, alert: m => calls.push(["alert", m]), confirm: () => true, prompt: () => null,
    crypto: globalThis.crypto, TextEncoder, btoa: globalThis.btoa, atob: globalThis.atob
  };
  const env = H.browserEnv(win);
  assert.equal(env.locks, null);
  env.notify("알림");
  win.toast = m => calls.push(["toast", m]);
  env.notify("토스트");
  assert.deepEqual(calls, [["alert", "알림"], ["toast", "토스트"]]);
  env.store.set("k", "v");
  assert.equal(env.store.get("k"), "v");
  env.store.remove("k");
  assert.equal(env.store.get("k"), null);
  const locks = { request() {} };
  assert.equal(H.browserEnv({ ...win, navigator: { locks } }).locks, locks);
  // 다른 창의 설정 변경 알림은 storage 이벤트로 받고, 끌 때 떼어 냄
  const evs = [];
  const f0 = () => {};
  const off = H.browserEnv({ ...win, addEventListener: (ty, f) => evs.push(["add", ty, f]), removeEventListener: (ty, f) => evs.push(["rm", ty, f]) }).listen(f0);
  off();
  assert.deepEqual(evs.map(e => [e[0], e[1], e[2] === f0]), [["add", "storage", true], ["rm", "storage", true]]);
  // 번호 20자·지문
  const r1 = env.randomId(), r2 = env.randomId();
  assert.match(r1, ID20);
  assert.notEqual(r1, r2);
  assert.equal(await env.sha256(URL1), createHash("sha256").update(URL1).digest("hex"));
  const big = new Uint8Array(Array.from({ length: 100003 }, (_, i) => (i * 31) % 256));
  assert.equal(await env.sha256(big), sha(Buffer.from(big)));
  // 태블릿은 base64를 만들지 않음 — 바꾸는 함수가 없음(DORM-SHARE-CF)
  assert.deepEqual(["b64enc" in env, "b64dec" in env], [false, false]);
  assert.deepEqual(await env.readFile({ arrayBuffer: () => Promise.resolve(big.buffer) }), big);
  // 내려받기 — 파일 형식은 octet-stream, 링크로 저장만 하고 주소는 1분 뒤 해제
  const made = [], timers = [];
  let clicked = 0, revoked = null;
  const a = { style: {}, click() { clicked++; }, remove() { made.push("removed"); } };
  class FakeBlob { constructor(parts, o) { this.parts = parts; this.type = o.type; } }
  const env2 = H.browserEnv({
    ...win, Blob: FakeBlob,
    URL: { createObjectURL: b => { made.push(b); return "blob:fake"; }, revokeObjectURL: u => { revoked = u; } },
    setTimeout: (f, ms) => { timers.push(ms); f(); },
    document: { createElement: tg => { assert.equal(tg, "a"); return a; }, body: { appendChild: x => { assert.equal(x, a); } } }
  });
  assert.equal(env2.save(big, "가.pdf"), true);
  assert.deepEqual([made[0].type, made[0].parts[0], a.href, a.download, a.rel, clicked, made[1], timers, revoked],
    ["application/octet-stream", big, "blob:fake", "가.pdf", "noopener", 1, "removed", [LIM.revoke], "blob:fake"]);

  const ho = H.create(env);
  assert.equal(ho._t, undefined);
  assert.equal(ho.version, 2);
  assert.deepEqual(Object.keys(ho).sort(), ["freeSpace", "open", "renderSettings", "start", "sync", "version"]);
  ho.start();
  for (const x of [undefined, null, 5, "x", {}, { id: 5 }]) assert.doesNotThrow(() => { ho.open(x); ho.renderSettings(x); ho.sync(x); });
  await ho.sync();
  const boom = () => { throw new Error("x"); };
  const broken = H.create({ ...env, store: { get: boom, set: boom, remove: boom } });
  assert.doesNotThrow(() => { broken.start(); broken.renderSettings(); broken.open(); });
  assert.equal(broken.freeSpace(), false);
  ls.set(K.cache, "{}");
  assert.equal(ho.freeSpace(), true);
  assert.equal(ls.has(K.cache), false);
  assert.equal(ls.size, 0);
});

test("코드 검사 — HTML을 넣는 길이 없음, '인계'라는 말이 없음, index.html은 일지 공유 호출이 없고 저장 공간 비우기는 남음", () => {
  const src = readFileSync(new URL("../" + HO_FILE, import.meta.url), "utf8");
  for (const sink of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "DOMParser", "createContextualFragment", "srcdoc"]) {
    assert.equal(src.includes(sink), false, "HTML로 넣는 곳: " + sink);
  }
  assert.equal(src.includes("인계"), false);
  // 확인 안 한 수는 단추 모서리에 겹쳐 그림 — 단추 폭을 늘리지 않아 세로 태블릿(800px)에서 도구줄 끝 단추가 잘리지 않음
  const badge = /"\.ho-badge\{([^}]*)\}"/.exec(src)[1];
  assert.ok(badge.includes("position:absolute") && !badge.includes("margin"), badge);
  assert.ok(/"\.tool\.t-ho\{[^}]*position:relative/.test(src));
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.deepEqual([...new Set([...html.matchAll(/Handover\.(\w+)/g)].map(m => m[1]))].sort(), ["freeSpace", "renderSettings", "start", "version"]);
  assert.equal(/Handover\.version===2/.test(html), true);
  assert.equal(/Handover\.version===1/.test(html), false);
  // 업무 공유 스크립트 참조는 따옴표·경로 모양과 상관없이 모두 뽑아 한 건만(옛 판이 남거나 두 번 실리면 실패) — 판 번호·서비스 워커 필수 묶음과의 짝은
  // tests/service-worker.test.mjs가 실제 <script> 요소와 RELEASE로 대조한다(WORKLOG-SW-ATOMIC)
  const hoRefs = t => [...t.matchAll(/handover[^"'`\s>/]*\.js[^"'`\s>]*/g)].map(m => m[0]);
  assert.equal(hoRefs(html).length, 1, hoRefs(html).join());
  assert.equal(html.includes("ho-share"), false);
});

test("근무일지 추가(index.html) — 저장이 실패하면 기록을 빼고 입력·패널을 그대로, 성공하면 지금처럼 비우고 '추가됨'", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const from = html.indexOf("function addJournal(){"), to = html.indexOf("\nfunction renderJournal(", from);
  assert.ok(from > 0 && to > from);
  const run = saveOk => {
    const removed = [], toasts = [], DB = { journal: [{ id: "old" }] };
    let rendered = 0;
    const els = { "jr-body": { value: " 밤 순찰 이상 없음 " }, "jr-kind": { value: "일반" }, "jr-date": { value: "2026-12-04" }, "jr-time": { value: "21:30" },
      "jr-by": { value: " 김사감 " }, "jr-add-panel": { classList: { remove: c => removed.push(c) } } };
    const addJournal = new Function("document", "DB", "save", "toast", "renderJournal", "uid", "todayStr", "nowTime", html.slice(from, to) + "\nreturn addJournal;")(
      { getElementById: id => els[id] }, DB, () => saveOk, m => toasts.push(m), () => rendered++, () => "new1", () => "2026-12-04", () => "21:30");
    addJournal();
    return { DB, body: els["jr-body"].value, removed, toasts, rendered };
  };
  const bad = run(false);
  assert.deepEqual(bad.DB.journal, [{ id: "old" }]);
  assert.equal(bad.body, " 밤 순찰 이상 없음 ");
  assert.deepEqual([bad.removed, bad.toasts, bad.rendered], [[], [], 0]);
  const ok = run(true);
  assert.deepEqual(ok.DB.journal.map(r => r.id), ["new1", "old"]);
  assert.deepEqual(ok.DB.journal[0], { id: "new1", kind: "일반", body: "밤 순찰 이상 없음", date: "2026-12-04", time: "21:30", by: "김사감" });
  assert.deepEqual([ok.body, ok.removed, ok.toasts, ok.rendered], ["", ["show"], ["일지 기록 추가됨"], 1]);
});

// ── 감사실장 final(12-03) 지적 고침 시험 ──
function toolbarDoc() {
  const doc = fakeDoc();
  const tb = doc.createElement("div");
  tb.className = "toolbar";
  doc.body.appendChild(tb);
  return doc;
}

test("연결 바뀜 — 주소·코드를 바꾸면 새 연결 번호, 옛 연결의 받아 둔 목록은 읽지 않고 옛 서버용 글은 보내지 않음(설계 표 24)", async () => {
  const s = boot();
  const code = s.staff[0].code;
  const u1 = URL1, u2 = URL2;
  const servers = { [u1]: s, [u2]: s };
  const st = memStore();
  const A = makeClient(s, { servers, store: st });
  await A.connect(code, { url: u1 });
  const cid1 = A.S.cid;
  assert.match(cid1, ID20);
  assert.deepEqual([A.S.sv, st.json(K.cache).cid, st.json(K.cache).u], [svOf(u1), cid1, u1]);
  A.net.down = true;
  const id = await A.post("첫 주소용 글");
  A.net.down = false;
  // 다른 창이 주소만 바꿈 → 이 창도 새 연결로 다시 켜고, 첫 주소용 글은 못 보낸 글로
  const W = makeClient(s, { servers, store: st });
  const oldCache = st.get(K.cache);
  assert.equal(W.t.saveCfg({ url: u2, code, place: "" }), "저장했습니다");
  const cid2 = st.json(K.cfg).cid;
  assert.notEqual(cid2, cid1);
  // 첫 연결에서 받아 둔 목록이 남아 있어도 새 연결의 것으로 읽지 않음
  st.set(K.cache, oldCache);
  A.fire(K.cfg);
  assert.deepEqual([A.S.on, A.S.cid, A.S.cache, A.S.me], [true, cid2, null, null]);
  await A.flush();
  assert.equal(A.S.sv, svOf(u2));
  assert.equal(A.net.calls.some(c => c.url === u2 && c.op === "post"), false);
  assert.equal(hoRows(s).some(r => r[0] === id), false);
  const f = A.t.readFailed2();
  // 다른 서버용 글의 기록은 그 글을 만든 연결 번호로(지금 연결에서는 내용이 숨겨짐 — 결정 12)
  assert.deepEqual([f.length, f[0].id, f[0].msg, f[0].oid, f[0].sv, f[0].sid, f[0].cid], [1, id, OTHER_BIND, "p:" + id, svOf(u1), s.staff[0].id, cid1]);
  assert.deepEqual([st.json(K.cache).cid, st.json(K.cache).u], [cid2, u2]);

  // 주소·코드가 같아도 연결 번호가 다른 받아 둔 목록은 읽지 않음(설정을 지웠다 다시 적은 경우)
  const stale = st.json(K.cache);
  stale.cid = cid1;
  const B = makeClient(s, { servers, store: memStore({ [K.cfg]: st.get(K.cfg), [K.cache]: JSON.stringify(stale) }) });
  B.net.down = true;
  B.ho.start();
  await B.flush();
  assert.deepEqual([B.S.on, B.S.cid, B.S.cache, B.S.me], [true, cid2, null, null]);
  // 연결 번호가 없는 옛 설정 — 켤 때 새로 만들어 저장
  const old = JSON.parse(st.get(K.cfg));
  delete old.cid;
  const C = makeClient(s, { servers, store: memStore({ [K.cfg]: JSON.stringify(old) }) });
  C.net.down = true;
  C.ho.start();
  await C.flush();
  assert.match(C.S.cid, ID20);
  assert.equal(C.store.json(K.cfg).cid, C.S.cid);
  assert.equal(C.S.on, true);
});

test("잠금을 기다리는 사이 다른 창이 끄거나 사감을 바꾸면 — 글·삭제·파일을 옛 연결로 보내지 않음(감사실장 final)", async () => {
  const s = boot();
  const st = memStore();
  const L = mutex();
  const A = makeClient(s, { store: st, locks: L });
  const code = s.staff[0].code, code2 = s.staff[1].code;
  await A.connect(code);
  const cfgOn = st.get(K.cfg);
  // (1) 보내기 표식을 쓰려고 잠금을 기다리는 사이 끔(알림은 아직 안 옴) → 요청을 보내지 않고 글은 남김
  // (표식이 아직 없는 내 글 — 넣은 뒤 아직 보내 보지 않은 것)
  const id = id20("wait1");
  st.set(K.outbox, JSON.stringify([ox("post", id, { cf: A.S.cid, me: s.staff[0].id, sv: SV1, body: "기다리다 끈 글" })]));
  let arm = 0, rel = null;
  const req0 = L.request;
  L.request = (name, a, b) => { if (name === "handover-outbox" && arm && ++arm === 3) rel = L.hold(name); return req0(name, a, b); };
  arm = 1;
  const p = A.ho.sync();
  await A.flush();
  assert.equal(typeof rel, "function");
  const n = A.net.calls.length;
  st.set(K.cfg, JSON.stringify({ ...JSON.parse(cfgOn), enabled: false }));
  arm = 0;
  rel();
  await p;
  await A.flush();
  assert.equal(A.net.calls.length, n);
  assert.equal(A.S.on, false);
  assert.deepEqual(A.t.peekOutbox().map(x => x.id), [id]);
  assert.equal(hoRows(s).length, 0);

  // (2) 삭제 — 잠금을 기다리는 사이 다른 사감 코드로 바뀌면 삭제를 넣지 않음
  st.set(K.cfg, cfgOn);
  assert.equal(A.t.setEnabled(true), "켰습니다");
  await A.flush();
  assert.equal(hoRows(s)[0][0], id);
  const r1 = L.hold("handover-outbox");
  const wd = A.t.withdraw(id);
  await A.flush();
  st.set(K.cfg, JSON.stringify({ ...JSON.parse(cfgOn), code: raw(code2) }));
  r1();
  assert.equal(await wd, "연결이 바뀌어 삭제하지 않았습니다 — 목록을 다시 확인해 주세요");
  await A.flush();
  assert.equal(A.t.peekOutbox().some(x => x.op === "withdraw"), false);
  assert.equal(A.net.calls.some(c => c.op === "withdraw"), false);
  assert.equal(hoRows(s)[0][8], "정상");
  assert.equal(A.S.me.name, "이사감");

  // (3) 파일 — 읽는 사이 알림 없이 꺼지면 읽은 결과를 받지 않고 멈춤
  const cfgB = st.get(K.cfg);
  await A.t.filesLoad(false);
  assert.equal(A.t.startUpload(), "");
  A.t.setUpCat("양식");
  const slow = deferred();
  const pf = A.t.setUpFile({ name: "명단.pdf", size: 5, read: () => slow.promise });
  st.set(K.cfg, JSON.stringify({ ...JSON.parse(cfgB), enabled: false }));
  slow.resolve(new Uint8Array([1, 2, 3, 4, 5]));
  assert.equal(await pf, "");
  assert.deepEqual([A.S.on, A.S.F.att], [false, null]);
  st.set(K.cfg, cfgB);
  assert.equal(A.t.setEnabled(true), "켰습니다");
  await A.flush();
  // 고른 뒤 알림 없이 꺼져 있으면 올리지 않음
  await A.t.filesLoad(false);
  assert.equal(A.t.startUpload(), "");
  A.t.setUpCat("양식");
  assert.equal(await A.t.setUpFile(file("명단.pdf", Buffer.from("명단 내용"))), "");
  assert.ok(A.S.F.att.bytes);
  const cfg2 = st.get(K.cfg);
  st.set(K.cfg, JSON.stringify({ ...JSON.parse(cfg2), enabled: false }));
  assert.equal(await A.t.doUpload(), "");
  assert.equal(A.net.calls.some(c => c.op === "file_put"), false);
  assert.equal(A.S.on, false);
  assert.equal([...s.drive.files.values()].some(f => f.name === "명단.pdf"), false);
});

test("인증 실패 — 진행 중인 요청을 끊고, 먼저 보낸 목록 요청의 늦은 응답이 막힘을 풀지 못함(감사실장 final)", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  assert.ok(A.S.me && A.S.cache);
  // 목록 요청을 붙잡아 둠
  const g = deferred();
  A.net.gate = g;
  const p = A.ho.sync();
  await A.flush();
  const lc = A.net.calls.at(-1);
  assert.equal(lc.op, "list");
  // 그사이 파일 목록이 코드 막힘(auth)을 받음 — 붙잡힌 목록 요청은 끊음
  A.net.gate = null;
  A.net.raw = req => req.op === "files" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "auth" }) } : null;
  await A.t.filesLoad(false);
  A.net.raw = null;
  assert.deepEqual([A.S.authBlocked !== "", A.S.me, A.S.cache, A.store.m.has(K.cache)], [true, null, null, false]);
  assert.equal(lc.o.signal.aborted, true);
  // 붙잡힌 목록 응답(코드가 막히기 전에 서버가 처리)이 늦게 닿아도 받지 않음
  g.resolve();
  await p;
  await A.flush();
  assert.deepEqual([A.S.authBlocked !== "", A.S.me, A.S.cache, A.store.m.has(K.cache)], [true, null, null, false]);
  assert.equal(A.S.lastErr, "개인 코드를 확인하세요");
});

test("못 보낸 글로 옮기기 — 끊긴 뒤 다시 해도 한 건, 원래 서버·사감 표시, 가득 차면 화면에 내용 없이 보이고 버림(결정 12), [다시 쓰기]는 20건이어도(감사실장 final)", async () => {
  const s = boot(), s2 = boot();
  const servers = { [URL1]: s, [URL2]: s2 };
  const me1 = s.staff[0].id;
  // (1) 옮기다 끊김 — 못 보낸 글에는 적혔는데 보낼 목록에도 남음 → 다시 옮길 때 겹쳐 적지 않고 보낼 목록에서만 지움
  const x1 = { ...ox("post", id20("half"), { me: me1, sv: SV1, at: NOW - 5000 }), att: true };
  const half = { op: "post", id: x1.id, body: x1.data.body, place: "", msg: OTHER_BIND, at: NOW - 1000, oid: x1.oid, sv: SV1, sid: me1 };
  const st = memStore({ [K.outbox]: JSON.stringify([x1]), [K.failed2]: JSON.stringify([half]) });
  const doc = toolbarDoc();
  const A = makeClient(s2, { servers, store: st, doc });
  await A.connect(s2.staff[0].code, { url: URL2 });
  assert.equal(A.t.peekOutbox().length, 0);
  // 판 바꿈 전에 남은 못 보낸 글 — 쓴 사람(서버 주소 지문·사감 ID)이 적힌 것은 지금 연결이 아닌 새 연결 번호(그 사람으로 확인될 때만 보임 — 감사 지적)
  const f1 = A.t.readFailed2();
  assert.deepEqual(f1, [{ ...half, cid: f1[0].cid }]);
  assert.match(f1[0].cid, ID20);
  assert.notEqual(f1[0].cid, A.S.cid);
  // 원래 서버·사감이 다른 못 보낸 글은 내용을 숨기고 [버리기]만
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.ok(doc.allText().includes("글 — 다른 개인 코드로 보내지 못한 것(내용은 숨김"));

  // (2) 못 보낸 글이 20건으로 가득 차면 다른 서버용 글을 옮기지 못함 → 보낼 목록에 남고 화면에 원문 전체·[버리기]
  const more = Array.from({ length: 19 }, (_, i) => ({ op: "post", id: id20("full" + String.fromCharCode(65 + i)), body: "가득 " + i, place: "", msg: "거절", at: NOW + i, oid: "p:" + id20("full" + String.fromCharCode(65 + i)), sv: SV2, sid: s2.staff[0].id }));
  st.set(K.failed2, JSON.stringify([half, ...more]));
  const long = "첫 줄\n둘째 줄 " + "나".repeat(300);
  const x3 = { ...ox("post", id20("stuck"), { me: me1, sv: SV1, body: long }), att: true };
  st.set(K.outbox, JSON.stringify([x3]));
  await A.ho.sync();
  await A.flush();
  assert.deepEqual(A.t.peekOutbox().map(x => x.oid), [x3.oid]);
  assert.deepEqual(A.t.stuckItems().map(x => x.oid), [x3.oid]);
  assert.equal(A.t.readFailed2().length, 20);
  A.t.renderInbox();
  assert.ok(doc.allText().includes("다른 서버·다른 사감용이라 보내지 않은 것 1건"));
  // 다른 사람 것일 수 있어 내용은 숨김(결정 12) — 글은 보낼 목록에 그대로 남아 못 보낸 글에 자리가 나면 그 연결 것으로 옮겨짐
  assert.ok(doc.allText().includes("글(내용은 숨김)"));
  assert.ok(!doc.allText().includes("둘째 줄"));
  A.answers.push(false);
  assert.equal(await A.t.dropStuck(x3.oid), "");
  assert.equal(A.t.peekOutbox().length, 1);
  assert.equal(await A.t.dropStuck(x3.oid), "");
  assert.equal(A.t.peekOutbox().length, 0);
  assert.deepEqual(A.t.stuckItems(), []);
  assert.equal(A.log.confirm.at(-1), "이 항목을 버릴까요? 서버로 보내지 않고 지웁니다.");

  // (3) 20건이 차 있어도 새 글은 막고, [다시 쓰기]는 올릴 수 있음(그 원문 자리를 이어 씀)
  await A.flush();
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "새 글", scope: "전체" });
  assert.equal(await A.t.submitPost(), "못 보낸 글이 20건입니다 — 못 보낸 글을 먼저 정리해 주세요");
  assert.equal(A.t.cancelCompose(), "");
  await A.flush();
  const e = A.t.readFailed2().find(x => x.id === more[0].id);
  assert.equal(await A.t.openCompose({ body: e.body, place: e.place, from: { id: e.id, at: e.at } }), "");
  const nid = A.S.draft.id;
  A.t.editDraft({ scope: "전체" });
  assert.equal(await A.t.submitPost(), "");
  await A.flush();
  assert.equal(hoRows(s2).some(r => r[0] === nid), true);
  assert.equal(A.t.readFailed2().length, 19);
});

test("글 쓰기 칸 — 올리는 중에는 입력 칸을 잠그고, 저장 못 한 초안은 껐다 켜도 남고, 잠금 없는 브라우저는 남은 초안으로도 칸을 열지 않음(감사실장 final)", async () => {
  const s = boot();
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  doc.getElementById("ho-btn").click();
  await A.flush();
  const ov = doc.getElementById("ho-inbox");
  doc.buttons(ov, "✏️ 글 쓰기")[0].click();
  await A.flush();
  const ta = doc.getElementById("ho-c-text"), pl = doc.getElementById("ho-c-place");
  ta.value = "잠글 글";
  ta.fire("input");
  // 받는 사람을 고르기 전에는 [올리기]가 꺼져 있음
  const sendBtn = () => doc.getElementById("ho-c-send");
  assert.equal(sendBtn().disabled, true);
  doc.getElementById("ho-c-s-전체").click();
  await A.flush();
  assert.equal(A.S.draft.scope, "전체");
  assert.deepEqual([sendBtn().disabled, sendBtn().textContent], [false, "1명에게 올리기"]);
  assert.equal(doc.getElementById("ho-c-text"), ta);
  assert.deepEqual([!!ta.readOnly, !!pl.readOnly], [false, false]);
  const rel = A.env.locks.hold("handover-outbox");
  const p = A.t.submitPost();
  await A.flush();
  assert.deepEqual([A.S.posting, !!doc.getElementById("ho-c-text").readOnly, !!doc.getElementById("ho-c-place").readOnly], [true, true, true]);
  rel();
  assert.equal(await p, "");
  await A.flush();
  assert.equal(hoRows(s).at(-1)[7], "잠글 글");

  // 저장 못 한 초안 — 껐다 켜도 화면의 마지막 글이 남고, 켠 뒤 다시 저장
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "저장된 앞부분", scope: "전체" });
  A.store.failSet = new Set([K.draft]);
  A.t.editDraft({ body: "저장된 앞부분 + 저장 못 한 뒷부분" });
  assert.match(A.S.draftWarn, /쓰던 글을 저장하지 못했습니다/);
  assert.equal(A.t.setEnabled(false), "껐습니다");
  assert.equal(A.S.draft.body, "저장된 앞부분 + 저장 못 한 뒷부분");
  A.store.failSet = null;
  assert.equal(A.t.setEnabled(true), "켰습니다");
  await A.flush();
  assert.equal(await A.t.openCompose(), "");
  assert.equal(A.S.draft.body, "저장된 앞부분 + 저장 못 한 뒷부분");
  assert.equal(A.store.json(K.draft).body, "저장된 앞부분 + 저장 못 한 뒷부분");
  // 저장된 초안이면 끌 때 화면에서 내림(다시 켜면 저장소에서 읽음)
  assert.equal(A.t.setEnabled(false), "껐습니다");
  assert.equal(A.S.draft, null);

  // 잠금 없는 브라우저 — 남은 초안이 있어도 글 쓰기 칸을 열지 않음
  const st = memStore({ [K.draft]: JSON.stringify({ id: id20("left"), body: "남은 초안", place: "", from: null }) });
  const doc2 = toolbarDoc();
  const N = makeClient(s, { doc: doc2, store: st, locks: null });
  await N.connect(s.staff[1].code);
  doc2.getElementById("ho-btn").click();
  await N.flush();
  assert.equal(N.S.draft, null);
  assert.equal(doc2.getElementById("ho-c-text"), null);
  assert.ok(doc2.allText().includes("이 브라우저에서는 글 쓰기·확인·삭제를 할 수 없습니다(보기만) — 크롬을 최신으로 업데이트해 주세요"));
  assert.equal(st.json(K.draft).body, "남은 초안");
});

test("공용 파일 — 응답을 잃은 뒤 분류가 없어져도 다시 누르면 같은 파일로 끝남, 옛 분류가 더 있으면 알림(감사실장 final)", async () => {
  const s = boot();
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  const t = A.t;
  await t.filesLoad(false);
  assert.equal(t.startUpload(), "");
  t.setUpCat("공문");
  assert.equal(await t.setUpFile(file("공문.pdf", Buffer.from("공문 내용"))), "");
  A.net.drop = 1;
  assert.equal(await t.doUpload(), "올리지 못했습니다 — 다시 누르세요");
  assert.equal([...s.drive.files.values()].filter(f => f.name === "공문.pdf").length, 1);
  // 운영자가 '공문' 분류를 지움 → 목록을 새로 받아도 시도는 그대로, 다시 누르면 서버가 이미 만든 파일로 끝냄
  const cr = s.sheet("분류").rowsOf(1).findIndex(r => r[0] === "공문");
  s.sheet("분류").put(cr + 2, [""]);
  await t.filesLoad(false);
  assert.equal(t.S.F.cats.includes("공문"), false);
  assert.equal(await t.doUpload(), "");
  assert.equal(t.S.F.att, null);
  assert.equal([...s.drive.files.values()].filter(f => f.name === "공문.pdf").length, 1);
  // 처음 누르는 시도는 지금 분류 목록으로 막음
  assert.equal(t.startUpload(), "");
  t.setUpCat("공문");
  assert.equal(await t.setUpFile(file("또 공문.pdf", Buffer.from("또"))), "");
  assert.equal(await t.doUpload(), "분류를 고르세요");
  assert.equal(t.cancelUpload(), "");

  // 옛 분류가 50개를 넘으면(서버가 더 있다고 알림) 파일 탭에 "전체"에서 찾으라는 안내
  const me = { id: s.staff[0].id, name: s.staff[0].name };
  doc.getElementById("ho-btn").click();
  await A.flush();
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ proto: 5, ok: true, me, cats: ["양식"], items: [], next: "", oldCats: Array.from({ length: 50 }, (_, i) => "옛" + i), oldMore: true }) });
  t.showTab("file");
  await A.flush();
  A.net.raw = null;
  assert.deepEqual([t.S.F.old.length, t.S.F.oldMore], [50, true]);
  assert.ok(doc.allText().includes("옛 분류가 더 있습니다 — 나머지는 \"전체\"에서 찾으세요"));
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ proto: 5, ok: true, me, cats: ["양식"], items: [], next: "", oldCats: ["옛0"] }) });
  await t.filesLoad(false);
  A.net.raw = null;
  assert.equal(t.S.F.oldMore, false);
  assert.equal(doc.allText().includes("옛 분류가 더 있습니다"), false);
});

// 팀원 상태 바꾸기(사감 탭 줄을 고쳐 씀 — "사용"·"중지")
function setSt(s, i, st) {
  const x = s.staff[i];
  s.sheet("사감").put(i + 2, [x.id, x.name, x.code, st, x.made, x.team]);
}
// 보드의 카드 본문들·본문으로 카드 찾기
function boardOf(doc) {
  const ib = () => doc.getElementById("ho-in-body");
  const cards = () => doc.byClass(ib(), "ho-card");
  return {
    ib, bodies: () => cards().map(c => doc.byClass(c, "ho-body")[0].textContent),
    cardOf: t => cards().find(c => doc.byClass(c, "ho-body")[0].textContent === t),
    chip: name => doc.byClass(doc.getElementById("ho-team"), "ho-pc").find(c => c.kids[0].textContent === name)
  };
}
const PROTO_TEXT = "앱을 새로 고쳐 주세요 — 서버 판이 바뀌었습니다(보낼 글은 그대로 남아 있습니다)";

test("업무 보드 — 거르기(전체·나에게·미조치)·사람 칩(명단 밖 작성자는 그 밖 줄)·찾기·확인 현황(대기·중지)·긴급 미확인 먼저·카드 펼치기·조치", async () => {
  const s = boot(["김사감", "이사감", ["박교사", "교사"], "최사감"]);
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  const [B, C, D] = [makeClient(s), makeClient(s), makeClient(s)];
  await B.connect(s.staff[1].code);
  await C.connect(s.staff[2].code);
  await D.connect(s.staff[3].code);
  const later = () => { s.clock.now += 60e3; };
  await D.post("최사감 공지"); later();
  await B.post("이사감 사감 글", { scope: "사감", need: true }); later();
  await B.post("급한 글", { scope: "직접", pick: [s.staff[0].id], urgent: true }); later();
  await C.post("교사 글 순찰"); later();
  await A.post("내 글", { scope: "직접", pick: [s.staff[1].id], place: "서현관" }); later();
  // 최사감이 중지됨 — 팀원 명단에서 빠지지만 이미 받은 글은 그대로
  setSt(s, 3, "중지");
  doc.getElementById("ho-btn").click();
  await A.flush();
  const { ib, bodies, cardOf, chip } = boardOf(doc);
  const line = (t, cls) => doc.byClass(cardOf(t), cls)[0].textContent;
  assert.deepEqual(["ho-f-all", "ho-f-me", "ho-f-open"].map(doc.text), ["전체", "나에게 4", "미조치 1"]);
  // 팀원 판 — 소속별 줄, 명단 밖 작성자는 "그 밖"(읽기 전용), 칩 숫자 = 그 사람이 나에게 보낸 확인 안 한 글
  const team = doc.getElementById("ho-team");
  // 줄 순서는 교사 → 사감 → 그 밖(12-05 사용자 요청 — 교사 줄이 위)
  assert.deepEqual(doc.byClass(team, "ho-trow").map(r => r.kids.map(k => k.textContent)), [["교사", "박교사1"], ["사감", "김사감(나)", "이사감2"], ["그 밖", "최사감1"]]);
  assert.deepEqual(doc.byClass(team, "ho-pc").map(c => c.className), ["ho-pc", "ho-pc me", "ho-pc", "ho-pc ro"]);
  // 이름과 숫자는 따로 — 긴 이름은 이름만 줄임표로 잘리고 숫자는 늘 보임
  assert.deepEqual(doc.byClass(team, "ho-pc").map(c => c.kids.map(k => k.className)), [["nm", "n"], ["nm"], ["nm", "n"], ["nm", "n"]]);
  // 카드 — 확인 안 한 긴급 글이 맨 위, 나머지는 최신 먼저
  assert.deepEqual(bodies(), ["급한 글", "내 글", "교사 글 순찰", "이사감 사감 글", "최사감 공지"]);
  assert.equal(cardOf("급한 글").className, "ho-card unread urg");
  assert.equal(cardOf("내 글").className, "ho-card");
  assert.match(line("최사감 공지", "ho-from"), /^최사감 → 전체 3명 · /);
  assert.match(line("이사감 사감 글", "ho-from"), /^이사감 → 사감 2명 · /);
  assert.match(line("급한 글", "ho-from"), /^이사감 → 김사감 · /);
  assert.match(line("내 글", "ho-from"), /^김사감 → 이사감 · /);
  // 조치 필요 글은 조치 수도(받는 사람마다)
  assert.deepEqual(["최사감 공지", "이사감 사감 글", "내 글"].map(t => line(t, "ho-acks")), ["확인 0/3 · 대기 3", "확인 0/2 · 조치 0/2 · 대기 1 · 중지 1", "확인 0/1 · 대기 1"]);
  assert.deepEqual([line("급한 글", "ho-tags"), line("이사감 사감 글", "ho-tags")], ["긴급", "조치 필요"]);
  // 거르기
  doc.getElementById("ho-f-me").click();
  assert.deepEqual([doc.getElementById("ho-f-me").className, doc.getElementById("ho-f-all").className], ["ho-fbtn on", "ho-fbtn"]);
  assert.deepEqual(bodies(), ["급한 글", "교사 글 순찰", "이사감 사감 글", "최사감 공지"]);
  doc.getElementById("ho-f-open").click();
  assert.deepEqual(bodies(), ["이사감 사감 글"]);
  doc.getElementById("ho-f-all").click();
  // 사람 칩 — 그 사람이 쓴 글 + 내가 그 사람에게 보낸 글, 거르기와 함께, 다시 누르면 풂
  chip("이사감").click();
  assert.deepEqual([bodies(), chip("이사감").className], [["급한 글", "내 글", "이사감 사감 글"], "ho-pc on"]);
  // 팀원 판이 보이는 동안은 거르기 줄의 "선택:"을 숨김
  assert.deepEqual([doc.text("ho-sel"), doc.getElementById("ho-sel").style.display], ["선택: 이사감 ✕", "none"]);
  doc.getElementById("ho-f-me").click();
  assert.deepEqual(bodies(), ["급한 글", "이사감 사감 글"]);
  doc.getElementById("ho-f-all").click();
  chip("이사감").click();
  assert.equal(bodies().length, 5);
  chip("최사감").click();
  assert.deepEqual([bodies(), chip("최사감").className], [["최사감 공지"], "ho-pc on ro"]);
  chip("김사감(나)").click();
  assert.deepEqual([bodies(), chip("김사감(나)").className], [["내 글"], "ho-pc on me"]);
  chip("김사감(나)").click();
  // 찾기 — 본문·이름·근무지
  const q = doc.getElementById("ho-q");
  const find = v => { q.value = v; q.fire("input"); return bodies(); };
  assert.deepEqual(find("순찰"), ["교사 글 순찰"]);
  assert.deepEqual(find("최사감"), ["최사감 공지"]);
  assert.deepEqual(find("서현관"), ["내 글"]);
  assert.deepEqual([find("없는 말"), doc.byClass(ib(), "ho-empty")[0].textContent], [[], "맞는 글이 없습니다."]);
  assert.equal(find("").length, 5);
  // 카드 펼치기 — 받는 사람마다 확인·대기·중지, 남의 글에는 받는 사람 더하기 없음
  doc.byClass(cardOf("이사감 사감 글"), "ho-cmain")[0].click();
  assert.deepEqual(doc.byClass(cardOf("이사감 사감 글"), "ho-det")[0].kids.map(k => k.textContent), ["김사감 — 대기", "최사감 — 중지"]);
  assert.equal(doc.byClass(cardOf("이사감 사감 글"), "ho-body")[0].className, "ho-body");
  assert.equal(doc.buttons(cardOf("이사감 사감 글"), "받는 사람 더하기").length, 0);
  doc.byClass(cardOf("이사감 사감 글"), "ho-cmain")[0].click();
  assert.deepEqual([doc.byClass(cardOf("이사감 사감 글"), "ho-det").length, doc.byClass(cardOf("이사감 사감 글"), "ho-body")[0].className], [0, "ho-body clip"]);
  // 긴급 글을 확인하면 제자리(최신 순)로
  doc.buttons(cardOf("급한 글"), "확인했어요")[0].click();
  await A.flush();
  assert.deepEqual(bodies(), ["내 글", "교사 글 순찰", "급한 글", "이사감 사감 글", "최사감 공지"]);
  assert.deepEqual([line("급한 글", "ho-acks"), doc.text("ho-f-me"), cardOf("급한 글").className], ["확인 1/1", "나에게 3", "ho-card urg"]);
  // 조치 — [조치했어요]로 큰 칸을 열어 적고 보냄(확인도 함께). 받는 사람이 아직 남아 미조치 그대로, 내 [조치했어요]는 사라짐
  doc.buttons(cardOf("이사감 사감 글"), "조치했어요")[0].click();
  const memo = doc.getElementById("ho-act-memo");
  assert.ok(memo, "조치 칸");
  memo.value = "현장 확인함";
  memo.fire("input");
  assert.equal(doc.text("ho-act-n"), "6/200");
  doc.buttons(cardOf("이사감 사감 글"), "조치 보내기")[0].click();
  await A.flush();
  assert.ok(!doc.getElementById("ho-act-memo"), "보낸 뒤 칸을 닫음");
  assert.equal(doc.text("ho-f-open"), "미조치 1");
  assert.equal(line("이사감 사감 글", "ho-acks"), "확인 1/2 · 조치 1/2 · 중지 1");
  assert.match(cardOf("이사감 사감 글").textContent, /현장 확인함/);
  assert.equal(doc.buttons(cardOf("이사감 사감 글"), "조치했어요").length, 0);
  assert.equal(s.sheet("확인").rowsOf(8).filter(r => r[3] === "조치 완료" && r[1] === s.staff[0].id).map(r => r[5]).join(), "현장 확인함");
});

test("팀원 줄 순서 — 팀원 판과 글 쓰기의 직접 고르기 모두 교사 → 사감 → 소속 없음, 팀원 판의 그 밖(명단 밖 작성자)은 맨 아래(12-05 사용자 요청)", async () => {
  const s = boot(["김사감", "이사감", ["박교사", "교사"], ["정교사", "교사"], ["무소속", ""], "최사감"]);
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  // 최사감은 글을 쓴 뒤 중지 — 명단 밖 작성자 "그 밖" 줄이 소속 없음 줄 아래에 나오는지
  const D = makeClient(s);
  await D.connect(s.staff[5].code);
  await D.post("최사감 공지");
  setSt(s, 5, "중지");
  doc.getElementById("ho-btn").click();
  await A.flush();
  const rows = el => doc.byClass(el, "ho-trow").map(r => r.kids.map(k => k.textContent));
  assert.deepEqual(rows(doc.getElementById("ho-team")), [["교사", "박교사", "정교사"], ["사감", "김사감(나)", "이사감"], ["소속 없음", "무소속"], ["그 밖", "최사감1"]]);
  doc.getElementById("ho-c-open").click();
  await A.flush();
  doc.getElementById("ho-c-s-직접").click();
  assert.deepEqual(rows(doc.getElementById("ho-c-to")), [["교사", "박교사", "정교사"], ["사감", "이사감"], ["소속 없음", "무소속"]]);
});

test("받는 사람 더하기 — 내 판 3 글(전체 아님)을 펼쳐야 단추, 같은 사람이면 같은 요청 번호(응답을 잃어도 서버에 한 번), 서버 거절은 패널에, 더할 사람이 없으면 알림", async () => {
  const s = boot(["김사감", "이사감", ["박교사", "교사"], "최사감"]);
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  const id = await A.post("더할 글", { scope: "직접", pick: [s.staff[1].id] });
  s.clock.now += 60e3;
  await A.post("전체 글");
  doc.getElementById("ho-btn").click();
  await A.flush();
  const { cardOf } = boardOf(doc);
  const panel = () => doc.byClass(cardOf("더할 글"), "ho-up")[0];
  // 접힌 카드·전체 글에는 단추 없음
  assert.equal(doc.buttons(cardOf("더할 글"), "받는 사람 더하기").length, 0);
  doc.byClass(cardOf("전체 글"), "ho-cmain")[0].click();
  assert.equal(doc.buttons(cardOf("전체 글"), "받는 사람 더하기").length, 0);
  doc.byClass(cardOf("더할 글"), "ho-cmain")[0].click();
  doc.buttons(cardOf("더할 글"), "받는 사람 더하기")[0].click();
  // 나·이미 받는 사람을 뺀 지금 팀원, 고르기 전에는 꺼진 단추
  assert.deepEqual(doc.byClass(panel(), "ho-pc").map(c => c.textContent), ["박교사", "최사감"]);
  assert.equal(doc.buttons(panel(), "더하기")[0].getAttribute("disabled"), "true");
  doc.byClass(panel(), "ho-pc")[0].click();
  assert.equal(doc.byClass(panel(), "ho-pc")[0].className, "ho-pc on");
  // 응답만 잃음 — 다시 누르면 같은 요청 번호, 서버에는 한 줄
  A.net.drop = 1;
  doc.buttons(panel(), "1명 더하기")[0].click();
  await A.flush();
  assert.equal(A.S.add.msg, "보내지 못했습니다 — 연결을 확인하고 다시 누르세요");
  assert.match(panel().textContent, /보내지 못했습니다 — 연결을 확인하고 다시 누르세요/);
  doc.buttons(panel(), "1명 더하기")[0].click();
  await A.flush();
  const calls = A.net.calls.filter(c => c.op === "addto");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].req.data.req, calls[1].req.data.req);
  assert.deepEqual(calls[1].req.data.ids, [s.staff[2].id]);
  assert.deepEqual([A.S.add, A.log.notify.at(-1)], [null, "받는 사람을 더했습니다"]);
  assert.equal(ackRows(s).filter(r => r[3] === "더함").length, 1);
  assert.match(doc.byClass(cardOf("더할 글"), "ho-from")[0].textContent, /^김사감 → 이사감·박교사 · /);
  assert.match(doc.byClass(cardOf("더할 글"), "ho-det")[0].textContent, /더함: 박교사/);
  // 더한 사람은 이제 그 글을 봄
  const C = makeClient(s);
  await C.connect(s.staff[2].code);
  assert.ok(C.t.view().some(x => x.id === id));
  // 서버 거절(고른 사이 중지됨) — 패널에 서버 문구, 기록은 그대로
  doc.buttons(cardOf("더할 글"), "받는 사람 더하기")[0].click();
  assert.deepEqual(doc.byClass(panel(), "ho-pc").map(c => c.textContent), ["최사감"]);
  doc.byClass(panel(), "ho-pc")[0].click();
  setSt(s, 3, "중지");
  doc.buttons(panel(), "1명 더하기")[0].click();
  await A.flush();
  assert.equal(A.S.add.msg, "더할 수 없는 팀원이 있습니다 — 다시 골라 주세요");
  assert.match(panel().textContent, /더할 수 없는 팀원이 있습니다/);
  assert.equal(ackRows(s).filter(r => r[3] === "더함").length, 1);
  doc.buttons(cardOf("더할 글"), "더하기 닫기")[0].click();
  assert.equal(panel(), undefined);
  // 새 명단에 더할 사람이 없음
  await A.ho.sync();
  doc.buttons(cardOf("더할 글"), "받는 사람 더하기")[0].click();
  assert.deepEqual([doc.byClass(panel(), "ho-pc").length, doc.byClass(panel(), "ho-status")[0].textContent], [0, "더할 수 있는 팀원이 없습니다"]);
  noLeak(A, s.staff[0].code);
});

test("자주 쓰는 문장 — 분류를 누르면 문장 칩, 글 칸을 누른 적이 없으면 끝에 띄어 붙이고 누른 뒤에는 커서 자리에, 2000자에서 자름, 문장이 없으면 줄이 없음 / 판이 다르면 머리 띠", async () => {
  const s = boot();
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  doc.getElementById("ho-btn").click();
  await A.flush();
  doc.getElementById("ho-c-open").click();
  await A.flush();
  const ph = () => doc.getElementById("ho-c-ph");
  const chips = () => doc.byClass(ph(), "ho-chip").map(c => c.textContent);
  assert.match(ph().textContent, /^자주 쓰는 문장/);
  assert.deepEqual(chips(), ["순찰", "시설", "일반"]);
  A.t.editDraft({ body: "오늘 밤" });
  doc.buttons(ph(), "순찰")[0].click();
  assert.deepEqual(chips(), ["순찰", "시설", "일반", "순찰 이상 없음"]);
  doc.buttons(ph(), "순찰 이상 없음")[0].click();
  const ta = doc.getElementById("ho-c-text");
  assert.deepEqual([A.S.draft.body, ta.value, A.store.json(K.draft).body], ["오늘 밤 순찰 이상 없음", "오늘 밤 순찰 이상 없음", "오늘 밤 순찰 이상 없음"]);
  // 글 칸을 누른 뒤 — 고른 자리를 바꿈
  ta.fire("focus");
  ta.selectionStart = 0;
  ta.selectionEnd = 2;
  doc.buttons(ph(), "일반")[0].click();
  assert.deepEqual(chips(), ["순찰", "시설", "일반", "확인 부탁드립니다"]);
  doc.buttons(ph(), "확인 부탁드립니다")[0].click();
  assert.equal(A.S.draft.body, "확인 부탁드립니다 밤 순찰 이상 없음");
  // 끝에 붙여 2000자를 넘으면 자름
  A.t.editDraft({ body: "가".repeat(LIM.body - 3) });
  ta.selectionStart = ta.selectionEnd = LIM.body - 3;
  doc.buttons(ph(), "확인 부탁드립니다")[0].click();
  assert.equal(A.S.draft.body, "가".repeat(LIM.body - 3) + " 확인");
  // 분류를 다시 누르면 접음
  doc.buttons(ph(), "일반")[0].click();
  assert.deepEqual(chips(), ["순찰", "시설", "일반"]);
  // 운영자가 문장을 모두 지우면 줄이 없음
  s.sheet("문장").deleteRows(2, 3);
  await A.ho.sync();
  assert.equal(ph().textContent, "");
  A.answers.push(true);
  assert.equal(A.t.cancelCompose(), "");
  // 머리 띠 — 판이 다른 서버면 띠, 점검 중은 받은 시각 줄에 서버 문구, 판 번호가 없던 응답 뒤 다시 통하면 띠가 사라짐(확정 판 다름은 새로 고칠 때까지 남음 — BGSEND)
  assert.equal(doc.text("ho-band"), "");
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "maint", message: "점검 중입니다 — 잠시 뒤 다시 됩니다" }) });
  await A.ho.sync();
  assert.deepEqual([doc.text("ho-band"), doc.text("ho-stat").replace(/\d{2}:\d{2}/, "hh:mm")], ["", "마지막 받음 hh:mm — 점검 중입니다 — 잠시 뒤 다시 됩니다"]);
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ ok: true, items: [] }) });
  await A.ho.sync();
  assert.equal(doc.text("ho-band"), PROTO_TEXT);
  A.net.raw = null;
  await A.ho.sync();
  assert.deepEqual([doc.text("ho-band"), /^받음 \d{2}:\d{2}$/.test(doc.text("ho-stat"))], ["", true]);
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ proto: 2, ok: true, items: [] }) });
  await A.ho.sync();
  assert.equal(doc.text("ho-band"), PROTO_TEXT);
  A.net.raw = null;
  await A.ho.sync();
  assert.equal(doc.text("ho-band"), PROTO_TEXT, "확정 판 다름은 다시 통해도 남음");
});

test("옛 초안(v1) — 본문·근무지·번호·[다시 쓰기] 원문만 새 초안으로(받는 사람은 비움), 새 초안이 있으면 같은 번호일 때만 옛것을 지움, 저장 못 하면 옛것을 남김", async () => {
  const s = boot();
  const base = makeClient(s);
  await base.connect(s.staff[0].code);
  const cfg = base.store.m.get(K.cfg);
  const d1 = { id: id20("old"), body: "옛 초안 본문", place: "태하관", from: { id: "abcd1234", at: 5 } };
  const run = async init => { const c = makeClient(s, { store: memStore({ [K.cfg]: cfg, ...init }) }); c.ho.start(); await c.flush(); return c; };
  const A = await run({ [K.draft1]: JSON.stringify(d1) });
  assert.equal(A.store.m.has(K.draft1), false);
  // 처음 확인한 사감을 옮긴 초안의 쓴 사람으로 적음(코드를 바꿨다 돌아와도 보이게 — 감사 지적)
  assert.deepEqual(A.store.json(K.draft), { id: d1.id, body: "옛 초안 본문", place: "태하관", scope: "", pick: [], urgent: false, need: false, from: { id: "abcd1234", at: 5 }, cid: A.S.cid,
    sv: A.S.sv, sid: s.staff[0].id });
  assert.equal(await A.t.openCompose(), "");
  assert.deepEqual([A.S.draft.id, A.S.draft.body, A.S.draft.scope], [d1.id, "옛 초안 본문", ""]);
  assert.equal(await A.t.submitPost(), "받는 사람을 고르세요");
  // 같은 번호의 새 초안이 이미 있음 — 옛것만 지움
  const d2 = A.store.m.get(K.draft);
  const B = await run({ [K.draft1]: JSON.stringify(d1), [K.draft]: d2 });
  assert.deepEqual([B.store.m.has(K.draft1), B.store.m.get(K.draft)], [false, d2]);
  // 다른 글의 새 초안 — 둘 다 그대로, 새 초안을 버린 뒤 다음에 켤 때 옮김
  const other = JSON.stringify({ ...JSON.parse(d2), id: id20("new"), body: "새 초안" });
  const C = await run({ [K.draft1]: JSON.stringify(d1), [K.draft]: other });
  assert.deepEqual([C.store.m.get(K.draft1), C.store.m.get(K.draft)], [JSON.stringify(d1), other]);
  assert.equal(await C.t.openCompose(), "");
  assert.equal(C.S.draft.body, "새 초안");
  C.answers.push(true);
  assert.equal(C.t.cancelCompose(), "");
  const C2 = makeClient(s, { store: C.store });
  C2.net.down = true;
  C2.ho.start();
  await C2.flush();
  assert.deepEqual([C.store.m.has(K.draft1), C.store.json(K.draft).body], [false, "옛 초안 본문"]);
  // 모양이 깨진 옛 초안은 옮기지 않음, 새 초안을 저장하지 못하면 옛것을 남김
  const E = await run({ [K.draft1]: JSON.stringify({ id: "짧음", body: "x" }) });
  assert.deepEqual([E.store.m.has(K.draft1), E.store.m.has(K.draft)], [true, false]);
  const st = memStore({ [K.cfg]: cfg, [K.draft1]: JSON.stringify(d1) });
  st.failSet = new Set([K.draft]);
  const F = makeClient(s, { store: st });
  F.net.down = true;
  F.ho.start();
  await F.flush();
  assert.deepEqual([st.m.has(K.draft1), st.m.has(K.draft)], [true, false]);
});

test("옛 보낼 목록(v2) — 글은 받는 사람을 다시 고르게 못 보낸 글로(서버에 닿았을 수 있으면 표시), 확인·삭제는 새 목록으로 옮겨 보냄, 목록에 같은 글(번호·작성자·본문·근무지)이 있으면 빼고 없으면 표시를 남김, 가득 차면 원본에 남김", async () => {
  const s = boot();
  const code = s.staff[0].code, me = s.staff[0].id;
  const A0 = makeClient(s);
  await A0.connect(code);
  const sent = await A0.post("이미 올라간 글");
  const gone = await A0.post("지울 글");
  const B = makeClient(s);
  await B.connect(s.staff[1].code);
  const bid = await B.post("이사감 글");
  const cfg = A0.store.m.get(K.cfg), cid = A0.S.cid;
  const v2 = [
    ox("post", sent, { v2: true, sv: SV1, me, tries: 1, body: "이미 올라간 글" }),
    ox("post", id20("maybe"), { v2: true, sv: SV1, me, tries: 2, body: "닿았을지 모르는 글" }),
    ox("post", id20("oldone"), { v2: true, sv: SV1, me, tries: 1, at: NOW - 20 * DAY, body: "오래된 글" }),
    ox("post", id20("never"), { v2: true, sv: SV1, me, body: "안 보낸 글" }),
    ox("ack", bid, { v2: true, sv: SV1, me }),
    ox("withdraw", gone, { v2: true, sv: SV1, me }),
    { junk: 1 }
  ];
  const doc = toolbarDoc();
  const st = memStore({ [K.cfg]: cfg, [K.outbox2]: JSON.stringify(v2) });
  const A = makeClient(s, { store: st, doc });
  A.ho.start();
  await A.flush();
  await A.ho.sync();
  assert.equal(st.m.has(K.outbox2), false);
  const want = "받는 사람을 골라 다시 써 주세요";
  // 옛 글은 쓴 사람(서버 주소 지문·사감 ID)에게 묶고 연결 번호는 새 번호(전환 때 연결로 묶지 않음), 목록에서 같은 글을 찾지 못하면 기간과 상관없이 표시를 남김(감사 지적)
  assert.deepEqual(A.t.readFailed2().map(e => [e.id, e.op, e.chk !== undefined, e.cid !== cid && ID20.test(e.cid) && e.sv === SV1 && e.sid === me, e.msg]), [
    [id20("maybe"), "post", true, true, want], [id20("oldone"), "post", true, true, want], [id20("never"), "post", false, true, want]]);
  assert.ok(A.log.notify.includes("예전 판에서 보내지 못한 글 4건을 '못 보낸 글'로 옮겼습니다 — 받는 사람을 골라 다시 써 주세요"));
  assert.ok(A.log.notify.includes("이미 올라간 글 1건을 못 보낸 글에서 뺐습니다"));
  // 확인·삭제는 새 목록으로 옮겨 보냄, 깨진 항목은 따로 보관
  assert.deepEqual(ackRows(s).filter(r => r[0] === bid).map(r => [r[1], r[3]]), [[me, "확인"]]);
  assert.equal(hoRows(s).find(r => r[0] === gone)[8], "취소");
  assert.deepEqual(JSON.parse(st.m.get(K.outbox) || "[]"), []);
  assert.equal(JSON.parse(st.m.get(K.bad)).length, 1);
  // 목록에서 같은 글을 찾지 못한 글은 기간 안이어도 표시가 남음(목록 한도로 밀렸을 수 있음 — 감사 지적)
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.match(doc.text("ho-in-body"), /글 「오래된 글」 — 받는 사람을 골라 다시 써 주세요 — 올라갔는지 확인하지 못했습니다\(목록에서 먼저 찾아보세요\)/);
  assert.match(doc.text("ho-in-body"), /글 「닿았을지 모르는 글」 — 받는 사람을 골라 다시 써 주세요 — 올라갔는지 확인하지 못했습니다/);
  // 같은 번호의 글이 목록에 있어도 본문이나 근무지가 다르면(고쳐 다시 보낸 원문) 빼지 않음(감사 지적)
  for (const [label, o] of [["본문", { body: "고쳐 쓴 글" }], ["근무지", { body: "이미 올라간 글", place: "서현관" }]]) {
    const st4 = memStore({ [K.cfg]: cfg, [K.outbox2]: JSON.stringify([ox("post", sent, { v2: true, sv: SV1, me, tries: 1, ...o })]) });
    const A4 = makeClient(s, { store: st4 });
    A4.ho.start();
    await A4.flush();
    await A4.ho.sync();
    assert.deepEqual(A4.t.readFailed2().map(e => [e.id, e.chk !== undefined]), [[sent, true]], label);
    assert.ok(!A4.log.notify.some(m => m.includes("이미 올라간 글")), label);
  }
  // 못 보낸 글이 가득 차면 글은 원본에 남기고 다음에 이어 감(확인은 옮김)
  const full = Array.from({ length: LIM.failedPosts }, (_, i) => ({ op: "post", id: id20("f" + i), body: "b", place: "", msg: "m", at: i + 1, cid }));
  const st2 = memStore({ [K.cfg]: cfg, [K.failed2]: JSON.stringify(full), [K.outbox2]: JSON.stringify([v2[3], v2[4]]) });
  const A2 = makeClient(s, { store: st2 });
  A2.net.down = true;
  A2.ho.start();
  await A2.flush();
  assert.deepEqual(st2.json(K.outbox2).map(x => x.id), [id20("never")]);
  assert.equal(A2.t.readFailed2().length, LIM.failedPosts);
  assert.deepEqual(st2.json(K.outbox).map(x => [x.op, x.id, x.cf]), [["ack", bid, cid]]);
  // 첫 목록 전(연결 안 됨) — 보내 본 적 있는 옛 글만 "확인하지 못함" 표시, 한 번도 안 보낸 글은 표시 없음
  const st3 = memStore({ [K.cfg]: cfg, [K.outbox2]: JSON.stringify([v2[1], v2[3]]) });
  const A3 = makeClient(s, { store: st3 });
  A3.net.down = true;
  A3.ho.start();
  await A3.flush();
  assert.deepEqual(A3.t.readFailed2().map(e => [e.id, e.chk !== undefined]), [[id20("maybe"), true], [id20("never"), false]]);
});

test("못 보낸 것 — 다른 연결의 글은 본문을 숨기고 [버리기]만, 확인·삭제 기록에 남은 남의 글 앞부분은 켤 때 지움", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const cid = A.S.cid;
  A.store.m.set(K.failed2, JSON.stringify([
    { op: "post", id: id20("mine"), body: "내 원문", place: "", msg: "m", at: 1, cid },
    { op: "post", id: id20("other"), body: "남의 원문", place: "", msg: "m", at: 2, cid: OTHER_CF },
    { op: "ack", id: "abcd1", kind: "ack", snip: "남의 글 앞부분", msg: "m", at: 3, cid }]));
  const doc = toolbarDoc();
  const B = makeClient(s, { store: A.store, doc });
  B.ho.start();
  await B.flush();
  assert.deepEqual(B.t.readFailed2().map(e => e.snip ?? null), [null, null, ""]);
  doc.getElementById("ho-btn").click();
  await B.flush();
  const ib = doc.getElementById("ho-in-body");
  assert.match(ib.textContent, /내 원문/);
  assert.doesNotMatch(ib.textContent, /남의 원문|남의 글 앞부분/);
  assert.match(ib.textContent, /다른 개인 코드로 보내지 못한 것\(내용은 숨김/);
  assert.deepEqual([doc.buttons(ib, "다시 쓰기").length, doc.buttons(ib, "버리기").length], [1, 3]);
});

test("이름을 알기 전에 연 초안 — 연결된 뒤 고치면 쓴 사람(서버·팀원 ID)을 적어 둠(제미나이)", async () => {
  const s = boot();
  const A = makeClient(s);
  A.net.down = true;
  await A.connect(s.staff[0].code);
  assert.equal(A.S.me, null);
  assert.equal(await A.t.openCompose(), "");
  assert.deepEqual([A.S.draft.sv, A.S.draft.sid], ["", ""]);
  A.net.down = false;
  await A.ho.sync();
  await A.flush();
  assert.equal(A.S.me.id, s.staff[0].id);
  A.t.editDraft({ body: "이름 모를 때 쓴 글" });
  const d = A.store.json(K.draft);
  assert.deepEqual([d.body, d.sv, d.sid], ["이름 모를 때 쓴 글", SV1, s.staff[0].id]);
});

test("같은 연결 번호에 남은 다른 사람의 보낼 글 — 못 보낸 글로 옮길 때 이 연결 번호를 주지 않아 본문이 보이지 않음(제미나이)", async () => {
  const s = boot();
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  const id = id20("samecid");
  A.store.m.set(K.outbox, JSON.stringify([{ ...ox("post", id, { cf: A.S.cid, me: s.staff[1].id, sv: SV1, body: "남의 같은 번호 글" }), att: true }]));
  A.fire(K.outbox);
  await A.ho.sync();
  await A.flush();
  assert.equal(hoRows(s).some(r => r[0] === id), false);
  const f = A.t.readFailed2();
  assert.deepEqual([f.length, f[0].id, f[0].msg], [1, id, OTHER_BIND]);
  assert.match(f[0].cid, ID20);
  assert.notEqual(f[0].cid, A.S.cid);
  doc.getElementById("ho-btn").click();
  await A.flush();
  const ib = doc.getElementById("ho-in-body");
  assert.doesNotMatch(ib.textContent, /남의 같은 번호 글/);
  assert.equal(doc.buttons(ib, "다시 쓰기").length, 0);
});

test("확인·조치·끝내기 단추 — 확인·조치는 받는 사람만, 끝내기는 작성자만, 전체 글을 올린 뒤 온 팀원은 보기만", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const B = makeClient(s);
  await B.connect(s.staff[1].code);
  await B.post("전체 조치 글", { need: true });
  s.sheet("사감").put(5, ["", "새사감", "", "", "", "사감"]);
  s.ctx.issueCodes();
  const late = s.sheet("사감").rowsOf(6)[3][2];
  const acts = async code => {
    const doc = toolbarDoc();
    const X = makeClient(s, { doc });
    await X.connect(code);
    doc.getElementById("ho-btn").click();
    await X.flush();
    const c = boardOf(doc).cardOf("전체 조치 글");
    return ["확인했어요", "조치했어요", "끝내기"].map(t => doc.buttons(c, t).length);
  };
  assert.deepEqual(await acts(late), [0, 0, 0], "받는 사람이 아니면 단추 없음");
  assert.deepEqual(await acts(s.staff[2].code), [1, 1, 0], "받는 사람");
  assert.deepEqual(await acts(s.staff[1].code), [0, 0, 1], "작성자는 끝내기만");
  // 박사감이 조치하면 박사감의 [조치했어요]는 사라지고 김사감은 그대로, 모두 조치하면 끝남 — 단추 없음
  const P2 = makeClient(s);
  await P2.connect(s.staff[2].code);
  P2.t.openAct(s.sheet("인계").rowsOf(1)[0][0], "act");
  P2.t.setActMemo("박사감 조치");
  assert.equal(await P2.t.sendAct(), "");
  assert.deepEqual(await acts(s.staff[2].code), [0, 0, 0], "조치한 받는 사람(확인도 함께 됨)");
  assert.deepEqual(await acts(s.staff[0].code), [1, 1, 0], "아직 조치하지 않은 받는 사람");
  const K2 = makeClient(s);
  await K2.connect(s.staff[0].code);
  K2.t.openAct(s.sheet("인계").rowsOf(1)[0][0], "act");
  K2.t.setActMemo("김사감 조치");
  assert.equal(await K2.t.sendAct(), "");
  assert.deepEqual(await acts(s.staff[1].code), [0, 0, 0], "모두 조치해 끝난 글 — 작성자도 끝내기 없음");
});

test("인증이 막히면 다른 탭도 멈춤 — 막힌 연결 번호를 적어 두어 알림을 받은 탭·새로 연 탭은 받아 둔 목록을 열지 않고, 다시 통하면 표시를 지움", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const T2 = makeClient(s, { store: A.store });
  T2.net.down = true;
  T2.ho.start();
  await T2.flush();
  assert.equal(T2.S.me.id, s.staff[0].id);
  const oldCache = A.store.m.get(K.cache);
  setSt(s, 0, "중지");
  await A.ho.sync();
  assert.deepEqual([A.S.me, A.S.cache, A.store.m.get(K.block), A.store.m.has(K.cache)], [null, null, A.S.cid, false]);
  // 다른 탭 — 알림으로 멈춤(서버에 묻지 않고)
  T2.fire(K.block);
  assert.deepEqual([T2.S.me, T2.S.cache, T2.S.lastErr, T2.S.authBlocked], [null, null, "개인 코드를 확인하세요", A.S.cid]);
  // 늦게 저장된 받아 둔 목록이 있어도 새로 연 탭은 열지 않고 지움
  A.store.m.set(K.cache, oldCache);
  const T3 = makeClient(s, { store: A.store });
  T3.net.down = true;
  T3.ho.start();
  await T3.flush();
  assert.deepEqual([T3.S.me, T3.S.cache, A.store.m.has(K.cache)], [null, null, false]);
  // 다시 통하면 받아 두고 표시를 지움
  setSt(s, 0, "사용");
  await A.ho.sync();
  assert.deepEqual([A.S.me.id, A.S.authBlocked, A.store.m.has(K.block), A.store.m.has(K.cache)], [s.staff[0].id, "", false, true]);
  // 다른 연결 번호의 표시는 이 연결을 막지 않음
  A.store.m.set(K.block, OTHER_CF);
  const T4 = makeClient(s, { store: A.store });
  T4.net.down = true;
  T4.ho.start();
  await T4.flush();
  assert.equal(T4.S.me.id, s.staff[0].id);
});

test("확인 안 한 글 알림 창 — 연결 번호·켜기마다 한 번(다시 받아도 또 뜨지 않음, 껐다 켜거나 코드를 바꾸면 다시), [업무 공유 열기]", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const B = makeClient(s);
  await B.connect(s.staff[1].code);
  await B.post("첫 글");
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  const pop = () => doc.getElementById("ho-pop");
  const shown = () => !!pop() && pop().classList.contains("show");
  await A.tick(LIM.popupDelay);
  assert.deepEqual([shown(), doc.text("ho-pop-text")], [true, "확인 안 한 글 1건"]);
  doc.buttons(pop(), "나중에")[0].click();
  await B.post("둘째 글");
  await A.ho.sync();
  await A.tick(LIM.popupDelay);
  assert.equal(shown(), false);
  // 껐다 켜면 다시
  assert.equal(A.t.setEnabled(false), "껐습니다");
  assert.equal(A.t.setEnabled(true), "켰습니다");
  await A.flush();
  await A.tick(LIM.popupDelay);
  assert.deepEqual([shown(), doc.text("ho-pop-text")], [true, "확인 안 한 글 2건"]);
  doc.buttons(pop(), "나중에")[0].click();
  // 다른 사감 코드로 바꾸면(새 연결 번호) 다시
  assert.equal(A.t.saveCfg({ url: URL1, code: s.staff[2].code, place: "" }), "저장했습니다");
  await A.flush();
  await A.tick(LIM.popupDelay);
  assert.deepEqual([shown(), doc.text("ho-pop-text")], [true, "확인 안 한 글 2건"]);
  doc.buttons(pop(), "업무 공유 열기")[0].click();
  await A.flush();
  assert.deepEqual([shown(), doc.getElementById("ho-inbox").classList.contains("show"), doc.text("ho-who")], [false, true, "박사감 · 사감"]);
});

test("코드를 바꾸면 앞사람 것은 숨기고 그 코드로 돌아오면 다시 보임 — 못 보낸 글은 그 글을 만든 연결 번호로 적고, 초안은 쓴 사람을 적음(결정 12, 제미나이)", async () => {
  const s = boot();
  const st = memStore();
  const doc = toolbarDoc();
  const A = makeClient(s, { store: st, doc });
  const [codeA, codeB] = [s.staff[0].code, s.staff[1].code];
  await A.connect(codeA);
  const cidA = A.S.cid;
  // 김사감이 끊긴 채 글을 올리고(보낼 목록) 새 초안을 씀
  A.net.down = true;
  await A.post("김사감 비밀 글");
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "김사감 초안" });
  A.net.down = false;
  // 이사감 코드로 바꿈 — 김사감 글은 못 보낸 글로(김사감 연결 번호), 이사감 화면에는 내용 없이 [버리기]만
  assert.equal(A.t.saveCfg({ url: URL1, code: codeB, place: "" }), "저장했습니다");
  await A.flush();
  await A.ho.sync();
  assert.equal(A.S.me.id, s.staff[1].id);
  assert.deepEqual(A.t.readFailed2().map(e => [e.body, e.cid, e.sid]), [["김사감 비밀 글", cidA, s.staff[0].id]]);
  doc.getElementById("ho-btn").click();
  await A.flush();
  const ib = () => doc.getElementById("ho-in-body");
  assert.doesNotMatch(ib().textContent, /김사감 비밀 글/);
  assert.match(ib().textContent, /다른 개인 코드로 보내지 못한 것\(내용은 숨김/);
  assert.deepEqual([doc.buttons(ib(), "다시 쓰기").length, doc.buttons(ib(), "버리기").length], [0, 1]);
  // 이사감이 글 쓰기를 누르면 김사감 초안은 내용 없이 버릴지 물음(아니오 → 그대로 둠)
  A.answers.push(false);
  assert.equal(await A.t.openCompose(), "");
  assert.match(A.log.confirm.at(-1), /^다른 개인 코드로 쓰던 글이 있습니다/);
  assert.equal(A.S.draft, null);
  assert.equal(st.json(K.draft).body, "김사감 초안");
  // 김사감 코드로 돌아옴 — 연결 번호는 새로 생기지만 같은 서버·같은 사감이라 다시 보임
  assert.equal(A.t.saveCfg({ url: URL1, code: codeA, place: "" }), "저장했습니다");
  await A.flush();
  await A.ho.sync();
  const cidA2 = A.S.cid;
  assert.notEqual(cidA2, cidA);
  // 쓰던 초안은 묻지 않고 이어 엶(지금 연결로 옮김)
  const n = A.log.confirm.length;
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.deepEqual([A.log.confirm.length, A.S.draft.body, A.S.draft.cid, doc.getElementById("ho-c-text").value], [n, "김사감 초안", cidA2, "김사감 초안"]);
  A.t.editDraft({ scope: "전체" });
  assert.equal(st.json(K.draft).cid, cidA2);
  assert.equal(await A.t.submitPost(), "");
  await A.flush();
  // 못 보낸 글도 다시 보이고 [다시 쓰기]
  assert.match(ib().textContent, /김사감 비밀 글/);
  assert.equal(doc.buttons(ib(), "다시 쓰기").length, 1);
  // 돌아온 직후(아직 누구인지 모를 때) 보드를 열면 이어 열지 않고, 받은 뒤 [글 쓰기]를 누르면 묻지 않고 이어 씀(지금 연결로 옮김)
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "두 번째 초안" });
  assert.equal(A.t.saveCfg({ url: URL1, code: codeB, place: "" }), "저장했습니다");
  await A.flush();
  assert.equal(A.t.saveCfg({ url: URL1, code: codeA, place: "" }), "저장했습니다");
  doc.getElementById("ho-btn").click();
  assert.equal(A.S.draft, null);
  await A.flush();
  await A.ho.sync();
  assert.deepEqual([A.S.me.id, A.S.draft], [s.staff[0].id, null]);
  const m = A.log.confirm.length;
  assert.equal(await A.t.openCompose(), "");
  assert.deepEqual([A.log.confirm.length, A.S.draft.body, st.json(K.draft).cid], [m, "두 번째 초안", A.S.cid]);
});

test("저장 공간이 없어 초안을 메모리에만 둔 채 코드를 바꾸면 — 그 초안은 다음 사람 화면에 그리지 않음(결정 12, 제미나이)", async () => {
  const s = boot();
  const st = memStore();
  const doc = toolbarDoc();
  const A = makeClient(s, { store: st, doc });
  await A.connect(s.staff[0].code);
  assert.equal(await A.t.openCompose(), "");
  st.failSet = new Set([K.draft]);
  A.t.editDraft({ body: "저장 못 한 초안" });
  assert.match(A.S.draftWarn, /저장하지 못했습니다/);
  assert.equal(A.t.saveCfg({ url: URL1, code: s.staff[1].code, place: "" }), "저장했습니다");
  await A.flush();
  assert.deepEqual([A.S.draft, A.S.draftWarn], [null, ""]);
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.equal(doc.getElementById("ho-c-text"), null);
  assert.ok(!doc.allText().includes("저장 못 한 초안"));
});

test("인증 실패 — 받아 둔 목록이 저장 공간을 채우고 있어도 목록을 먼저 지우고 막힌 연결 번호를 적음(다른 탭이 알림을 받음, 제미나이)", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const st = A.store;
  assert.ok(st.m.has(K.cache));
  st.quota = [...st.m].reduce((n, [a, b]) => n + a.length + b.length, 0) + 10;
  setSt(s, 0, "중지");
  await A.ho.sync();
  assert.deepEqual([A.S.me, st.m.has(K.cache), st.m.get(K.block)], [null, false, A.S.cid]);
});

test("연결 번호가 없는 옛 설정을 저장하지 못해도 — 이 창의 번호를 계속 써서 다시 켜기를 되풀이하지 않음(제미나이)", async () => {
  const s = boot();
  const A0 = makeClient(s);
  await A0.connect(s.staff[0].code);
  const old = JSON.parse(A0.store.m.get(K.cfg));
  delete old.cid;
  const st = memStore({ [K.cfg]: JSON.stringify(old) });
  st.failSet = new Set([K.cfg]);
  const C = makeClient(s, { store: st });
  C.ho.start();
  await C.flush(20);
  const cid = C.S.cid;
  assert.match(cid, ID20);
  assert.equal(st.json(K.cfg).cid, undefined);
  assert.equal(C.S.me.id, s.staff[0].id);
  await C.ho.sync();
  await C.flush(20);
  assert.deepEqual([C.S.on, C.S.cid, C.S.me.id], [true, cid, s.staff[0].id]);
  // 다른 주소·코드의 옛 설정(같은 창)에는 이 번호를 쓰지 않음
  const other = { ...old, code: s.staff[1].code.replace(/-/g, "") };
  st.m.set(K.cfg, JSON.stringify(other));
  C.fire(K.cfg);
  await C.flush(20);
  assert.equal(C.S.on, true);
  assert.match(C.S.cid, ID20);
  assert.notEqual(C.S.cid, cid);
});

test("옛 판(v2)에서 옮긴 글의 첫 목록 확인은 그 글을 쓴 사람(같은 서버·같은 사감 ID)의 목록으로만 — 남의 글·다른 서버 글의 '확인 못 함' 표시는 남음(제미나이)", async () => {
  const s = boot();
  const A0 = makeClient(s), B0 = makeClient(s);
  await A0.connect(s.staff[0].code);
  await B0.connect(s.staff[1].code);
  // 둘 다 서버에 올라가 A의 목록에 보이는 글 — 내 글만 빼고, 남의 글(같은 글이 내 목록에 보여도)은 표시를 남김
  const mid = await A0.post("내 옛 글"), tid = await B0.post("남의 옛 글");
  await A0.ho.sync();
  const placeOf = id => A0.S.cache.items.find(i => i.id === id).place;
  const v2 = [
    ox("post", mid, { v2: true, sv: SV1, me: s.staff[0].id, tries: 1, body: "내 옛 글", place: placeOf(mid) }),
    ox("post", tid, { v2: true, sv: SV1, me: s.staff[1].id, tries: 1, body: "남의 옛 글", place: placeOf(tid) }),
    ox("post", id20("othersv"), { v2: true, sv: SV2, me: s.staff[0].id, tries: 1, body: "다른 서버 옛 글" })];
  const st = memStore({ [K.cfg]: A0.store.m.get(K.cfg), [K.outbox2]: JSON.stringify(v2) });
  const A = makeClient(s, { store: st });
  A.ho.start();
  await A.flush();
  await A.ho.sync();
  assert.deepEqual(A.t.readFailed2().map(e => [e.id, e.chk !== undefined]), [[tid, true], [id20("othersv"), true]]);
  assert.ok(A.log.notify.includes("이미 올라간 글 1건을 못 보낸 글에서 뺐습니다"));
});

test("카드 상세의 더함 줄 — 더한 사람이 나중에 중지돼도 ID가 아니라 이름(제미나이)", async () => {
  const s = boot(["김사감", "이사감", ["박교사", "교사"]]);
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  const id = await A.post("더한 글", { scope: "직접", pick: [s.staff[1].id] });
  assert.equal(s.call({ op: "addto", code: s.staff[0].code, data: { id, req: "REQ00000001", ids: [s.staff[2].id] } }).ok, true);
  setSt(s, 2, "중지");
  await A.ho.sync();
  doc.getElementById("ho-btn").click();
  await A.flush();
  const { cardOf } = boardOf(doc);
  doc.byClass(cardOf("더한 글"), "ho-cmain")[0].click();
  const det = doc.byClass(cardOf("더한 글"), "ho-det")[0].kids.map(k => k.textContent);
  assert.ok(det.includes("박교사 — 중지"), det.join("|"));
  assert.ok(det.some(t => / 더함: 박교사$/.test(t)), det.join("|"));
});

// ── 감사실장 final(2차) 지적 — 앱 ──

// 시트에서 코드 주인을 바꿈 — 그 코드를 가진 줄은 코드를 비우고 j번 사감 줄에 적음
function giveCode(s, code, j) {
  const sh = s.sheet("사감"), rows = sh.rowsOf(6);
  rows.forEach((r, i) => { if (r[2] === code) sh.put(i + 2, [r[0], r[1], "", r[3], r[4], r[5]]); });
  const r = sh.rowsOf(6)[j];
  sh.put(j + 2, [r[0], r[1], code, r[3], r[4], r[5]]);
}
// 여러 번 이어지는 동기화(주인 바뀜 → 다시 켜기 → 새 주인 확인 → 남은 항목 정리)를 끝까지
async function settle(C) { for (let i = 0; i < 3; i++) { await C.ho.sync(); await C.flush(20); } }
// 시도 사이 기다림 — 앞 시도가 끝난 때부터 gap(가짜 시계를 1초씩 옮겨 1초 안쪽으로 늦을 수 있음)
function gapsOk(at, gap) { for (let i = 1; i < at.length; i++) { const d = at[i].at - at[i - 1].end; assert.ok(d >= gap && d < gap + 1000, `${i}번째 사이 ${d}ms`); } }
// 뒤에서 보내는 조치(BGSEND) — 끝날 때까지 가짜 시계를 1초씩 옮김(다시 보내기의 기다림·시도 시간), 끝난 값과 옮긴 시간
async function runAct(C, p, max = 400) {
  let done = false, v;
  p.then(x => { done = true; v = x; });
  let n = 0;
  for (; n < max; n++) { await C.flush(); if (done) break; C.timers.advance(1000); }
  assert.ok(done, "보내기가 끝나지 않음");
  return v;
}

test("코드 주인이 바뀜(시트) — 보낼 글은 쓴 사람(who)이 달라 서버가 쓰지 않고, 목록으로 새 주인을 알면 연결 번호를 새로 만들어 앞사람의 받은 글·초안·못 보낸 글을 숨김, 그 사람이 돌아오면 다시 보임(감사실장 final 2차)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const st = memStore();
  const doc = toolbarDoc();
  const A = makeClient(s, { store: st, doc });
  const code = s.staff[0].code;
  await A.connect(code);
  const cid0 = A.S.cid;
  assert.equal(st.json(K.cfg).sid, s.staff[0].id);
  // 박사감이 김사감에게만 보낸 글
  const C = makeClient(s);
  await C.connect(s.staff[2].code);
  await C.post("김사감에게만", { scope: "직접", pick: [s.staff[0].id] });
  await A.ho.sync();
  assert.ok(A.S.cache.items.some(i => i.body === "김사감에게만"));
  // 김사감이 끊긴 채 직접 글을 올리고(보낼 목록), 못 보낸 글 하나가 있고, 새 초안을 쓰는 중
  A.net.down = true;
  const pid = await A.post("김사감이 박사감에게", { scope: "직접", pick: [s.staff[2].id] });
  const kf = id20("kimfail");
  st.set(K.failed2, JSON.stringify([{ op: "post", id: kf, body: "김사감 못 보낸 원문", place: "", msg: "m", at: 1, oid: "p:" + kf, sv: SV1, sid: s.staff[0].id, cid: cid0 }]));
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "김사감 쓰는 중" });
  A.net.down = false;
  // 운영자가 시트에서 그 코드를 이사감에게 줌
  giveCode(s, code, 1);
  await settle(A);
  // 보낼 글은 쓴 사람(김사감)과 지금 코드 주인(이사감)이 달라 서버가 쓰지 않음
  const posts = A.net.calls.filter(c => c.op === "post");
  assert.ok(posts.length >= 1);
  assert.ok(posts.every(c => c.req.who === s.staff[0].id));
  assert.equal(hoRows(s).some(r => r[0] === pid), false);
  // 새 주인을 알면 연결 번호를 새로 만들고 이사감으로 다시 켬
  assert.equal(A.S.me.id, s.staff[1].id);
  assert.notEqual(A.S.cid, cid0);
  assert.deepEqual([st.json(K.cfg).cid, st.json(K.cfg).sid], [A.S.cid, s.staff[1].id]);
  // 김사감 글은 다른 사감용으로 못 보낸 글로(김사감에게 묶임), 쓰던 초안은 저장하고 내림
  assert.equal(A.t.peekOutbox().length, 0);
  assert.deepEqual(A.t.readFailed2().map(e => [e.id, e.sid]), [[kf, s.staff[0].id], [pid, s.staff[0].id]]);
  assert.equal(A.S.draft, null);
  assert.deepEqual([st.json(K.draft).body, st.json(K.draft).sid], ["김사감 쓰는 중", s.staff[0].id]);
  // 이사감 화면·저장소 — 김사감의 받은 글·못 보낸 글·초안 내용이 없음
  doc.getElementById("ho-btn").click();
  await A.flush();
  for (const t of ["김사감에게만", "김사감 못 보낸 원문", "김사감이 박사감에게", "김사감 쓰는 중"]) assert.ok(!doc.allText().includes(t), t);
  assert.ok(!st.m.get(K.cache).includes("김사감에게만"));
  // 운영자가 코드를 김사감에게 되돌리면 — 다시 새 연결 번호로 김사감, 앞의 것이 다시 보임
  const cid1 = A.S.cid;
  giveCode(s, code, 0);
  await settle(A);
  assert.equal(A.S.me.id, s.staff[0].id);
  assert.notEqual(A.S.cid, cid1);
  assert.ok(A.S.cache.items.some(i => i.body === "김사감에게만"));
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.equal(A.S.draft.body, "김사감 쓰는 중");
  // 쓰던 글의 쓴 사람이 지금 사람과 다르면(주인이 바뀐 직후) 올리지 않음
  A.t.editDraft({ scope: "전체" });
  A.S.draft.sid = s.staff[2].id;
  assert.equal(await A.t.submitPost(), "다른 사감으로 쓰던 글이라 올리지 않았습니다 — 글 쓰기를 닫고 다시 열어 주세요");
  A.S.draft.sid = s.staff[0].id;
  assert.equal(await A.t.submitPost(), "");
  await A.flush();
  // 김사감의 못 보낸 글도 다시 보임
  assert.match(doc.text("ho-in-body"), /김사감 못 보낸 원문/);
});

test("코드 주인이 바뀐 것을 다른 응답(파일 목록)으로 먼저 알면 — 붙잡혀 있던 앞사람 목록 요청은 끊고 그 응답을 받아 두지 않음(감사실장 final 2차)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s);
  const code = s.staff[0].code;
  await A.connect(code);
  const C = makeClient(s);
  await C.connect(s.staff[2].code);
  await C.post("김사감에게만", { scope: "직접", pick: [s.staff[0].id] });
  // 목록 요청을 붙잡음 — 서버는 김사감 것으로 처리해 둠
  const g = deferred();
  A.net.gate = g;
  A.net.raw = req => (req.op === "list" ? v5call(s, req, null) : null);
  const p = A.ho.sync();
  await A.flush(20);
  const lc = A.net.calls.at(-1);
  assert.equal(lc.op, "list");
  A.net.raw = null;
  A.net.gate = null;
  giveCode(s, code, 1);
  await A.t.filesLoad(false);
  await A.flush(20);
  assert.equal(lc.o.signal.aborted, true);
  g.resolve();
  await p;
  await settle(A);
  assert.equal(A.S.me.id, s.staff[1].id);
  assert.equal(A.S.cache.items.some(i => i.body === "김사감에게만"), false);
  assert.ok(!A.store.m.get(K.cache).includes("김사감에게만"));
});

test("다른 창의 인증 실패 표시 — 그 전에 시작한 목록 요청이 성공으로 와도 표시를 지우지 않고 이 창도 멈춤, 저장소 알림은 바뀐 값으로 판단(감사실장 final 2차)", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const T2 = makeClient(s, { store: A.store });
  T2.ho.start();
  await T2.flush(20);
  assert.equal(T2.S.me.id, s.staff[0].id);
  // T2의 목록 요청 — 서버는 막히기 전에 성공으로 처리, 응답은 붙잡음
  const g = deferred();
  T2.net.gate = g;
  T2.net.raw = req => (req.op === "list" ? v5call(s, req, null) : null);
  const p = T2.ho.sync();
  await T2.flush(20);
  assert.equal(T2.net.calls.at(-1).op, "list");
  T2.net.raw = null;
  T2.net.gate = null;
  // A가 인증 실패를 받아 막힌 연결 번호를 적음(T2에는 알림이 아직 안 감)
  setSt(s, 0, "중지");
  await A.ho.sync();
  assert.equal(A.store.m.get(K.block), T2.S.cid);
  g.resolve();
  await p;
  await T2.flush(20);
  assert.deepEqual([T2.S.me, T2.S.cache, T2.S.authBlocked, A.store.m.get(K.block), A.store.m.has(K.cache)], [null, null, T2.S.cid, T2.S.cid, false]);
  // 다시 통하면 막힌 뒤 시작한 요청의 성공이 표시를 지움
  setSt(s, 0, "사용");
  await A.ho.sync();
  assert.equal(A.store.m.has(K.block), false);
  // 저장소 알림은 실린 값으로 판단 — 알림을 처리할 때 이미 지워졌어도 멈춤
  const T3 = makeClient(s, { store: A.store });
  T3.ho.start();
  await T3.flush(20);
  assert.equal(T3.S.me.id, s.staff[0].id);
  T3.fire(K.block, T3.S.cid);
  assert.deepEqual([T3.S.me, T3.S.authBlocked], [null, T3.S.cid]);
});

test("인증 실패를 알리는 저장소 표시를 쓰지 못해도 — 탭 사이 방송으로 다른 창이 멈춤, 둘 다 못 하면 창을 닫아 달라고 알림, 끈 창은 방송을 닫음(감사실장 final 2차)", async () => {
  const s = boot();
  const bus = bcBus();
  const A = makeClient(s, { bus });
  await A.connect(s.staff[0].code);
  const T2 = makeClient(s, { store: A.store, bus });
  T2.ho.start();
  await T2.flush(20);
  assert.equal(T2.S.me.id, s.staff[0].id);
  assert.equal(bus.chans.size, 2);
  A.store.failSet = new Set([K.block]);
  setSt(s, 0, "중지");
  await A.ho.sync();
  await T2.flush(20);
  assert.equal(A.store.m.has(K.block), false);
  assert.deepEqual(bus.sent.at(0), { t: "block", cid: A.S.cid });
  assert.deepEqual([T2.S.me, T2.S.cache, T2.S.authBlocked], [null, null, T2.S.cid]);
  assert.ok(!A.log.notify.some(m => m.startsWith("다른 창에 알리지 못했습니다")));
  // 다른 연결 번호의 방송은 무시
  A.store.failSet = null;
  setSt(s, 0, "사용");
  await A.ho.sync();
  assert.equal(A.S.me.id, s.staff[0].id);
  const ch = bus.make("handover");
  ch.postMessage({ t: "block", cid: OTHER_CF });
  await A.flush(20);
  assert.equal(A.S.me.id, s.staff[0].id);
  ch.close();
  // 끈 창은 방송 채널을 닫음
  assert.equal(A.t.setEnabled(false), "껐습니다");
  assert.equal([...bus.chans].filter(c => !c.closed).length, 1);
  // 방송도 없는 브라우저에서 표시까지 못 쓰면 알림
  const s2 = boot();
  const B = makeClient(s2, { bc: null });
  await B.connect(s2.staff[0].code);
  B.store.failSet = new Set([K.block]);
  setSt(s2, 0, "중지");
  await B.ho.sync();
  assert.ok(B.log.notify.includes("다른 창에 알리지 못했습니다 — 관리일지 창이 여럿이면 모두 닫았다가 다시 열어 주세요"));
  // 브라우저 환경 — 방송이 있으면 채널을 만들고, 없으면 null
  class BC { constructor(n) { this.n = n; } }
  assert.equal(H.browserEnv({}).bc, null);
  assert.equal(H.browserEnv({ BroadcastChannel: BC }).bc("handover").n, "handover");
});

test("옛 기록(v1)의 확인·삭제 조각(남의 글 앞부분)은 지우지 못해도 그리지 않고, 다음 동기화에 다시 지움(감사실장 final 2차)", async () => {
  const s = boot();
  const doc = toolbarDoc();
  const v1 = [{ op: "ack", id: "abcd1", snip: "남의 글 앞부분", msg: "m" }, { op: "withdraw", id: "abcd2", snip: "지운 글 앞부분", msg: "m" }, { op: "post", id: "abcd3", snip: "내 글 앞부분", msg: "m" }];
  const st = memStore({ [K.failed]: JSON.stringify(v1) });
  st.failSet = new Set([K.failed]);
  const A = makeClient(s, { store: st, doc });
  await A.connect(s.staff[0].code);
  doc.getElementById("ho-btn").click();
  await A.flush();
  const t = doc.text("ho-in-body");
  assert.ok(t.includes("내 글 앞부분"));
  assert.ok(!t.includes("남의 글 앞부분"));
  assert.ok(!t.includes("지운 글 앞부분"));
  assert.ok(st.m.get(K.failed).includes("남의 글 앞부분"));
  st.failSet = null;
  await A.ho.sync();
  assert.deepEqual(st.json(K.failed).map(x => x.snip), ["", "", "내 글 앞부분"]);
});

test("저장하지 못한 초안을 둔 채 코드를 바꾸면 — 쓴 사람에게 묶어 메모리에 두고, 자리가 나면 저장, 그 사람이 돌아오면 이어 씀(감사실장 final 2차)", async () => {
  const s = boot();
  const st = memStore();
  const doc = toolbarDoc();
  const A = makeClient(s, { store: st, doc });
  const [codeA, codeB] = [s.staff[0].code, s.staff[1].code];
  await A.connect(codeA);
  assert.equal(await A.t.openCompose(), "");
  st.failSet = new Set([K.draft]);
  A.t.editDraft({ body: "저장 못 한 마지막 문장" });
  assert.match(A.S.draftWarn, /저장하지 못했습니다/);
  assert.equal(A.t.saveCfg({ url: URL1, code: codeB, place: "" }), "저장했습니다");
  await A.flush(20);
  assert.deepEqual([A.S.draft, A.S.held && A.S.held.body], [null, "저장 못 한 마지막 문장"]);
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.ok(!doc.allText().includes("저장 못 한 마지막 문장"));
  // 자리가 나면(다음 동기화) 저장 — 쓴 사람(김사감)에게 묶인 채, 이사감에게는 보이지 않음
  st.failSet = null;
  await settle(A);
  assert.equal(A.S.me.id, s.staff[1].id);
  assert.deepEqual([A.S.held, st.json(K.draft).body, st.json(K.draft).sid], [null, "저장 못 한 마지막 문장", s.staff[0].id]);
  assert.ok(!doc.allText().includes("저장 못 한 마지막 문장"));
  // 김사감으로 돌아오면 묻지 않고 이어 씀
  assert.equal(A.t.saveCfg({ url: URL1, code: codeA, place: "" }), "저장했습니다");
  await settle(A);
  const n = A.log.confirm.length;
  assert.equal(await A.t.openCompose(), "");
  assert.deepEqual([A.log.confirm.length, A.S.draft.body], [n, "저장 못 한 마지막 문장"]);
  // 저장 칸이 끝내 막혀 있어도 그 사람이 돌아오면 메모리에서 이어 씀
  st.failSet = new Set([K.draft]);
  A.t.editDraft({ body: "두 번째 저장 못 한 글" });
  assert.equal(A.t.saveCfg({ url: URL1, code: codeB, place: "" }), "저장했습니다");
  await settle(A);
  assert.equal(A.S.held.body, "두 번째 저장 못 한 글");
  assert.equal(A.t.saveCfg({ url: URL1, code: codeA, place: "" }), "저장했습니다");
  await settle(A);
  assert.equal(await A.t.openCompose(), "");
  assert.deepEqual([A.S.draft.body, A.S.held], ["두 번째 저장 못 한 글", null]);
});

test("자주 쓰는 문장을 본문 중간에 넣을 때 — 고른 자리 밖의 본문은 그대로, 자리가 모자라면 넣을 문장만 줄이고, 한 글자도 못 넣으면 넣지 않고 알림(감사실장 final 2차)", async () => {
  const s = boot();
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  doc.getElementById("ho-btn").click();
  await A.flush();
  doc.getElementById("ho-c-open").click();
  await A.flush();
  const ph = () => doc.getElementById("ho-c-ph");
  const ta = doc.getElementById("ho-c-text");
  const full = "첫" + "가".repeat(LIM.body - 2) + "끝";
  A.t.editDraft({ body: full });
  ta.fire("focus");
  ta.selectionStart = ta.selectionEnd = 1;
  doc.buttons(ph(), "순찰")[0].click();
  doc.buttons(ph(), "순찰 이상 없음")[0].click();
  assert.equal(A.S.draft.body, full);
  assert.equal(A.S.cmsg, "본문이 2000자라 문장을 더 넣을 수 없습니다");
  // 두 글자를 골라 바꾸면 두 글자만큼만 들어감(끝은 그대로)
  ta.selectionStart = 1;
  ta.selectionEnd = 3;
  doc.buttons(ph(), "순찰 이상 없음")[0].click();
  assert.equal(A.S.draft.body, "첫순찰" + "가".repeat(LIM.body - 4) + "끝");
  assert.equal(A.store.json(K.draft).body, A.S.draft.body);
});

test("옛 판(v2) 옮기기 — 목적지에 같은 번호가 있어도 쓴 사람이 다르면 옮긴 것으로 보지 않음(글은 원본에 남기고, 확인은 못 보낸 글로)(감사실장 final 2차)", async () => {
  const s = boot();
  const A0 = makeClient(s);
  await A0.connect(s.staff[0].code);
  const cfg = A0.store.m.get(K.cfg), cid = A0.S.cid, me = s.staff[0].id, other = s.staff[1].id;
  const pid = id20("dupv2"), aid = "dupack1";
  const f0 = { op: "post", id: pid, body: "남의 같은 번호 글", place: "", msg: "m", at: 1, oid: "v2:p:" + pid, sv: SV1, sid: other, cid: OTHER_CF };
  const y0 = ox("ack", aid, { cf: cid, me: other, sv: SV1 });
  const v2 = [ox("post", pid, { v2: true, sv: SV1, me, body: "내 옛 글" }), ox("ack", aid, { v2: true, sv: SV1, me })];
  const st = memStore({ [K.cfg]: cfg, [K.failed2]: JSON.stringify([f0]), [K.outbox]: JSON.stringify([y0]), [K.outbox2]: JSON.stringify(v2) });
  const A = makeClient(s, { store: st });
  A.net.down = true;
  A.ho.start();
  await A.flush(20);
  assert.deepEqual(st.json(K.outbox2).map(x => x.id), [pid]);
  assert.deepEqual(A.t.readFailed2().map(e => [e.oid, e.sid]), [["v2:p:" + pid, other], ["v2:a:" + aid + ":ack", me]]);
  assert.deepEqual(A.t.peekOutbox().map(x => [x.oid, x.me]), [["a:" + aid + ":ack", other]]);
});

test("옛 판(v2) 글이 못 보낸 글이 가득 차 원본에 남으면 — 보드에 남은 수 한 줄, 하나를 버리면 옮기고, 다른 창이 자리를 내도 다음 동기화에 옮김(결정 14)", async () => {
  const s = boot();
  const doc = toolbarDoc();
  const A0 = makeClient(s);
  await A0.connect(s.staff[0].code);
  const cfg = A0.store.m.get(K.cfg), cid = A0.S.cid, me = s.staff[0].id;
  const full = Array.from({ length: LIM.failedPosts }, (_, i) => ({ op: "post", id: id20("f" + i), body: "b" + i, place: "", msg: "m", at: i + 1, cid }));
  const v2 = [ox("post", id20("left1"), { v2: true, sv: SV1, me, body: "남은 옛 글 1" }), ox("post", id20("left2"), { v2: true, sv: SV1, me, body: "남은 옛 글 2" })];
  const st = memStore({ [K.cfg]: cfg, [K.failed2]: JSON.stringify(full), [K.outbox2]: JSON.stringify(v2) });
  const A = makeClient(s, { store: st, doc });
  A.ho.start();
  await A.flush(20);
  await A.ho.sync();
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.match(doc.text("ho-in-body"), /옛 판에서 옮기지 못한 것[(]글·조치·확인·삭제[)] 2건이 더 있습니다 — 못 보낸 것을 하나 버리면 옮깁니다/);
  assert.equal(await A.t.dropFailed(full[0].id, full[0].at), true);
  A.t.renderInbox();
  assert.match(doc.text("ho-in-body"), /옛 판에서 옮기지 못한 것[(]글·조치·확인·삭제[)] 1건이 더 있습니다/);
  assert.ok(A.t.readFailed2().some(e => e.id === id20("left1")));
  // 다른 창이 자리를 냄(저장소에서 바로 지움) — 다음 동기화에 옮기고 줄이 사라짐
  st.set(K.failed2, JSON.stringify(A.t.readFailed2().filter(e => e.id !== full[1].id)));
  await A.ho.sync();
  A.t.renderInbox();
  assert.equal(st.m.has(K.outbox2), false);
  assert.doesNotMatch(doc.text("ho-in-body"), /옛 판에서 옮기지 못한 것/);
  assert.ok(A.t.readFailed2().some(e => e.id === id20("left2")));
});

test("처음 확인한 사감 — 그 연결에서 그 전에 저장한 초안에 쓴 사람을 적음(고치지 않아도), 설정에 적은 사감 ID는 근무지 변경·껐다 켜기에도 그대로, 코드를 바꿨다 돌아오면 이어 씀(감사실장 final 2차)", async () => {
  const s = boot();
  const A0 = makeClient(s);
  await A0.connect(s.staff[0].code);
  const { sid, ...c0 } = JSON.parse(A0.store.m.get(K.cfg));
  assert.equal(sid, s.staff[0].id);
  const d = { id: id20("predraft"), body: "연결 전에 쓴 초안", place: "", scope: "", pick: [], urgent: false, need: false, from: null, cid: c0.cid };
  const st = memStore({ [K.cfg]: JSON.stringify(c0), [K.draft]: JSON.stringify(d) });
  const A = makeClient(s, { store: st });
  A.ho.start();
  await settle(A);
  assert.deepEqual([st.json(K.draft).sv, st.json(K.draft).sid, st.json(K.cfg).sid], [SV1, s.staff[0].id, s.staff[0].id]);
  assert.equal(A.t.saveCfg({ url: URL1, code: "", place: "서현관" }), "저장했습니다");
  assert.equal(st.json(K.cfg).sid, s.staff[0].id);
  assert.equal(A.t.setEnabled(false), "껐습니다");
  assert.equal(A.t.setEnabled(true), "켰습니다");
  assert.equal(st.json(K.cfg).sid, s.staff[0].id);
  // 이사감으로 바꿨다 돌아오면 묻지 않고 이어 씀
  assert.equal(A.t.saveCfg({ url: URL1, code: s.staff[1].code, place: "" }), "저장했습니다");
  assert.equal(st.json(K.cfg).sid, "");
  await settle(A);
  assert.equal(A.t.saveCfg({ url: URL1, code: s.staff[0].code, place: "" }), "저장했습니다");
  await settle(A);
  const n = A.log.confirm.length;
  assert.equal(await A.t.openCompose(), "");
  assert.deepEqual([A.log.confirm.length, A.S.draft.body], [n, "연결 전에 쓴 초안"]);
  // 설정의 사감 ID는 연결 번호가 있고 모양이 맞을 때만
  assert.equal(P.parseCfg(JSON.stringify({ url: URL1, code: "ABCDEFGH2345", cid: OTHER_CF, sid: "S01" })).sid, "S01");
  for (const [cid, sd] of [["", "S01"], [OTHER_CF, "X1"], [OTHER_CF, 5]]) assert.equal(P.parseCfg(JSON.stringify({ url: URL1, code: "ABCDEFGH2345", cid, sid: sd })).sid, "", String(sd));
});

test("올린 글로 미조치가 한도(150)를 넘으면 — 받아 둔 목록에 '미조치 글이 더 있습니다'를 켜고 다음 목록이 확정(감사실장 final 2차)", async () => {
  const s = boot();
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const old = Array.from({ length: LIM.openMax }, (_, i) => ({ id: id20("open" + i), at: stamp(NOW - (i + 1) * 60000), date: "2026-11-25", time: "09:00", place: "",
    sid: s.staff[1].id, name: "이사감", body: "미조치 " + i, v: 3, bad: false, scope: "사감", urgent: false, need: true,
    to: [{ id: s.staff[0].id, name: "김사감", on: true }], adds: [], acks: [], dones: [], close: null }));
  A.S.cache.items = old;
  A.S.cache.openMore = false;
  A.net.raw = req => (req.op === "list" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "busy" }) } : null);
  await A.post("새 조치 필요 글", { need: true });
  await A.ho.sync();
  assert.equal(A.S.cache.openMore, true);
  assert.equal(A.S.cache.items.filter(P.isOpen).length, LIM.openMax);
  assert.ok(A.S.cache.items.some(i => i.body === "새 조치 필요 글"));
  assert.equal(A.store.json(K.cache).openMore, true);
  A.net.raw = null;
  await A.ho.sync();
  assert.equal(A.S.cache.openMore, false);
});

test("올리기·조치 응답 — 확정 기록이 빠지면 남기고 다시, 지워진 글(gone)이면 화면에 만들어 넣지 않고 받아 둔 목록에서도 뺌(감사실장 final 2차)", async () => {
  const s = boot();
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const me = { id: s.staff[0].id, name: "김사감", team: "사감" };
  const busy = { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "busy" }) };
  // (1) 확정 기록 없는 성공 응답 — 받지 않고 남김
  A.net.raw = req => (req.op === "post" ? { status: 200, text: JSON.stringify({ proto: 5, ok: true, me }) } : null);
  const id = await A.post("응답 모양 시험");
  await A.ho.sync();
  assert.deepEqual(A.t.peekOutbox().map(x => x.id), [id]);
  assert.equal(A.S.cache.items.some(i => i.id === id), false);
  A.net.raw = null;
  await A.ho.sync();
  assert.equal(A.t.peekOutbox().length, 0);
  assert.ok(A.S.cache.items.some(i => i.id === id));
  // (2) 이미 지워진 글을 다시 보냄(응답을 잃은 재전송) — gone, 받아 둔 목록에 만들어 넣지 않음
  A.net.down = true;
  const id2 = await A.post("지울 글");
  const x2 = A.t.peekOutbox().find(x => x.id === id2);
  A.net.down = false;
  await A.ho.sync();
  assert.equal(await A.t.withdraw(id2), "");
  await A.ho.sync();
  assert.equal(hoRows(s).find(r => r[0] === id2)[8], "취소");
  A.net.raw = req => (req.op === "list" ? busy : null);
  A.store.m.set(K.outbox, JSON.stringify([{ ...x2, att: true }]));
  await A.ho.sync();
  assert.equal(A.t.peekOutbox().length, 0);
  assert.equal(A.S.cache.items.some(i => i.id === id2), false);
  assert.equal(A.t.view().some(i => i.id === id2), false);
  A.net.raw = null;
  // (3) 조치 — 항목 없는 성공 응답은 받지 않고 입력을 남김(다시 누르면 같은 요청 번호), 지워진 글(gone)이면 받아 둔 목록에서 빼되 입력은 남기고 알림(규칙 z)
  const id3 = await B.post("조치할 글", { need: true });
  await A.ho.sync();
  A.net.raw = req => (req.op === "act" ? { status: 200, text: JSON.stringify({ proto: 5, ok: true, me }) } : null);
  A.t.openAct(id3, "act");
  A.t.setActMemo("처리함");
  // 항목 없는 성공은 이상한 응답 — 같은 번호로 8번까지 다시 보낸 뒤 칸을 펼침(결과 모름, BGSEND 2·4번)
  const n0 = A.net.calls.filter(c => c.op === "act").length;
  assert.equal(await runAct(A, A.t.sendAct()), "조치를 보내지 못했습니다 — 카드에서 다시 보내 주세요");
  const sent = A.net.calls.filter(c => c.op === "act").slice(n0);
  const rq1 = A.net.calls.at(-1).req.data.req;
  assert.deepEqual([sent.length, new Set(sent.map(c => c.req.data.req)).size], [8, 1]);
  assert.deepEqual([A.S.act.memo, A.S.act.req, A.S.act.busy, A.S.act.unsure, A.S.act.msg],
    ["처리함", rq1, false, true, "보내지 못했습니다 — 다시 누르세요(적은 내용은 그대로 있습니다)"]);
  A.net.raw = null;
  assert.equal(await B.t.withdraw(id3), "");
  await B.ho.sync();
  assert.equal(await runAct(A, A.t.sendAct()), "지워진 글이라 적지 않았습니다 — 적은 내용은 [닫기]로 정리하세요");
  assert.equal(A.net.calls.at(-1).req.data.req, rq1, "같은 입력이면 같은 요청 번호");
  assert.deepEqual([A.S.act.memo, A.S.act.msg, A.S.cache.items.some(i => i.id === id3), A.t.view().some(i => i.id === id3)],
    ["처리함", "지워진 글이라 적지 않았습니다 — 적은 내용은 [닫기]로 정리하세요", false, false]);
  A.answers.push(true);
  A.t.closeAct();
  assert.equal(A.S.act, null);
  assert.equal(ackRows(s).some(r => r[0] === id3), false);
  assert.equal(A.t.peekOutbox().length, 0, "조치는 보낼 목록을 쓰지 않음");
});

test("받는 사람 더하기 — 그사이 지워진 글이면 더했다고 하지 않고 카드를 뺌, 코드 주인이 바뀌었으면 서버가 더하지 않음(감사실장 final 2차)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const id = await A.post("더할 글", { scope: "직접", pick: [s.staff[1].id] });
  await A.ho.sync();
  // 다른 창(같은 사감)에서 지움
  const T2 = makeClient(s);
  await T2.connect(s.staff[0].code);
  assert.equal(await T2.t.withdraw(id), "");
  await T2.ho.sync();
  A.t.openAdd(id);
  A.t.toggleAdd(s.staff[2].id);
  assert.equal(await A.t.addTo(), "지워진 글이라 받는 사람을 더하지 않았습니다");
  assert.ok(!A.log.notify.includes("받는 사람을 더했습니다"));
  assert.deepEqual([A.S.add, A.S.cache.items.some(i => i.id === id)], [null, false]);
  // 코드 주인이 바뀜 — 더하지 않고 목록으로 새 주인을 확인
  const id2 = await A.post("둘째 더할 글", { scope: "직접", pick: [s.staff[1].id] });
  await A.ho.sync();
  A.t.openAdd(id2);
  A.t.toggleAdd(s.staff[2].id);
  giveCode(s, s.staff[0].code, 1);
  assert.equal(await A.t.addTo(), "개인 코드의 주인이 바뀌었습니다 — 목록을 다시 받습니다");
  assert.equal(A.net.calls.filter(c => c.op === "addto").at(-1).req.who, s.staff[0].id);
  assert.equal(ackRows(s).some(r => r[0] === id2 && r[3] === "더함"), false);
  await settle(A);
  assert.equal(A.S.me.id, s.staff[1].id);
});

test("글 쓰기 요청(올리기·확인·조치 완료·삭제·더하기)은 그 항목을 만든 사감 ID(who)를 함께 보내고, 목록·파일은 보내지 않음 — 주인이 바뀐 뒤의 확인은 서버가 쓰지 않고 그 사람의 못 보낸 글로(감사실장 final 2차)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await B.post("확인할 글", { need: true });
  await A.ho.sync();
  assert.equal(await A.t.ack(id, "ack"), "");
  await A.ho.sync();
  assert.equal(await A.t.ack(id, "done", "처리"), "");
  await A.ho.sync();
  const mine = await A.post("내 글", { scope: "직접", pick: [s.staff[1].id] });
  await A.ho.sync();
  A.t.openAdd(mine);
  A.t.toggleAdd(s.staff[2].id);
  assert.equal(await A.t.addTo(), "");
  assert.equal(await A.t.withdraw(mine), "");
  await A.ho.sync();
  await A.t.filesLoad(false);
  const w = A.net.calls.filter(c => ["post", "ack", "withdraw", "addto"].includes(c.op));
  assert.deepEqual([...new Set(w.map(c => c.op))].sort(), ["ack", "addto", "post", "withdraw"]);
  assert.ok(w.every(c => c.req.who === s.staff[0].id));
  assert.ok(A.net.calls.filter(c => ["list", "files"].includes(c.op)).every(c => !("who" in c.req)));
  // 코드 주인이 바뀐 뒤 보내지는 확인 — 서버가 쓰지 않고, 새 주인 확인 뒤 김사감의 못 보낸 글로
  const id2 = await B.post("두 번째 글");
  await A.ho.sync();
  A.net.down = true;
  assert.equal(await A.t.ack(id2, "ack"), "");
  A.net.down = false;
  giveCode(s, s.staff[0].code, 2);
  await settle(A);
  assert.equal(ackRows(s).some(r => r[0] === id2), false);
  assert.equal(A.S.me.id, s.staff[2].id);
  assert.deepEqual(A.t.readFailed2().map(e => [e.op, e.id, e.sid]), [["ack", id2, s.staff[0].id]]);
});

test("인증이 풀리면 — 떠 있던 '확인 안 한 글' 알림을 닫고, 글 쓰기 중에도 거르기 단추의 숫자를 새로 씀(감사실장 final 2차)", async () => {
  const s = boot();
  const B = makeClient(s);
  await B.connect(s.staff[1].code);
  await B.post("첫 글");
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  await A.tick(LIM.popupDelay);
  const pop = () => doc.getElementById("ho-pop");
  assert.equal(pop().classList.contains("show"), true);
  setSt(s, 0, "중지");
  await A.ho.sync();
  assert.equal(pop().classList.contains("show"), false);
  setSt(s, 0, "사용");
  await A.ho.sync();
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.equal(await A.t.openCompose(), "");
  assert.equal(doc.text("ho-f-me"), "나에게 1");
  A.fire(K.block, A.S.cid);
  assert.equal(doc.text("ho-f-me"), "나에게");
});

test("옛 판 옮기기가 보낼 목록 잠금을 기다리는 사이 코드를 바꾸면 — 그 옮기기는 하지 않고 새 연결이 새 번호로 옮김(감사실장 final 2차)", async () => {
  const s = boot();
  const A0 = makeClient(s);
  await A0.connect(s.staff[0].code);
  const cfg = A0.store.m.get(K.cfg);
  const st = memStore({ [K.cfg]: cfg, [K.outbox2]: JSON.stringify([ox("ack", "abcd1", { v2: true, sv: SV1, me: s.staff[0].id })]) });
  const L = mutex();
  const A = makeClient(s, { store: st, locks: L });
  A.net.down = true;
  const rel = L.hold("handover-outbox");
  A.ho.start();
  await A.flush(20);
  const cid1 = A.S.cid;
  assert.equal(st.m.has(K.outbox2), true);
  assert.equal(A.t.saveCfg({ url: URL1, code: s.staff[1].code, place: "" }), "저장했습니다");
  await A.flush(20);
  const cid2 = A.S.cid;
  assert.notEqual(cid2, cid1);
  rel();
  await A.flush(40);
  assert.equal(st.m.has(K.outbox2), false);
  assert.deepEqual(st.json(K.outbox).map(x => [x.oid, x.cf]), [["a:abcd1:ack", cid2]]);
});

test("옛 초안(v1) 옮기기 — 다른 창이 글 쓰기 잠금을 잡고 있으면 하지 않고 다음에, 옮기는 사이 옛 초안이 바뀌면 옛것을 지우지 않음(감사실장 final 2차)", async () => {
  const s = boot();
  const A0 = makeClient(s);
  await A0.connect(s.staff[0].code);
  const cfg = A0.store.m.get(K.cfg);
  const d1 = { id: id20("old"), body: "옛 초안", place: "" };
  const L = mutex();
  const st = memStore({ [K.cfg]: cfg, [K.draft1]: JSON.stringify(d1) });
  const rel = L.hold("handover-compose");
  const A = makeClient(s, { store: st, locks: L });
  A.ho.start();
  await A.flush(20);
  assert.deepEqual([st.m.has(K.draft1), st.m.has(K.draft)], [true, false]);
  rel();
  await settle(A);
  assert.deepEqual([st.m.has(K.draft1), st.json(K.draft).body], [false, "옛 초안"]);
  // 옮기는 사이 옛 초안이 바뀜 — 새 초안은 적되 옛것은 지우지 않음
  const st2 = memStore({ [K.cfg]: cfg, [K.draft1]: JSON.stringify(d1) });
  const set0 = st2.set;
  let once = false;
  st2.set = (k, v) => { set0(k, v); if (k === K.draft && !once) { once = true; st2.m.set(K.draft1, JSON.stringify({ ...d1, body: "옛 판 창에서 더 쓴 글" })); } };
  const B = makeClient(s, { store: st2 });
  B.net.down = true;
  B.ho.start();
  await B.flush(20);
  assert.deepEqual([st2.json(K.draft1).body, st2.json(K.draft).body], ["옛 판 창에서 더 쓴 글", "옛 초안"]);
});

test("옛 판(v2) 보낼 글을 남긴 채 다른 코드로 처음 판 3을 켜면 — 그 글은 쓴 사람에게만 보임(전환 때 연결 번호로 묶지 않음)(감사실장 final 2차)", async () => {
  const s = boot();
  const doc = toolbarDoc();
  const st = memStore({ [K.outbox2]: JSON.stringify([ox("post", id20("kimv2"), { v2: true, sv: SV1, me: s.staff[0].id, body: "김사감 옛 판 글" })]) });
  const A = makeClient(s, { store: st, doc });
  await A.connect(s.staff[1].code);
  await settle(A);
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.ok(!doc.allText().includes("김사감 옛 판 글"));
  assert.match(doc.text("ho-in-body"), /다른 개인 코드로 보내지 못한 것\(내용은 숨김/);
  assert.equal(A.t.saveCfg({ url: URL1, code: s.staff[0].code, place: "" }), "저장했습니다");
  await settle(A);
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.match(doc.text("ho-in-body"), /김사감 옛 판 글/);
});

// ── 감사실장 최종 검토 뒤 결함 되살리기에서 놓친 것(12-04) ──

test("옛 초안(v1) 옮기기 — 보낼 목록 잠금을 기다리는 사이 업무 공유를 끄면 초안도 옮기지 않음(감사 지적 #7)", async () => {
  const s = boot();
  const A0 = makeClient(s);
  await A0.connect(s.staff[0].code);
  const cfg = A0.store.m.get(K.cfg);
  const d1 = { id: id20("old"), body: "옛 초안", place: "" };
  const L = mutex();
  const st = memStore({ [K.cfg]: cfg, [K.draft1]: JSON.stringify(d1) });
  const rel = L.hold("handover-outbox");
  const A = makeClient(s, { store: st, locks: L });
  A.net.down = true;
  A.ho.start();
  await A.flush(20);
  assert.equal(A.t.setEnabled(false), "껐습니다");
  rel();
  await A.flush(40);
  assert.deepEqual([st.m.has(K.draft1), st.m.has(K.draft)], [true, false]);
});

test("코드 주인이 바뀜 — 이름을 알기 전에 쓰던 초안(쓴 사람 칸 없음)은 설정에 적힌 앞사람에게 묶어 저장하고, 그 사람이 돌아오면 이어 씀(감사 지적 #10)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A0 = makeClient(s);
  const code = s.staff[0].code;
  await A0.connect(code);
  const st = memStore({ [K.cfg]: A0.store.m.get(K.cfg) });
  const doc = toolbarDoc();
  const A = makeClient(s, { store: st, doc });
  A.net.down = true;
  A.ho.start();
  await A.flush(20);
  assert.equal(A.S.me, null);
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "이름 알기 전 초안" });
  assert.ok(!st.json(K.draft).sid);
  giveCode(s, code, 1);
  A.net.down = false;
  await settle(A);
  assert.equal(A.S.me.id, s.staff[1].id);
  assert.equal(A.S.draft, null);
  assert.deepEqual([st.json(K.draft).body, st.json(K.draft).sid], ["이름 알기 전 초안", s.staff[0].id]);
  giveCode(s, code, 0);
  await settle(A);
  assert.equal(A.S.me.id, s.staff[0].id);
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.equal(A.S.draft && A.S.draft.body, "이름 알기 전 초안");
});

test("who 거절 — 그 항목에서 멈추고(뒤 항목도 안 보냄) 목록을 받은 뒤 주인이 그대로면 같은 동기화에서 다시 보냄(감사 지적 #11)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  A.net.down = true;
  const p1 = await A.post("첫 글");
  const p2 = await A.post("둘째 글");
  A.net.down = false;
  let once = false;
  A.net.raw = req => (req.op === "post" && !once ? (once = true, { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "who", message: "개인 코드의 주인이 바뀌었습니다 — 목록을 다시 받습니다" }) }) : null);
  const n0 = A.net.calls.length;
  await A.ho.sync();
  await A.flush(20);
  assert.deepEqual(A.net.calls.slice(n0).filter(c => c.op === "post").map(c => c.req.data.id), [p1, p1, p2]);
  assert.equal(A.t.peekOutbox().length, 0);
  assert.ok(hoRows(s).some(r => r[0] === p1) && hoRows(s).some(r => r[0] === p2));
});

test("목록 응답으로 코드 주인이 바뀐 것을 알면 그 응답은 받아 두지 않음 — 새 연결의 목록이 실패해도 그 글이 남지 않음(감사 지적 #12)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const st = memStore();
  const A = makeClient(s, { store: st });
  const code = s.staff[0].code;
  await A.connect(code);
  const C = makeClient(s);
  await C.connect(s.staff[2].code);
  await C.post("이사감에게만", { scope: "직접", pick: [s.staff[1].id] });
  giveCode(s, code, 1);
  let lists = 0;
  A.net.onFetch = c => { if (c.op === "list" && ++lists === 2) A.net.down = true; };
  await A.ho.sync();
  await A.flush(20);
  assert.equal(A.S.me, null);
  assert.equal(A.S.cache, null);
  assert.ok(!(st.m.get(K.cache) || "").includes("이사감에게만"));
});

test("옛 판(v2) 옮기기 — 못 보낸 글에 같은 번호·같은 사람 항목이 있어도 내용이 다르면 옮긴 것으로 보지 않고 원본에 남김(감사 지적 #17·#24)", async () => {
  const s = boot();
  const A0 = makeClient(s);
  await A0.connect(s.staff[0].code);
  const cfg = A0.store.m.get(K.cfg), me = s.staff[0].id, id = id20("samep");
  const v2 = [ox("post", id, { v2: true, sv: SV1, me, body: "새로 고친 본문" })];
  const e0 = { op: "post", id, body: "앞서 옮긴 본문", place: "", msg: "m", at: 1, oid: "v2:p:" + id, sv: SV1, sid: me, cid: id20("othercid") };
  const st = memStore({ [K.cfg]: cfg, [K.failed2]: JSON.stringify([e0]), [K.outbox2]: JSON.stringify(v2) });
  const A = makeClient(s, { store: st });
  A.net.down = true;
  A.ho.start();
  await A.flush(20);
  assert.deepEqual(st.json(K.outbox2).map(x => x.data.body), ["새로 고친 본문"]);
  assert.deepEqual(A.t.readFailed2().map(e => e.body), ["앞서 옮긴 본문"]);
});

test("옛 판(v2) 글을 아직 옮기지 못했으면(다른 창이 보낼 목록 잠금을 잡음) 못 보낸 글이 없어도 남은 수 한 줄(결정 14, 감사 지적 #25)", async () => {
  const s = boot();
  const doc = toolbarDoc();
  const A0 = makeClient(s);
  await A0.connect(s.staff[0].code);
  const cfg = A0.store.m.get(K.cfg), me = s.staff[0].id;
  const st = memStore({ [K.cfg]: cfg, [K.outbox2]: JSON.stringify([ox("post", id20("left1"), { v2: true, sv: SV1, me, body: "남은 옛 글" })]) });
  const L = mutex();
  const rel = L.hold("handover-outbox");
  const A = makeClient(s, { store: st, doc, locks: L });
  A.ho.start();
  await A.flush(20);
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.match(doc.text("ho-in-body"), /옛 판에서 옮기지 못한 것[(]글·조치·확인·삭제[)] 1건이 더 있습니다/);
  rel();
  await settle(A);
  A.t.renderInbox();
  assert.doesNotMatch(doc.text("ho-in-body"), /옛 판에서 옮기지 못한 것/);
});

test("받는 사람 더하기 — 성공 응답에 글도 '지워진 글' 표시도 없으면 성공으로 보지 않음(패널에 남고 받아 둔 글은 그대로)(감사 지적 #31)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const id = await A.post("더할 글", { scope: "직접", pick: [s.staff[1].id] });
  await A.ho.sync();
  A.t.openAdd(id);
  A.t.toggleAdd(s.staff[2].id);
  const me = { ...A.S.me };
  A.net.raw = req => (req.op === "addto" ? { status: 200, text: JSON.stringify({ proto: 5, ok: true, me }) } : null);
  assert.equal(await A.t.addTo(), "보내지 못했습니다 — 잠시 뒤 다시 누르세요");
  assert.ok(A.S.add);
  assert.ok(A.S.cache.items.some(i => i && i.id === id && i.body === "더할 글"));
  assert.ok(!A.log.notify.includes("받는 사람을 더했습니다"));
});

// ── 조치·끝내기(판 4) ───────────────────────────────────────

test("조치 칸 — 받는 사람·글·연결에 묶임, 내용 1~200자, 같은 입력은 같은 요청 번호·바뀌면 새 번호, closed·conflict는 지금 글로 바꾸고 입력을 남김", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s), B = makeClient(s), C = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  await C.connect(s.staff[2].code);
  const id = await A.post("조치 칸 시험", { scope: "사감", need: true });
  await B.ho.sync();
  await C.ho.sync();
  // 모양이 틀린 번호·종류는 열지 않음
  B.t.openAct("x", "act");
  B.t.openAct(id, "done");
  assert.equal(B.S.act, null);
  B.t.openAct(id, "act");
  assert.deepEqual([B.S.act.id, B.S.act.kind, B.S.act.cid, B.S.act.sid, B.S.act.memo, B.S.act.photos, B.S.act.req], [id, "act", B.S.cid, s.staff[1].id, "", [], ""]);
  assert.ok(B.S.exp.has(id), "카드를 펼침");
  // 내용 검사 — 보내지 않음
  B.t.setActMemo("   ");
  assert.equal(await B.t.sendAct(), "조치 내용을 1~200자로 적어 주세요");
  B.t.setActMemo("가".repeat(201));
  assert.equal(await B.t.sendAct(), "조치 내용을 1~200자로 적어 주세요");
  assert.equal(B.net.calls.filter(c => c.op === "act").length, 0);
  // 응답을 잃음 — 한 번 누름 안에서 같은 번호로 알아서 다시(서버에는 한 건, BGSEND 2번)
  B.t.setActMemo("  창문 닫음  ");
  B.net.drop = 1;
  const pa = B.t.sendAct();
  await B.flush();
  assert.deepEqual([B.S.act.busy, B.S.act.memo], [true, "  창문 닫음  "], "보내는 동안 칸은 접히고 입력은 그대로");
  assert.equal(await runAct(B, pa), "");
  const rq = B.net.calls.filter(c => c.op === "act")[0].req.data.req;
  assert.match(rq, ID20);
  assert.deepEqual(B.net.calls.filter(c => c.op === "act").map(c => [c.req.data.req, c.req.data.memo, c.req.who]), [[rq, "창문 닫음", s.staff[1].id], [rq, "창문 닫음", s.staff[1].id]]);
  assert.equal(s.sheet("확인").rowsOf(8).filter(r => r[3] === "조치 완료").length, 1);
  assert.equal(B.S.act, null);
  assert.deepEqual(B.S.cache.items.find(x => x.id === id).dones.map(d => d.memo), ["창문 닫음"]);
  assert.ok(B.log.notify.includes("조치를 적었습니다"));
  // 박사감 — 서버가 바빠 실패한 뒤 내용을 고치면 새 요청 번호
  C.t.openAct(id, "act");
  C.t.setActMemo("첫 내용");
  s.lock.ok = false;
  // 바쁨만 받은 차례 — 10초 간격으로 8번 뒤 칸을 펼치고 서버 문구, 결과를 앎(적히지 않음)
  assert.equal(await runAct(C, C.t.sendAct()), "조치를 보내지 못했습니다 — 카드에서 다시 보내 주세요");
  assert.deepEqual([C.S.act.msg, C.S.act.unsure, C.net.calls.filter(c => c.op === "act").length], ["서버가 바쁩니다 — 잠시 뒤 다시 보냅니다", false, 8]);
  s.lock.ok = true;
  const r1 = C.S.act.req;
  C.t.setActMemo("고친 내용");
  // 그사이 작성자가 끝냄 — closed, 받아 둔 글이 지금 글로 바뀌고 입력은 남음
  await A.ho.sync();
  A.t.openAct(id, "close");
  A.t.setActMemo("마무리");
  assert.equal(await A.t.sendAct(), "");
  assert.ok(A.log.notify.includes("글을 끝냈습니다"));
  assert.equal(await C.t.sendAct(), "작성자가 끝낸 글입니다");
  assert.notEqual(C.S.act.req, r1, "입력이 바뀌면 새 요청 번호");
  assert.deepEqual([C.S.act.memo, C.S.act.msg], ["고친 내용", "작성자가 끝낸 글입니다"]);
  assert.equal(C.S.cache.items.find(x => x.id === id).close.memo, "마무리", "응답의 지금 글로 바꿈");
  // 닫기 — 적던 내용이 있으면 묻고, 아니요면 그대로
  C.answers.push(false);
  C.t.closeAct();
  assert.ok(C.S.act);
  C.answers.push(true);
  C.t.closeAct();
  assert.equal(C.S.act, null);
  // 작성자의 다른 끝내기 — conflict, 입력을 남김
  A.t.openAct(id, "close");
  A.t.setActMemo("다른 마무리");
  assert.equal(await A.t.sendAct(), "이미 끝낸 글입니다");
  assert.equal(A.S.act.memo, "다른 마무리");
  assert.equal(s.sheet("확인").rowsOf(8).filter(r => r[3] === "끝냄").length, 1);
  // 다른 글을 열면 적던 내용을 버릴지 물음
  const id2 = await A.post("두 번째 글", { scope: "사감", need: true });
  A.answers.push(false);
  A.t.openAct(id2, "close");
  assert.equal(A.S.act.id, id);
  A.answers.push(true);
  A.t.openAct(id2, "close");
  assert.deepEqual([A.S.act.id, A.S.act.memo], [id2, ""]);
});

test("조치 사진 — 줄인 JPEG만·3장까지·같은 사진은 한 번·빼면 임시 주소 지움, 사진과 함께 보냄, 작성자가 받아 보기·다음·닫기, 끄면 모두 지움", async () => {
  const s = boot(["김사감", "이사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("사진 조치 시험", { scope: "사감", need: true });
  await B.ho.sync();
  const jpg = (n, f) => { const b = new Uint8Array(n).fill(f); b[0] = 255; b[1] = 216; b[2] = 255; return b; };
  const pic = b => ({ name: "p.jpg", shrink: () => Promise.resolve(b) });
  // 끝내기 칸에는 사진을 붙이지 않음
  A.t.openAct(id, "close");
  assert.equal(await A.t.addPhotos([pic(jpg(10, 1))]), "");
  assert.deepEqual(A.S.act.photos, []);
  A.t.closeAct();
  B.t.openAct(id, "act");
  // 줄이지 못함(null)·JPEG 아님·1.5MB 넘음·줄이다 오류는 빼고 알림
  const png = new Uint8Array([137, 80, 78, 71, 1, 2]);
  assert.equal(await B.t.addPhotos([pic(null), pic(png), pic(jpg(LIM.photo + 1, 2)), { shrink: () => Promise.reject(new Error("x")) }]), "줄이지 못한 사진이 있습니다 — 다른 사진을 골라 주세요");
  assert.deepEqual(B.S.act.photos, []);
  const p1 = jpg(30, 1), p2 = jpg(31, 2), p3 = jpg(32, 3), p4 = jpg(33, 4);
  assert.equal(await B.t.addPhotos([pic(p1), pic(p1), pic(p2)]), "");
  assert.deepEqual(B.S.act.photos.map(p => p.size), [30, 31], "같은 사진은 한 번");
  assert.equal(await B.t.addPhotos([pic(p3), pic(p4)]), "사진은 3장까지입니다");
  assert.deepEqual(B.S.act.photos.map(p => p.size), [30, 31, 32]);
  // 빼기 — 임시 주소를 지움
  const u2 = B.S.act.photos[1].url;
  B.t.dropPhoto(1);
  assert.deepEqual([B.S.act.photos.map(p => p.size), B.log.dropped.includes(u2)], [[30, 32], true]);
  // 사진 바이트는 저장소 어디에도 남기지 않음
  assert.ok(![...B.store.m.values()].some(v => v.includes(Buffer.from(p1).toString("base64"))));
  B.t.setActMemo("사진 두 장");
  assert.equal(await B.t.sendAct(), "");
  const c = B.net.calls.find(x => x.op === "act");
  assert.deepEqual(c.req.data.photos, [{ size: 30, sha: sha(p1) }, { size: 32, sha: sha(p3) }]);
  // 본문 = 머리 한 줄 + 줄바꿈 + 사진 바이트를 장마다 그대로 이어 붙임(base64 없음 — DORM-SHARE-CF)
  assert.ok(c.o.body instanceof Uint8Array);
  assert.equal(Buffer.from(c.rest).equals(Buffer.concat([Buffer.from(p1), Buffer.from(p3)])), true);
  assert.equal(B.S.act, null);
  assert.ok(B.log.urls.length === 3 && B.log.urls.every(u => B.log.dropped.includes(u)), "보낸 뒤 임시 주소를 모두 지움");
  const ph = B.S.cache.items.find(x => x.id === id).dones[0].ph;
  assert.deepEqual(ph.map(f => Buffer.from(s.drive.files.get(f).bytes)), [Buffer.from(p1), Buffer.from(p3)]);
  // 작성자가 받아 봄 — 한 장씩, 다음으로 가면 앞의 주소를 지움, 닫기
  await A.ho.sync();
  assert.equal(await A.t.viewPhoto(id, s.staff[1].id, 0), "");
  const g = A.net.calls.at(-1);
  assert.deepEqual([g.op, g.req.data], ["photo_get", { id, fid: ph[0] }]);
  const v1 = A.S.view.url;
  assert.match(v1, /^blob:photo-\d+-30$/);
  assert.equal(await A.t.loadPhoto(id, s.staff[1].id, ph, 1), "");
  assert.match(A.S.view.url, /-32$/);
  assert.ok(A.log.dropped.includes(v1));
  const v2 = A.S.view.url;
  A.t.closeView();
  assert.deepEqual([A.S.view, A.log.dropped.includes(v2)], [null, true]);
  // 받은 사진이 이상하면(JPEG 아님·크기 다름·지문 다름) 보여 주지 않음
  for (const [meta, bytes] of [[{ size: 4, sha256: sha(Buffer.from([1, 2, 3, 4])) }, Buffer.from([1, 2, 3, 4])], [{ size: 31, sha256: sha(p1) }, Buffer.from(p1)],
    [{ size: 30, sha256: sha(p3) }, Buffer.from(p1)]]) {
    A.net.raw = req => (req.op === "photo_get" ? { status: 200, bin: bytes, meta: { proto: 5, ok: true, me: A.S.me, ...meta } } : null);
    assert.equal(await A.t.viewPhoto(id, s.staff[1].id, 0), "받은 사진이 이상합니다 — 다시 누르세요");
    assert.equal(A.S.view.url, "");
  }
  // 메타·바이트·지문이 서로 맞아도 한 장 한도(1.5MB)를 넘으면 보여 주지 않음
  const huge = Buffer.alloc(LIM.photo + 1, 7);
  huge[0] = 255; huge[1] = 216; huge[2] = 255;
  A.net.raw = req => (req.op === "photo_get" ? { status: 200, bin: huge, meta: { proto: 5, ok: true, me: A.S.me, size: huge.length, sha256: sha(huge) } } : null);
  assert.notEqual(await A.t.viewPhoto(id, s.staff[1].id, 0), "");
  assert.equal(A.S.view.url, "");
  A.net.raw = null;
  // 서버가 거절 — 서버 문구 그대로
  assert.equal(await A.t.loadPhoto(id, s.staff[1].id, ["drv99999999XyZ"], 0), "사진이 없습니다");
  // 끄면 조치 칸·사진 보기 모두 지움
  assert.equal(await A.t.viewPhoto(id, s.staff[1].id, 0), "");
  const v3 = A.S.view.url;
  A.t.openAct(id, "close");
  A.t.setEnabled(false);
  assert.deepEqual([A.S.act, A.S.view, A.log.dropped.includes(v3)], [null, null, true]);
});

test("판 4 전에 보낼 목록에 남은 조치 완료 — 보내지 않고 못 보낸 글로(내용 그대로), 조치 칸을 열면 채우고, 조치가 올라가면 지움", async () => {
  const s = boot(["김사감", "이사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("옛 조치 완료", { scope: "사감", need: true });
  await B.ho.sync();
  // 판 3 앱이 남긴 항목(같은 연결·같은 사감)
  const old = ox("ack", id, { kind: "done", cf: B.S.cid, me: s.staff[1].id, sv: SV1 });
  old.data.memo = "  옛 판에서 적은 내용  ";
  B.store.m.set(K.outbox, JSON.stringify([old]));
  await B.ho.sync();
  assert.equal(B.net.calls.filter(c => c.op === "ack" || c.op === "act").length, 0, "보내지 않음");
  assert.equal(B.t.peekOutbox().length, 0);
  assert.deepEqual(B.t.readFailed2().map(e => [e.op, e.kind, e.id, e.memo, e.msg]), [["ack", "done", id, "옛 판에서 적은 내용", "조치 방식이 바뀌었습니다 — 카드에서 다시 보내 주세요"]]);
  assert.ok(B.log.notify.includes(REJECTED));
  // 조치 칸을 열면 그 내용을 채움
  B.t.openAct(id, "act");
  assert.deepEqual([B.S.act.memo, B.S.act.msg], ["옛 판에서 적은 내용", "보내지 못했던 내용을 채웠습니다 — 확인하고 보내 주세요"]);
  assert.equal(await B.t.sendAct(), "");
  await B.flush();
  assert.deepEqual(B.t.readFailed2(), []);
  assert.equal(s.sheet("확인").rowsOf(8).find(r => r[3] === "조치 완료")[5], "옛 판에서 적은 내용");
});

test("목록을 받는 사이 조치가 성공하면 그 목록은 버리고 다시 받음 — 받아 둔 목록에서 조치가 사라지지 않음", async () => {
  const s = boot(["김사감", "이사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("경합 시험", { scope: "사감", need: true });
  await B.ho.sync();
  B.t.openAct(id, "act");
  B.t.setActMemo("경합 조치");
  // 조치 전에 만든 목록 응답을 붙잡아 둠
  const gate = deferred();
  B.net.raw = req => (req.op === "list" ? v5call(s, req, null) : null);
  B.net.gate = gate;
  const lists = () => B.net.calls.filter(c => c.op === "list").length;
  const n0 = lists();
  const p = B.ho.sync();
  await B.flush();
  B.net.raw = null;
  B.net.gate = null;
  assert.equal(await B.t.sendAct(), "");
  assert.equal(B.S.cache.items.find(x => x.id === id).dones.length, 1);
  gate.resolve();
  await p;
  await B.flush();
  assert.equal(lists(), n0 + 2, "앞의 목록은 버리고 한 번 더 받음");
  assert.deepEqual(B.S.cache.items.find(x => x.id === id).dones.map(d => d.memo), ["경합 조치"]);
  assert.deepEqual(B.store.json(K.cache).items.find(x => x.id === id).dones.map(d => d.memo), ["경합 조치"]);
});

test("켤 때 옛 받아 둔 목록(v1·v2)을 지움 — 판 4 목록(v3)만 씀", async () => {
  const s = boot();
  const st = memStore({ [K.cache1]: "{}", [K.cache2]: "{}" });
  const A = makeClient(s, { store: st });
  await A.connect(s.staff[0].code);
  assert.deepEqual([st.m.has(K.cache1), st.m.has(K.cache2), st.m.has(K.cache)], [false, false, true]);
  assert.equal(K.cache, "handover_cache_v3");
});

// ── 결함 되살리기에서 놓친 겹친 방어선(12-10) ─────────────────
const jpgU = (n, f = 3) => { const b = new Uint8Array(n).fill(f); b[0] = 255; b[1] = 216; b[2] = 255; return b; };
const picOf = b => ({ shrink: () => Promise.resolve(b) });

test("조치 칸은 연 연결·사람에 묶임 — 다르면 보내지 않음, who 응답·코드 주인 바뀜이면 지움(사진 임시 주소도), 인증 실패는 숨겼다가 같은 사람이면 그대로(설계 1)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("묶임 시험", { scope: "사감", need: true });
  await B.ho.sync();
  const open = async () => {
    B.t.openAct(id, "act");
    B.t.setActMemo("묶임");
    assert.equal(await B.t.addPhotos([picOf(jpgU(20))]), "");
    return B.S.act;
  };
  const acts = () => B.net.calls.filter(c => c.op === "act").length;
  // 다른 연결·다른 사람의 칸 — 보내지 않음
  for (const k of ["cid", "sid"]) {
    const a = await open();
    const was = a[k];
    a[k] = "X" + was;
    assert.equal(await B.t.sendAct(), "", k);
    assert.equal(acts(), 0, k);
    a[k] = was;
    B.answers.push(true);
    B.t.closeAct();
    assert.equal(B.S.act, null, k);
  }
  // who — 코드 주인이 바뀜: 입력을 버림
  let a = await open();
  B.net.raw = r => (r.op === "act" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "who", message: "개인 코드의 주인이 바뀌었습니다" }) } : null);
  assert.equal(await B.t.sendAct(), "개인 코드의 주인이 바뀌었습니다");
  B.net.raw = null;
  assert.deepEqual([B.S.act, B.log.dropped.includes(a.photos[0].url)], [null, true]);
  await B.flush();
  // 인증 실패 — 칸을 지우지 않음(사람이 확인되지 않아 숨김, 보내지 않음), 같은 사람으로 다시 통하면 적던 내용·사진 그대로
  a = await open();
  setSt(s, 1, "중지");
  await B.ho.sync();
  assert.deepEqual([B.S.act === a, B.t.actOk(a), B.log.dropped.includes(a.photos[0].url)], [true, false, false]);
  const n0 = acts();
  assert.equal(await B.t.sendAct(), WAIT_ME);
  assert.equal(acts(), n0, "숨긴 칸은 보내지 않음");
  setSt(s, 1, "사용");
  await B.ho.sync();
  assert.equal(B.S.me.id, s.staff[1].id);
  assert.deepEqual([B.S.act === a, B.t.actOk(a), a.memo, a.photos.length], [true, true, "묶임", 1]);
  B.answers.push(true);
  B.t.closeAct();
  assert.deepEqual([B.S.act, B.log.dropped.includes(a.photos[0].url)], [null, true]);
  // 같은 코드의 주인이 바뀜(운영자가 코드를 다른 줄로 옮김) — 칸을 지움
  a = await open();
  const x1 = s.staff[1], x2 = s.staff[2];
  s.sheet("사감").put(3, [x1.id, x1.name, "", "사용", x1.made, x1.team]);
  s.sheet("사감").put(4, [x2.id, x2.name, x1.code, "사용", x2.made, x2.team]);
  await B.ho.sync();
  assert.deepEqual([B.S.act, B.log.dropped.includes(a.photos[0].url)], [null, true]);
});

test("조치 보내기 — 한 번 시도의 기다림은 글만 15초·사진은 25초 + 실제 본문 1MB마다 15초(마감까지 남은 시간 안으로), 끝내기에는 사진을 싣지 않음, 다른 글 항목의 성공 응답은 받지 않음", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("대기 시험", { scope: "사감", need: true });
  const other = await A.post("다른 글", { scope: "사감", need: true });
  await B.ho.sync();
  const NET = "보내지 못했습니다 — 다시 누르세요(적은 내용은 그대로 있습니다)";
  const FAIL = "조치를 보내지 못했습니다 — 카드에서 다시 보내 주세요";
  // 시도마다 보낸 시각과 끊긴 시각
  let at = [];
  B.net.onFetch = c => { if (c.op !== "act") return; const x = { at: B.env.now(), end: null, c }; at.push(x); c.o.signal.addEventListener("abort", () => { x.end = B.env.now(); }, { once: true }); };
  // 사진 3장(본문 약 3MB — 바이트 그대로) — 한 번 시도 25초 + 본문 크기, 응답이 없으면 5초 뒤 다시, 마지막 시도는 4분 마감에서 끊김
  B.t.openAct(id, "act");
  B.t.setActMemo("사진 조치");
  assert.equal(await B.t.addPhotos([picOf(jpgU(1000000, 3)), picOf(jpgU(1000000, 4)), picOf(jpgU(1000000, 5))]), "");
  B.net.hang = true;
  const t0 = B.env.now();
  let p = B.t.sendAct();
  await B.tick(LIM.timeout + 1000);
  assert.deepEqual([B.S.act.busy, at.length], [true, 1], "보통 대기 시간에는 아직 첫 시도");
  assert.equal(await runAct(B, p), FAIL);
  assert.deepEqual([B.S.act.msg, B.S.act.unsure], [NET, true]);
  const per = LIM.actBase + Math.round(Buffer.byteLength(at[0].c.o.body) * LIM.actPerMB / 1048576);
  assert.ok(per > LIM.actBase + 40000, "본문 약 3MB면 40초 넘게 더 기다림");
  // 시도 시간은 정확히, 사이는 5초(가짜 시계를 1초씩 옮겨 1초 안쪽 오차), 마지막 시도는 마감(누른 때 + 4분)에 끊김
  // 시도 수 = 마감 안에 들어가는 만큼(본문 약 3MB면 4번 — 마지막 시도만 마감에 끊김)
  const tries = Math.ceil((LIM.actBudget + LIM.actNetGap) / (per + LIM.actNetGap));
  assert.equal(tries, 4);
  assert.equal(at.length, tries);
  assert.deepEqual(at.map(x => x.end - x.at).slice(0, tries - 1), Array(tries - 1).fill(per));
  assert.equal(at.at(-1).end - t0, LIM.actBudget);
  gapsOk(at, LIM.actNetGap);
  assert.equal(new Set(at.map(x => x.c.req.data.req)).size, 1, "모두 같은 요청 번호");
  // 사진을 빼면 시도마다 15초, 5초 뒤 다시 — 8번에서 멈춤
  B.t.dropPhoto(2); B.t.dropPhoto(1); B.t.dropPhoto(0);
  at = [];
  const t1 = B.env.now();
  assert.equal(await runAct(B, B.t.sendAct()), FAIL);
  assert.deepEqual(at.map(x => x.end - x.at), Array(LIM.actTries).fill(LIM.timeout));
  gapsOk(at, LIM.actNetGap);
  B.net.hang = false;
  // 다른 글 항목을 실은 성공 응답 — 받지 않고(이상한 응답) 8번 뒤 입력을 남김
  const me = { id: s.staff[1].id, name: "이사감", team: "사감" };
  const wrong = s.call({ op: "list", code: s.staff[1].code, data: {} }).items.find(x => x.id === other);
  assert.ok(P.itemOk(wrong));
  B.net.raw = r => (r.op === "act" ? { status: 200, text: JSON.stringify({ proto: 5, ok: true, me, item: wrong }) } : null);
  assert.equal(await runAct(B, B.t.sendAct()), FAIL);
  B.net.raw = null;
  assert.deepEqual([B.S.act.memo, B.S.act.msg], ["사진 조치", NET]);
  assert.equal(B.S.cache.items.find(x => x.id === other).dones.length, 0);
  // 끝내기 — 칸에 사진이 들어 있어도 싣지 않음
  await A.ho.sync();
  A.t.openAct(id, "close");
  A.S.act.photos.push({ size: 20, sha: "a".repeat(64), bytes: new Uint8Array(jpgU(20)), url: "" });
  A.t.setActMemo("마무리");
  assert.equal(await A.t.sendAct(), "");
  const c = A.net.calls.filter(x => x.op === "close").at(-1);
  assert.deepEqual([c.req.data.photos, c.rest], [undefined, null]);
});

test("옛 조치 완료 내용은 그 글의 조치 칸에만 채움, 저장된 연결로 켤 때도 옛 받아 둔 목록(v2)을 지움", async () => {
  const s = boot(["김사감", "이사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("첫 글", { scope: "사감", need: true });
  const id2 = await A.post("둘째 글", { scope: "사감", need: true });
  await B.ho.sync();
  const old = ox("ack", id, { kind: "done", cf: B.S.cid, me: s.staff[1].id, sv: SV1 });
  old.data.memo = "첫 글 조치";
  B.store.m.set(K.outbox, JSON.stringify([old]));
  await B.ho.sync();
  B.t.openAct(id2, "act");
  assert.equal(B.S.act.memo, "", "다른 글 칸은 비어 있음");
  B.t.openAct(id, "act");
  assert.equal(B.S.act.memo, "첫 글 조치");
  // 저장된 연결로 새 창을 켬 — 옛 v2 목록을 지움
  B.store.m.set(K.cache2, "{}");
  const T2 = makeClient(s, { store: B.store });
  T2.ho.start();
  await T2.flush();
  assert.equal(B.store.m.has(K.cache2), false);
});

test("카드 — 접힌 카드에 가장 최근 조치 한 줄, 조치 수는 받는 사람 것만, [사진 보기]는 그 사람의 사진", async () => {
  const s = boot(["김사감", "이사감", "박사감", "최사감"]);
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  const B = makeClient(s), C = makeClient(s);
  await B.connect(s.staff[1].code);
  await C.connect(s.staff[2].code);
  const id = await A.post("카드 시험", { scope: "사감", need: true });
  await B.ho.sync();
  await C.ho.sync();
  for (const [X, memo, n] of [[B, "이사감 조치", 20], [C, "박사감 조치", 30]]) {
    X.t.openAct(id, "act");
    X.t.setActMemo(memo);
    assert.equal(await X.t.addPhotos([picOf(jpgU(n, n))]), "");
    assert.equal(await X.t.sendAct(), "");
    s.clock.now += 60e3;
  }
  doc.getElementById("ho-btn").click();
  await A.flush();
  const { cardOf } = boardOf(doc);
  const lines = () => doc.byClass(cardOf("카드 시험"), "ho-acks").map(e => e.textContent);
  assert.equal(lines()[0], "확인 2/3 · 조치 2/3 · 대기 1");
  assert.match(lines()[1], /^조치: 박사감 .+ — 박사감 조치$/);
  // 받는 사람이 아닌 사람의 조치가 섞여 와도 조치 수에 넣지 않음
  const it = A.S.cache.items.find(x => x.id === id);
  it.dones.push({ sid: "S09", name: "밖사람", at: it.dones[0].at, memo: "x", ph: [] });
  A.t.renderInbox();
  assert.equal(lines()[0], "확인 2/3 · 조치 2/3 · 대기 1");
  it.dones.pop();
  // 박사감의 [사진 보기] — 박사감 조치의 사진 번호로 받음
  const cph = it.dones.find(d => d.sid === s.staff[2].id).ph;
  assert.equal(await A.t.viewPhoto(id, s.staff[2].id, 0), "");
  assert.deepEqual(A.net.calls.at(-1).req.data, { id, fid: cph[0] });
  assert.match(A.S.view.url, /-30$/);
});

// ── 제미나이 코드 검토 지적(12-10) ─────────────────────────
test("사진 보기 — 보드 ✕·다른 길로 닫힌 보드·카드 접기·공용 파일 탭·거르기·다른 사진을 누르면 받던 요청을 끊고 지움, 닫힌 보드엔 사진이 남지 않음", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  const B = makeClient(s);
  await B.connect(s.staff[1].code);
  const id = await A.post("사진 보기 시험", { scope: "사감", need: true });
  await B.ho.sync();
  B.t.openAct(id, "act");
  B.t.setActMemo("사진 두 장");
  assert.equal(await B.t.addPhotos([picOf(jpgU(20, 20)), picOf(jpgU(30, 30))]), "");
  assert.equal(await B.t.sendAct(), "");
  const sid = s.staff[1].id, ib = () => doc.getElementById("ho-in-body");
  const openB = async () => { doc.getElementById("ho-btn").click(); await A.flush(); };
  await openB();
  const { cardOf } = boardOf(doc);
  const main = () => doc.byClass(cardOf("사진 보기 시험"), "ho-cmain")[0];
  const photos = () => doc.byClass(ib(), "ho-photo").length;
  const xBtn = () => doc.byClass(doc.getElementById("ho-inbox"), "x")[0];
  const shown = async i => { assert.equal(await A.t.viewPhoto(id, sid, i), ""); assert.equal(photos(), 1); return A.S.view.url; };
  main().click();
  // 받는 중 ✕ — 요청을 끊고 늦은 응답도 붙지 않음
  A.net.hang = true;
  let p = A.t.viewPhoto(id, sid, 0);
  await A.flush();
  let c = A.net.calls.at(-1);
  assert.equal(c.op, "photo_get");
  xBtn().click();
  assert.deepEqual([c.o.signal.aborted, A.S.view], [true, null]);
  assert.equal(await p, "");
  A.net.hang = false;
  const urls = A.log.urls.length;
  // 받은 뒤 ✕ — 임시 주소를 지우고 닫힌 보드의 사진 칸을 비움, 다시 열어도 저절로 뜨지 않음
  await openB();
  let u = await shown(0);
  assert.equal(A.log.urls.length, urls + 1);
  xBtn().click();
  assert.deepEqual([A.S.view, A.log.dropped.includes(u), photos()], [null, true, 0]);
  await openB();
  assert.deepEqual([A.S.view, photos()], [null, 0]);
  // ✕가 아닌 길로 보드가 숨겨진 뒤 다시 열면 사진 보기를 닫음
  u = await shown(1);
  doc.getElementById("ho-inbox").classList.remove("show");
  await openB();
  assert.deepEqual([A.S.view, A.log.dropped.includes(u), photos()], [null, true, 0]);
  // 카드 접기 — 그 글의 사진 보기를 닫음
  u = await shown(0);
  main().click();
  assert.deepEqual([A.S.view, A.log.dropped.includes(u)], [null, true]);
  main().click();
  // 공용 파일 탭 — 닫음
  u = await shown(0);
  doc.getElementById("ho-tab-file").click();
  await A.flush();
  assert.deepEqual([A.S.view, A.log.dropped.includes(u)], [null, true]);
  doc.getElementById("ho-f-all").click();
  // 거르기 바꾸기 — 닫음
  u = await shown(0);
  doc.getElementById("ho-f-open").click();
  assert.deepEqual([A.S.view, A.log.dropped.includes(u)], [null, true]);
  doc.getElementById("ho-f-all").click();
  // 받는 중 다른 사진 — 앞 요청을 끊음, [사진 닫기]도 받던 요청을 끊음
  A.net.hang = true;
  p = A.t.viewPhoto(id, sid, 0);
  await A.flush();
  c = A.net.calls.at(-1);
  const p2 = A.t.loadPhoto(id, sid, A.S.view.list, 1);
  assert.equal(c.o.signal.aborted, true);
  assert.equal(await p, "");
  const c2 = A.net.calls.at(-1);
  assert.deepEqual([c2.op, c2.req.data.fid === c.req.data.fid], ["photo_get", false]);
  doc.buttons(ib(), "사진 닫기")[0].click();
  assert.deepEqual([c2.o.signal.aborted, A.S.view], [true, null]);
  assert.equal(await p2, "");
  A.net.hang = false;
});

test("조치 칸 — 보내다 끝난 글은 '미조치' 거르기·14일 기준에서 빠져도 적던 내용과 함께 남고, 글이 지워지면 적던 내용만 따로 보여 [닫기]로 정리", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const doc = toolbarDoc();
  const B = makeClient(s, { doc });
  await B.connect(s.staff[1].code);
  const ib = () => doc.getElementById("ho-in-body");
  const memo = () => { const m = doc.getElementById("ho-act-memo"); return m ? m.value : null; };
  // ① '미조치' 거르기 — 작성자가 먼저 끝냄
  const id1 = await A.post("미조치 거르기 글", { scope: "사감", need: true });
  await B.ho.sync();
  doc.getElementById("ho-btn").click();
  await B.flush();
  doc.getElementById("ho-f-open").click();
  B.t.openAct(id1, "act");
  B.t.setActMemo("거르기 조치");
  await A.ho.sync();
  A.t.openAct(id1, "close");
  A.t.setActMemo("먼저 끝냄");
  assert.equal(await A.t.sendAct(), "");
  assert.equal(await B.t.sendAct(), "작성자가 끝낸 글입니다");
  const { cardOf } = boardOf(doc);
  assert.ok(cardOf("미조치 거르기 글"), "끝난 글이지만 조치 칸이 열려 있어 '미조치'에도 보임");
  assert.equal(memo(), "거르기 조치");
  assert.ok(doc.byClass(ib(), "ho-cmsg").some(e => e.textContent === "작성자가 끝낸 글입니다"));
  B.answers.push(false);
  B.t.closeAct();
  assert.equal(memo(), "거르기 조치", "버리지 않음을 고르면 그대로");
  B.answers.push(true);
  B.t.closeAct();
  assert.equal(B.S.act, null);
  assert.equal(cardOf("미조치 거르기 글"), undefined, "닫으면 '미조치'에서 빠짐");
  doc.getElementById("ho-f-all").click();
  // ② 14일이 지난 미조치 글 — 끝나면 목록 기준(14일)에서 빠지지만 조치 칸이 열린 동안은 남음
  s.clock.now -= 20 * 864e5;
  const id2 = await A.post("오래된 글", { scope: "사감", need: true });
  s.clock.now += 20 * 864e5;
  await B.ho.sync();
  B.t.openAct(id2, "act");
  B.t.setActMemo("오래된 조치");
  await A.ho.sync();
  A.t.openAct(id2, "close");
  A.t.setActMemo("마무리");
  assert.equal(await A.t.sendAct(), "");
  assert.equal(await B.t.sendAct(), "작성자가 끝낸 글입니다");
  assert.ok(B.S.cache.items.some(x => x.id === id2));
  assert.ok(cardOf("오래된 글"));
  assert.equal(memo(), "오래된 조치");
  B.answers.push(true);
  B.t.closeAct();
  assert.equal(cardOf("오래된 글"), undefined, "닫으면 14일 기준대로 빠짐");
  // ③ 적는 사이 작성자가 글을 지움 — 적던 내용만 따로
  const id3 = await A.post("지울 글", { scope: "사감", need: true });
  await B.ho.sync();
  B.t.openAct(id3, "act");
  B.t.setActMemo("지워질 조치");
  await A.ho.sync();
  assert.equal(await A.t.withdraw(id3), "");
  await A.ho.sync();
  await B.ho.sync();
  assert.ok(!B.S.cache.items.some(x => x.id === id3));
  const box = () => doc.byClass(ib(), "ho-box").find(e => e.textContent.startsWith("적던 조치 내용"));
  assert.ok(box(), "적던 내용 상자");
  assert.ok(box().textContent.includes("지워질 조치"));
  B.answers.push(false);
  doc.buttons(box(), "닫기")[0].click();
  assert.equal(B.log.confirm.at(-1), "적던 내용을 버리고 닫을까요?");
  assert.ok(box(), "버리지 않음을 고르면 그대로");
  B.answers.push(true);
  doc.buttons(box(), "닫기")[0].click();
  assert.deepEqual([B.S.act, box()], [null, undefined]);
});

test("조치 칸 [보내기] — 내용이 앞뒤 빈칸을 뺀 1~200자이고 보낼 수 있는 글일 때만 눌림(사진은 선택)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const doc = toolbarDoc();
  const B = makeClient(s, { doc });
  await B.connect(s.staff[1].code);
  const id = await A.post("단추 시험", { scope: "사감", need: true });
  await B.ho.sync();
  doc.getElementById("ho-btn").click();
  await B.flush();
  B.t.openAct(id, "act");
  const send = () => doc.getElementById("ho-act-send");
  const type = v => { const m = doc.getElementById("ho-act-memo"); m.value = v; m.fire("input"); };
  assert.equal(send().disabled, true, "빈 칸");
  type("   ");
  assert.equal(send().disabled, true, "빈칸만");
  type(" 현장 확인 ");
  assert.equal(send().disabled, false, "사진 없이 내용만");
  assert.equal(doc.byClass(doc.getElementById("ho-in-body"), "ho-pick")[0].textContent, "사진 붙이기 (선택 · 0/3)");
  type("");
  assert.equal(send().disabled, true);
  type("현장 확인");
  // 그사이 작성자가 끝내면(목록을 받아 다시 그림) 막힘
  await A.ho.sync();
  A.t.openAct(id, "close");
  A.t.setActMemo("끝");
  assert.equal(await A.t.sendAct(), "");
  await B.ho.sync();
  assert.equal(send().disabled, true, "끝난 글");
  type("현장 확인 다시");
  assert.equal(send().disabled, true, "끝난 글은 적어도 막힘");
});

test("사진을 빼면 요청 번호를 새로 — 같은 사진을 다시 골라도 거절된 옛 번호를 다시 쓰지 않음", async () => {
  const s = boot(["김사감", "이사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("다시 고르기", { scope: "사감", need: true });
  await B.ho.sync();
  B.t.openAct(id, "act");
  B.t.setActMemo("사진 조치");
  assert.equal(await B.t.addPhotos([picOf(jpgU(20))]), "");
  const RE = "앞서 올린 사진을 운영자가 지웠거나 옮겼거나 바꿨습니다 — 사진을 다시 골라 주세요";
  B.net.raw = r => (r.op === "act" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "bad", message: RE }) } : null);
  assert.equal(await B.t.sendAct(), RE);
  assert.equal(await B.t.sendAct(), RE);
  const acts = () => B.net.calls.filter(c => c.op === "act").map(c => c.req.data.req);
  assert.equal(new Set(acts()).size, 1, "같은 입력이면 같은 번호");
  B.t.dropPhoto(0);
  assert.equal(await B.t.addPhotos([picOf(jpgU(20))]), "");
  B.net.raw = null;
  assert.equal(await B.t.sendAct(), "");
  assert.equal(new Set(acts()).size, 2, "뺀 뒤 같은 사진을 다시 골라도 새 번호");
});

test("접힌 카드 — 받는 사람 모두 조치해 끝난 글도 가장 최근 조치 한 줄", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const doc = toolbarDoc();
  const A = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  const B = makeClient(s), C = makeClient(s);
  await B.connect(s.staff[1].code);
  await C.connect(s.staff[2].code);
  const id = await A.post("모두 조치 글", { scope: "사감", need: true });
  for (const [X, m] of [[B, "이사감 조치"], [C, "박사감 조치"]]) {
    await X.ho.sync();
    X.t.openAct(id, "act");
    X.t.setActMemo(m);
    assert.equal(await X.t.sendAct(), "");
    s.clock.now += 60e3;
  }
  doc.getElementById("ho-btn").click();
  await A.flush();
  const { cardOf } = boardOf(doc);
  const lines = doc.byClass(cardOf("모두 조치 글"), "ho-acks").map(e => e.textContent);
  assert.equal(lines[0], "확인 2/2 · 조치 2/2");
  assert.match(lines[1], /^조치: 박사감 .+ — 박사감 조치$/);
});

test("받는 사람 더하기가 '지워진 글'을 받으면 쓰기 세대를 올려 앞서 받던 목록을 버림(지운 글이 되살아나지 않음)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const id = await A.post("더하다 지워질 글", { scope: "직접", pick: [s.staff[1].id] });
  await A.ho.sync();
  // 지우기 전에 만든 목록 응답을 붙잡아 둠
  const gate = deferred();
  A.net.raw = req => (req.op === "list" ? v5call(s, req, null) : null);
  A.net.gate = gate;
  const lists = () => A.net.calls.filter(c => c.op === "list").length;
  const n0 = lists();
  const p = A.ho.sync();
  await A.flush();
  A.net.raw = null;
  A.net.gate = null;
  const T2 = makeClient(s);
  await T2.connect(s.staff[0].code);
  assert.equal(await T2.t.withdraw(id), "");
  await T2.ho.sync();
  A.t.openAdd(id);
  A.t.toggleAdd(s.staff[2].id);
  assert.equal(await A.t.addTo(), "지워진 글이라 받는 사람을 더하지 않았습니다");
  gate.resolve();
  await p;
  await A.flush();
  assert.equal(lists(), n0 + 2, "앞의 목록은 버리고 한 번 더 받음");
  assert.equal(A.S.cache.items.some(x => x.id === id), false);
});

test("조치 결과를 모를 때(응답 유실) — 목록에 내 기록이 보여도 같은 입력이면 같은 번호로 다시 보냄, 글이 그사이 지워졌으면 적은 것으로 정리, 목록에 없는 글은 적던 내용·사진·[다시 보내기](감사실장 final)", async () => {
  const s = boot(["김사감", "이사감"]);
  const doc = toolbarDoc();
  const A = makeClient(s), B = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const me = s.staff[1].id;
  // (1) 서버는 적고 응답만 잃음 — 목록에 내 조치가 보여도 같은 입력이면 다시 보낼 수 있음(같은 요청 번호, 서버는 그대로 돌려줌)
  const id1 = await A.post("유실 시험 1", { scope: "사감", need: true });
  await B.ho.sync();
  B.t.openAct(id1, "act");
  B.t.setActMemo("처리함");
  // 한 차례(8번) 내내 응답을 잃음 — 서버는 처음에 적고 뒤의 같은 번호는 그대로 돌려줌, 칸은 결과 모름으로 펼침
  B.net.drop = LIM.actTries;
  assert.equal(await runAct(B, B.t.sendAct()), "조치를 보내지 못했습니다 — 카드에서 다시 보내 주세요");
  assert.equal(B.S.act.msg, "보내지 못했습니다 — 다시 누르세요(적은 내용은 그대로 있습니다)");
  const rq = B.net.calls.at(-1).req.data.req;
  assert.equal(B.S.act.unsure, true);
  await B.ho.sync();
  const it = B.t.view().find(i => i.id === id1);
  assert.ok(it.dones.some(d => d.sid === me), "목록에 내 조치가 보임");
  assert.equal(B.t.actSendable(it, B.S.act), true, "결과를 모르면 같은 입력으로 다시");
  B.t.setActMemo("처리함 고침");
  assert.equal(B.t.actSendable(it, B.S.act), false, "내용을 바꾸면 새 요청이라 막음");
  B.t.setActMemo("처리함");
  assert.equal(await runAct(B, B.t.sendAct()), "");
  assert.equal(B.net.calls.at(-1).req.data.req, rq);
  assert.equal(B.S.act, null);
  assert.equal(ackRows(s).filter(r => r[0] === id1 && r[3] === "조치 완료").length, 1);
  // 바쁨(서버가 적기 전에 거절)은 결과를 아는 실패 — 다시 보내기 허용 표시를 하지 않음
  const id2 = await A.post("유실 시험 2", { scope: "사감", need: true });
  await B.ho.sync();
  B.t.openAct(id2, "act");
  B.t.setActMemo("처리 후 지워짐");
  assert.equal(await B.t.addPhotos([picOf(jpgU(20))]), "");
  B.net.raw = r => (r.op === "act" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "busy", message: "바쁨" }) } : null);
  await runAct(B, B.t.sendAct());
  assert.deepEqual([B.S.act.unsure, B.S.act.msg], [false, "바쁨"]);
  B.net.raw = null;
  // (2) 응답을 잃은 사이 작성자가 글을 지움 — 목록에 없는 글: 적던 내용·사진을 남기고 중립 문구·[다시 보내기], 다시 보내면 서버가 "적은 뒤 지워짐"(saved)으로 답해 정리
  B.net.drop = LIM.actTries;
  await runAct(B, B.t.sendAct());
  const rq2 = B.net.calls.at(-1).req.data.req;
  assert.equal(await A.t.withdraw(id2), "");
  await A.ho.sync();
  await B.ho.sync();
  assert.equal(B.t.view().some(i => i.id === id2), false);
  doc.getElementById("ho-btn").click();
  await B.flush();
  B.t.renderInbox();
  const txt = doc.text("ho-in-body");
  assert.match(txt, /적던 조치 내용 — 이 글이 지금 목록에 없습니다/);
  assert.match(txt, /처리 후 지워짐/);
  assert.doesNotMatch(txt, /글이 지워져 보낼 수 없습니다/);
  assert.equal(doc.buttons(doc.body, "다시 보내기").length, 1);
  assert.equal([...doc.body.walk()].filter(n => n.tagName === "img" && n.getAttribute("alt") === "붙인 사진 1").length, 1, "사진도 보임");
  doc.buttons(doc.body, "다시 보내기")[0].click();
  await B.flush();
  assert.equal(B.net.calls.filter(c => c.op === "act").at(-1).req.data.req, rq2);
  assert.equal(B.S.act, null);
  assert.ok(B.log.notify.includes("적은 뒤 글이 지워졌습니다"));
  assert.equal(ackRows(s).filter(r => r[0] === id2 && r[3] === "조치 완료").length, 1);
});

test("못 보낸 옛 조치 — [내용 보기]로 원문 전체, [조치 칸에 채우기]로 그 항목을 채우고, 조치가 올라가면 그 한 줄만 지움(같은 글의 다른 원문은 남김, 감사실장 final)", async () => {
  const s = boot(["김사감", "이사감"]);
  const doc = toolbarDoc();
  const A = makeClient(s), B = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("옛 조치 둘", { scope: "사감", need: true });
  await B.ho.sync();
  const long = "가".repeat(45) + " 끝부분";
  const o1 = ox("ack", id, { kind: "done", cf: B.S.cid, me: s.staff[1].id, sv: SV1 });
  o1.data.memo = long;
  // 같은 글의 둘째 원문은 옛 판(v1) 큐에서(v3 큐는 글마다 조치 완료 번호가 하나)
  const o2 = ox("ack", id, { me: s.staff[1].id, kind: "done" });
  o2.data.memo = "둘째 원문";
  B.store.m.set(K.outbox, JSON.stringify([o1]));
  await B.ho.sync();
  B.store.m.set(K.outbox1, JSON.stringify([o2]));
  B.fire(K.outbox1);
  await B.flush();
  const f = B.t.readFailed2();
  assert.deepEqual(f.map(e => e.memo), [long, "둘째 원문"]);
  doc.getElementById("ho-btn").click();
  await B.flush();
  B.t.renderInbox();
  assert.equal(doc.text("ho-in-body").includes(long), false, "접힌 줄은 40자");
  // 화면은 최근 것이 위 — [1]이 첫 원문
  const folds = doc.buttons(doc.body, "접기").length;
  doc.buttons(doc.body, "내용 보기")[1].click();
  assert.ok(doc.text("ho-in-body").includes(long), "펼치면 원문 전체");
  assert.equal(doc.buttons(doc.body, "접기").length, folds + 1);
  assert.equal(doc.buttons(doc.body, "조치 칸에 채우기").length, 2);
  doc.buttons(doc.body, "조치 칸에 채우기")[1].click();
  assert.deepEqual([B.S.act.memo, B.S.act.from], [long, { at: f[0].at, oid: f[0].oid }]);
  assert.equal(await B.t.sendAct(), "");
  await B.flush();
  assert.deepEqual(B.t.readFailed2().map(e => e.memo), ["둘째 원문"], "채운 항목만 지움");
  // 조치가 올라간 뒤에는 [조치 칸에 채우기]가 없음(남은 원문은 [버리기])
  B.t.renderInbox();
  assert.equal(doc.buttons(doc.body, "조치 칸에 채우기").length, 0);
  // 칸을 연 뒤에 옮겨진 원문(채우지 않음)은 조치가 올라가도 지우지 않음
  const id2 = await A.post("옛 조치 하나", { scope: "사감", need: true });
  await B.ho.sync();
  B.t.openAct(id2, "act");
  assert.deepEqual([B.S.act.memo, B.S.act.from], ["", null]);
  const o3 = ox("ack", id2, { kind: "done", cf: B.S.cid, me: s.staff[1].id, sv: SV1 });
  o3.data.memo = "셋째 원문";
  B.store.m.set(K.outbox, JSON.stringify([o3]));
  await B.ho.sync();
  B.t.setActMemo("새로 쓴 조치");
  assert.equal(await B.t.sendAct(), "");
  await B.flush();
  assert.deepEqual(B.t.readFailed2().map(e => e.memo), ["둘째 원문", "셋째 원문"]);
  // 채운 원문을 고쳐 보내면 그 원문은 지움(글의 [다시 쓰기]처럼 — 고친 조치가 서버에 닿은 뒤)
  const id3 = await A.post("옛 조치 고침", { scope: "사감", need: true });
  await B.ho.sync();
  const o4 = ox("ack", id3, { kind: "done", cf: B.S.cid, me: s.staff[1].id, sv: SV1 });
  o4.data.memo = "넷째 원문";
  B.store.m.set(K.outbox, JSON.stringify([o4]));
  await B.ho.sync();
  B.t.openAct(id3, "act");
  assert.equal(B.S.act.memo, "넷째 원문");
  B.t.setActMemo("넷째 원문 고침");
  B.net.down = true;
  assert.equal(await runAct(B, B.t.sendAct()), "조치를 보내지 못했습니다 — 카드에서 다시 보내 주세요");
  B.net.down = false;
  assert.ok(B.t.readFailed2().some(e => e.memo === "넷째 원문"), "닿기 전에는 남김");
  assert.equal(await B.t.sendAct(), "");
  await B.flush();
  assert.deepEqual(B.t.readFailed2().map(e => e.memo), ["둘째 원문", "셋째 원문"]);
});

test("옛 판(v1) 조치 내용 — 사감 ID가 적힌 것은 그 사람으로 확인될 때만 보이고 채움, 쓴 사람을 모르는 것은 아무에게도(지금 연결에 묶지 않음, 감사실장 final)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const id = await A.post("v1 조치", { scope: "사감", need: true });
  const v1a = ox("ack", id, { me: s.staff[1].id, kind: "done" });
  v1a.data.memo = "이사감 옛 조치";
  const v1b = ox("ack", id, { me: null, kind: "done" });
  v1b.oid = "a:x:" + id;
  v1b.data.memo = "주인 모름 옛 조치";
  const doc = toolbarDoc();
  const st = memStore({ [K.outbox1]: JSON.stringify([v1a, v1b]) });
  const B = makeClient(s, { store: st, doc });
  // 같은 태블릿에 박사감이 먼저 연결 — 옮기기는 박사감 연결에서 일어나도 내용은 박사감에게 보이지 않음
  await B.connect(s.staff[2].code);
  await B.flush();
  const f = B.t.readFailed2();
  assert.deepEqual(f.map(e => [e.sid, e.own, e.memo]), [[s.staff[1].id, "sid", "이사감 옛 조치"], ["", "none", "주인 모름 옛 조치"]]);
  assert.ok(f.every(P.validFail));
  assert.equal(P.validFail({ ...f[0], own: "other" }), false);
  doc.getElementById("ho-btn").click();
  await B.flush();
  B.t.renderInbox();
  let txt = doc.text("ho-in-body");
  assert.doesNotMatch(txt, /이사감 옛 조치|주인 모름 옛 조치/);
  assert.match(txt, /다른 개인 코드로 보내지 못한 것/);
  assert.match(txt, /예전 판 기록\(쓴 사람을 알 수 없어 내용은 숨김 — 버려 주세요\)/);
  B.t.openAct(id, "act");
  assert.equal(B.S.act.memo, "", "박사감 칸에 남의 내용을 채우지 않음");
  B.answers.push(true);
  B.t.closeAct();
  // 이사감 코드로 바꿈 — 이사감 것만 보이고 채움, 주인 모름은 계속 숨김
  await B.connect(s.staff[1].code);
  await B.ho.sync();
  doc.getElementById("ho-btn").click();
  await B.flush();
  B.t.renderInbox();
  txt = doc.text("ho-in-body");
  assert.match(txt, /이사감 옛 조치/);
  assert.doesNotMatch(txt, /주인 모름 옛 조치/);
  B.t.openAct(id, "act");
  assert.equal(B.S.act.memo, "이사감 옛 조치");
});

test("코드 주인이 바뀌었다는 응답(who) — 사진 보기를 닫고, 목록으로 주인을 다시 확인할 때까지 조치·사진 보기를 열지 않음(감사실장 final)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("사진 글", { scope: "사감", need: true });
  const id2 = await A.post("다음 글", { scope: "사감", need: true });
  await B.ho.sync();
  B.t.openAct(id, "act");
  B.t.setActMemo("사진 조치");
  assert.equal(await B.t.addPhotos([picOf(jpgU(20))]), "");
  assert.equal(await B.t.sendAct(), "");
  assert.equal(await B.t.viewPhoto(id, s.staff[1].id, 0), "");
  const vu = B.S.view.url;
  B.t.openAct(id2, "act");
  B.t.setActMemo("주인 바뀜");
  // who 뒤 목록 요청을 붙잡아 둠(확인 전 상태를 봄)
  let rel;
  const gate = { promise: new Promise(r => (rel = r)) };
  B.net.onFetch = c => { if (c.op === "list") B.net.gate = gate; };
  B.net.raw = r => (r.op === "act" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "who", message: "개인 코드의 주인이 바뀌었습니다" }) } : null);
  assert.equal(await B.t.sendAct(), "개인 코드의 주인이 바뀌었습니다");
  B.net.raw = null;
  assert.deepEqual([B.S.act, B.S.view, B.log.dropped.includes(vu), B.S.whoHold === B.S.cid], [null, null, true, true]);
  B.t.openAct(id2, "act");
  assert.equal(B.S.act, null, "주인 확인 전에는 조치 칸을 열지 않음");
  const n0 = B.net.calls.length;
  assert.equal(await B.t.viewPhoto(id, s.staff[1].id, 0), "");
  assert.deepEqual([B.S.view, B.net.calls.length], [null, n0], "사진도 받지 않음");
  // 목록으로 같은 사람이 확인되면 풂
  B.net.onFetch = null;
  B.net.gate = null;
  rel();
  await B.flush();
  await B.ho.sync();
  assert.equal(B.S.whoHold, "");
  B.t.openAct(id2, "act");
  assert.equal(B.S.act.id, id2);
});

test("바로 쓴 결과 반영 — 더 오래된 변경 순서(rev)의 응답은 버림, 이번에 지운 글은 되살리지 않음(목록이 다시 주면 풂), 없던 글은 넣고 미조치 한도를 넘으면 표시(감사실장 final)", async () => {
  const s = boot(["김사감", "이사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("순서 시험", { scope: "사감", need: true });
  await B.ho.sync();
  const base = B.S.cache.items.find(i => i.id === id);
  assert.equal(base.rev, 0);
  const body = () => B.S.cache.items.find(i => i.id === id)?.body;
  B.t.putItem({ ...base, rev: 5, body: "새것" });
  B.t.putItem({ ...base, rev: 3, body: "옛것" });
  assert.equal(body(), "새것", "늦게 온 오래된 응답은 버림");
  B.t.putItem({ ...base, rev: 5, body: "같은 순서" });
  assert.equal(body(), "같은 순서");
  B.t.cacheDrop(id);
  B.t.putItem({ ...base, rev: 9 });
  assert.equal(body(), undefined, "지운 글은 늦은 응답으로 되살리지 않음");
  await B.ho.sync();
  assert.equal(body(), "순서 시험", "목록이 다시 주면 풂");
  B.t.putItem({ ...base, rev: 9, body: "다시 받음" });
  assert.equal(body(), "다시 받음");
  // 받아 둔 목록에 없던 글 — 넣음
  B.S.cache.items = B.S.cache.items.filter(i => i.id !== id);
  B.t.putItem({ ...base, rev: 10 });
  assert.equal(body(), "순서 시험");
  // 서버 변경 순서 — 확인 탭 기록 수(위에서 넣은 큰 값은 목록으로 되돌림 — 목록은 늘 통째로 바꿈)
  await B.ho.sync();
  assert.equal(B.S.cache.items.find(i => i.id === id).rev, 0);
  B.t.openAct(id, "act");
  B.t.setActMemo("순서 조치");
  assert.equal(await B.t.sendAct(), "");
  const nRows = ackRows(s).filter(r => r[0] === id).length;
  assert.ok(nRows >= 1);
  assert.equal(B.S.cache.items.find(i => i.id === id).rev, nRows);
  await A.ho.sync();
  assert.equal(A.S.cache.items.find(i => i.id === id).rev, nRows);
  // 미조치 한도(150) — 넣어서 넘으면 잘린 미조치 표시
  B.S.cache.items = Array.from({ length: LIM.openMax }, (_, i) => ({ ...base, id: id20("open" + i), rev: 0 }));
  B.S.cache.openMore = false;
  B.t.putItem({ ...base, rev: 11 });
  assert.equal(B.S.cache.openMore, true);
  assert.equal(B.S.cache.items.filter(P.isOpen).length, LIM.openMax);
});

test("옛 항목 옮기기 — 같은 번호라도 조치 내용이 다르면 옮긴 것으로 보지 않음(v1은 깨진 항목 보관, v3 큐는 못 보낸 글에 따로, 감사실장 final)", async () => {
  const s = boot(["김사감", "이사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("같은 번호", { scope: "사감", need: true });
  await B.ho.sync();
  // v1 — 처음 옮긴 뒤 같은 번호·다른 내용이 다시 오면 원문을 깨진 항목 보관으로
  const a1 = ox("ack", id, { me: s.staff[1].id, kind: "done" });
  a1.data.memo = "처음 내용";
  B.store.m.set(K.outbox1, JSON.stringify([a1]));
  B.fire(K.outbox1);
  await B.flush();
  assert.deepEqual(B.t.readFailed2().map(e => e.memo), ["처음 내용"]);
  const a2 = { ...a1, data: { ...a1.data, memo: "다른 내용" } };
  B.store.m.set(K.outbox1, JSON.stringify([a2]));
  B.fire(K.outbox1);
  await B.flush();
  assert.deepEqual(B.t.readFailed2().map(e => e.memo), ["처음 내용"]);
  assert.equal(B.store.m.has(K.outbox1), false);
  assert.ok(B.store.json(K.bad).some(b => b.raw === JSON.stringify(a2)), "다른 내용은 깨진 항목 보관에");
  // 같은 내용이 다시 오면 그냥 지움(보관하지 않음)
  const nBad = B.store.json(K.bad).length;
  B.store.m.set(K.outbox1, JSON.stringify([a1]));
  B.fire(K.outbox1);
  await B.flush();
  assert.equal(B.store.json(K.bad).length, nBad);
  // v3 큐의 판 4 전 조치 완료 — 같은 번호가 이미 못 보낸 글에 있어도 내용이 다르면 따로 남김
  const id2 = await A.post("같은 번호 2", { scope: "사감", need: true });
  await B.ho.sync();
  const o1 = ox("ack", id2, { kind: "done", cf: B.S.cid, me: s.staff[1].id, sv: SV1 });
  o1.data.memo = "큐 내용 1";
  B.store.m.set(K.outbox, JSON.stringify([o1]));
  await B.ho.sync();
  const o2 = { ...o1, data: { ...o1.data, memo: "큐 내용 2" } };
  B.store.m.set(K.outbox, JSON.stringify([o2]));
  await B.ho.sync();
  assert.deepEqual(B.t.readFailed2().filter(e => e.id === id2).map(e => e.memo), ["큐 내용 1", "큐 내용 2"]);
});

test("옛 판(v2)에서 아직 옮기지 못한 것은 글만이 아니라 확인·조치·삭제도 셈(감사실장 final)", async () => {
  const s = boot();
  const doc = toolbarDoc();
  const A0 = makeClient(s);
  await A0.connect(s.staff[0].code);
  const cfg = A0.store.m.get(K.cfg), me = s.staff[0].id;
  const v2 = [ox("ack", id20("left1"), { v2: true, sv: SV1, me, kind: "done" }), ox("withdraw", id20("left2"), { v2: true, sv: SV1, me })];
  const st = memStore({ [K.cfg]: cfg, [K.outbox2]: JSON.stringify(v2) });
  const L = mutex();
  const rel = L.hold("handover-outbox");
  const A = makeClient(s, { store: st, doc, locks: L });
  A.ho.start();
  await A.flush(20);
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.match(doc.text("ho-in-body"), /옛 판에서 옮기지 못한 것[(]글·조치·확인·삭제[)] 2건이 더 있습니다/);
  rel();
  await settle(A);
  A.t.renderInbox();
  assert.doesNotMatch(doc.text("ho-in-body"), /옛 판에서 옮기지 못한 것/);
});

test("조치 입력 칸 — 글자 수를 자르지 않음(200자를 넘으면 [보내기]만 막고 수를 보임), 같은 초의 조치는 뒤에 적힌 것이 접힌 줄에(감사실장 final)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const doc = toolbarDoc();
  const A = makeClient(s, { doc }), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("길이 시험", { scope: "사감", need: true });
  await B.ho.sync();
  // 입력 칸 — maxlength 없음
  const bdoc = toolbarDoc();
  const B2 = makeClient(s, { doc: bdoc, store: B.store });
  B2.ho.start();
  await B2.flush(20);
  await B2.ho.sync();
  bdoc.getElementById("ho-btn").click();
  await B2.flush();
  B2.t.openAct(id, "act");
  const ta = bdoc.getElementById("ho-act-memo");
  assert.equal(ta.getAttribute("maxlength"), null);
  B2.t.setActMemo("가".repeat(250));
  B2.t.renderInbox();
  assert.equal(B2.S.act.memo.length, 250, "자르지 않음");
  assert.equal(bdoc.text("ho-act-n"), "250/200");
  assert.equal(bdoc.getElementById("ho-act-send").disabled, true);
  // 같은 초의 조치 두 건 — 서버 배열에서 뒤의 것이 최신
  doc.getElementById("ho-btn").click();
  await A.flush();
  const base = A.S.cache.items.find(i => i.id === id);
  const T = base.at;
  A.t.putItem({ ...base, rev: 2, dones: [{ sid: s.staff[1].id, name: "이사감", at: T, memo: "앞의 조치", ph: [] }, { sid: s.staff[2].id, name: "박사감", at: T, memo: "뒤의 조치", ph: [] }] });
  A.t.renderInbox();
  assert.match(doc.text("ho-in-body"), /조치: 박사감 [^—]* — 뒤의 조치/);
});

test("보낼 목록의 who·작성자 쪽 who — 사진 보기·조치 칸을 닫고, 주인 확인 전에는 받는 사람 더하기를 열지 않음(감사실장 final)", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id = await A.post("사진 글", { scope: "직접", pick: [s.staff[1].id], need: true });
  const id2 = await A.post("확인할 글", { scope: "직접", pick: [s.staff[1].id] });
  await B.ho.sync();
  B.t.openAct(id, "act");
  B.t.setActMemo("사진 조치");
  assert.equal(await B.t.addPhotos([picOf(jpgU(20))]), "");
  assert.equal(await B.t.sendAct(), "");
  // B — 사진을 보고 조치 칸을 연 채, 보낼 목록의 확인이 who를 받음
  assert.equal(await B.t.viewPhoto(id, s.staff[1].id, 0), "");
  const vu = B.S.view.url;
  const id3 = await A.post("조치할 다음 글", { scope: "직접", pick: [s.staff[1].id], need: true });
  await B.ho.sync();
  B.t.openAct(id3, "act");
  B.t.setActMemo("적던 것");
  B.net.raw = r => (r.op === "ack" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "who", message: "개인 코드의 주인이 바뀌었습니다" }) } : null);
  await B.t.ack(id2, "ack");
  await B.ho.sync();
  B.net.raw = null;
  assert.deepEqual([B.S.view, B.log.dropped.includes(vu), B.S.act], [null, true, null]);
  // A(작성자) — 끝내기가 who를 받음: 목록으로 확인하기 전에는 더하기를 열지 않음
  await A.ho.sync();
  A.t.openAct(id3, "close");
  A.t.setActMemo("마무리");
  let rel;
  const gate = { promise: new Promise(r => (rel = r)) };
  A.net.onFetch = c => { if (c.op === "list") A.net.gate = gate; };
  A.net.raw = r => (r.op === "close" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "who", message: "개인 코드의 주인이 바뀌었습니다" }) } : null);
  assert.equal(await A.t.sendAct(), "개인 코드의 주인이 바뀌었습니다");
  A.net.raw = null;
  A.S.exp.add(id3);
  A.t.openAdd(id3);
  assert.equal(A.S.add, null, "주인 확인 전에는 더하기를 열지 않음");
  A.net.onFetch = null;
  A.net.gate = null;
  rel();
  await A.flush();
  await A.ho.sync();
  A.t.openAdd(id3);
  assert.equal(A.S.add.id, id3);
});

// ── 조치 뒤에서 보내기(BGSEND) ──
const BG_NET = "보내지 못했습니다 — 다시 누르세요(적은 내용은 그대로 있습니다)";
const BG_FAIL = "조치를 보내지 못했습니다 — 카드에서 다시 보내 주세요";
const PROTO_MSG = "앱을 새로 고쳐 주세요 — 서버 판이 바뀌었습니다(보낼 글은 그대로 남아 있습니다)";
// 화면에서 누른 보내기(약속을 받지 못함) — 칸이 보내는 중이 아닐 때까지 가짜 시계를 1초씩 옮김
async function drainAct(C, max = 400) { for (let i = 0; i < max && C.S.act && C.S.act.busy; i++) { await C.flush(); if (!(C.S.act && C.S.act.busy)) break; C.timers.advance(1000); } await C.flush(); }

test("조치 보내기 화면(BGSEND 1·2·5번) — 누르면 칸이 한 줄로 접히고 태그 \"보내는 중\", 다른 글 [조치했어요]는 알림만, 다시 보낼 때 \"다시 보내는 중…\", 성공은 카드 바뀜·알림, 못 보내면 펼침·알림 한 번", async () => {
  const s = boot(["김사감", "이사감"]);
  const doc = toolbarDoc();
  const A = makeClient(s), B = makeClient(s, { doc });
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const id1 = await A.post("화면 시험 1", { scope: "사감", need: true });
  const id2 = await A.post("화면 시험 2", { scope: "사감", need: true });
  await B.ho.sync();
  doc.getElementById("ho-btn").click();
  await B.flush();
  B.t.openAct(id1, "act");
  B.t.setActMemo("창문 닫음");
  assert.equal(await B.t.addPhotos([picOf(jpgU(20))]), "");
  B.t.renderInbox();
  // 첫 시도는 연결 실패, 둘째 시도는 응답을 붙잡아 둠
  B.net.down = true;
  doc.buttons(doc.body, "조치 보내기")[0].click();
  await B.flush();
  B.t.renderInbox();
  let txt = doc.text("ho-in-body");
  assert.match(txt, /조치를 보내는 중…\(사진 1장\)/);
  const tags = () => [...doc.body.walk()].filter(n => n.classList.contains("ho-tag") && n.textContent === "보내는 중").length;
  assert.equal(tags(), 1, "보내는 글에 태그");
  assert.equal(doc.getElementById("ho-act-memo"), null, "입력 칸은 접힘");
  assert.equal(doc.buttons(doc.body, "조치 보내기").length, 0);
  assert.equal(doc.buttons(doc.body, "닫기").length, 0, "보내는 중에는 [닫기] 없음");
  assert.deepEqual([B.S.act.memo, B.S.act.photos.length], ["창문 닫음", 1], "입력은 칸에 그대로");
  // 다른 글의 [조치했어요] — 칸을 열지 않고 알림
  const other = doc.buttons(doc.body, "조치했어요");
  assert.equal(other.length, 1, "보내는 글의 [조치했어요]는 숨김");
  other[0].click();
  await B.flush();
  assert.equal(B.S.act.id, id1);
  assert.equal(B.log.notify.at(-1), "앞선 조치를 보내는 중입니다 — 끝난 뒤 눌러 주세요");
  // 5초 뒤 다시 — 한 줄은 "다시 보내는 중…"
  B.net.down = false;
  const g = B.net.gate = deferred();
  await B.tick(LIM.actNetGap);
  B.net.gate = null;
  B.t.renderInbox();
  txt = doc.text("ho-in-body");
  assert.match(txt, /다시 보내는 중…/);
  assert.doesNotMatch(txt, /조치를 적었습니다/);
  assert.equal(B.log.notify.includes("조치를 적었습니다"), false, "보내는 중을 성공처럼 보이지 않음");
  g.resolve();
  await B.flush();
  assert.equal(B.S.act, null);
  assert.equal(B.log.notify.filter(m => m === "조치를 적었습니다").length, 1);
  B.t.renderInbox();
  txt = doc.text("ho-in-body");
  assert.match(txt, /창문 닫음/);
  assert.doesNotMatch(txt, /보내는 중/);
  assert.equal(tags(), 0);
  const sent = B.net.calls.filter(c => c.op === "act");
  assert.deepEqual([sent.length, new Set(sent.map(c => c.req.data.req)).size], [2, 1]);
  // 못 보냄 — 8번 뒤 칸을 펼치고(입력 그대로) 이유 한 줄, 알림 한 번
  B.t.openAct(id2, "act");
  B.t.setActMemo("못 보낼 조치");
  B.t.renderInbox();
  B.net.down = true;
  doc.buttons(doc.body, "조치 보내기")[0].click();
  await drainAct(B);
  B.net.down = false;
  assert.ok(doc.getElementById("ho-act-memo"), "칸이 다시 펼쳐짐");
  assert.deepEqual([B.S.act.memo, B.S.act.msg, B.S.act.busy], ["못 보낼 조치", BG_NET, false]);
  assert.match(doc.text("ho-in-body"), /보내지 못했습니다 — 다시 누르세요/);
  assert.equal(B.log.notify.filter(m => m === BG_FAIL).length, 1);
  assert.equal(B.net.calls.filter(c => c.op === "act" && c.req.data.id === id2).length, LIM.actTries);
  // 거절 — 한 번에 멈추고 칸을 바로 펼침(입력 그대로, 서버 문구 알림)
  B.net.raw = r => (r.op === "act" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "bad", message: "거절됨" }) } : null);
  doc.buttons(doc.body, "조치 보내기")[0].click();
  await B.flush();
  B.net.raw = null;
  assert.ok(doc.getElementById("ho-act-memo"), "거절이면 바로 펼침");
  assert.match(doc.text("ho-in-body"), /거절됨/);
  assert.deepEqual([B.S.act.memo, B.log.notify.at(-1)], ["못 보낼 조치", "거절됨"]);
  B.answers.push(true);
  B.t.closeAct();
  // 지워진 글(적기 전에 지워짐) — 한 번에 멈추고 목록에 없는 글 상자로 바로 펼침([닫기]를 누를 수 있음)
  const id3 = await A.post("화면 시험 3", { scope: "사감", need: true });
  await B.ho.sync();
  B.t.openAct(id3, "act");
  B.t.setActMemo("지워질 글 조치");
  assert.equal(await A.t.withdraw(id3), "");
  await A.ho.sync();
  doc.buttons(doc.body, "조치 보내기")[0].click();
  await B.flush();
  assert.match(doc.text("ho-in-body"), /지워진 글이라 적지 않았습니다/);
  const cl = doc.buttons(doc.body, "닫기");
  assert.deepEqual([cl.length, cl[0].disabled, doc.buttons(doc.body, "보내는 중…").length], [1, false, 0]);
  assert.equal(B.net.calls.filter(c => c.op === "act" && c.req.data.id === id3).length, 1);
});

test("조치 다시 보내기 간격·결과 모름(BGSEND 2·3번) — 바쁨·점검은 10초, 연결 실패는 5초, 결과 모름은 뒤의 바쁨이 지우지 않음, 점검은 결과 모름, 바쁨만은 결과를 앎", async () => {
  const s = boot(["김사감", "이사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push(await A.post("간격 시험 " + i, { scope: "사감", need: true }));
  await B.ho.sync();
  let at = [];
  B.net.onFetch = c => { if (c.op === "act") at.push({ at: B.env.now(), end: B.env.now(), c }); };
  const busy = { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "busy", message: "서버가 바쁩니다 — 잠시 뒤 다시 보냅니다" }) };
  const maint = { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "maint", message: "점검 중입니다" }) };
  // (1) 바쁨만 — 10초 간격 8번, 결과를 앎(서버 문구)
  B.t.openAct(ids[0], "act");
  B.t.setActMemo("바쁨 시험");
  B.net.raw = r => (r.op === "act" ? busy : null);
  assert.equal(await runAct(B, B.t.sendAct()), BG_FAIL);
  assert.equal(at.length, LIM.actTries);
  gapsOk(at, LIM.actBusyGap);
  assert.deepEqual([B.S.act.unsure, B.S.act.msg], [false, "서버가 바쁩니다 — 잠시 뒤 다시 보냅니다"]);
  // (2) 점검만 — 10초 간격, 결과 모름(점검은 확정 뒤에 올 수 있음)
  B.answers.push(true);
  B.t.closeAct();
  B.t.openAct(ids[1], "act");
  B.t.setActMemo("점검 시험");
  at = [];
  B.net.raw = r => (r.op === "act" ? maint : null);
  assert.equal(await runAct(B, B.t.sendAct()), BG_FAIL);
  gapsOk(at, LIM.actBusyGap);
  assert.deepEqual([at.length, B.S.act.unsure, B.S.act.msg], [LIM.actTries, true, BG_NET]);
  // (3) 처음 한 번 응답을 잃고(서버는 적음) 뒤는 바쁨 — 5초 뒤 다시, 그다음은 10초, 결과 모름이 남음
  B.answers.push(true);
  B.t.closeAct();
  B.t.openAct(ids[2], "act");
  B.t.setActMemo("섞인 시험");
  at = [];
  let k = 0;
  B.net.raw = r => (r.op === "act" && k++ > 0 ? busy : null);
  B.net.drop = 1;
  assert.equal(await runAct(B, B.t.sendAct()), BG_FAIL);
  B.net.raw = null;
  assert.equal(at.length, LIM.actTries);
  gapsOk(at.slice(0, 2), LIM.actNetGap);
  gapsOk(at.slice(1), LIM.actBusyGap);
  assert.deepEqual([B.S.act.unsure, B.S.act.msg], [true, BG_NET]);
  // 결과 모름 — 목록에 내 조치가 보여도 같은 입력으로 다시(같은 번호), 서버는 한 건
  const rq = at[0].c.req.data.req;
  await B.ho.sync();
  const it = B.t.view().find(i => i.id === ids[2]);
  assert.ok(it.dones.some(d => d.sid === s.staff[1].id));
  assert.equal(B.t.actSendable(it, B.S.act), true);
  assert.equal(await runAct(B, B.t.sendAct()), "");
  assert.equal(B.net.calls.filter(c => c.op === "act").at(-1).req.data.req, rq);
  assert.equal(ackRows(s).filter(r => r[0] === ids[2] && r[3] === "조치 완료").length, 1);
  // (4) 결과 모름으로 끝난 뒤 입력을 고치면 새 번호 — 바쁨만 받은 새 차례는 결과를 앎(서버 문구)
  const id4 = await A.post("간격 시험 3", { scope: "사감", need: true });
  await B.ho.sync();
  B.t.openAct(id4, "act");
  B.t.setActMemo("고치기 전");
  B.net.down = true;
  assert.equal(await runAct(B, B.t.sendAct()), BG_FAIL);
  B.net.down = false;
  const rqa = B.S.act.req;
  assert.equal(B.S.act.unsure, true);
  B.t.setActMemo("고친 뒤");
  B.net.raw = r => (r.op === "act" ? busy : null);
  assert.equal(await runAct(B, B.t.sendAct()), BG_FAIL);
  B.net.raw = null;
  assert.notEqual(B.S.act.req, rqa);
  assert.deepEqual([B.S.act.unsure, B.S.act.msg], [false, "서버가 바쁩니다 — 잠시 뒤 다시 보냅니다"]);
  B.net.onFetch = null;
});

test("조치 성공 판정(BGSEND 4번) — 응답 글에 남의 조치만 있거나·내용이 다르거나·사진 장수가 다르면 같은 번호로 다시, 끝내기는 끝낸 사람·내용이 같을 때만", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s), B = makeClient(s), C = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  await C.connect(s.staff[2].code);
  const id = await A.post("판정 시험", { scope: "사감", need: true });
  const id2 = await A.post("끝내기 판정 시험", { scope: "사감", need: true });
  await B.ho.sync();
  await C.ho.sync();
  C.t.openAct(id, "act");
  C.t.setActMemo("처리함");
  assert.equal(await C.t.sendAct(), "");
  const base = s.call({ op: "list", code: s.staff[1].code, data: {} }).items.find(x => x.id === id);
  const cd = base.dones.find(d => d.sid === s.staff[2].id);
  const meB = { id: s.staff[1].id, name: "이사감", team: "사감" };
  const fakes = [
    base,
    { ...base, dones: [...base.dones, { ...cd, sid: meB.id, name: "이사감", memo: "다른 내용", ph: ["F".repeat(20)] }] },
    { ...base, dones: [...base.dones, { ...cd, sid: meB.id, name: "이사감", memo: "처리함", ph: [] }] }
  ];
  for (const f of fakes) assert.ok(P.itemOk(f));
  let k = 0;
  B.net.onFetch = c => { c.t = B.env.now(); };
  B.net.raw = r => (r.op === "act" && k < fakes.length ? { status: 200, text: JSON.stringify({ proto: 5, ok: true, me: meB, item: fakes[k++] }) } : null);
  B.t.openAct(id, "act");
  B.t.setActMemo("  처리함 ");
  assert.equal(await B.t.addPhotos([picOf(jpgU(20))]), "");
  assert.equal(await runAct(B, B.t.sendAct()), "");
  B.net.raw = null;
  let sent = B.net.calls.filter(c => c.op === "act");
  assert.deepEqual([sent.length, new Set(sent.map(c => c.req.data.req)).size], [4, 1]);
  assert.equal(B.S.act, null);
  assert.equal(B.log.notify.filter(m => m === "조치를 적었습니다").length, 1);
  gapsOk(sent.map(c => ({ at: c.t, end: c.t })), LIM.actNetGap);
  const mine = B.S.cache.items.find(x => x.id === id).dones.find(d => d.sid === meB.id);
  assert.deepEqual([mine.memo, mine.ph.length], ["처리함", 1]);
  // 끝내기 — 남이 끝냄·내용 다름이면 다시
  await A.ho.sync();
  const base2 = s.call({ op: "list", code: s.staff[0].code, data: {} }).items.find(x => x.id === id2);
  const meA = { id: s.staff[0].id, name: "김사감", team: "사감" };
  const fk2 = [{ ...base2, close: { sid: s.staff[2].id, name: "박사감", at: cd.at, memo: "마무리" } }, { ...base2, close: { sid: meA.id, name: "김사감", at: cd.at, memo: "다른 마무리" } }];
  for (const f of fk2) assert.ok(P.itemOk(f));
  k = 0;
  A.net.raw = r => (r.op === "close" && k < fk2.length ? { status: 200, text: JSON.stringify({ proto: 5, ok: true, me: meA, item: fk2[k++] }) } : null);
  A.t.openAct(id2, "close");
  A.t.setActMemo("마무리");
  assert.equal(await runAct(A, A.t.sendAct()), "");
  A.net.raw = null;
  sent = A.net.calls.filter(c => c.op === "close");
  assert.deepEqual([sent.length, new Set(sent.map(c => c.req.data.req)).size], [3, 1]);
  assert.equal(A.S.cache.items.find(x => x.id === id2).close.memo, "마무리");
  assert.ok(A.log.notify.includes("글을 끝냈습니다"));
});

test("조치 판 번호·거절(BGSEND 4·5번) — 판 번호가 없거나 정수가 아니면 다시, 올바른 다른 판이면 멈추고 칸을 펼침, 거절 4가지는 한 번에 멈추고 입력을 남김", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s), B = makeClient(s), C = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  await C.connect(s.staff[2].code);
  const id = await A.post("판 시험", { scope: "사감", need: true });
  await B.ho.sync();
  await C.ho.sync();
  const meB = { id: s.staff[1].id, name: "이사감", team: "사감" };
  // 거절 4가지 — 시도 한 번, 입력·요청 번호 그대로, 서버 문구, conflict·closed는 준 글로 카드를 바꿈
  C.t.openAct(id, "act");
  C.t.setActMemo("박사감 조치");
  assert.equal(await C.t.sendAct(), "");
  const real = s.call({ op: "list", code: s.staff[1].code, data: {} }).items.find(x => x.id === id);
  for (const err of ["bad", "forbidden", "conflict", "closed"]) {
    B.t.openAct(id, "act");
    if (B.S.act.memo !== "거절 시험") B.t.setActMemo("거절 시험");
    B.S.cache.items = B.S.cache.items.map(x => (x.id === id ? { ...x, dones: [] } : x));
    const n0 = B.net.calls.filter(c => c.op === "act").length;
    const withItem = err === "conflict" || err === "closed";
    B.net.raw = r => (r.op === "act" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: err, message: "거절 " + err, ...(withItem ? { item: real } : {}) }) } : null);
    assert.equal(await runAct(B, B.t.sendAct()), "거절 " + err, err);
    B.net.raw = null;
    assert.equal(B.net.calls.filter(c => c.op === "act").length - n0, 1, err);
    assert.deepEqual([B.S.act.memo, B.S.act.msg, B.S.act.busy], ["거절 시험", "거절 " + err, false], err);
    assert.equal(B.S.cache.items.find(x => x.id === id).dones.length, withItem ? 1 : 0, err);
  }
  B.answers.push(true);
  B.t.closeAct();
  // 판 번호 — 없음·문자·소수는 이상한 응답(다시), 다른 정수 판이면 멈춤
  const odd = [{ ok: true, me: meB }, { proto: "5", ok: true, me: meB }, { proto: 5.5, ok: false, error: "busy" }, { proto: 6, ok: false, error: "x" }, { proto: 4, ok: false, error: "x" }];
  let k = 0;
  B.net.raw = r => (r.op === "act" ? { status: 200, text: JSON.stringify(odd[Math.min(k++, odd.length - 1)]) } : null);
  B.t.openAct(id, "act");
  B.t.setActMemo("판 시험");
  const n1 = B.net.calls.filter(c => c.op === "act").length;
  const r1 = await runAct(B, B.t.sendAct());
  B.net.raw = null;
  assert.equal(B.net.calls.filter(c => c.op === "act").length - n1, 4);
  assert.equal(B.S.protoBad, true);
  assert.equal(r1, B.S.lastErr);
  assert.deepEqual([B.S.act.memo, B.S.act.msg, B.S.act.busy, B.S.act.unsure], ["판 시험", B.S.lastErr, false, true]);
  // 판 경고 뒤에는 보내지 않고 바로 펼침
  assert.equal(await B.t.sendAct(), B.S.lastErr);
  assert.equal(B.net.calls.filter(c => c.op === "act").length - n1, 4);
});

test("조치 멈춤(BGSEND 6번) — 끄기·다른 창 설정 변경·인증 실패(같은 사람 복귀)·주인 바뀜(learnMe)·다른 경로의 판 다름이면 보내던 요청을 끊고, 늦은 응답은 화면·알림을 바꾸지 않음, 절전 뒤 늦은 타이머는 마감이 지났으면 보내지 않음", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const ids = [];
  for (let i = 0; i < 9; i++) ids.push(await A.post("멈춤 시험 " + i, { scope: "사감", need: true }));
  await B.ho.sync();
  const acts = () => B.net.calls.filter(c => c.op === "act").length;
  // 응답을 붙잡은 채 보내기 시작
  const start = async (id, memo) => {
    B.t.openAct(id, "act");
    B.t.setActMemo(memo);
    const g = B.net.gate = deferred();
    const p = B.t.sendAct();
    await B.flush();
    B.net.gate = null;
    assert.equal(B.S.act.busy, true);
    return { g, p };
  };
  const late = async (g, n0, note) => {
    const k = B.log.notify.length;
    g.resolve();
    await B.flush();
    await B.tick(LIM.actBudget);
    assert.equal(B.log.notify.length, k, note + " — 늦은 응답은 알림 없음");
    assert.equal(acts(), n0 + 1, note + " — 다시 보내지 않음");
  };
  // (1) 끄기 — 칸을 지움
  let n0 = acts();
  let h = await start(ids[0], "끄기 시험");
  assert.equal(B.t.setEnabled(false), "껐습니다");
  assert.equal(await h.p, "");
  assert.equal(B.S.act, null);
  await late(h.g, n0, "끄기");
  assert.equal(B.t.setEnabled(true), "켰습니다");
  await B.ho.sync();
  // (2) 인증 실패 응답 — 칸을 숨기고(입력·결과 모름 그대로) 같은 사람이 다시 통하면 펼친 칸으로
  B.t.openAct(ids[1], "act");
  B.t.setActMemo("인증 시험");
  B.net.drop = 1;
  let k = 0;
  B.net.raw = r => (r.op === "act" && k++ > 0 ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "auth" }) } : null);
  setSt(s, 1, "중지");
  n0 = acts();
  assert.equal(await runAct(B, B.t.sendAct()), "");
  B.net.raw = null;
  assert.equal(acts() - n0, 2);
  const a = B.S.act;
  assert.deepEqual([!!a, a.busy, a.unsure, a.memo, B.t.actOk(a)], [true, false, true, "인증 시험", false]);
  assert.equal(a.msg, "보내기를 멈췄습니다 — 다시 누르세요(적은 내용은 그대로 있습니다)");
  setSt(s, 1, "사용");
  await B.ho.sync();
  assert.deepEqual([B.S.act === a, B.t.actOk(a), a.busy], [true, true, false]);
  B.answers.push(true);
  B.t.closeAct();
  // (2b) 보내는 중에 목록이 인증 실패를 받음 — 보내던 요청을 끊고(결과 모름) 칸을 숨김, 늦은 응답 버림, 같은 사람이 다시 통하면 펼친 칸
  n0 = acts();
  h = await start(ids[6], "인증 경로 시험");
  setSt(s, 1, "중지");
  await B.ho.sync();
  assert.equal(await h.p, "");
  const a2 = B.S.act;
  assert.deepEqual([a2.busy, a2.unsure, a2.memo, B.t.actOk(a2), a2.msg], [false, true, "인증 경로 시험", false, "보내기를 멈췄습니다 — 다시 누르세요(적은 내용은 그대로 있습니다)"]);
  await late(h.g, n0, "인증 실패");
  setSt(s, 1, "사용");
  await B.ho.sync();
  assert.deepEqual([B.S.act === a2, B.t.actOk(a2), a2.busy], [true, true, false]);
  B.answers.push(true);
  B.t.closeAct();
  // (3) 다른 경로의 판 다름(목록) — 보내던 요청을 끊고 칸을 펼쳐 판 문구, 늦은 응답은 버림
  n0 = acts();
  h = await start(ids[2], "판 시험");
  B.net.raw = r => (r.op === "list" ? { status: 200, text: JSON.stringify({ proto: 6, ok: false, error: "x" }) } : null);
  await B.ho.sync();
  B.net.raw = null;
  assert.equal(await h.p, B.S.lastErr);
  assert.deepEqual([B.S.protoBad, B.S.act.busy, B.S.act.msg, B.S.act.memo], [true, false, B.S.lastErr, "판 시험"]);
  await late(h.g, n0, "판 다름");
  assert.deepEqual([B.S.act.msg, B.S.act.busy], [B.S.lastErr, false]);
  // 기다리는 중(연결 실패 뒤 5초)에 다른 경로의 판 다름 — 시계를 옮기지 않아도 바로 멈춤
  const F = makeClient(s);
  await F.connect(s.staff[1].code);
  F.t.openAct(ids[2], "act");
  F.t.setActMemo("기다림 판 시험");
  F.net.down = true;
  let done = false;
  const pf = F.t.sendAct().then(x => { done = true; return x; });
  await F.flush();
  F.net.down = false;
  assert.deepEqual([done, F.S.act.busy], [false, true]);
  F.net.raw = r => (r.op === "list" ? { status: 200, text: JSON.stringify({ proto: 6, ok: false, error: "x" }) } : null);
  await F.ho.sync();
  F.net.raw = null;
  await F.flush();
  assert.equal(done, true, "기다림을 끊음");
  assert.equal(await pf, F.S.lastErr);
  assert.equal(F.net.calls.filter(c => c.op === "act").length, 1);
  // (4) 다른 창에서 코드를 바꿈 — 멈추고 늦은 응답 버림
  const C = makeClient(s);
  await C.connect(s.staff[1].code);
  C.t.openAct(ids[3], "act");
  C.t.setActMemo("설정 시험");
  const g4 = C.net.gate = deferred();
  const p4 = C.t.sendAct();
  await C.flush();
  C.net.gate = null;
  const n4 = C.net.calls.filter(c => c.op === "act").length;
  // 같은 기기의 다른 창이 설정에서 코드를 바꿔 저장함
  const C2 = makeClient(s, { store: C.store });
  assert.equal(C2.t.saveCfg({ url: URL1, code: s.staff[2].code, place: "" }), "저장했습니다");
  C.fire(K.cfg);
  await C.flush();
  assert.equal(await p4, "");
  const k4 = C.log.notify.length;
  g4.resolve();
  await C.flush();
  await C.tick(LIM.actBudget);
  assert.equal(C.net.calls.filter(c => c.op === "act").length, n4, "설정 변경 — 다시 보내지 않음");
  assert.equal(C.log.notify.includes("조치를 적었습니다"), false);
  assert.deepEqual([C.S.act, C.S.on, C.log.notify.slice(k4)], [null, true, []], "새 연결로 다시 켜고 칸은 지움, 알림 없음");
  // 알림 없이 다른 창이 설정을 바꿈 — 응답(서버는 적음)을 받아도 반영하지 않고 멈춤
  const G = makeClient(s);
  await G.connect(s.staff[1].code);
  G.t.openAct(ids[3], "act");
  G.t.setActMemo("알림 없는 설정 시험");
  const g7 = G.net.gate = deferred();
  const p7 = G.t.sendAct();
  await G.flush();
  G.net.gate = null;
  const G2 = makeClient(s, { store: G.store });
  assert.equal(G2.t.saveCfg({ url: URL1, code: s.staff[2].code, place: "" }), "저장했습니다");
  g7.resolve();
  assert.equal(await p7, "");
  await G.flush();
  assert.equal(G.log.notify.includes("조치를 적었습니다"), false);
  assert.equal(G.net.calls.filter(c => c.op === "act").length, 1);
  assert.deepEqual([G.S.act, G.S.on], [null, true], "새 연결로 다시 켜고 칸은 지움");
  // (5) 주인 바뀜(목록의 learnMe) — 칸을 지우고 늦은 응답 버림
  const D = makeClient(s);
  await D.connect(s.staff[1].code);
  D.t.openAct(ids[4], "act");
  D.t.setActMemo("주인 시험");
  const g5 = D.net.gate = deferred();
  const p5 = D.t.sendAct();
  await D.flush();
  D.net.gate = null;
  const n5 = D.net.calls.filter(c => c.op === "act").length;
  const x1 = s.staff[1], x2 = s.staff[2];
  s.sheet("사감").put(3, [x1.id, x1.name, "", "사용", x1.made, x1.team]);
  s.sheet("사감").put(4, [x2.id, x2.name, x1.code, "사용", x2.made, x2.team]);
  await D.ho.sync();
  assert.equal(await p5, "");
  assert.equal(D.S.act, null);
  const k5 = D.log.notify.length;
  g5.resolve();
  await D.flush();
  await D.tick(LIM.actBudget);
  assert.equal(D.net.calls.filter(c => c.op === "act").length, n5, "주인 바뀜 — 다시 보내지 않음");
  assert.equal(D.log.notify.length, k5);
  s.sheet("사감").put(3, [x1.id, x1.name, x1.code, "사용", x1.made, x1.team]);
  s.sheet("사감").put(4, [x2.id, x2.name, x2.code, "사용", x2.made, x2.team]);
  // (5b) 다른 경로(확인했어요)가 who를 받음 — 보내던 요청을 끊고 칸을 지움, 늦은 응답 버림
  const W = makeClient(s);
  await W.connect(s.staff[1].code);
  W.t.openAct(ids[7], "act");
  W.t.setActMemo("who 경로 시험");
  const gw = W.net.gate = deferred();
  let wdone = false;
  const pw = W.t.sendAct().then(x => { wdone = true; return x; });
  await W.flush();
  W.net.gate = null;
  W.net.raw = r => (r.op === "ack" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "who", message: "개인 코드의 주인이 바뀌었습니다" }) } : null);
  await W.t.ack(ids[8], "ack");
  await W.flush();
  W.net.raw = null;
  assert.deepEqual([wdone, W.S.act], [true, null], "보내던 요청을 끊음");
  assert.equal(await pw, "");
  const kw = W.log.notify.length;
  gw.resolve();
  await W.flush();
  await W.tick(LIM.actBudget);
  assert.equal(W.net.calls.filter(c => c.op === "act").length, 1);
  assert.equal(W.log.notify.slice(kw).includes("조치를 적었습니다"), false);
  // (5c) 시도마다 보내기 직전에 칸을 다시 봄 — 기다리는 사이 칸이 바뀌었으면(시험에서 직접 비움) 다음 시도를 보내지 않음
  const V = makeClient(s);
  await V.connect(s.staff[1].code);
  V.t.openAct(ids[8], "act");
  V.t.setActMemo("칸 확인 시험");
  V.net.down = true;
  const pv = V.t.sendAct();
  await V.flush();
  V.net.down = false;
  V.S.act = null;
  await V.tick(LIM.actNetGap);
  assert.equal(await pv, "");
  assert.equal(V.net.calls.filter(c => c.op === "act").length, 1);
  // (6) 절전 — 첫 시도 실패 뒤 기기가 마감을 넘겨 잠듦, 늦게 깬 타이머는 보내지 않고 칸을 펼침
  const E = makeClient(s);
  await E.connect(s.staff[1].code);
  E.t.openAct(ids[5], "act");
  E.t.setActMemo("절전 시험");
  E.net.down = true;
  const p6 = E.t.sendAct();
  await E.flush();
  const n6 = E.net.calls.filter(c => c.op === "act").length;
  await E.jump(LIM.actBudget + 1000);
  E.net.down = false;
  assert.equal(await runAct(E, p6), BG_FAIL);
  assert.equal(E.net.calls.filter(c => c.op === "act").length, n6, "마감이 지난 늦은 타이머는 보내지 않음");
  assert.deepEqual([E.S.act.busy, E.S.act.msg, E.S.act.memo], [false, BG_NET, "절전 시험"]);
});

test("조치 뒤에서 보내기 — 코드 검토 지적(BGSEND): 조치·끝내기 한 번에 성공, 늦은 목록이 판 경고를 풀지 않음, 파일·연결 시험의 판 다름도 멈춤, 거절은 결과를 앎, 8번째 뒤 헛기다림 없음, 판 3 정상 글만 성공, 잠금 뒤 정리는 멈춘 뒤 안 함", async () => {
  const s = boot(["김사감", "이사감", "박사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  const ids = [];
  for (let i = 0; i < 8; i++) ids.push(await A.post("검토 시험 " + i, { scope: "사감", need: true }));
  await B.ho.sync();
  const acts = () => B.net.calls.filter(c => c.op === "act").length;
  const P5 = { status: 200, text: JSON.stringify({ proto: 6, ok: false, error: "x" }) };
  // (1) 조치·끝내기가 한 번에 성공(앞 작은따옴표·=+-@ 내용을 원문 그대로 받는지는 새 서버와 끝까지 — handover-cf.test.mjs, DORM-SHARE-CF)
  for (const [i, memo] of [[0, "302호 점검"], [1, "  302호 점검 둘 "], [2, "합계 확인"]]) {
    const n0 = acts();
    B.t.openAct(ids[i], "act");
    B.t.setActMemo(memo);
    assert.equal(await runAct(B, B.t.sendAct()), "", memo);
    assert.deepEqual([acts() - n0, B.S.act], [1, null], memo);
  }
  await A.ho.sync();
  A.t.openAct(ids[3], "close");
  A.t.setActMemo("마무리");
  assert.equal(await runAct(A, A.t.sendAct()), "");
  assert.deepEqual([A.net.calls.filter(c => c.op === "close").length, A.S.act], [1, null]);
  // (2) 늦은 목록 — 요청하는 사이 다른 경로(파일 목록)가 판 다름을 알렸으면 그 목록은 판 경고·멈춤을 풀지 않음
  const gl = B.net.gate = deferred();
  const ps = B.ho.sync();
  await B.flush();
  B.net.gate = null;
  B.net.raw = r => (r.op === "files" ? P5 : null);
  await B.t.filesLoad(false);
  B.net.raw = null;
  assert.deepEqual([B.S.protoBad, B.S.lastErr, B.S.F.msg], [true, PROTO_MSG, PROTO_MSG]);
  gl.resolve();
  await ps;
  await B.flush();
  assert.deepEqual([B.S.protoBad, B.S.lastErr], [true, PROTO_MSG], "늦은 목록은 풀지 못함");
  await B.ho.sync();
  assert.deepEqual([B.S.protoBad, B.S.lastErr, B.S.protoHard], [true, PROTO_MSG, true], "판 다름 뒤에 시작한 목록도 새로 고치기 전에는 풀지 못함(감사 지적)");
  // (3) 다른 경로의 판 다름 — 파일 올리기·받기·연결 시험(지금 연결)도 보내던 조치를 끊고 멈춤
  const cutBy = async (name, i, fire) => {
    B.S.protoBad = false; B.S.protoHard = false; B.S.lastErr = "";
    B.t.openAct(ids[i], "act");
    B.t.setActMemo(name + " 시험");
    const g = B.net.gate = deferred();
    let done = false;
    const p = B.t.sendAct().then(x => { done = true; return x; });
    await B.flush();
    B.net.gate = null;
    const r = await fire();
    await B.flush();
    assert.deepEqual([done, B.S.protoBad, B.S.act.busy, B.S.act.msg], [true, true, false, PROTO_MSG], name);
    assert.equal(await p, PROTO_MSG, name);
    g.resolve();
    await B.flush();
    B.answers.push(true);
    B.t.closeAct();
    return r;
  };
  await B.t.filesLoad(false);
  assert.ok(B.S.F.cats.includes("양식"));
  assert.equal(B.t.startUpload(), "");
  B.t.setUpCat("양식");
  assert.equal(await B.t.setUpFile(file("계획.hwp", Buffer.from("hwp-bytes"))), "");
  B.net.raw = r => (r.op === "file_put" ? P5 : null);
  assert.equal(await cutBy("올리기", 4, () => B.t.doUpload()), PROTO_MSG);
  B.t.cancelUpload();
  B.S.F.items = [{ id: "drv00000001XyZ", name: "a.txt", cat: "기타", size: 3, at: "2026-12-10T10:00:00+09:00" }];
  B.net.raw = r => (r.op === "file_get" ? P5 : null);
  assert.equal(await cutBy("받기", 5, () => B.t.doDownload("drv00000001XyZ")), PROTO_MSG);
  B.net.raw = r => (r.op === "list" ? P5 : null);
  assert.equal(await cutBy("연결 시험", 6, () => B.t.testConnection()), PROTO_MSG);
  // 꺼진 연결의 시험은 멈춤을 걸지 않음
  B.S.protoBad = false; B.S.lastErr = "";
  assert.equal(B.t.setEnabled(false), "껐습니다");
  assert.equal(await B.t.testConnection(), PROTO_MSG);
  assert.equal(B.S.protoBad, false);
  B.net.raw = null;
  assert.equal(B.t.setEnabled(true), "켰습니다");
  await B.ho.sync();
  // (4) 결과 모름 뒤의 거절 — 이 요청은 적히지 않았음을 앎(끝난 글이면 [보내기]가 막힘)
  const C = makeClient(s);
  await C.connect(s.staff[2].code);
  await C.ho.sync();
  A.t.openAct(ids[7], "close");
  A.t.setActMemo("작성자 마무리");
  assert.equal(await runAct(A, A.t.sendAct()), "");
  const closedIt = s.call({ op: "list", code: s.staff[2].code, data: {} }).items.find(x => x.id === ids[7]);
  let k = 0;
  C.net.raw = r => (r.op === "act" ? (k++ === 0 ? { status: 500, text: "x" } : { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "closed", message: "작성자가 끝낸 글입니다", item: closedIt }) }) : null);
  C.t.openAct(ids[7], "act");
  C.t.setActMemo("늦은 조치");
  assert.equal(await runAct(C, C.t.sendAct()), "작성자가 끝낸 글입니다");
  C.net.raw = null;
  assert.deepEqual([k, C.S.act.unsure, C.S.act.memo], [2, false, "늦은 조치"]);
  assert.equal(C.t.actSendable(C.t.view().find(i => i.id === ids[7]), C.S.act), false);
  C.answers.push(true);
  C.t.closeAct();
  // 결과 모름 뒤 지워진 글(적지 않음) — 결과를 앎
  const idg = await A.post("검토 시험 지울 글", { scope: "사감", need: true });
  await C.ho.sync();
  C.t.openAct(idg, "act");
  C.t.setActMemo("지워질 조치");
  assert.equal(await A.t.withdraw(idg), "");
  await A.ho.sync();
  k = 0;
  C.net.raw = r => (r.op === "act" && k++ === 0 ? { status: 500, text: "x" } : null);
  assert.equal(await runAct(C, C.t.sendAct()), "지워진 글이라 적지 않았습니다 — 적은 내용은 [닫기]로 정리하세요");
  C.net.raw = null;
  assert.deepEqual([k, C.S.act.unsure], [2, false]);
  C.answers.push(true);
  C.t.closeAct();
  // (5) 8번째 응답 뒤 헛기다림 없이 바로 펼침
  C.t.openAct(ids[4], "act");
  C.t.setActMemo("바쁨 끝 시험");
  C.net.raw = r => (r.op === "act" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "busy" }) } : null);
  const cActs = () => C.net.calls.filter(c => c.op === "act").length;
  const c0 = cActs();
  let cdone = false;
  const pc = C.t.sendAct().then(x => { cdone = true; return x; });
  for (let i = 0; i < 200 && cActs() < c0 + LIM.actTries; i++) { await C.flush(); if (cActs() >= c0 + LIM.actTries) break; C.timers.advance(1000); }
  await C.flush();
  assert.equal(cdone, true, "8번째 응답 뒤 기다리지 않음");
  assert.equal(await pc, BG_FAIL);
  C.net.raw = null;
  C.answers.push(true);
  C.t.closeAct();
  // (6) 판 3 정상 글이 아닌 응답(깨진 글)의 조치는 성공으로 보지 않음 — 같은 번호로 다시
  const real = s.call({ op: "list", code: s.staff[2].code, data: {} }).items.find(x => x.id === ids[5]);
  const meC = { id: s.staff[2].id, name: "박사감", team: "사감" };
  const badIt = { ...real, bad: true, dones: [...real.dones, { sid: meC.id, name: "박사감", at: real.at, memo: "깨진 글 시험", ph: [] }] };
  assert.ok(P.itemOk(badIt));
  k = 0;
  C.net.raw = r => (r.op === "act" && k++ === 0 ? { status: 200, text: JSON.stringify({ proto: 5, ok: true, me: meC, item: badIt }) } : null);
  C.t.openAct(ids[5], "act");
  C.t.setActMemo("깨진 글 시험");
  const c1 = cActs();
  assert.equal(await runAct(C, C.t.sendAct()), "");
  C.net.raw = null;
  assert.deepEqual([cActs() - c1, C.S.act], [2, null]);
  // (7) 옛 못 보낸 조치를 채워 보낸 뒤 정리가 잠금을 기다리는 사이 끄면 저장소를 바꾸지 않음
  const D = makeClient(s);
  await D.connect(s.staff[2].code);
  await D.ho.sync();
  const o1 = ox("ack", ids[6], { kind: "done", cf: D.S.cid, me: s.staff[2].id, sv: SV1 });
  o1.data.memo = "옛 원문";
  D.store.m.set(K.outbox, JSON.stringify([o1]));
  await D.ho.sync();
  assert.deepEqual(D.t.readFailed2().map(e => e.memo), ["옛 원문"]);
  D.t.openAct(ids[6], "act");
  assert.equal(D.S.act.memo, "옛 원문");
  assert.ok(D.S.act.from);
  const release = D.env.locks.hold("handover-outbox");
  assert.equal(await runAct(D, D.t.sendAct()), "");
  assert.equal(D.t.setEnabled(false), "껐습니다");
  release();
  await D.flush(20);
  assert.deepEqual(JSON.parse(D.store.m.get(K.failed2)).map(e => e.memo), ["옛 원문"], "끈 뒤에는 정리하지 않음");
  // 인증 실패(사람 정보는 지워지지만 연결 번호는 같음 — 연결 번호로는 "내 것"으로 보임) 뒤에도 정리하지 않음
  const idA = await A.post("검토 시험 인증", { scope: "사감", need: true });
  const E = makeClient(s);
  await E.connect(s.staff[1].code);
  await E.ho.sync();
  const o2 = ox("ack", idA, { kind: "done", cf: E.S.cid, me: s.staff[1].id, sv: SV1 });
  o2.data.memo = "인증 원문";
  E.store.m.set(K.outbox, JSON.stringify([o2]));
  await E.ho.sync();
  assert.deepEqual(E.t.readFailed2().map(e => e.memo), ["인증 원문"]);
  E.t.openAct(idA, "act");
  assert.ok(E.S.act.from);
  const rel2 = E.env.locks.hold("handover-outbox");
  assert.equal(await runAct(E, E.t.sendAct()), "");
  E.net.raw = r => (r.op === "files" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "auth" }) } : null);
  await E.t.filesLoad(false);
  E.net.raw = null;
  assert.deepEqual([E.S.me, E.S.authBlocked === E.S.cid], [null, true]);
  rel2();
  await E.flush(20);
  assert.deepEqual(JSON.parse(E.store.m.get(K.failed2)).map(e => e.memo), ["인증 원문"], "인증 실패 뒤에는 정리하지 않음");
});

test("조치 성공 판정의 내용 비교(DORM-SHARE-CF) — 앞뒤 빈칸만 뺀 원문 그대로(새 서버는 시트가 없어 작은따옴표를 떼지 않음)", () => {
  // 옛 시트용 비교(memoBack)는 없어짐
  assert.equal(P.memoBack, undefined);
  const it = memo => ({ dones: [{ sid: "S02", memo, ph: ["F".repeat(20)] }], close: { sid: "S01", memo } });
  for (const [sent, got, ok] of [["점검 완료", "점검 완료", true], ["  점검 완료 ", "점검 완료", true], ["'- 302호", "'- 302호", true], ["''=합계", "''=합계", true],
    ["=합계", "=합계", true], ["'- 302호", "- 302호", false], ["''=합계", "=합계", false], ["=합계", "'=합계", false], ["점검 완료", "'점검 완료", false],
    ["점검", "점검 완료", false], ["점검  완료", "점검 완료", false]]) {
    assert.equal(P.actLanded(it(got), "act", "S02", sent, 1), ok, sent + " → " + got);
    assert.equal(P.actLanded(it(got), "close", "S01", sent, 0), ok, "끝내기 " + sent + " → " + got);
  }
  assert.deepEqual([P.actLanded(it("점검"), "act", "S02", "점검", 0), P.actLanded(it("점검"), "act", "S03", "점검", 1), P.actLanded(it("점검"), "close", "S02", "점검", 0)], [false, false, false]);
});

test("조치 뒤에서 보내기 — 감사실장 지적(BGSEND) ①: 상태를 바꾸는 오류는 정상 모양일 때만, 마감 뒤 응답·시계 되돌림, 켜기 세대, 다른 창의 인증 차단", async () => {
  const s = boot(["김사감", "이사감", "박사감", "최사감"]);
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const mk = async i => { const c = makeClient(s); await c.connect(s.staff[i].code); await c.ho.sync(); return c; };
  const acts = X => X.net.calls.filter(c => c.op === "act").length;
  const BUSY = { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "busy" }) };
  const post = async (b, ...cs) => { const id = await A.post(b, { scope: "사감", need: true }); for (const c of cs) await c.ho.sync(); return id; };
  // (1) ok:false가 빠진 who·auth·거절은 같은 번호로 다시(칸을 지우거나 막지 않음)
  const B = await mk(1);
  for (const body of [{ error: "who" }, { error: "auth" }, { error: "closed", message: "x" }, { ok: true, error: "who" }]) {
    const id = await post("모양 " + JSON.stringify(body), B);
    B.t.openAct(id, "act");
    B.t.setActMemo("모양 시험");
    let k = 0;
    B.net.raw = r => (r.op === "act" && k++ === 0 ? { status: 200, text: JSON.stringify({ proto: 5, ...body }) } : null);
    const n0 = acts(B);
    assert.equal(await runAct(B, B.t.sendAct()), "", JSON.stringify(body));
    B.net.raw = null;
    const sent = B.net.calls.filter(c => c.op === "act").slice(n0);
    assert.deepEqual([sent.length, new Set(sent.map(c => c.req.data.req)).size, B.S.act, B.S.authBlocked, B.S.whoHold], [2, 1, null, "", ""], JSON.stringify(body));
  }
  // (3) 마감(4분)을 넘겨 온 응답은 반영하지 않음 — 결과 모름, 다시 누르면 같은 번호로 성공
  const id3 = await post("늦은 응답 글", B);
  B.t.openAct(id3, "act");
  B.t.setActMemo("늦은 응답");
  const g3 = B.net.gate = deferred();
  const n3 = acts(B), nn3 = B.log.notify.length;
  let done3 = false;
  const p3 = B.t.sendAct().then(x => { done3 = true; return x; });
  await B.flush();
  B.net.gate = null;
  await B.jump(LIM.actBudget + 5000);
  g3.resolve();
  await B.flush(20);
  assert.equal(done3, true);
  assert.equal(await p3, BG_FAIL);
  assert.deepEqual([acts(B) - n3, B.S.act.unsure, B.S.act.memo], [1, true, "늦은 응답"]);
  assert.ok(!B.log.notify.slice(nn3).includes("조치를 적었습니다"), "늦은 성공은 알리지 않음");
  const req3 = B.net.calls.filter(c => c.op === "act").at(-1).req.data.req;
  assert.equal(await runAct(B, B.t.sendAct()), "");
  assert.deepEqual([B.net.calls.filter(c => c.op === "act").at(-1).req.data.req, B.S.act], [req3, null]);
  // (4) 기기 시계를 뒤로 고쳐도 4분(역행하지 않는 시계)을 넘겨 보내지 않음
  const id4 = await post("시계 글", B);
  B.t.openAct(id4, "act");
  B.t.setActMemo("시계 시험");
  const tries0 = LIM.actTries;
  LIM.actTries = 100;
  try {
    B.net.hang = true;
    const m0 = B.env.mono(), at = [];
    B.net.onFetch = c => { if (c.op === "act") at.push(B.env.mono() - m0); };
    let done = false;
    const p = B.t.sendAct().then(x => { done = true; return x; });
    await B.tick(10000);
    await B.wall(-180000);
    for (let i = 0; i < 600 && !done; i++) await B.tick(1000);
    assert.equal(await p, BG_FAIL);
    assert.ok(B.env.mono() - m0 <= LIM.actBudget + 1000, "끝난 때 " + (B.env.mono() - m0));
    assert.ok(at.length >= 10 && at.at(-1) <= LIM.actBudget - LIM.actMinLeft, "마지막 시도 " + at.at(-1));
  } finally { LIM.actTries = tries0; B.net.hang = false; B.net.onFetch = null; }
  B.answers.push(true);
  B.t.closeAct();
  // (5) 다른 창이 껐다 같은 설정으로 다시 켬(알림보다 기다림이 먼저 끝남) — 앞 세대의 다시 보내기는 나가지 않음
  const C = await mk(2);
  const id5 = await post("세대 글", C);
  C.t.openAct(id5, "act");
  C.t.setActMemo("세대 시험");
  C.net.raw = r => (r.op === "act" ? BUSY : null);
  const n5 = acts(C);
  const p5 = C.t.sendAct();
  await C.flush();
  assert.equal(acts(C) - n5, 1);
  const c5 = C.store.json(K.cfg);
  C.store.m.set(K.cfg, JSON.stringify({ ...c5, en: c5.en + 1 }));
  await C.tick(LIM.actBusyGap + 1000);
  assert.equal(await p5, "");
  C.net.raw = null;
  assert.deepEqual([acts(C) - n5, C.S.act, C.S.on, C.S.runKey.endsWith("\n" + (c5.en + 1))], [1, null, true, true]);
  C.fire(K.cfg);
  C.fire(K.cfg);
  await C.flush();
  assert.equal(C.S.on, true);
  // 켜진 채 [켜기]는 세대를 올리지 않고(하던 일을 끊지 않음), 껐다 켜면 올림
  const en5 = C.store.json(K.cfg).en;
  assert.equal(C.t.setEnabled(true), "켰습니다");
  assert.equal(C.store.json(K.cfg).en, en5);
  assert.equal(C.t.setEnabled(false), "껐습니다");
  assert.equal(C.t.setEnabled(true), "켰습니다");
  assert.equal(C.store.json(K.cfg).en, en5 + 1);
  await C.ho.sync();
  // (6) 다른 창이 이 연결의 인증 실패를 적음(알림은 아직) — 기다린 뒤 보내지 않음
  const D = await mk(3);
  const id6 = await post("차단 글", D);
  D.t.openAct(id6, "act");
  D.t.setActMemo("차단 시험");
  D.net.raw = r => (r.op === "act" ? BUSY : null);
  const n6 = acts(D);
  const p6 = D.t.sendAct();
  await D.flush();
  D.store.m.set(K.block, D.S.cid);
  await D.tick(LIM.actBusyGap + 1000);
  assert.equal(await p6, "");
  D.net.raw = null;
  assert.deepEqual([acts(D) - n6, D.S.authBlocked === D.S.cid, D.S.act.memo], [1, true, "차단 시험"]);
  // 응답이 오는 사이 차단이 적힘 — 반영하지 않고 결과 모름(서버에는 적혔음), 차단이 풀리면 같은 번호로 다시 보내 성공
  const E = await mk(3);
  const id7 = await post("차단 응답 글", E);
  E.t.openAct(id7, "act");
  E.t.setActMemo("차단 응답");
  const g7 = E.net.gate = deferred();
  const n7 = acts(E);
  const p7 = E.t.sendAct();
  await E.flush();
  E.net.gate = null;
  E.store.m.set(K.block, E.S.cid);
  g7.resolve();
  assert.equal(await runAct(E, p7), "");
  assert.deepEqual([acts(E) - n7, E.S.authBlocked === E.S.cid, E.S.act.unsure, E.S.act.memo], [1, true, true, "차단 응답"]);
  assert.ok(!E.log.notify.includes("조치를 적었습니다"), "차단 뒤 응답은 알리지 않음");
  assert.ok(s.call({ op: "list", code: s.staff[3].code, data: {} }).items.find(x => x.id === id7).dones.some(x => x.sid === s.staff[3].id), "서버에는 적힘");
  E.store.m.delete(K.block);
  await E.ho.sync();
  assert.equal(E.S.authBlocked, "");
  assert.equal(E.t.actSendable(E.t.view().find(i => i.id === id7), E.S.act), true);
  const req7 = E.net.calls.filter(c => c.op === "act").at(-1).req.data.req;
  assert.equal(await runAct(E, E.t.sendAct()), "");
  assert.deepEqual([E.net.calls.filter(c => c.op === "act").at(-1).req.data.req, E.S.act], [req7, null]);
});

test("조치 뒤에서 보내기 — 감사실장 지적(BGSEND) ②: 연결 시험은 시작한 세대에만·주인 바뀜도 멈춤, 판 번호 없는 응답은 조치를 끊지 않음, 확정 판 다름은 새로 고칠 때까지 막음, 잠금 뒤 정리, 목록 밖 상자 접힘·확정 거절", async () => {
  const s = boot(["김사감", "이사감", "박사감", "최사감"]);
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  const mk = async (i, o) => { const c = makeClient(s, o); await c.connect(s.staff[i].code); await c.ho.sync(); return c; };
  const acts = X => X.net.calls.filter(c => c.op === "act").length;
  const BUSY = { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "busy" }) };
  const P5 = { status: 200, text: JSON.stringify({ proto: 6, ok: false, error: "x" }) };
  const SOFT = { status: 200, text: JSON.stringify({ ok: true, items: [], cats: [] }) };
  const post = async (b, ...cs) => { const id = await A.post(b, { scope: "사감", need: true }); for (const c of cs) await c.ho.sync(); return id; };
  // (1) 꺼진 때 시작한 연결 시험의 늦은 판 5 — 다시 켠 연결의 조치를 끊지 않음
  const C = await mk(2);
  assert.equal(C.t.setEnabled(false), "껐습니다");
  const gt = C.net.gate = deferred();
  C.net.raw = r => (r.op === "list" ? P5 : null);
  const pt = C.t.testConnection();
  await C.flush();
  C.net.gate = null;
  C.net.raw = null;
  assert.equal(C.t.setEnabled(true), "켰습니다");
  await C.ho.sync();
  const id1 = await post("시험 세대 글", C);
  C.t.openAct(id1, "act");
  C.t.setActMemo("시험 세대");
  const ga = C.net.gate = deferred();
  let doneA = false;
  const pa = C.t.sendAct().then(x => { doneA = true; return x; });
  await C.flush();
  C.net.gate = null;
  gt.resolve();
  assert.equal(await pt, PROTO_MSG);
  await C.flush();
  assert.deepEqual([C.S.protoHard, C.S.protoBad, doneA, C.S.act.busy], [false, false, false, true]);
  ga.resolve();
  assert.equal(await runAct(C, pa), "");
  assert.equal(C.S.act, null);
  // (1b) 켜진 때 시작한 연결 시험이라도 그 사이 인증 실패로 세대가 바뀌면 그 시험 요청은 끊김(abortAll) — 늦은 판 5가 반영될 길이 없음
  const C2 = await mk(2);
  const gt2 = C2.net.gate = deferred();
  C2.net.raw = r => (r.op === "list" ? P5 : null);
  const pt2 = C2.t.testConnection();
  await C2.flush();
  C2.net.gate = null;
  C2.net.raw = r => (r.op === "files" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "auth" }) } : null);
  await C2.t.filesLoad(false);
  C2.net.raw = null;
  assert.equal(C2.S.authBlocked, C2.S.cid);
  C2.store.m.delete(K.block);
  await C2.ho.sync();
  assert.equal(C2.S.authBlocked, "");
  gt2.resolve();
  assert.equal(await pt2, "연결 안 됨 — 인터넷과 서버 주소를 확인하세요");
  await C2.flush();
  assert.deepEqual([C2.S.protoHard, C2.S.protoBad], [false, false], "앞 세대의 늦은 시험 결과");
  // (2) 지금 연결의 연결 시험이 다른 주인을 돌려줌 — 보내던 조치를 멈춤
  const D = await mk(3);
  const id2 = await post("주인 글", D);
  D.t.openAct(id2, "act");
  D.t.setActMemo("주인 시험");
  const OWN = { status: 200, text: JSON.stringify({ proto: 5, ok: true, me: { id: s.staff[1].id, name: "이사감", team: "사감" }, items: [], team: [], phrases: [] }) };
  D.net.raw = r => (r.op === "act" ? BUSY : r.op === "list" ? OWN : null);
  const n2 = acts(D);
  let done2 = false;
  const p2 = D.t.sendAct().then(x => { done2 = true; return x; });
  await D.flush();
  assert.equal(acts(D) - n2, 1);
  assert.equal(await D.t.testConnection(), "이사감 님으로 연결됨");
  D.net.raw = null;
  await D.flush(20);
  assert.equal(done2, true);
  assert.equal(await p2, "");
  await D.tick(30000);
  assert.deepEqual([acts(D) - n2, D.S.act], [1, null]);
  // (3) 판 번호가 없는 응답(공용 파일·연결 시험) — 그 일의 문구만, 조치는 계속 보내 성공
  const E = await mk(1);
  const id3 = await post("일시 이상 글", E);
  E.t.openAct(id3, "act");
  E.t.setActMemo("일시 이상");
  let k = 0;
  E.net.raw = r => (r.op === "act" ? (k++ === 0 ? BUSY : null) : r.op === "files" || r.op === "list" ? SOFT : null);
  const p3 = E.t.sendAct();
  await E.flush();
  await E.t.filesLoad(false);
  assert.deepEqual([E.S.F.msg, E.S.protoHard, E.S.protoBad], [PROTO_MSG, false, false]);
  assert.equal(await E.t.testConnection(), PROTO_MSG);
  assert.deepEqual([E.S.protoHard, E.S.act.busy], [false, true]);
  E.net.raw = r => (r.op === "act" && k++ === 0 ? BUSY : null);
  assert.equal(await runAct(E, p3), "");
  assert.equal(E.S.act, null);
  // (4) 확정 판 다름(공용 파일 판 5) — 새로 고칠 때까지 조치를 보내지 않고, 목록이 성공해도 띠가 남고, 끄고 켜면(새 연결 세대) 풀림
  const F = await mk(2);
  const id4 = await post("막힌 글", F);
  F.net.raw = r => (r.op === "files" ? P5 : null);
  await F.t.filesLoad(false);
  F.net.raw = null;
  assert.deepEqual([F.S.protoHard, F.S.lastErr], [true, PROTO_MSG]);
  F.t.openAct(id4, "act");
  F.t.setActMemo("막힌 보내기");
  assert.equal(F.t.actSendable(F.t.view().find(i => i.id === id4), F.S.act), false);
  const n4 = acts(F);
  assert.equal(await F.t.sendAct(), PROTO_MSG);
  assert.equal(acts(F), n4);
  await F.ho.sync();
  assert.deepEqual([F.S.protoHard, F.S.protoBad, F.S.lastErr], [true, true, PROTO_MSG]);
  assert.equal(F.t.setEnabled(false), "껐습니다");
  assert.equal(F.t.setEnabled(true), "켰습니다");
  await F.ho.sync();
  assert.deepEqual([F.S.protoHard, F.S.protoBad, F.S.lastErr], [false, false, ""]);
  // (5) 옛 원문을 채워 보낸 조치의 정리가 잠금을 기다리는 사이 다른 경로의 주인 바뀜·확정 판 다름 — 정리하지 않음
  for (const [i, how] of [[1, "who"], [3, "proto"], [2, "en"]]) {
    const G = await mk(i);
    const idA = await post("잠금 글 " + how, G);
    const o = ox("ack", idA, { kind: "done", cf: G.S.cid, me: s.staff[i].id, sv: SV1 });
    o.data.memo = "잠금 원문";
    G.store.m.set(K.outbox, JSON.stringify([o]));
    await G.ho.sync();
    assert.deepEqual(G.t.readFailed2().map(e => e.memo), ["잠금 원문"], how);
    const idG = await G.post("더할 글 " + how, { scope: "직접", pick: [s.staff[0].id] });
    await G.ho.sync();
    G.t.openAct(idA, "act");
    assert.ok(G.S.act.from, how);
    const rel = G.env.locks.hold("handover-outbox");
    assert.equal(await runAct(G, G.t.sendAct()), "", how);
    if (how === "who") {
      G.t.openAdd(idG);
      G.t.toggleAdd(s.staff[2].id);
      G.net.raw = r => (r.op === "addto" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "who" }) } : null);
      await G.t.addTo();
    } else if (how === "proto") {
      G.net.raw = r => (r.op === "files" ? P5 : null);
      await G.t.filesLoad(false);
    } else {
      const cg = G.store.json(K.cfg);
      G.store.m.set(K.cfg, JSON.stringify({ ...cg, en: cg.en + 1 }));
    }
    G.net.raw = null;
    rel();
    await G.flush(20);
    assert.deepEqual(JSON.parse(G.store.m.get(K.failed2)).map(e => e.memo), ["잠금 원문"], how + " 뒤에는 정리하지 않음");
  }
  // (6) 목록에 없는 글의 칸 — 보내는 중에는 한 줄만, 끝나면 원문과 단추(지워진 글은 다시 보내기 막힘)
  const doc = toolbarDoc();
  const L = await mk(1, { doc });
  doc.getElementById("ho-btn").click();
  await L.flush();
  const id6 = await post("목록 밖 글", L);
  L.t.openAct(id6, "act");
  L.t.setActMemo("목록 밖 조치");
  assert.equal(await L.t.addPhotos([picOf(jpgU(20))]), "");
  const g6 = L.net.gate = deferred();
  const p6 = L.t.sendAct();
  await L.flush();
  L.net.gate = null;
  await A.ho.sync();
  assert.equal(await A.t.withdraw(id6), "");
  await A.ho.sync();
  await L.ho.sync();
  assert.ok(!L.S.cache.items.some(x => x.id === id6));
  L.t.renderInbox();
  const ib = () => doc.getElementById("ho-in-body");
  const lost = () => doc.byClass(ib(), "ho-box").find(e => e.textContent.startsWith("적던 조치 내용"));
  const line = () => doc.byClass(ib(), "ho-box").find(e => e.textContent === "조치를 보내는 중…(사진 1장)");
  assert.equal(lost(), undefined, "보내는 중에는 원문 상자 없음");
  assert.ok(line(), "한 줄");
  assert.deepEqual([doc.buttons(line(), "닫기").length, doc.buttons(line(), "다시 보내기").length, ib().textContent.includes("목록 밖 조치")], [0, 0, false]);
  g6.resolve();
  assert.equal(await runAct(L, p6), "지워진 글이라 적지 않았습니다 — 적은 내용은 [닫기]로 정리하세요");
  L.t.renderInbox();
  assert.ok(lost() && lost().textContent.includes("목록 밖 조치"));
  const off = (root, label) => doc.buttons(root, label)[0].getAttribute("disabled");
  assert.deepEqual([off(lost(), "다시 보내기"), off(lost(), "닫기")], ["true", null], "지워진 글은 다시 보내지 못함");
  L.answers.push(true);
  L.t.closeAct();
  // (7) 확정 거절(작성자가 끝냄) 뒤 글이 목록에서 빠져도 다시 보내기 막힘 — 내용을 고쳐도 막힘
  const M = await mk(2, { doc: toolbarDoc() });
  const id7 = await post("끝낸 글", M);
  await A.ho.sync();
  A.t.openAct(id7, "close");
  A.t.setActMemo("작성자 마무리");
  assert.equal(await runAct(A, A.t.sendAct()), "");
  M.t.openAct(id7, "act");
  M.t.setActMemo("늦은 조치");
  assert.equal(await runAct(M, M.t.sendAct()), "작성자가 끝낸 글입니다");
  assert.equal(M.S.act.final.err, "closed");
  assert.equal(M.t.actSendable(M.t.view().find(i => i.id === id7), M.S.act), false);
  const md = M.env.doc;
  md.getElementById("ho-btn").click();
  await M.flush();
  // 다음 목록에서 끝난 글이 빠진 것처럼
  M.S.cache.items = M.S.cache.items.filter(x => x.id !== id7);
  M.t.renderInbox();
  const mlost = () => md.byClass(md.getElementById("ho-in-body"), "ho-box").find(e => e.textContent.startsWith("적던 조치 내용"));
  assert.ok(mlost());
  assert.equal(md.buttons(mlost(), "다시 보내기")[0].getAttribute("disabled"), "true");
  M.t.setActMemo("고친 늦은 조치");
  M.t.renderInbox();
  assert.equal(md.buttons(mlost(), "다시 보내기")[0].getAttribute("disabled"), "true", "끝난 글은 내용을 고쳐도 막힘");
  // 형식 거절(bad)은 같은 입력일 때만 막힘 — 고치면 다시 보낼 수 있음
  const id8 = await post("형식 글", M);
  M.answers.push(true);
  M.t.closeAct();
  M.t.openAct(id8, "act");
  M.t.setActMemo("형식 시험");
  M.net.raw = r => (r.op === "act" ? { status: 200, text: JSON.stringify({ proto: 5, ok: false, error: "bad", message: "형식이 맞지 않습니다" }) } : null);
  assert.equal(await runAct(M, M.t.sendAct()), "형식이 맞지 않습니다");
  M.net.raw = null;
  const it8 = M.t.view().find(i => i.id === id8);
  assert.equal(M.t.actSendable(it8, M.S.act), false, "같은 입력은 막힘");
  M.t.setActMemo("형식 시험 고침");
  assert.equal(M.t.actSendable(it8, M.S.act), true, "고치면 보낼 수 있음");
  assert.equal(await runAct(M, M.t.sendAct()), "");
  assert.equal(M.S.act, null);
});

// ── 새 서버와 끝까지(DORM-SHARE-CF) — 앱(이번 판) → 앞문(front) → Durable Object 본체(BoardCore — node:sqlite·가짜 R2) ──
// 진짜 Request·Response 스트림은 가짜 서버보다 몇 박자 늦게 끝남 — 보내는 요청·동기화가 모두 끝날 때까지 기다림
async function cfSettle(C) {
  for (let i = 0, quiet = 0; i < 400 && quiet < 3; i++) { await C.flush(); quiet = !C.S.inflight.size && !C.S.syncing ? quiet + 1 : 0; }
}
test("새 서버와 끝까지 — 글·확인·사진 조치(바이트)·사진 보기·끝내기, 앞 작은따옴표·=+-@ 내용도 원문 그대로 한 번에, 공용 파일 올리기·받기 바이트 같음", async () => {
  const s = await cfBoot(["김사감", "이사감"]);
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code);
  await B.connect(s.staff[1].code);
  await cfSettle(A);
  await cfSettle(B);
  assert.deepEqual([A.S.me.id, B.S.me.id, A.S.lastErr, B.S.lastErr], [s.staff[0].id, s.staff[1].id, "", ""]);
  assert.deepEqual(A.S.cache.team.map(x => [x.id, x.name, x.team]), [[s.staff[0].id, "김사감", "사감"], [s.staff[1].id, "이사감", "사감"]]);
  const id = await A.post("302호 점검 부탁", { scope: "사감", need: true });
  const id2 = await A.post("합계 확인 부탁", { scope: "사감", need: true });
  await cfSettle(A);
  await B.ho.sync();
  assert.deepEqual(B.t.view().map(x => [x.id, x.need]).sort(), [[id, true], [id2, true]].sort());
  assert.equal(await B.t.ack(id, "ack"), "");
  await cfSettle(B);
  // 사진 두 장 조치 — 본문은 머리 한 줄 + 줄바꿈 + 바이트(base64 없음), 한 번에 성공, 내용은 앞뒤 빈칸만 뺀 원문 그대로
  const p1 = jpgU(3000, 7), p2 = jpgU(5000, 9);
  B.t.openAct(id, "act");
  B.t.setActMemo("  '- 302호 점검함 ");
  assert.equal(await B.t.addPhotos([picOf(p1), picOf(p2)]), "");
  const n0 = B.net.calls.length;
  assert.equal(await runAct(B, B.t.sendAct()), "");
  const acts = B.net.calls.slice(n0).filter(c => c.op === "act");
  assert.equal(acts.length, 1, "한 번에 성공");
  assert.ok(acts[0].o.body instanceof Uint8Array);
  assert.equal(acts[0].o.body.length, Buffer.byteLength(JSON.stringify(acts[0].req)) + 1 + p1.length + p2.length);
  assert.equal(B.S.act, null);
  const d = B.S.cache.items.find(x => x.id === id).dones.find(x => x.sid === s.staff[1].id);
  assert.deepEqual([d.memo, d.ph.length], ["'- 302호 점검함", 2]);
  // 작성자가 사진을 받아 봄 — 메타(크기·지문)와 바이트가 맞아야 엶
  await A.ho.sync();
  assert.equal(await A.t.viewPhoto(id, s.staff[1].id, 0), "");
  assert.match(A.S.view.url, /-3000$/);
  assert.equal(await A.t.loadPhoto(id, s.staff[1].id, d.ph, 1), "");
  assert.match(A.S.view.url, /-5000$/);
  const g = A.net.calls.at(-1);
  assert.deepEqual([g.op, g.req.data, g.rest], ["photo_get", { id, fid: d.ph[1] }, null]);
  A.t.closeView();
  // 작성자의 끝내기 — =로 시작하는 내용도 그대로 한 번에
  A.t.openAct(id2, "close");
  A.t.setActMemo("=합계 확인");
  const c0 = A.net.calls.length;
  assert.equal(await runAct(A, A.t.sendAct()), "");
  assert.deepEqual([A.net.calls.slice(c0).filter(c => c.op === "close").length, A.S.act], [1, null]);
  assert.deepEqual(A.S.cache.items.find(x => x.id === id2).close.memo, "=합계 확인");
  // 공용 파일 — 올리기(바이트 그대로)·다른 사감이 받기(바이트·이름 같음)
  await A.t.filesLoad(false);
  assert.deepEqual(A.S.F.cats, ["양식", "명단", "규정", "공문", "기타"]);
  assert.equal(A.t.startUpload(), "");
  A.t.setUpCat("양식");
  const bytes = Buffer.from(Array.from({ length: 70001 }, (_, i) => (i * 7) % 256));
  assert.equal(await A.t.setUpFile(file("주간 계획.hwp", bytes)), "");
  assert.equal(await A.t.doUpload(), "");
  const put = A.net.calls.filter(c => c.op === "file_put").at(-1);
  assert.equal(put.o.body.length, Buffer.byteLength(JSON.stringify(put.req)) + 1 + bytes.length);
  await B.t.filesLoad(false);
  const it = B.S.F.items.find(x => x.name === "주간 계획.hwp");
  assert.ok(it);
  assert.equal(await B.t.doDownload(it.id), "");
  assert.deepEqual([B.saved.length, B.saved[0].name, B.saved[0].bytes.equals(bytes)], [1, "주간 계획.hwp", true]);
  // 서버에는 코드 원문이 없음(해시만)
  const dump = JSON.stringify(s.rows("SELECT * FROM staff"));
  for (const x of s.staff) assert.ok(!dump.includes(raw(x.code)));
  noLeak(A, s.staff[0].code);
  noLeak(B, s.staff[1].code);
});

test("새 서버와 끝까지 — 점검 중이면 서버 문구, 중지된 사감은 코드를 확인하라고 멈춤, 다시 사용하면 이어짐", async () => {
  const s = await cfBoot(["김사감", "이사감"]);
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  await cfSettle(A);
  await s.admin({ cmd: "maint", on: true });
  await A.ho.sync();
  assert.equal(A.S.lastErr, "점검 중입니다 — 잠시 뒤 다시 됩니다");
  assert.equal(await A.t.testConnection(), "점검 중입니다 — 잠시 뒤 다시 됩니다");
  await s.admin({ cmd: "maint", on: false });
  await A.ho.sync();
  assert.equal(A.S.lastErr, "");
  await s.admin({ cmd: "stop", id: s.staff[0].id });
  await A.ho.sync();
  assert.deepEqual([A.S.authBlocked === A.S.cid, A.S.me, A.S.cache], [true, null, null]);
  await s.admin({ cmd: "start", id: s.staff[0].id });
  assert.equal(await A.t.testConnection(), "김사감 님으로 연결됨");
});

test("옛 Apps Script 주소 + 받아 둔 목록이 없는 기기(감사 지적 24) — 지금 사람을 몰라도 보낼 목록을 읽어 못 보낸 수와 전환 안내를 한 줄(내용은 숨김), 새 주소의 코드 확인 전에도 수", async () => {
  const s = boot();
  const OLD = "https://script.google.com/macros/s/AKfycbTEST1234567890/exec";
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  A.net.down = true;
  await A.post("캐시 없을 때 남은 글");
  A.net.down = false;
  const st = A.store;
  st.set(K.cfg, JSON.stringify({ ...st.json(K.cfg), url: OLD }));
  st.set(K.outbox, JSON.stringify(st.json(K.outbox).map(x => ({ ...x, sv: svOf(OLD) }))));
  // 저장 공간 확보로 받아 둔 목록만 지워진 기기
  st.set(K.cache, "");
  const doc = toolbarDoc();
  const C = makeClient(s, { store: st, doc });
  C.ho.start();
  await C.flush(20);
  await C.ho.sync();
  assert.deepEqual([C.S.me, C.S.lastErr, C.net.calls.length, C.t.peekOutbox().length], [null, "새 서버 주소로 바꿔 주세요 — 설정에서 새 주소와 개인 코드를 적으세요", 0, 1]);
  doc.getElementById("ho-btn").click();
  await C.flush();
  C.t.renderInbox();
  assert.ok(doc.allText().includes("이 기기에 아직 보내지 못한 것 1건이 있습니다 — 주소를 바꾸기 전에 운영자에게 알려 주세요"), doc.allText());
  assert.ok(!doc.allText().includes("캐시 없을 때 남은 글"));
  // 새 주소로 바꾼 뒤 코드가 확인되기 전(서버가 닿지 않음) — 다른 서버용이라 못 보낸 글로 옮기기 전까지 수만
  C.net.down = true;
  assert.equal(C.t.saveCfg({ url: URL1, code: s.staff[0].code }), "저장했습니다");
  await C.flush(20);
  await C.ho.sync();
  doc.getElementById("ho-btn").click();
  await C.flush();
  C.t.renderInbox();
  const t = doc.allText();
  assert.ok(t.includes("이 기기에 아직 보내지 못한 것 1건이 있습니다 — 연결되면 보내거나 '못 보낸 글'로 옮깁니다"), t);
  assert.ok(!t.includes("캐시 없을 때 남은 글"));
  // 연결되면 — 옛 주소용 글은 보내지 않고 못 보낸 글로(규칙 t), 수 한 줄은 사라짐
  C.net.down = false;
  await C.ho.sync();
  await C.flush(20);
  C.t.renderInbox();
  assert.deepEqual([C.S.me && C.S.me.id, C.t.peekOutbox().length, C.t.readFailed2().length], [s.staff[0].id, 0, 1]);
  assert.ok(!doc.allText().includes("이 기기에 아직 보내지 못한 것"));
  assert.ok(!C.net.calls.some(c => c.op === "post"));
  noLeak(C, s.staff[0].code);
});

test("저장된 옛 Apps Script 주소(DORM-SHARE-CF 설계 10) — 지우지 않고 '새 서버 주소로 바꿔 주세요', 아무것도 보내지 않음, 켜짐·못 보낸 글 경고 그대로, 새 주소는 코드를 다시 적어야 저장", async () => {
  const s = boot();
  const OLD = "https://script.google.com/macros/s/AKfycbTEST1234567890/exec";
  const OLD_MSG = "새 서버 주소로 바꿔 주세요 — 설정에서 새 주소와 개인 코드를 적으세요";
  const A = makeClient(s);
  await A.connect(s.staff[0].code);
  // 받아 둔 글 — 내가 받는 사람인 글 하나와 내가 쓴 글 하나
  const B = makeClient(s);
  await B.connect(s.staff[1].code);
  const toMe = await B.post("받은 글");
  const mine = await A.post("내가 쓴 글");
  await A.ho.sync();
  // 보내지 못한 글 하나를 남긴 뒤 설정 주소를 옛 판(handover-6)이 쓰던 Apps Script 주소로 바꿔 둠
  A.net.down = true;
  await A.post("옛 주소 때 쓴 글");
  A.net.down = false;
  const cfg = A.store.json(K.cfg);
  const st = A.store;
  st.set(K.cfg, JSON.stringify({ ...cfg, url: OLD }));
  // 옛 판이 남긴 모습 그대로 — 받아 둔 목록과 보낼 목록도 옛 주소로 적혀 있음(저장 키 이름은 두 판이 같음)
  st.set(K.cache, JSON.stringify({ ...st.json(K.cache), u: OLD }));
  st.set(K.outbox, JSON.stringify(st.json(K.outbox).map(x => ({ ...x, sv: svOf(OLD) }))));
  const cdoc = fakeDoc();
  const C = makeClient(s, { store: st, doc: cdoc });
  C.ho.start();
  await C.flush(20);
  await C.ho.sync();
  // 설정 화면 힌트 — 저장된 코드가 있어도 새 주소와 함께 다시 적으라고
  const sh = cdoc.createElement("div");
  sh.setAttribute("id", "ho-settings");
  cdoc.body.appendChild(sh);
  C.ho.renderSettings();
  assert.equal(cdoc.text("ho-code-hint"), "새 주소와 함께 코드를 다시 적으세요");
  // 아무것도 보내지 않음, 설정·켜짐·보낼 글은 그대로, 상태는 안내 문구
  assert.deepEqual(C.net.calls.length, 0);
  assert.deepEqual([C.store.json(K.cfg).url, C.store.json(K.cfg).enabled, C.t.peekOutbox().length], [OLD, true, 1]);
  assert.equal(C.S.lastErr, OLD_MSG);
  assert.match(C.t.statusText(), /새 서버 주소로 바꿔 주세요/);
  // 옛 판에서 못 보낸 글은 보드에 "보내는 중"으로 그대로 보이고, 동작은 "연결 확인 중"이 아니라 주소를 바꾸라는 안내(아무것도 보내지 않음 — 제미나이 지적)
  const pend = C.t.view().filter(x => x.pending);
  assert.deepEqual(pend.map(x => x.body), ["옛 주소 때 쓴 글"]);
  assert.equal(await C.t.ack(pend[0].id, "ack"), OLD_MSG);
  assert.equal(await C.t.withdraw(pend[0].id), OLD_MSG);
  assert.equal(await C.t.openCompose(), "");
  C.t.editDraft({ body: "새 글", scope: "전체" });
  assert.equal(await C.t.submitPost(), OLD_MSG);
  C.t.openAct(toMe, "act");
  C.t.setActMemo("옛 주소 때 적은 조치");
  assert.equal(await C.t.sendAct(), OLD_MSG);
  C.t.openAdd(mine);
  assert.equal(await C.t.addTo(), OLD_MSG);
  assert.deepEqual([C.net.calls.length, C.t.peekOutbox().length], [0, 1]);
  // 연결 시험도 보내지 않고 안내
  assert.equal(await C.t.testConnection(), OLD_MSG);
  assert.equal(C.net.calls.length, 0);
  // 옛 주소로 다시 저장할 수 없음, 새 주소는 코드를 다시 적어야 함
  assert.equal(C.t.saveCfg({ url: OLD, code: s.staff[0].code }), "서버 주소가 맞지 않습니다 — https://worklog-share.○○○.workers.dev 모양이어야 합니다");
  assert.equal(C.t.saveCfg({ url: URL1, code: "" }), "서버 주소를 바꾸면 개인 코드를 다시 적어 주세요");
  assert.equal(C.store.json(K.cfg).url, OLD);
  // 코드를 적으면 — 못 보낸 글이 있을 수 있다고 묻고(규칙 t), 새 연결 번호로 새 서버에 연결
  const confirms = C.log.confirm.length;
  assert.equal(C.t.saveCfg({ url: URL1, code: s.staff[0].code }), "저장했습니다");
  assert.match(C.log.confirm.slice(confirms).join("\n"), /아직 보내지 못한 글이 있을 수 있습니다/);
  assert.notEqual(C.store.json(K.cfg).cid, cfg.cid);
  await C.flush(20);
  await C.ho.sync();
  assert.deepEqual([C.S.me && C.S.me.id, C.S.lastErr], [s.staff[0].id, ""]);
  assert.ok(C.net.calls.some(c => c.op === "list" && c.url === URL1));
  noLeak(C, s.staff[0].code);
});
