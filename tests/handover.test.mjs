// 업무 공유 모듈(handover.js) 시험 — 순수 함수·글 쓰기·보낼 목록·동기화·못 보낸 글·공용 파일·화면·두 사감 끝까지(가짜 서버)
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { boot, NOW, DAY, stamp } from "./gas-fake.mjs";

const require = createRequire(import.meta.url);
const H = require("../handover.js");
const { pure: P, LIM, K } = H;

const URL1 = "https://script.google.com/macros/s/AKfycbTEST1234567890/exec";
const URL2 = "https://script.google.com/macros/s/AKfycbOTHER123456789/exec";
const OTHER_CF = "0000abcd";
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
const hoRows = s => s.sheet("인계").rowsOf(10);
const ackRows = s => s.sheet("확인").rowsOf(6);
// 영숫자 20자 번호(앞은 알아보기 쉬운 표시)
const id20 = tag => (tag + "0".repeat(20)).slice(0, 20);
const file = (name, bytes) => ({ name, size: bytes.length, bytes: new Uint8Array(bytes) });
let idSeq = 0;
const nextId = () => "N" + String(++idSeq).padStart(19, "0");

// 보낼 목록 항목을 손으로 만듦(sv를 주면 새 판 항목)
function ox(op, id, o = {}) {
  const kind = o.kind || "ack";
  const x = { op, id, cf: o.cf || OTHER_CF, me: o.me === undefined ? null : o.me, at: o.at ?? NOW, tries: o.tries ?? 0 };
  if (o.sv !== undefined) x.sv = o.sv;
  if (op === "post") Object.assign(x, { oid: "p:" + id, data: { id, date: o.date || "2026-11-25", time: "13:30", place: "", body: o.body || "본문 " + id } });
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
    set(k, v) { if (st.blocked(k)) throw new Error("저장 공간 부족"); m.set(k, String(v)); },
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

// 가짜 서버(gas-fake)에 붙은 앱 하나(탭 하나)
function makeClient(s, opt = {}) {
  const clock = s.clock;
  const store = opt.store || memStore();
  const timers = fakeTimers(clock);
  const net = { down: false, hang: false, gate: null, drop: 0, raw: null, onFetch: null, calls: [] };
  const servers = opt.servers || { [URL1]: s };
  const log = { notify: [], alert: [], confirm: [] };
  const answers = [];
  const saved = [];
  const doc = opt.doc || null;
  // 다른 창이 저장소를 바꿨을 때 오는 알림(storage 이벤트) 흉내
  const listeners = new Set();
  const env = {
    test: true, store, now: () => clock.now,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, setInterval: timers.setInterval, clearInterval: timers.clearInterval,
    AbortController, doc, locks: "locks" in opt ? opt.locks : mutex(),
    listen: f => { listeners.add(f); return () => { listeners.delete(f); }; },
    confirm: m => { log.confirm.push(m); return answers.length ? answers.shift() : true; },
    alert: m => { log.alert.push(m); },
    prompt: () => null,
    notify: m => { log.notify.push(m); },
    showOv: id => { const e = doc && doc.getElementById(id); if (e) e.classList.add("show"); },
    closeOv: id => { const e = doc && doc.getElementById(id); if (e) e.classList.remove("show"); },
    randomId: opt.randomId || nextId,
    sha256: x => Promise.resolve(createHash("sha256").update(typeof x === "string" ? Buffer.from(x, "utf8") : Buffer.from(x)).digest("hex")),
    readFile: f => (f.read ? f.read() : Promise.resolve(f.bytes)),
    b64enc: b => Buffer.from(b).toString("base64"),
    b64dec: t => (/^[A-Za-z0-9+/]*={0,2}$/.test(t) && t.length % 4 === 0 ? new Uint8Array(Buffer.from(t, "base64")) : null),
    save: (bytes, name) => { if (net.saveFail) return false; saved.push({ name, bytes: Buffer.from(bytes) }); return true; },
    fetch(url, o) {
      const nl = o.body.indexOf("\n");
      const req = JSON.parse(nl < 0 ? o.body : o.body.slice(0, nl));
      const call = { url, op: req.op, req, rest: nl < 0 ? null : o.body.slice(nl + 1), o };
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
        hold.then(() => {
          let status = 200, text;
          if (fixed) ({ status, text } = fixed);
          else { srv.clock.now = clock.now; text = JSON.stringify(srv.call(o.body)); }
          if (drop) return reject(new TypeError("Failed to fetch"));
          resolve({ status, text: () => Promise.resolve(text) });
        });
      });
    }
  };
  const ho = H.create(env);
  const t = ho._t;
  return {
    ho, t, S: t.S, store, net, log, answers, timers, env, flush, listeners, saved,
    fire(key) { [...listeners].forEach(f => f({ key })); },
    async tick(ms) { timers.advance(ms); await flush(); },
    async jump(ms) { timers.jump(ms); await flush(); },
    async connect(code, o = {}) {
      assert.equal(t.saveCfg({ url: o.url || URL1, code, place: o.place || "" }), "저장했습니다");
      assert.equal(t.setEnabled(true), "켰습니다");
      ho.start();
      await flush();
    },
    // 글 쓰기 칸으로 한 건 올림 — 글 번호를 돌려줌
    async post(body, o = {}) {
      assert.equal(await t.openCompose(), "");
      const id = t.S.draft.id;
      t.editDraft(o.place === undefined ? { body } : { body, place: o.place });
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
  assert.ok(P.validUrl(URL1));
  for (const u of ["http://script.google.com/macros/s/AKfycbTEST1234567890/exec", URL1 + "?x=1", URL1.replace("/exec", "/dev"),
    "https://evil.example/macros/s/AKfycbTEST1234567890/exec", "https://script.google.com/macros/s/short/exec", 5]) assert.equal(P.validUrl(u), false, String(u));
  assert.ok(P.validCode("ABCDEFGH2345"));
  for (const c of ["ABCDEFGHI345", "ABCDEFGHO345", "ABCDEFGH0345", "ABCDEFGH1345", "abcdefgh2345", "ABCDEFGH234"]) assert.equal(P.validCode(c), false, c);
  assert.equal(P.fnv(""), "811c9dc5");
  assert.match(P.cfOf(URL1, "ABCDEFGH2345"), /^[0-9a-f]{8}$/);
  assert.notEqual(P.cfOf(URL1, "ABCDEFGH2345"), P.cfOf(URL2, "ABCDEFGH2345"));
  assert.notEqual(P.cfOf(URL1, "ABCDEFGH2345"), P.cfOf(URL1, "ABCDEFGH2346"));

  const def = { enabled: false, url: "", code: "", place: "" };
  for (const r of [null, undefined, "{", "[1]", "5"]) assert.deepEqual(P.parseCfg(r), def);
  assert.deepEqual(P.parseCfg(JSON.stringify({ enabled: true, url: URL1, code: "" })), { enabled: false, url: URL1, code: "", place: "" });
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
  for (const m of [null, { id: "S1", name: "김" }, { id: "S01", name: "" }, { id: "S01", name: "가".repeat(41) }, { id: "S01" }]) assert.equal(P.meOk(m), false);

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
  assert.equal(P.validOx(ox("post", "abcd1", { sv: SV1, me: "S01" })), false);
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
  for (const ch of [{ body: "가".repeat(2001) }, { body: 5 }, { place: 5 }, { place: "가".repeat(31) }, { at: -1 }, { id: "a-b" }, { msg: 5 }, { op: "x" }])
    assert.equal(P.validFail({ ...fp, ...ch }), false, JSON.stringify(ch).slice(0, 40));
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
  const resp = (body, status = 200) => ({ kind: "resp", status, body });
  const ODD = { k: "retry", msg: "서버 응답이 이상합니다" };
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
  assert.deepEqual(ok.me, me);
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
});

test("받은 항목 정리 — 모양 검사·확인 겹침·길이·정렬·200건", () => {
  const at = stamp(NOW);
  const good = { id: "abcd1", at, date: "2026-11-25", time: "13:30", place: "태하관", sid: "S01", name: "김사감", body: "본문", acks: [] };
  assert.deepEqual(P.cleanItem(good), good);
  assert.equal(P.cleanItem(null), null);
  for (const ch of [{ id: "a" }, { at: "2026-11-25 12:00" }, { sid: "X01" }, { body: 5 }, { id: undefined }]) assert.equal(P.cleanItem({ ...good, ...ch }), null, JSON.stringify(ch));
  // 어긋난 항목은 잘라 보여 주지 않고 버림(감사실장 P3-16)
  for (const ch of [{ date: "2026-02-30" }, { date: "" }, { time: "25:00" }, { time: "9:30" }, { place: "가".repeat(31) }, { place: 5 },
    { name: "나".repeat(41) }, { name: 5 }, { body: "다".repeat(2001) }])
    assert.equal(P.cleanItem({ ...good, ...ch }), null, JSON.stringify(ch).slice(0, 40));
  const c = P.cleanItem({ ...good, place: "가".repeat(30), name: "나".repeat(40), body: "다".repeat(2000), extra: "<script>" });
  assert.deepEqual([c.place.length, c.name.length, c.body.length, "extra" in c], [30, 40, 2000, false]);
  const acks = [
    { sid: "S02", name: "이사감", kind: "ack", at, memo: "확인에는 메모 없음" },
    { sid: "S02", name: "이사감", kind: "ack", at, memo: "" },
    { sid: "S02", name: "이사감", kind: "done", at, memo: "라".repeat(201) },
    { sid: "S03", name: "박", kind: "seen", at },
    { sid: "bad", kind: "ack", at },
    { sid: "S03", kind: "ack", at: "어제" },
    { sid: "S04", name: "최".repeat(41), kind: "ack", at, memo: "" },
    { sid: "S05", name: "정", kind: "ack", at },
    { sid: "S02", name: "이사감", kind: "done", at, memo: "라".repeat(200) },
    "문자"
  ];
  const ca = P.cleanItem({ ...good, acks }).acks;
  assert.equal(ca.length, 2);
  assert.deepEqual(ca[0], { sid: "S02", name: "이사감", kind: "ack", at, memo: "" });
  assert.deepEqual([ca[1].kind, ca[1].memo.length], ["done", 200]);
  assert.deepEqual(P.cleanItem({ ...good, acks: "x" }).acks, []);

  assert.deepEqual(P.cleanList(null), []);
  const mk = (i, ms) => ({ ...good, id: "item" + i, at: stamp(ms) });
  const list = P.cleanList([mk(1, NOW - 3e3), { junk: 1 }, mk(2, NOW), { ...mk(1, NOW - 1e3), body: "두 번째" }, mk(3, NOW - 2e3)]);
  assert.deepEqual(list.map(x => x.id), ["item2", "item3", "item1"]);
  assert.equal(list[2].body, "본문");
  const capped = P.cleanList(Array.from({ length: 250 }, (_, i) => mk(i, NOW - i * 1000)));
  assert.deepEqual([capped.length, capped[0].id, capped[199].id], [200, "item0", "item199"]);
});

test("화면 목록 합치기·확인 안 한 것 판정", () => {
  const me = { id: "S01", name: "김사감" };
  const cf = "aaaa1111";
  const it = (id, sid, ms, acks = []) => ({ id, at: stamp(ms), date: "2026-11-25", time: "10:00", place: "", sid, name: sid === "S01" ? "김사감" : "이사감", body: id, acks });
  const cache = { items: [it("itemA", "S02", NOW - DAY), it("itemB", "S01", NOW - 2 * DAY), it("itemOld", "S02", NOW - 15 * DAY)] };
  const snapshot = J(cache);
  const post = (id, o = {}) => ({ ...ox("post", id, { cf, me: "S01", sv: SV1 }), data: { id, date: "2026-11-25", time: "11:00", place: " 태하관 ", body: "새 글" }, ...o });
  const box = [
    post("itemP"),
    post("itemA"),
    ox("withdraw", "itemB", { cf, me: "S01", sv: SV1 }),
    ox("ack", "itemA", { cf, me: "S01", sv: SV1 }),
    post("itemF", { cf: "bbbb2222", me: "S03" }),
    post("itemG", { cf: "bbbb2222", me: "S01" })
  ];
  const v = P.mergeView(cache, box, cf, me, NOW, SV1);
  assert.deepEqual(v.map(x => x.id), ["itemP", "itemG", "itemA"]);
  const p = v[0];
  assert.deepEqual([p.pending, p.name, p.sid, p.place, p.at, p.seq], [true, "김사감", "S01", "태하관", stamp(NOW), 0]);
  assert.equal(v[1].seq, 5);
  assert.deepEqual(v[2].acks.map(x => [x.sid, x.kind, x.pending]), [["S01", "ack", true]]);
  assert.deepEqual(cache, snapshot);
  // 사감을 아직 모르면 보내는 중 글도 보이지 않음(누구 글인지 확인한 뒤에만)
  assert.deepEqual(P.mergeView(null, [post("itemP")], cf, null, NOW, SV1), []);
  const already = { items: [it("itemA", "S02", NOW, [{ sid: "S01", name: "김사감", kind: "ack", at: stamp(NOW), memo: "" }])] };
  assert.equal(P.mergeView(already, [ox("ack", "itemA", { cf, me: "S01", sv: SV1 })], cf, me, NOW, SV1)[0].acks.length, 1);
  // 새 판 항목은 서버 지문·사감이 맞을 때만 보이고, 서버 지문을 아직 모르면 안 보임
  const nb = [ox("post", id20("sv1"), { cf, me: "S01", sv: SV1 }), ox("post", id20("sv2"), { cf, me: "S01", sv: SV2 }), ox("post", id20("sv3"), { cf, me: "S02", sv: SV1 })];
  assert.deepEqual(P.mergeView(null, nb, cf, me, NOW, SV1).map(x => [x.id, x.seq]), [[id20("sv1"), 0]]);
  assert.deepEqual(P.mergeView(null, nb, cf, me, NOW, ""), []);

  const fresh = it("itemU", "S02", NOW - 3600e3);
  const ackBy = (sid, kind) => ({ sid, name: "x", kind, at: stamp(NOW), memo: "" });
  assert.equal(P.isUnread(fresh, me, NOW), true);
  assert.equal(P.isUnread(fresh, null, NOW), false);
  assert.equal(P.isUnread({ ...fresh, pending: true }, me, NOW), false);
  assert.equal(P.isUnread(it("itemM", "S01", NOW), me, NOW), false);
  assert.equal(P.isUnread(it("itemO", "S02", NOW - 7 * DAY - 1000), me, NOW), false);
  assert.equal(P.isUnread(it("itemO", "S02", NOW - 7 * DAY + 1000), me, NOW), true);
  assert.equal(P.isUnread({ ...fresh, at: "어제" }, me, NOW), false);
  assert.equal(P.isUnread({ ...fresh, acks: [ackBy("S03", "ack")] }, me, NOW), true);
  assert.equal(P.isUnread({ ...fresh, acks: [ackBy("S03", "done")] }, me, NOW), false);
  assert.equal(P.isUnread({ ...fresh, acks: [ackBy("S01", "ack")] }, me, NOW), false);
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

test("두 사감 끝까지 — 글 올리기·받기·확인·조치 완료·삭제", async () => {
  const s = boot();
  const A = makeClient(s), B = makeClient(s);
  await A.connect(s.staff[0].code, { place: "태하관 1층" });
  await B.connect(s.staff[1].code);
  assert.deepEqual(A.S.me, { id: s.staff[0].id, name: "김사감" });
  assert.deepEqual(B.S.me, { id: s.staff[1].id, name: "이사감" });
  assert.equal(A.S.sv, SV1);
  const c0 = A.net.calls[0];
  assert.deepEqual([c0.url, c0.op, c0.req.code, c0.req.proto, c0.rest], [URL1, "list", raw(s.staff[0].code), 2, null]);
  assert.equal(c0.o.body, JSON.stringify({ proto: 2, op: "list", code: raw(s.staff[0].code), data: {} }));
  assert.deepEqual([c0.o.method, c0.o.credentials, c0.o.cache, c0.o.redirect], ["POST", "omit", "no-store", "follow"]);
  assert.deepEqual(c0.o.headers, { "Content-Type": "text/plain;charset=utf-8" });

  const body = "내일 아침 302호 점검 부탁드립니다";
  const id = await A.post(body);
  assert.match(id, ID20);
  assert.deepEqual(A.ops(), ["list", "post", "list"]);
  const pc = A.net.calls[1];
  assert.deepEqual(Object.keys(pc.req.data).sort(), ["body", "date", "id", "place", "time"]);
  assert.equal(pc.rest, null);
  const rows = hoRows(s);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], [id, stamp(s.clock.now), P.kstDay(s.clock.now), P.kstStamp(s.clock.now).slice(11, 16), "태하관 1층", s.staff[0].id, "김사감", body, "정상", ""]);
  assert.deepEqual([A.store.m.has(K.outbox), A.store.m.has(K.draft), A.S.draft], [false, false, null]);
  assert.equal(A.t.unreadCount(), 0);
  assert.deepEqual(A.t.view().map(x => [x.id, !!x.pending]), [[id, false]]);

  await B.ho.sync();
  const bv = B.t.view();
  assert.equal(bv.length, 1);
  assert.deepEqual([bv[0].name, bv[0].place, bv[0].body], ["김사감", "태하관 1층", body]);
  assert.equal(B.t.unreadCount(), 1);

  assert.equal(await B.t.ack(id, "ack"), "");
  assert.equal(B.t.unreadCount(), 0);
  await B.flush();
  const a1 = ackRows(s);
  assert.equal(a1.length, 1);
  assert.deepEqual(a1[0].slice(0, 4), [id, s.staff[1].id, "이사감", s.ctx.labelOf_("ack")]);
  assert.equal(await B.t.ack(id, "done", "  302호 확인함  "), "");
  await B.flush();
  const a2 = ackRows(s);
  assert.equal(a2.length, 2);
  assert.deepEqual([a2[1][3], a2[1][5]], [s.ctx.labelOf_("done"), "302호 확인함"]);

  await A.ho.sync();
  assert.deepEqual(A.t.view()[0].acks.map(a => [a.name, a.kind, a.memo]), [["이사감", "ack", ""], ["이사감", "done", "302호 확인함"]]);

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
  assert.deepEqual([d.body, d.place, d.from], ["", "서현관", null]);
  assert.deepEqual(A.store.json(K.draft), { id: d.id, body: "", place: "서현관", from: null });
  assert.equal(await t.submitPost(), "내용을 적어 주세요");
  assert.equal(t.S.cmsg, "내용을 적어 주세요");
  // 2000자·30자에서 잘리고 바로 저장
  t.editDraft({ body: "가".repeat(2001), place: "나".repeat(31) });
  assert.deepEqual([t.S.draft.body.length, t.S.draft.place.length, t.S.cmsg], [2000, 30, ""]);
  assert.equal(A.store.json(K.draft).body.length, 2000);
  t.editDraft({ body: "점호 전 302호 확인 부탁", place: " 태하관 " });
  // 동기화·다시 열기에도 같은 초안
  await A.ho.sync();
  assert.equal(await t.openCompose(), "");
  assert.deepEqual([t.S.draft.id, t.S.draft.body], [d.id, "점호 전 302호 확인 부탁"]);
  // 앱을 다시 열어도(같은 저장소) 같은 글 번호·내용
  const A2 = makeClient(s, { store: A.store, locks: A.env.locks });
  assert.deepEqual(A2.t.readDraft(), { id: d.id, body: "점호 전 302호 확인 부탁", place: " 태하관 ", from: null });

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
  // 다음 글은 새 번호, 근무지는 설정 값
  assert.equal(await t.openCompose(), "");
  assert.notEqual(t.S.draft.id, d.id);
  assert.equal(t.S.draft.place, "서현관");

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
  assert.deepEqual([x.id, x.tries, x.me, x.sv, x.att, x.cf], [id, 0, s.staff[0].id, SV1, true, A.S.runCf]);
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
  const id = await A.post(body, { place: "태하관" });
  // 15일 뒤에야 연결 — 서버가 날짜로 거절
  await A.jump(15 * DAY);
  A.net.down = false;
  await A.ho.sync();
  assert.equal(A.t.peekOutbox().length, 0);
  assert.equal(hoRows(s).length, 0);
  const f = A.t.readFailed2();
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].op, f[0].id, f[0].body, f[0].place, f[0].msg], ["post", id, body, "태하관", "날짜는 14일 전부터 내일까지만 됩니다"]);
  assert.ok(P.validFail(f[0]));
  assert.ok(A.log.notify.includes(REJECTED));

  // [다시 쓰기] — 쓰던 글이 있으면 묻고, 아니오면 그대로
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "쓰던 글" });
  const pre = { body: f[0].body, place: f[0].place, from: { id: f[0].id, at: f[0].at } };
  A.answers.push(false);
  assert.equal(await A.t.openCompose(pre), "");
  assert.equal(A.t.S.draft.body, "쓰던 글");
  assert.equal(A.log.confirm.at(-1), "쓰던 글이 있습니다 — 그 글을 지우고 이 글로 다시 쓸까요?");
  assert.equal(await A.t.openCompose(pre), "");
  const d = A.t.S.draft;
  assert.notEqual(d.id, id);
  assert.deepEqual([d.body, d.place, d.from], [body, "태하관", { id, at: f[0].at }]);
  assert.deepEqual(A.store.json(K.draft).from, { id, at: f[0].at });
  assert.equal(await A.t.submitPost(), "");
  await A.flush();
  assert.deepEqual(hoRows(s).map(r => [r[0], r[7]]), [[d.id, body]]);
  assert.deepEqual(A.t.readFailed2(), []);

  // 20건이면 새 글을 막고, [버리기]로 줄이면 다시 올림
  const many = Array.from({ length: 20 }, (_, i) => ({ op: "post", id: id20("old" + String(i).padStart(2, "0")), body: "본문" + i, place: "", msg: "m", at: 1000 + i }));
  A.store.m.set(K.failed2, JSON.stringify(many));
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "21번째" });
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
  const put = (C, b) => C.store.m.set(K.outbox, JSON.stringify(C.t.peekOutbox().concat([{ ...ox("post", idA, { cf: C.S.runCf, me: C.S.me.id, sv: SV1, body: b }), att: true }])));
  const longB = "B가   쓴\n\n글 " + "긴 내용 ".repeat(300);
  put(B, longB);
  await B.ho.sync();
  const f = B.t.readFailed2();
  assert.deepEqual([f.length, f[0].op, f[0].id, f[0].body, f[0].msg], [1, "post", idA, longB, "글 번호가 겹칩니다"]);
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
  assert.deepEqual([cx.length, cx[0].tries, cx[0].msg], [1, 1, "글 번호가 겹칩니다"]);
  assert.deepEqual(C.t.readFailed2(), old);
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
  assert.deepEqual(B.t.readFailed2(), [fifty[0]]);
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
  assert.deepEqual([bf[0].op, bf[0].msg, bf[0].snip], ["withdraw", "작성자만 취소할 수 있습니다", P.cut(body.replace(/\s+/g, " ").trim(), 40)]);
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
  assert.equal(await A.t.ack(id, "done", "x"), ACK_FAIL);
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
  assert.equal(A.S.authBlocked, A.S.runCf);
  assert.equal(A.S.lastErr, "개인 코드를 확인하세요");
  assert.equal(A.t.statusText(), "개인 코드를 확인하세요 — 설정에서 코드를 다시 적어 주세요");
  assert.equal(A.store.m.has(K.cache), false);
  assert.equal(await A.t.openCompose(), "");
  A.t.editDraft({ body: "틀린 코드일 때 쓴 글" });
  assert.equal(await A.t.submitPost(), WAIT_ME);
  await A.tick(LIM.interval);
  assert.deepEqual([...new Set(A.ops())], ["list"]);
  assert.equal(await A.t.testConnection(), "개인 코드를 확인하세요 — 코드가 틀렸거나 중지된 사감입니다");
  // 코드를 고치면(연결이 바뀌어도) 쓰던 글이 남아 있어 올릴 수 있음
  assert.equal(A.t.saveCfg({ url: URL1, code: s.staff[0].code }), "저장했습니다");
  await A.flush();
  assert.equal(A.S.authBlocked, "");
  assert.deepEqual(A.S.me, { id: s.staff[0].id, name: "김사감" });
  assert.equal(await A.t.openCompose(), "");
  assert.equal(A.t.S.draft.body, "틀린 코드일 때 쓴 글");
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
  assert.equal(B.S.authBlocked, B.S.runCf);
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
  assert.equal(await B.t.submitPost(), "");
  await B.flush();
  const row = hoRows(s).find(r => r[0] === nid);
  assert.deepEqual([row[5], row[7]], [s.staff[1].id, "본문 " + ido]);
  assert.deepEqual(B.t.readFailed2(), []);
  assert.equal(hoRows(s).some(r => r[0] === ido), false);
});

test("옛 판(v1) 보낼 항목 — 자동으로 보내지 않고 못 보낸 글로 한 번 옮김, 깨진 것은 따로 보관, 끊겨도 한 번만, 옛 공유 표시는 지움(결정 11)", async () => {
  const s = boot();
  const code = s.staff[0].code, me = s.staff[0].id, cf = P.cfOf(URL1, raw(code));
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
  assert.deepEqual(f.map(e => [e.op, e.id, e.oid, e.sv, e.sid]), [
    ["post", "fa000001", "v1:p:fa000001", "", me],
    ["ack", "fa000002", "v1:a:fa000002:done", "", ""],
    ["withdraw", "fa000003", "v1:w:fa000003", "", "S99"]]);
  assert.ok(f.every(P.validFail));
  assert.deepEqual([f[0].body, f[0].place, f[0].msg], ["옛 글 본문\n둘째 줄", "", "예전 판에서 보내지 못한 글입니다 — 다시 쓰거나 버려 주세요"]);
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
  assert.equal(await A.t.submitPost(), "");
  await A.flush();
  assert.deepEqual(hoRows(s).map(r => [r[0], r[7]]), [[nid, "옛 글 본문\n둘째 줄"]]);
  assert.deepEqual(A.t.readFailed2().map(e => e.id), ["fa000002", "fa000003"]);

  // 옛 판 탭이 그 뒤에 옛 열쇠에 또 써도 — 알림을 받으면 다시 옮김(보내지 않음), 받아 둔 목록에 있는 글이면 앞 40자 표시
  st.set(K.outbox1, JSON.stringify([ox("ack", nid, { cf, me, kind: "ack" })]));
  A.fire(K.outbox1);
  await A.flush();
  assert.equal(st.m.has(K.outbox1), false);
  const late = A.t.readFailed2().find(e => e.oid === "v1:a:" + nid + ":ack");
  assert.equal(late.snip, "옛 글 본문 둘째 줄");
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
    A.t.editDraft({ body });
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
  const x3 = { ...ox("post", n3, { cf: A.S.runCf, me, sv: SV1, body: "고친 글 셋" }), from: { id: o3.id, at: o3.at } };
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

test("이상한 응답은 받지 않음·다시 켜면 받아 둔 목록으로 시작", async () => {
  const s = boot();
  const A = makeClient(s);
  const me = { id: s.staff[0].id, name: "김사감" };
  const cases = [
    { status: 200, text: "<html>로그인</html>" },
    { status: 500, text: JSON.stringify({ ok: true, me, items: [] }) },
    { status: 200, text: JSON.stringify({ ok: true, items: [] }) },
    { status: 200, text: JSON.stringify({ ok: true, me }) },
    { status: 200, text: JSON.stringify({ ok: true, me: { id: me.id, name: "가".repeat(41) }, items: [] }) }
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
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ ok: false, error: "server" }) });
  await A.ho.sync();
  assert.equal(A.S.lastErr, "서버 오류");
  const xss = '<img src=x onerror="alert(1)"> \'따옴표\'';
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ ok: true, me, items: [{ junk: 1 }, { id: "xss00001", at: stamp(NOW), date: "2026-11-25", time: "10:00", place: "", sid: "S99", name: "<b>이</b>", body: xss, acks: [] }] }) });
  await A.ho.sync();
  assert.equal(A.S.lastErr, "");
  assert.deepEqual(A.S.cache.items.map(x => [x.id, x.body, x.name]), [["xss00001", xss, "<b>이</b>"]]);

  A.net.raw = null;
  const id = await A.post("다시 켜기 시험");
  const at = A.S.lastOk;
  const A2 = makeClient(s, { store: A.store });
  A2.net.down = true;
  A2.ho.start();
  await A2.flush();
  assert.deepEqual(A2.S.me, me);
  assert.deepEqual(A2.t.view().map(x => x.id), [id]);
  assert.equal(A2.t.statusText(), `마지막 받음 ${P.kstStamp(at).slice(11, 16)} — 연결 안 됨`);

  const other = JSON.parse(A.store.m.get(K.cache));
  other.cf = OTHER_CF;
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
  await T1.post("먼저 올린 글");
  const known = hoRows(s)[0][0];
  // 잠금 밖에서 보낼 목록·못 보낸 글을 쓰면 기록
  const outside = [];
  const set0 = st.set, rm0 = st.remove;
  const guard = k => { if ((k === K.outbox || k === K.failed2) && !L.held("handover-outbox")) outside.push(k); };
  st.set = (k, v) => { guard(k); set0(k, v); };
  st.remove = k => { guard(k); rm0(k); };
  T1.net.down = T2.net.down = true;
  assert.equal(await T1.t.openCompose(), "");
  T1.t.editDraft({ body: "탭1 글" });
  // 탭1이 쓰는 동안 탭2는 글 쓰기를 열지 못함(같은 초안 열쇠를 덮지 않음) — 새 글도 [다시 쓰기]도
  assert.equal(await T2.t.openCompose(), COMPOSE_BUSY);
  assert.equal(await T2.t.openCompose({ body: "탭2 글", place: "" }), COMPOSE_BUSY);
  assert.equal(T2.t.S.draft, null);
  assert.equal(JSON.parse(st.m.get(K.draft)).body, "탭1 글");
  const all = await Promise.all([T1.t.submitPost(), T1.t.ack(known, "ack"), T2.t.ack(known, "done", "처리"), T2.t.withdraw("wd000001")]);
  assert.deepEqual(all, ["", "", "", ""]);
  await T1.flush();
  // 탭1이 올린 뒤에는 탭2가 열 수 있음
  assert.equal(await T2.t.openCompose({ body: "탭2 글", place: "" }), "");
  assert.equal(await T2.t.submitPost(), "");
  // 다른 메모로 같은 조치 완료를 다시 누르면 앞의 것을 덮지 않고 알림
  assert.equal(await T1.t.ack(known, "done", "다른 메모"), "앞서 누른 조치 완료(다른 메모)가 아직 보내지는 중입니다 — 보내진 뒤 다시 누르세요");
  assert.equal(await T1.t.ack(known, "done", "처리"), "");
  await T1.flush();
  const box = T1.t.peekOutbox();
  assert.deepEqual(box.filter(x => x.op === "post").map(x => x.data.body).sort(), ["탭1 글", "탭2 글"]);
  assert.equal(box.find(x => x.oid === `a:${known}:done`).data.memo, "처리");
  assert.deepEqual(box.filter(x => x.op !== "post").map(x => x.oid).sort(), [`a:${known}:ack`, `a:${known}:done`, "w:wd000001"]);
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
  T1.t.editDraft({ body: "같은 초안" });
  const same = T1.t.S.draft.id;
  assert.equal(await T1.t.submitPost(), "");
  await T1.flush();
  assert.equal(await T1.t.openCompose(), "");
  T1.t.S.draft.id = same;
  T1.t.editDraft({ body: "같은 초안" });
  assert.equal(await T1.t.submitPost(), "");
  assert.equal(JSON.parse(st.m.get(K.outbox)).filter(x => x.oid === "p:" + same).length, 1);
  await T1.flush();
  assert.equal(await T1.t.openCompose(), "");
  T1.t.S.draft.id = same;
  T1.t.editDraft({ body: "다른 내용" });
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
  T1.t.editDraft({ body: "덮인 글" });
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
  A.t.editDraft({ body: "읽기 실패 시험" });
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
  A.store.set = set0;
  A.net.down = false;
  await A.ho.sync();
  assert.equal(hoRows(s).length, 1);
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
  assert.deepEqual([a.name, a.size, a.sha, a.b64.length, a.msg], ["주간 계획.hwp", bytes.length, sha(bytes), 4 * Math.ceil(bytes.length / 3), ""]);
  assert.equal(t.startUpload(), "");
  assert.equal(t.S.F.att, a);
  // 응답을 잃음 → 같은 시도로 다시 누르면 서버에는 한 파일
  A.net.drop = 1;
  assert.equal(await t.doUpload(), "올리지 못했습니다 — 다시 누르세요");
  assert.deepEqual([t.S.F.att, a.msg, t.S.F.busy], [a, "올리지 못했습니다 — 다시 누르세요", ""]);
  assert.equal(await t.doUpload(), "");
  const puts = A.net.calls.filter(c => c.op === "file_put");
  assert.deepEqual(puts.map(c => c.req.data), [0, 1].map(() => ({ id: a.id, cat: "양식", name: "주간 계획.hwp", size: bytes.length, sha: sha(bytes) })));
  assert.equal(puts[0].rest, bytes.toString("base64"));
  assert.equal(puts[0].o.body.split("\n").length, 2);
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
  assert.equal(t.S.F.att.b64, "");
  assert.equal(await t.setUpFile(file("실행.exe", Buffer.from("x"))), "허용하는 형식이 아닙니다(한글·PDF·워드·엑셀·파워포인트·글·사진만)");
  assert.equal(await t.setUpFile(file(".pdf", Buffer.from("x"))), "허용하는 형식이 아닙니다(한글·PDF·워드·엑셀·파워포인트·글·사진만)");
  assert.equal(await t.setUpFile(file("빈.txt", Buffer.alloc(0))), "빈 파일은 올릴 수 없습니다");
  assert.equal(await t.setUpFile({ name: "짧음.txt", size: 10, bytes: new Uint8Array(5) }), "파일을 읽지 못했습니다 — 다시 고르세요");
  assert.equal(await t.setUpFile({ name: "오류.txt", size: 3, read: () => Promise.reject(new Error("x")) }), "파일을 읽지 못했습니다 — 다시 고르세요");
  // 바꾼 내용(base64)의 길이·지문 모양이 어긋나면 올리지 않음
  const enc0 = A.env.b64enc, sha0 = A.env.sha256;
  A.env.b64enc = b => enc0(b).slice(0, -4);
  assert.equal(await t.setUpFile(file("짧은 변환.pdf", Buffer.from("변환 내용"))), "파일을 읽지 못했습니다 — 다시 고르세요");
  A.env.b64enc = enc0;
  A.env.sha256 = () => Promise.resolve("xyz");
  assert.equal(await t.setUpFile(file("지문 이상.pdf", Buffer.from("변환 내용"))), "파일을 읽지 못했습니다 — 다시 고르세요");
  A.env.sha256 = sha0;
  assert.equal(t.S.F.att.b64, "");
  assert.equal(await t.doUpload(), "파일을 고르세요");
  assert.equal(await t.setUpFile(file("딱 10MB.pdf", Buffer.alloc(LIM.file, 1))), "");
  assert.equal(t.S.F.att.size, LIM.file);
  // 고른 파일을 지움(빈 선택)
  assert.equal(await t.setUpFile(null), "");
  assert.deepEqual([t.S.F.att.name, t.S.F.att.b64], ["", ""]);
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
  const resp = o => () => ({ status: 200, text: JSON.stringify(o) });
  const okGet = { ok: true, me, name: "서식.hwp", size: 3, b64: Buffer.from("abc").toString("base64") };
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
  for (const bad of [{ name: "서식.exe" }, { name: " 서식.hwp" }, { size: 4 }, { size: 0, b64: "" }, { b64: "!!!!" }, { size: LIM.file + 1 }]) {
    A.net.raw = resp({ ...okGet, ...bad });
    assert.equal(await t.doDownload(it.id), ODD, JSON.stringify(bad));
  }
  A.net.raw = resp({ ...okGet, b64: 5 });
  assert.equal(await t.doDownload(it.id), "받지 못했습니다 — 잠시 뒤 다시 누르세요");
  assert.equal(A.saved.length, 0);
  A.net.raw = resp(okGet);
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
  assert.deepEqual([t.S.me, t.S.F.att, t.S.F.items, t.S.F.loaded, A.S.authBlocked === A.S.runCf], [null, null, [], false, true]);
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
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ ok: true, me, cats: ["양식", "", 5, "양식"], oldCats: ["양식", "옛것"], next: "bad page!", items: [{ id: "drv00000001XyZ", name: "가.pdf", cat: "양식", size: 3, by: "김", at: "" }, { id: "x" }, null] }) });
  await t.filesLoad(false);
  assert.deepEqual([t.S.F.cats, t.S.F.old, t.S.F.next, t.S.F.items.map(i => i.name)], [["양식"], ["옛것"], "", ["가.pdf"]]);
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ ok: true, me, cats: [] }) });
  await t.filesLoad(false);
  assert.equal(t.S.F.msg, "서버 응답이 이상합니다");
  A.net.raw = null;
  A.net.down = true;
  await t.filesLoad(false);
  assert.equal(t.S.F.msg, "연결 안 됨");
});

test("화면 — 업무 공유 단추·알림 창·탭, 쓰는 글은 다시 그려도 같은 칸, 보내는 중 글은 맨 위(나중 것이 위), 못 보낸 글 단추, 파일 탭", async () => {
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
  // 창 열기 — 글 탭
  hb.click();
  await A.flush();
  const ov = doc.getElementById("ho-inbox");
  assert.ok(ov.classList.contains("show"));
  assert.deepEqual([doc.text("ho-tab-post"), doc.text("ho-tab-file")], ["📝 글", "📁 공용 파일"]);
  assert.equal(doc.getElementById("ho-tab-post").className, "ho-tab on");
  assert.equal(doc.getElementById("ho-file-pane").style.display, "none");
  const inBody = doc.getElementById("ho-in-body");
  doc.buttons(inBody, "확인했어요")[0].click();
  await A.flush();
  assert.equal(doc.getElementById("ho-badge").className, "ho-badge");
  // 글 쓰기 — 입력은 초안으로, 다시 그려도 같은 칸
  doc.buttons(ov, "✏️ 글 쓰기")[0].click();
  await A.flush();
  const ta = doc.getElementById("ho-c-text");
  ta.value = "쓰는 중인 글";
  ta.fire("input");
  assert.equal(A.S.draft.body, "쓰는 중인 글");
  await A.ho.sync();
  A.t.renderInbox();
  assert.equal(doc.getElementById("ho-c-text"), ta);
  // 보내는 중 글 두 개 — 나중에 넣은 것이 위, 다른 사람 글보다 위
  A.net.down = true;
  doc.getElementById("ho-c-send").click();
  await A.flush();
  assert.equal(doc.getElementById("ho-c-text"), null);
  assert.ok(doc.getElementById("ho-c-open"));
  await A.post("둘째 글");
  const cards = () => doc.byClass(doc.getElementById("ho-in-body"), "ho-card").map(c => doc.byClass(c, "ho-body")[0].textContent);
  assert.deepEqual(cards(), ["둘째 글", "쓰는 중인 글", "이사감이 먼저 쓴 글"]);
  assert.match(doc.byClass(doc.getElementById("ho-in-body"), "ho-card")[0].textContent, /보내는 중/);
  // 못 보낸 글 — [다시 쓰기]는 쓰기 칸을 채우고, [버리기]는 묻고 지움, 옛 기록은 [지우기]만
  A.store.m.set(K.failed2, JSON.stringify([{ op: "post", id: id20("fail"), body: "못 보낸 원문", place: "태하관", msg: "날짜는 14일 전부터 내일까지만 됩니다", at: 5 }]));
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
  A.answers.push(true);
  doc.buttons(doc.getElementById("ho-in-body"), "버리기")[0].click();
  await A.flush();
  assert.equal(A.log.confirm.at(-1), "이 글을 버릴까요? 되돌릴 수 없습니다.");
  assert.doesNotMatch(doc.getElementById("ho-in-body").textContent, /보내지 못한 것 1건 — 다시 쓰거나/);
  assert.deepEqual(A.t.readFailed2(), []);
  doc.buttons(doc.getElementById("ho-in-body"), "지우기")[0].click();
  assert.doesNotMatch(doc.getElementById("ho-in-body").textContent, /예전에 보내지 못한/);
  assert.equal(A.store.m.has(K.failed), false);
  // 파일 탭 — 분류 칩(옛 분류는 점선), 100개 뒤 [더 보기], 올리기 칸, 받기
  A.net.down = false;
  doc.getElementById("ho-tab-file").click();
  await A.flush();
  assert.equal(doc.getElementById("ho-post-pane").style.display, "none");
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
  // 설정 화면
  const host = doc.createElement("div");
  host.setAttribute("id", "ho-settings");
  doc.body.appendChild(host);
  A.ho.renderSettings();
  assert.equal(doc.text("ho-set-status"), "상태: 김사감 님 — 연결 안 됨");
  await A.ho.sync();
  assert.match(host.textContent, /^📨 업무 공유/);
  assert.match(host.textContent, /공유한 글과 파일은 사감 모두와 운영자\(시트·드라이브\)가 봅니다/);
  assert.match(host.textContent, /업무 공유 켜기/);
  assert.equal(doc.text("ho-set-status"), "상태: 김사감 님으로 연결됨");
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
  const URL_MSG = "웹 앱 주소가 맞지 않습니다 — https://script.google.com/macros/s/…/exec 모양이어야 합니다";
  assert.equal(t.saveCfg({ url: "http://x", code }), URL_MSG);
  assert.equal(t.saveCfg(null), URL_MSG);
  assert.equal(t.saveCfg({ url: URL1, code: "" }), "개인 코드를 적어 주세요");
  assert.equal(t.saveCfg({ url: URL1, code: "ABC-DEF" }), "개인 코드는 12자입니다(줄표는 빼도 됩니다)");
  assert.equal(t.saveCfg({ url: URL1, code: "ABCD-EFGH-IJKL" }), "개인 코드에 쓰지 않는 글자가 있습니다(영문 I·O, 숫자 0·1은 없습니다)");
  assert.equal(t.saveCfg({ url: URL1, code, place: "가".repeat(31) }), "근무지는 30자까지입니다");
  assert.equal(A.store.m.size, 0);
  assert.equal(t.saveCfg({ url: ` ${URL1} `, code: code.toLowerCase(), place: " 태하관 " }), "저장했습니다");
  assert.deepEqual(A.store.json(K.cfg), { enabled: false, url: URL1, code: raw(code), place: "태하관" });
  // 꺼진 채로 연결 시험 — 켜지 않고 이름만 확인
  assert.equal(await t.testConnection(), "김사감 님으로 연결됨");
  assert.deepEqual([A.S.on, A.timers.size], [false, 0]);
  assert.equal(t.saveCfg({ url: URL1, code: "", place: "서현관" }), "저장했습니다");
  assert.equal(A.store.json(K.cfg).code, raw(code));
  assert.equal(t.setEnabled(true), "켰습니다");
  await A.flush();
  assert.equal(A.S.on, true);

  A.net.down = true;
  assert.equal(await t.testConnection(), "연결 안 됨 — 인터넷과 웹 앱 주소(배포 권한 ‘모든 사용자’)를 확인하세요");
  A.net.down = false;
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ ok: false, error: "busy" }) });
  assert.equal(await t.testConnection(), "서버가 바쁩니다 — 잠시 뒤 다시 시험하세요");
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ ok: false, error: "bad", message: "앱을 새로 고쳐 주세요(옛 판에서 온 요청입니다)" }) });
  assert.equal(await t.testConnection(), "서버가 받지 않았습니다 — 앱을 새로 고쳐 주세요(옛 판에서 온 요청입니다)");
  A.net.raw = () => ({ status: 200, text: "<html>" });
  assert.equal(await t.testConnection(), "서버 응답이 이상합니다 — 운영자에게 알려 주세요");
  // 켜진 연결의 코드가 막혔다고 나오면 받은 목록·이름을 바로 지움(감사실장 P3-13)
  assert.ok(A.S.me && A.S.cache && A.store.m.has(K.cache));
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ ok: false, error: "auth" }) });
  assert.equal(await t.testConnection(), "개인 코드를 확인하세요 — 코드가 틀렸거나 중지된 사감입니다");
  assert.deepEqual([A.S.me, A.S.cache, A.store.m.has(K.cache), A.S.authBlocked === A.S.runCf], [null, null, false, true]);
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
  A.answers.push(true);
  assert.equal(t.saveCfg({ url: URL1, code: code2 }), "저장했습니다");
  assert.equal(A.store.m.has(K.cache), false);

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

test("브라우저 환경 — 저장소·알림·잠금·번호·지문·base64·내려받기, 시험 손잡이는 시험 때만, 공개 함수는 던지지 않음", async () => {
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
  // 번호 20자·지문·base64(큰 파일은 나눠서)
  const r1 = env.randomId(), r2 = env.randomId();
  assert.match(r1, ID20);
  assert.notEqual(r1, r2);
  assert.equal(await env.sha256(URL1), createHash("sha256").update(URL1).digest("hex"));
  const big = new Uint8Array(Array.from({ length: 100003 }, (_, i) => (i * 31) % 256));
  assert.equal(await env.sha256(big), sha(Buffer.from(big)));
  assert.equal(env.b64enc(big), Buffer.from(big).toString("base64"));
  assert.deepEqual(env.b64dec(env.b64enc(big)), big);
  assert.equal(env.b64dec("!!!!"), null);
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
  const src = readFileSync(new URL("../handover.js", import.meta.url), "utf8");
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
  assert.ok(html.includes("handover.js?v=2"));
  assert.equal(html.includes("ho-share"), false);
  const sw = readFileSync(new URL("../service-worker.js", import.meta.url), "utf8");
  assert.ok(sw.includes("'./handover.js?v=2'"));
  assert.equal(sw.includes("handover.js?v=1"), false);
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

test("연결 바뀜 — 지문(32비트)이 같은 다른 주소도 새 연결로 보고, 옛 서버용 글은 보내지 않음(감사실장 final)", async () => {
  const s = boot();
  const code = s.staff[0].code;
  // 같은 코드로 지문이 같은 두 주소를 찾음(생일 문제 — 수만 번이면 나옴)
  const seen = new Map();
  let u1 = "", u2 = "";
  for (let i = 0; !u2; i++) {
    const u = `https://script.google.com/macros/s/AKfycbCOLL${i.toString(36).padStart(8, "0")}/exec`;
    const f = P.cfOf(u, raw(code));
    if (seen.has(f)) { u1 = seen.get(f); u2 = u; } else seen.set(f, u);
  }
  assert.equal(P.cfOf(u1, raw(code)), P.cfOf(u2, raw(code)));
  const servers = { [u1]: s, [u2]: s };
  const st = memStore();
  const A = makeClient(s, { servers, store: st });
  await A.connect(code, { url: u1 });
  assert.equal(A.S.sv, svOf(u1));
  A.net.down = true;
  const id = await A.post("첫 주소용 글");
  A.net.down = false;
  // 다른 창이 주소만 바꿈(지문은 같음) → 이 창도 새 연결로 다시 켜고, 첫 주소용 글은 못 보낸 글로
  const W = makeClient(s, { servers, store: st });
  const oldCache = st.get(K.cache);
  assert.equal(W.t.saveCfg({ url: u2, code, place: "" }), "저장했습니다");
  // 첫 주소에서 받아 둔 목록이 남아 있어도(지문이 같아도) 새 주소의 것으로 읽지 않음
  st.set(K.cache, oldCache);
  A.fire(K.cfg);
  assert.deepEqual([A.S.on, A.S.cache, A.S.me], [true, null, null]);
  await A.flush();
  assert.equal(A.S.sv, svOf(u2));
  assert.equal(A.net.calls.some(c => c.url === u2 && c.op === "post"), false);
  assert.equal(hoRows(s).some(r => r[0] === id), false);
  const f = A.t.readFailed2();
  assert.deepEqual([f.length, f[0].id, f[0].msg, f[0].oid, f[0].sv, f[0].sid], [1, id, OTHER_BIND, "p:" + id, svOf(u1), s.staff[0].id]);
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
  st.set(K.outbox, JSON.stringify([ox("post", id, { cf: A.S.runCf, me: s.staff[0].id, sv: SV1, body: "기다리다 끈 글" })]));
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
  assert.ok(A.S.F.att.b64);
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
  A.net.raw = req => req.op === "files" ? { status: 200, text: JSON.stringify({ ok: false, error: "auth" }) } : null;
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

test("못 보낸 글로 옮기기 — 끊긴 뒤 다시 해도 한 건, 원래 서버·사감 표시, 가득 차면 화면에 원문 전체로 보이고 버림, [다시 쓰기]는 20건이어도(감사실장 final)", async () => {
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
  assert.deepEqual(A.t.readFailed2(), [half]);
  // 원래 서버·사감이 다른 못 보낸 글은 그렇다고 보임
  doc.getElementById("ho-btn").click();
  await A.flush();
  assert.ok(doc.allText().includes("(다른 서버·사감용이었음)"));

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
  assert.ok(doc.allText().includes("글 「" + long + "」"));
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
  A.t.editDraft({ body: "새 글" });
  assert.equal(await A.t.submitPost(), "못 보낸 글이 20건입니다 — 못 보낸 글을 먼저 정리해 주세요");
  assert.equal(A.t.cancelCompose(), "");
  await A.flush();
  const e = A.t.readFailed2().find(x => x.id === more[0].id);
  assert.equal(await A.t.openCompose({ body: e.body, place: e.place, from: { id: e.id, at: e.at } }), "");
  const nid = A.S.draft.id;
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
  A.t.editDraft({ body: "저장된 앞부분" });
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
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ ok: true, me, cats: ["양식"], items: [], next: "", oldCats: Array.from({ length: 50 }, (_, i) => "옛" + i), oldMore: true }) });
  t.showTab("file");
  await A.flush();
  A.net.raw = null;
  assert.deepEqual([t.S.F.old.length, t.S.F.oldMore], [50, true]);
  assert.ok(doc.allText().includes("옛 분류가 더 있습니다 — 나머지는 \"전체\"에서 찾으세요"));
  A.net.raw = () => ({ status: 200, text: JSON.stringify({ ok: true, me, cats: ["양식"], items: [], next: "", oldCats: ["옛0"] }) });
  await t.filesLoad(false);
  A.net.raw = null;
  assert.equal(t.S.F.oldMore, false);
  assert.equal(doc.allText().includes("옛 분류가 더 있습니다"), false);
});
