// 백업·복원 안전 시험(WORKLOG-BACKUP-SAFE) — index.html의 저장소·백업 검사·복원(되돌리기 기록 + 한 트랜잭션)·켤 때 정리·한 창 잠금·백업 사본·드라이브 문구를 원문 그대로 잘라, 트랜잭션을 흉내 낸 가짜 IndexedDB·localStorage로 돌린다
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const HTML = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const cut = (from, to) => {
  const a = HTML.indexOf(from), b = HTML.indexOf(to, a + 1);
  assert.ok(a > 0 && b > a, `index.html에서 ${from} … ${to}를 찾지 못함`);
  return HTML.slice(a, b);
};
const flush = async () => { for (let i = 0; i < 80; i++) await new Promise(r => setImmediate(r)); };
const STORE = cut("const DEFAULT_ROSTER_RAW", "/* ===== 유틸 ===== */"); // 기본 명단·항목, 키, 명단·일지 읽기·저장, IndexedDB, 사진 작업 잠금
const CHECK = cut("/* ===== 백업 파일 검사·정규화", "\n/* 방배정 명단 */"); // 백업 검사·복원
const SNAP = cut("/* 백업 (시·분 포함)", "\n\n/* ===== 구글 드라이브 백업"); // 백업 사본·내려받기
const DRIVE = cut("function gd(){", "\n") + "\n" + cut("/* 보관 일수 —", "\nfunction toggleDriveSettings(){"); // 드라이브 올리기·문구
const BOOT = cut("/* 안내 화면 — 여는 중·다른 창·켤 때 정리 실패·복원 중. 인자가", "\nappStart();"); // 안내 화면·청소·켤 때 정리·한 창
const MEMO = cut("/* 메모 목록 누르기", "\nasync function delCurMemo(){"); // 메모 목록 누르기·상세
const CATS = cut("function esc(s){", "\n") + "\n" + cut("function catOptionsHTML(){", "\nfunction buildDemSelect(){"); // 상벌점 항목 선택지
const DK = "dormJournalData_v1", RK = "dormJournalRoster_v1";
const SAME = "기기 내용은 복원 전 그대로입니다";
const OTHER = "관리일지가 다른 창(크롬 탭이나 설치한 앱)에서 열려 있습니다.\n그 창을 닫으면 여기서 열립니다.";
const img = t => "data:image/jpeg;base64," + Buffer.from(t).toString("base64");
const js = v => JSON.stringify(v); // 원문 코드에 값을 넣을 때

// ── 가짜 localStorage — fail(k,v)가 참이면 저장 공간 오류
function fakeLS(init = {}) {
  const m = new Map(Object.entries(init));
  const ls = {
    m, fail: null,
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem(k, v) { v = String(v); if (ls.fail && ls.fail(k, v)) throw Object.assign(new Error("quota"), { name: "QuotaExceededError" }); m.set(k, v); },
    removeItem(k) { m.delete(k); },
    get length() { return m.size; },
  };
  return ls;
}

// ── 가짜 IndexedDB — 트랜잭션마다 작업 사본에 쓰고 완료 때만 한꺼번에 반영(중단이면 하나도 남지 않음), 여러 저장소 트랜잭션·add 충돌·count·getAllKeys·커서
// plan: 쓰기 트랜잭션마다 ok(완료)·abort(요청은 성공한 뒤 중단 = 저장 공간, tx.error QuotaExceededError)·abortx(다른 오류로 중단)·throw(만들기 예외), readFail: 읽기 트랜잭션 실패, openFail: 열기 실패
function fakeIDB() {
  const data = { photos: new Map(), memos: new Map(), meta: new Map() };
  const f = { data, plan: [], readFail: false, openFail: false, opens: 0, ver: 0, made: [], txs: [] };
  const makeDb = () => ({
    objectStoreNames: { contains: n => f.made.includes(n) },
    createObjectStore(n) { f.made.push(n); },
    close() {},
    transaction(stores, mode, opts) {
      stores = [].concat(stores);
      if (f.onTx) f.onTx(stores, mode); // 시험이 트랜잭션을 여는 순간의 앱 상태를 봄
      const rw = mode === "readwrite";
      const how = rw ? f.plan.shift() || "ok" : f.readFail ? "fail" : "ok";
      if (how === "throw") throw Object.assign(new Error("tx"), { name: "InvalidStateError" });
      f.txs.push([stores.join("+"), mode, opts && opts.durability]);
      const work = {}; stores.forEach(s => (work[s] = new Map(data[s])));
      const reqs = []; let aborted = false, finished = false;
      const tx = { oncomplete: null, onabort: null, abort() { if (finished) throw new Error("InvalidStateError"); aborted = true; } };
      const req = run => { const r = { onsuccess: null, onerror: null, result: undefined }; reqs.push([r, run]); return r; };
      tx.objectStore = name => {
        if (!stores.includes(name)) throw new Error("NotFoundError");
        const W = work[name], w = run => { if (!rw) throw new Error("ReadOnlyError"); return req(run); };
        return {
          put: (v, k) => w(() => { W.set(k, v); }),
          add: (v, k) => w(() => { if (W.has(k)) return "ConstraintError"; W.set(k, v); }),
          delete: k => w(() => { W.delete(k); }),
          clear: () => w(() => { W.clear(); }),
          get: k => req(r => { r.result = W.get(k); }),
          count: () => req(r => { r.result = W.size; }),
          getAllKeys: () => req(r => { r.result = [...W.keys()]; }),
          openCursor: () => req(r => {
            for (const [key, value] of [...W.entries()]) r.onsuccess && r.onsuccess({ target: { result: { key, value, continue() {} } } });
            r.onsuccess && r.onsuccess({ target: { result: null } }); return "cursor";
          }),
        };
      };
      setImmediate(() => {
        const end = ok => { finished = true; if (ok) { stores.forEach(s => (data[s] = work[s])); tx.oncomplete && tx.oncomplete(); return; }
          tx.error = how === "abort" ? { name: "QuotaExceededError" } : how === "abortx" ? { name: "UnknownError" } : null; tx.onabort && tx.onabort(); };
        if (aborted) return end(false);
        for (const [r, run] of reqs) {
          if (how === "fail") { r.onerror && r.onerror({ target: r }); return end(false); }
          const err = run(r);
          if (err === "ConstraintError") { r.onerror && r.onerror({ target: r }); return end(false); }
          if (err !== "cursor") r.onsuccess && r.onsuccess({ target: r });
          if (aborted) return end(false);
        }
        end(how === "ok");
      });
      return tx;
    },
  });
  f.open = (name, ver) => {
    f.opens++;
    const r = {};
    setImmediate(() => {
      if (f.openFail) return r.onerror && r.onerror(new Error("open"));
      f.ver = ver; const db = makeDb();
      r.onupgradeneeded && r.onupgradeneeded({ target: { result: db } });
      r.onsuccess && r.onsuccess({ target: { result: db } });
    });
    return r;
  };
  return f;
}

// ── 가짜 Web Locks — 이름 하나에 한 창, ifAvailable이면 못 잡을 때 null, 아니면 풀릴 때까지 기다림
function fakeLocks() {
  const held = new Set(), waiting = [];
  return {
    held,
    request(name, opts, cb) {
      if (typeof opts === "function") { cb = opts; opts = {}; }
      if (held.has(name)) {
        if (opts.ifAvailable) return Promise.resolve().then(() => cb(null));
        return new Promise(res => waiting.push(() => { held.add(name); res(cb({ name })); }));
      }
      held.add(name); return Promise.resolve().then(() => cb({ name }));
    },
    release(name) { held.delete(name); const w = waiting.shift(); if (w) w(); },
  };
}

// ── 앱 한 창 — 원문 코드를 한 맥락에서 돌림(드라이브 함수는 가짜)
function makeApp({ ls = fakeLS(), db = fakeIDB(), locks, confirmOk = true, decodeBad = [], drive = {} } = {}) {
  const toasts = [], calls = [], confirms = [];
  let seq = 0;
  const cls = () => { const s = new Set(); return { add: c => s.add(c), remove: c => s.delete(c), contains: c => s.has(c) }; };
  const els = { "app-gate": { classList: cls() }, "ag-msg": { textContent: "" }, "ag-btn": { style: {}, textContent: "", onclick: null } };
  class Img { set src(v) { setImmediate(() => { if (decodeBad.some(b => v.includes(b))) return this.onerror(); this.naturalWidth = 10; this.naturalHeight = 10; this.onload(); }); } }
  class Reader { readAsText(file) { setImmediate(() => (file.fail ? this.onerror() : this.onload({ target: { result: file.text } }))); } }
  const ctx = vm.createContext({
    localStorage: ls, indexedDB: db, window: {}, navigator: locks ? { locks } : {}, document: { getElementById: id => els[id] || null },
    toast: m => toasts.push(m), confirm: m => (confirms.push(m), confirmOk), uid: () => "G" + ++seq, Image: Img, FileReader: Reader, setImmediate,
    setTimeout: () => calls.push("todoTimer"), location: { reload: () => calls.push("reload") }, curGrade: 1,
    render: () => calls.push("render"), renderTabs() {}, renderRosterStatus() {}, closeOv() {}, openJournal() {}, openCalendar() {},
    checkTodoNotify() {}, autoDriveBackup: () => calls.push("autoDrive"),
    gEnsureFolder: async () => "F", gFindFile: async () => null, gPutFile: async n => ({ name: n }), gCleanOld: (f, k) => calls.push("clean " + k),
    gGetToken: async () => true, renderDriveStatus: n => calls.push("status " + n), ...drive,
  });
  vm.runInContext("let memoSaving=false;\n" + [STORE, CHECK, SNAP, DRIVE, BOOT].join("\n"), ctx);
  const v = s => vm.runInContext(s, ctx);
  return { ctx, v, ls, db, toasts, calls, confirms, els, shown: () => els["app-gate"].classList.contains("show"), msg: () => els["ag-msg"].textContent, btn: () => els["ag-btn"] };
}
const booted = async opts => { const a = makeApp(opts); await a.v("boot()"); await flush(); return a; }; // 기록 지우기는 기다리지 않고 시작하므로 한 번 흘려 보냄
const restore = (a, obj) => a.v(`restoreText(${js(typeof obj === "string" ? obj : js(obj))})`);
const chk = (a, obj) => JSON.parse(a.v(`JSON.stringify(chkBackup(JSON.parse(${js(typeof obj === "string" ? obj : js(obj))})))`));

// 백업 파일 하나(모자란 칸은 기본값)
function backup({ data = {}, roster, photos = {}, memoImgs = {} } = {}) {
  return {
    _app: "dormJournal", _ver: 2, exportedAt: "2026-12-18T00:00:00Z",
    roster: roster === undefined ? { students: [{ hak: "1101", name: "가", grade: 1, room: "201" }, { hak: "1102", name: "나", grade: 1, room: "" }], meta: { source: "백업 명단", count: 2, when: "어제" } } : roster,
    data: { title: "기숙사 관리일지", contacts: {}, demerits: [], counsels: [], journal: [], settings: { supervisor: "감독" }, memos: [], todos: {}, acad: {}, homeleave: null, _catFix1: true, _catFix2: true, ...data },
    photos, memoImgs,
  };
}
// 복원 전 기기 — 판 2 사진 저장소(photos·memos), 세대 없는 일지·명단
function oldDevice({ gdrive } = {}) {
  const oldData = js({ title: "기숙사 관리일지", contacts: { 1201: { phone: "010" } }, demerits: [], counsels: [], journal: [{ id: "j1", kind: "일반", body: "옛 일지", date: "2026-12-01" }],
    cats: { demerit: [], merit: [] }, settings: { supervisor: "옛", ...(gdrive ? { gdrive } : {}) }, homeleave: null, acad: {}, memos: [{ id: "m1", ts: 1, text: "옛 메모", hasImg: true }], todos: {}, _catFix1: true, _catFix2: true });
  const oldRoster = js({ students: [{ hak: "1201", name: "옛", grade: 1, room: "301" }], meta: { source: "옛 명단", count: 1, when: "" } });
  const ls = fakeLS({ [DK]: oldData, [RK]: oldRoster });
  const db = fakeIDB(); db.made.push("photos", "memos");
  db.data.photos.set("1201", img("옛사진")); db.data.memos.set("m1", img("옛그림"));
  return { ls, db, oldData, oldRoster };
}
const NEW = () => backup({ data: { settings: { supervisor: "새", gdrive: { clientId: "백업 것" } }, memos: [{ id: "n1", ts: 9, text: "새 메모", hasImg: true, img: "n1.k" }] },
  photos: { 1101: img("새사진") }, memoImgs: { "n1.k": img("새그림") } });
const unchanged = (d, a) => {
  assert.deepEqual([a.ls.getItem(DK), a.ls.getItem(RK)], [d.oldData, d.oldRoster], "일지·명단 그대로");
  assert.deepEqual([[...a.db.data.photos], [...a.db.data.memos]], [[["1201", img("옛사진")]], [["m1", img("옛그림")]]], "사진·그림 그대로");
};

test("사진 저장소 판 3 — 처음 열 때 meta를 더하고(사진·그림은 그대로), 여러 저장소 쓰기는 strict 한 트랜잭션, 중간 예외면 하나도 남기지 않음", async () => {
  const d = oldDevice(), a = await booted(d);
  assert.deepEqual([d.db.ver, [...d.db.made].sort()], [3, ["memos", "meta", "photos"]]);
  assert.equal(d.db.data.photos.get("1201"), img("옛사진"));
  assert.equal(await a.v(`idbTx(["photos","meta"],tx=>{tx.objectStore("photos").put("x","k");tx.objectStore("meta").put(1,"m")})`), true);
  assert.deepEqual(d.db.txs.at(-1), ["photos+meta", "readwrite", "strict"]);
  assert.equal(await a.v(`idbTx(["photos"],tx=>{tx.objectStore("photos").put("y","k2");throw new Error("x")})`), false);
  assert.equal(d.db.data.photos.has("k2"), false);
  d.db.plan.push("throw");
  assert.equal(await a.v(`idbTx(["photos"],tx=>tx.objectStore("photos").put("y","k3"))`), false, "트랜잭션을 만들지 못해도 false");
  assert.deepEqual(JSON.parse(await a.v("idbCount().then(JSON.stringify)")), { photos: 2, memos: 1 });
  d.db.readFail = true;
  assert.deepEqual([await a.v("idbCount()"), await a.v("idbReadAll()"), await a.v("idbGet('meta','restore')")], [null, null, undefined], "읽지 못하면 0·빈 묶음·없음이 아니라 실패");
});

test("백업 검사 — 받는 칸만 새 객체로(모르는 칸·드라이브 설정은 버림), 숫자 학번·점수는 바꿔 저장, 그림이 없는 펜 표시는 끄고 가리키지 않는 그림은 버림", () => {
  const a = makeApp();
  const c = chk(a, backup({
    data: {
      contacts: { 1101: { phone: "010", flag: "interest", junk: 1 } },
      demerits: [{ id: "d1", hak: 1101, type: "demerit", name: "지각", pt: "2", date: "2026-12-01", by: "감독", extra: "버림", ts: 3 }],
      settings: { supervisor: "감독", gdrive: { clientId: "남의 것" } },
      memos: [{ id: "m1", ts: 5, text: "글", hasImg: true }, { id: "m2", ts: 6, text: "", hasImg: true, img: "m2.k1" }, { id: "m3", ts: 7, text: "그림 없음", hasImg: true }],
      todos: { "2026-12-01": [{ id: "t1", text: "할 일", done: true }], "2028-02-29": [] }, acad: { "12-25": ["성탄절"], "02-29": ["윤일 행사"] }, homeleave: { date: "2026-12-01", source: "s", sheet: "h", map: { 1101: true, 1102: { name: "나" } } },
    },
    photos: { 1101: img("사진") }, memoImgs: { m1: img("그림1"), "m2.k1": img("그림2"), orphan: img("고아") },
  }));
  assert.deepEqual([Object.keys(c.data.acad), Object.keys(c.data.todos), c.unref], [["12-25", "02-29"], ["2026-12-01", "2028-02-29"], [["orphan", img("고아")]]], "해마다 쓰는 02-29·윤년 날짜는 받음, 가리키지 않는 그림은 열리는지 확인할 목록으로만");
  assert.deepEqual(c.data.contacts, { 1101: { phone: "010", flag: "interest" } });
  assert.deepEqual(c.data.demerits, [{ id: "d1", hak: "1101", type: "demerit", name: "지각", pt: 2, date: "2026-12-01", by: "감독", ts: 3 }]);
  assert.deepEqual(c.data.settings, { supervisor: "감독" });
  assert.deepEqual(c.data.memos.map(m => [m.id, m.hasImg, m.img ?? null]), [["m1", true, null], ["m2", true, "m2.k1"], ["m3", false, null]]);
  assert.deepEqual(c.imgs, [["m1", img("그림1")], ["m2.k1", img("그림2")]]);
  assert.deepEqual(c.photos, [["1101", img("사진")]]);
  assert.deepEqual(c.data.todos, { "2026-12-01": [{ id: "t1", text: "할 일", done: true, notified: "" }], "2028-02-29": [] });
  assert.deepEqual(c.data.homeleave.map, { 1101: true, 1102: { name: "나" } });
  assert.deepEqual(c.roster, { students: [{ hak: "1101", name: "가", grade: 1, room: "201" }, { hak: "1102", name: "나", grade: 1, room: "" }], meta: { source: "백업 명단", count: 2, when: "어제" } });
  assert.equal(chk(a, backup({ roster: { students: [] } })).roster, null, "빈 명단이면 지금 명단 유지");
});

test("백업 검사 — 하나라도 어긋나면 이유만 돌려주고 아무것도 받지 않음(학번·ID·키·날짜·그림 값·겹침·프로토타입 이름)", () => {
  const a = makeApp();
  const B = () => backup();
  const cases = [
    ["관리일지 백업 파일이 아닙니다", { ...B(), _app: "x" }],
    ["지원하지 않는 백업 형식입니다", { ...B(), _ver: 1 }],
    ["백업에 일지(data)가 없습니다", { ...B(), data: { contacts: null } }],
    ["연락처 학번", js(B()).replace('"contacts":{}', '"contacts":{"__proto__":{"phone":"1"}}')],
    ["연락처 표시", backup({ data: { contacts: { 1101: { flag: "x" } } } })],
    ["상벌점 학번", backup({ data: { demerits: [{ id: "d1", hak: "11a", type: "demerit", name: "n", pt: 1, date: "2026-12-01" }] } })],
    ["상벌점 ID", backup({ data: { demerits: [{ id: "a\"b", hak: "1101", type: "demerit", name: "n", pt: 1, date: "2026-12-01" }] } })],
    ["상벌점 ID", backup({ data: { demerits: [{ id: "x');alert(1);('", hak: "1101", type: "demerit", name: "n", pt: 1, date: "2026-12-01" }] } })],
    ["상벌점 날짜", backup({ data: { demerits: [{ id: "d1", hak: "1101", type: "demerit", name: "n", pt: 1, date: "2026/12/01" }] } })],
    ["상벌점 ID가 겹칩니다", backup({ data: { demerits: [1, 2].map(() => ({ id: "d1", hak: "1101", type: "merit", name: "n", pt: 1, date: "2026-12-01" })) } })],
    ["메모 ID가 겹칩니다", backup({ data: { memos: [{ id: "a", ts: 1 }, { id: "a", ts: 2 }] } })],
    ["메모 그림 키가 겹칩니다", backup({ data: { memos: [{ id: "a", ts: 1 }, { id: "b", ts: 2, img: "a" }] } })],
    ["메모", backup({ data: { memos: [{ id: "a", ts: 1, hasImg: "true" }] } })],
    ["이전 상벌점 항목 점수", backup({ data: { catsPrev: { demerit: [{ g: "g", name: "n", pt: "x" }], merit: [] } } })],
    ["사진 값", backup({ photos: { 1101: "image/png;base64,AAAA" } })],
    ["사진 값", backup({ photos: { 1101: 7 } })],
    ["사진", (() => { const b = B(); delete b.photos; return b; })()],
    ["사진", { ...B(), photos: null }],
    ["메모 그림", (() => { const b = B(); delete b.memoImgs; return b; })()],
    ["메모 그림", { ...B(), memoImgs: [] }],
    ["학사 일정", backup({ data: { acad: { "12-25": [null] } } })],
    ["명단 정보", backup({ roster: { students: [], meta: 7 } })],
    ["명단", backup({ roster: { students: null } })],
    ["상벌점 항목", backup({ data: { cats: { demerit: [], merit: null } } })],
    ["설정", backup({ data: { settings: null } })],
    ["상벌점", backup({ data: { demerits: [{ id: "d1", hak: "1101", type: "demerit", name: "n", pt: 1, date: "2026-12-01", by: null }] } })],
    ["메모", backup({ data: { memos: [{ id: "a", ts: 1, text: null }] } })],
    ["근무일지 날짜", backup({ data: { journal: [{ id: "j", kind: "k", body: "b", date: "2026-02-30" }] } })],
    ["할 일 날짜", backup({ data: { todos: { "2026-02-29": [] } } })],
    ["학사 일정 날짜", backup({ data: { acad: { "13-01": ["x"] } } })],
    ["학사 일정 날짜", backup({ data: { acad: { "02-30": ["x"] } } })],
    ["사진 학번", js(B()).replace('"photos":{}', `"photos":{"__proto__":${js(img("p"))}}`)],
    ["사진 학번", backup({ photos: { constructor: img("p") } })],
    ["메모 그림 키", backup({ memoImgs: { "<b>": img("p") } })],
    ["메모 그림 값", backup({ memoImgs: { a: "javascript:alert(1)" } })],
    ["명단 학년", backup({ roster: { students: [{ hak: "1101", name: "가", grade: 0, room: "" }] } })],
    ["명단 학번이 겹칩니다", backup({ roster: { students: [{ hak: "1101", name: "가", grade: 1 }, { hak: "1101", name: "나", grade: 1 }] } })],
    ["명단 호실", backup({ roster: { students: [{ hak: "1101", name: "가", grade: 1, room: "<script>" }] } })],
    ["할 일", backup({ data: { todos: { "2026-12-01": [{ id: "t", text: "", done: "yes" }] } } })],
    ["학사 일정 날짜", backup({ data: { acad: { "1-1": ["x"] } } })],
    ["귀가 명단", backup({ data: { homeleave: { map: { 1101: 3 } } } })],
  ];
  for (const [why, b] of cases) {
    const c = chk(a, b);
    assert.ok(typeof c.why === "string" && c.why.includes(why) && !c.data, `${why} — ${JSON.stringify(c).slice(0, 120)}`);
  }
});

test("복원 — 기록(pending) → 일지·명단 → 사진·그림 지우고 쓰기 + 기록 committed를 한 트랜잭션, 이 기기 드라이브 설정 유지, 기록은 다음 복원 때까지 남김", async () => {
  const d = oldDevice({ gdrive: { clientId: "이 기기", auto: true } }), a = await booted(d);
  await restore(a, NEW());
  const rec = d.db.data.meta.get("restore"), G = rec.gen;
  const nd = JSON.parse(d.ls.getItem(DK)), nr = JSON.parse(d.ls.getItem(RK));
  assert.deepEqual([rec.state, nd._rgen, nr._rgen, nd.settings.gdrive.clientId, nd.settings.supervisor], ["committed", G, G, "이 기기", "새"]);
  assert.deepEqual([[...d.db.data.photos], [...d.db.data.memos]], [[["1101", img("새사진")]], [["n1.k", img("새그림")]]]);
  assert.deepEqual([rec.oldData, rec.oldRoster, rec.newData, rec.newRoster], [d.oldData, d.oldRoster, d.ls.getItem(DK), d.ls.getItem(RK)]);
  assert.deepEqual(d.db.txs.filter(t => t[1] === "readwrite").map(t => t[0]), ["meta", "photos+memos+meta"]);
  assert.deepEqual([a.v("DB.memos[0].id"), a.v("STUDENTS.length"), a.v("rosterGen"), a.v("restoring"), a.shown(), a.toasts.at(-1)], ["n1", 2, G, false, false, "복원 완료 — 달력에서 날짜를 선택하세요"]);
  assert.ok(a.confirms[0].includes("사진 1장 · 메모 그림 1장") && a.confirms[0].includes("지금 기기의 일지와 사진 1장·메모 그림 1장"));
  await booted(d);
  assert.deepEqual([d.db.data.meta.get("restore"), d.ls.getItem(DK)], [rec, rec.newData], "다음에 켤 때 세대가 맞아도 기록은 그대로(결정 10)");
  // 일지가 디스크에 늦게 남아 비정상 종료로 옛 일지·명단이 돌아온 경우 — 남겨 둔 기록으로 다음에 켤 때 새것으로 맞춤(사진·그림은 이미 새것)
  d.ls.m.set(DK, d.oldData); d.ls.m.set(RK, d.oldRoster);
  const b = await booted(d);
  assert.deepEqual([d.ls.getItem(DK), d.ls.getItem(RK), b.v("DB.memos[0].id"), [...d.db.data.photos.keys()]], [rec.newData, rec.newRoster, "n1", ["1101"]]);
  b.v("DB.journal.push({id:'a',kind:'일반',body:'복원 뒤 씀',date:'2026-12-18'}); save()"); // 이어 쓴 일지도 세대를 지님 — 다음에 켤 때 지워지지 않음
  const after = d.ls.getItem(DK); await booted(d);
  assert.deepEqual([d.ls.getItem(DK), JSON.parse(after)._rgen], [after, G]);
  b.ctx.uid = () => "G-next"; await restore(b, NEW());
  assert.deepEqual([d.db.data.meta.get("restore").gen, d.db.data.meta.get("restore").state], ["G-next", "committed"], "다음 복원이 기록을 덮어씀");
});

test("복원 — 드라이브 설정이 없던 기기는 백업 것도 받지 않음, 명단 없는 백업은 지금 명단에 새 세대를 붙여 씀", async () => {
  const d = oldDevice(), a = await booted(d);
  await restore(a, { ...NEW(), roster: null });
  const nd = JSON.parse(d.ls.getItem(DK)), nr = JSON.parse(d.ls.getItem(RK)), G = d.db.data.meta.get("restore").gen;
  assert.deepEqual([nd.settings, nr.students.map(s => s.hak), nr._rgen], [{ supervisor: "새" }, ["1201"], G]);
});

test("복원 — 확인에서 취소·파일 오류·검사 실패·열 수 없는 그림·사진 저장소 읽기 실패면 아무것도 바꾸지 않음(그림 확인 진행은 20장마다)", async () => {
  let d = oldDevice(), a = await booted({ ...d, confirmOk: false });
  await restore(a, NEW()); unchanged(d, a);
  assert.equal(d.db.data.meta.size, 0);
  d = oldDevice(); a = await booted(d);
  await restore(a, "{깨짐");
  await restore(a, { ...NEW(), _ver: 1 });
  unchanged(d, a);
  assert.deepEqual(a.toasts, ["복원 실패: 백업 파일(JSON)이 아닙니다 — " + SAME, "복원 실패: 지원하지 않는 백업 형식입니다 — " + SAME]);
  d = oldDevice(); a = await booted({ ...d, decodeBad: [Buffer.from("새그림").toString("base64")] });
  await restore(a, NEW()); unchanged(d, a);
  assert.deepEqual(a.toasts, [`복원 실패: 열 수 없는 그림이 있습니다(n1.k) — ${SAME}`]);
  d = oldDevice(); a = await booted(d); d.db.readFail = true;
  await restore(a, NEW()); d.db.readFail = false; unchanged(d, a);
  assert.deepEqual(a.toasts, ["복원 실패: 사진 저장소를 읽지 못했습니다 — " + SAME]);
  d = oldDevice(); a = await booted(d);
  const photos = {}; for (let i = 0; i < 40; i++) photos[String(1100 + i)] = img("p" + i);
  await restore(a, { ...NEW(), photos });
  assert.deepEqual(a.toasts.filter(t => t.startsWith("그림 확인")), ["그림 확인 20/41", "그림 확인 40/41"]);
});

test("복원 실패 — 기록을 못 쓰면 아무것도 안 바꿈, 일지·명단 쓰기 실패·사진 트랜잭션 중단·예외면 두 키를 옛것으로 되돌리고 사진·그림은 그대로(기록은 pending으로 남아 다음에 켤 때 옛 세대인지 봄), 저장 공간이 아닌 오류는 저장 공간이라 하지 않음", async () => {
  let d = oldDevice(), a = await booted(d);
  d.db.plan.push("abort");
  await restore(a, NEW()); unchanged(d, a);
  assert.deepEqual([d.db.data.meta.size, a.v("restoring"), a.shown(), a.toasts.at(-1)], [0, false, false, "복원 실패: 사진 저장소에 쓰지 못했습니다(저장 공간) — " + SAME]);
  d = oldDevice(); a = await booted(d); d.db.plan.push("abortx");
  await restore(a, NEW()); unchanged(d, a);
  assert.equal(a.toasts.at(-1), "복원 실패: 사진 저장소에 쓰지 못했습니다 — " + SAME, "기록 쓰기가 다른 오류로 중단");
  for (const [name, setup, msg] of [
    ["일지 쓰기 실패", d => (d.ls.fail = (k, v) => v.includes('"_rgen":"G')), "저장 공간이 모자랍니다"],
    ["명단만 쓰기 실패", d => (d.ls.fail = (k, v) => k === RK && v.includes('"_rgen":"G')), "저장 공간이 모자랍니다"],
    ["사진 트랜잭션 중단(저장 공간)", d => d.db.plan.push("ok", "abort"), "사진 저장소에 쓰지 못했습니다(저장 공간)"],
    ["사진 트랜잭션 중단(다른 오류)", d => d.db.plan.push("ok", "abortx"), "사진 저장소에 쓰지 못했습니다"],
    ["사진 트랜잭션 예외(연결 끊김)", d => d.db.plan.push("ok", "throw"), "사진 저장소에 쓰지 못했습니다"],
  ]) {
    d = oldDevice(); a = await booted(d); setup(d);
    await restore(a, NEW()); d.ls.fail = null;
    unchanged(d, a);
    assert.deepEqual([d.db.data.meta.get("restore").state, a.v("restoring"), a.shown(), a.toasts.at(-1)], ["pending", false, false, `복원 실패: ${msg} — ${SAME}`], name);
    assert.deepEqual([a.v("DB.journal[0].body"), a.v("STUDENTS[0].hak"), a.v("save()")], ["옛 일지", "1201", true], name + " — 화면 일지는 옛것 그대로, 저장도 됨");
    const after = d.ls.getItem(DK);
    await booted(d);
    assert.deepEqual([d.db.data.meta.get("restore").state, d.ls.getItem(DK)], ["pending", after], name + " — 다음에 켤 때 옛 세대 그대로면 그대로(기록은 남김)");
  }
});

test("복원 실패 — 되돌리기도 저장 공간으로 실패하면 화면을 막고(다시 열기), 다시 열면 기록으로 복원 전으로 되돌림, 막힌 동안 일지를 쓰지 않음", async () => {
  const d = oldDevice(), a = await booted(d);
  d.ls.fail = (k, v) => { if (v.includes('"_rgen":"G')) d.ls.dead = true; return d.ls.dead; };
  await restore(a, NEW());
  assert.deepEqual([a.shown(), a.msg(), a.btn().textContent, a.v("restoring"), d.ls.getItem(DK)], [true, "복원을 되돌리지 못했습니다(저장 공간).\n앱을 다시 열면 복원 전으로 되돌립니다.\n복원 실패 원인: 저장 공간이 모자랍니다", "다시 열기", true, null], "처음 실패 원인도 함께");
  assert.equal(a.v("save()"), false);
  assert.equal(a.toasts.at(-1), "복원 중입니다 — 끝난 뒤 다시 해 주세요");
  a.btn().onclick(); assert.deepEqual(a.calls.filter(c => c === "reload"), ["reload"]);
  d.ls.fail = null;
  const b = await booted(d);
  assert.deepEqual([d.ls.getItem(DK), d.ls.getItem(RK), d.db.data.meta.get("restore").state, b.v("appReady"), b.v("DB.journal[0].body")], [d.oldData, d.oldRoster, "pending", true, "옛 일지"]);
  await booted(d);
  assert.deepEqual([d.db.data.meta.get("restore").state, d.ls.getItem(DK)], ["pending", d.oldData], "그 뒤에 켤 때도 옛것 그대로, 기록은 남김");
});

test("켤 때 정리 — 끊긴 복원(pending)은 옛것, 확정된 복원(committed)은 새것으로 맞추고, 그 뒤 이어 쓴 내용(같은 세대)은 지우지 않음, 키가 없으면 세대 없음과 다르게 봄, 기록은 늘 남김", async () => {
  const oldData = js({ contacts: {}, journal: [{ id: "j", kind: "k", body: "옛", date: "2026-12-01" }] }), oldRoster = js({ students: [{ hak: "1201", name: "옛", grade: 1, room: "" }], meta: {} });
  const newData = js({ contacts: {}, journal: [{ id: "j", kind: "k", body: "새", date: "2026-12-01" }], _rgen: "G9" }), newRoster = js({ students: [{ hak: "1101", name: "새", grade: 1, room: "" }], meta: {}, _rgen: "G9" });
  const rec = state => ({ state, gen: "G9", oldData, oldRoster, newData, newRoster });
  const run = async (state, ls) => { const db = fakeIDB(); db.data.meta.set("restore", rec(state)); const a = await booted({ ls: fakeLS(ls), db }); return { a, db }; };
  let { a, db } = await run("pending", { [DK]: newData, [RK]: newRoster });
  assert.deepEqual([a.ls.getItem(DK), a.ls.getItem(RK), db.data.meta.has("restore"), a.v("DB.journal[0].body")], [oldData, oldRoster, true, "옛"], "pending + 새 일지(트랜잭션 전 끊김) → 옛것으로, 기록은 남김");
  ({ a, db } = await run("committed", { [DK]: oldData, [RK]: oldRoster }));
  assert.deepEqual([a.ls.getItem(DK), a.ls.getItem(RK), db.data.meta.has("restore"), a.v("rosterGen")], [newData, newRoster, true, "G9"], "committed + 옛 일지 → 새것으로");
  ({ a, db } = await run("pending", { [RK]: oldRoster }));
  assert.deepEqual([a.ls.getItem(DK), db.data.meta.has("restore")], [oldData, true], "pending + 일지 키 없음(되돌리던 중 끊김) → 세대 없는 옛 일지와 다름: 다시 씀");
  const edited = js({ contacts: {}, journal: [{ id: "j", kind: "k", body: "되돌린 뒤 고침", date: "2026-12-01" }] });
  ({ a, db } = await run("pending", { [DK]: edited, [RK]: oldRoster }));
  assert.deepEqual([a.ls.getItem(DK), db.data.meta.has("restore")], [edited, true], "되돌린 뒤 이어 쓴 일지(같은 옛 세대)는 그대로, 기록도 그대로");
  const edited2 = js({ contacts: {}, journal: [], _rgen: "G9" }), roster2 = js({ students: [{ hak: "1301", name: "바꾼 명단", grade: 1, room: "" }], meta: {}, _rgen: "G9" });
  ({ a, db } = await run("committed", { [DK]: edited2, [RK]: roster2 }));
  assert.deepEqual([a.ls.getItem(DK), a.ls.getItem(RK), db.data.meta.has("restore")], [edited2, roster2, true], "복원 뒤 고친 일지·바꾼 명단(같은 새 세대)은 그대로");
  assert.equal(db.txs.filter(t => t[1] === "readwrite" && t[0] === "meta").length, 0, "기록을 지우는 쓰기가 없음");
});

test("켤 때 정리 — 다시 쓰기가 저장 공간으로 실패하면 시작하지 않고 [다시 시도], 사진 저장소를 읽지 못해도 [다시 시도], 모르는 모양 기록은 지우고 시작", async () => {
  const oldData = js({ contacts: {}, journal: [] }), newData = js({ contacts: {}, journal: [], _rgen: "G9" });
  const ls = fakeLS({ [DK]: newData }), db = fakeIDB();
  db.data.meta.set("restore", { state: "pending", gen: "G9", oldData, oldRoster: null, newData, newRoster: js({ students: [], _rgen: "G9" }) });
  ls.fail = () => true;
  const a = await booted({ ls, db });
  assert.deepEqual([a.shown(), a.msg(), a.btn().textContent, a.v("appReady"), a.calls.includes("render")], [true, "복원을 되돌리는 중 저장 공간이 모자랍니다.", "다시 시도", false, false]);
  ls.fail = null; a.btn().onclick(); await flush();
  assert.deepEqual([a.v("appReady"), a.shown(), ls.getItem(DK), ls.getItem(RK), a.calls.includes("render")], [true, false, oldData, null, true]);
  const db2 = fakeIDB(); db2.openFail = true;
  const b = await booted({ db: db2 });
  assert.deepEqual([b.shown(), b.msg(), b.btn().textContent, b.v("appReady")], [true, "사진 저장소를 열 수 없습니다.", "다시 시도", false]);
  db2.openFail = false; b.btn().onclick(); await flush();
  assert.equal(b.v("appReady"), true);
  const cur = js({ contacts: {}, memos: [], _rgen: "Gx" });
  for (const bad of [{ state: "x" }, { state: "x", gen: "G9", oldData, oldRoster: null, newData, newRoster: newData }, { state: "pending", gen: "", oldData, oldRoster: null, newData, newRoster: newData }, "문자열"]) {
    const db3 = fakeIDB(); db3.data.meta.set("restore", bad); db3.data.memos.set("고아", img("g"));
    const c = await booted({ db: db3, ls: fakeLS({ [DK]: cur }) });
    assert.deepEqual([db3.data.meta.has("restore"), c.ls.getItem(DK), db3.data.memos.has("고아"), typeof db3.data.meta.get("orphans")?.["고아"], c.v("appReady")], [false, cur, true, "number", true], "모르는 모양 기록은 쓰지 않고 지움, 고아 그림은 처음 본 때만 적고 지우지 않음 — " + JSON.stringify(bad).slice(0, 40));
  }
  const c = await booted();
  assert.deepEqual([c.v("save()"), makeApp().v("save()")], [true, false], "켤 때 정리 전에는 일지를 쓰지 않음");
});

test("켤 때 청소(결정 10) — 어느 메모도 가리키지 않는 그림은 처음 본 때를 적고 24시간 넘게 계속 안 쓰일 때만 지움, 다시 쓰이면 표시를 지움, 일지를 못 읽거나 모르는 모양·표시를 못 읽으면 아무것도 안 함, 창 겹침 보호가 없으면 하지 않음", async () => {
  const H = 36e5, NOW = 1_800_000_000_000;
  const memos = [{ id: "m1", ts: 1, hasImg: true }, { id: "m2", ts: 2, hasImg: true, img: "m2.k2" }];
  const mk = (dataStr, marks) => { const db = fakeIDB(); ["m1", "m2", "m2.k2", "zz"].forEach(k => db.data.memos.set(k, img(k))); if (marks !== undefined) db.data.meta.set("orphans", marks); return { ls: fakeLS({ [DK]: dataStr }), db, now: NOW }; };
  const boot = async s => { const a = makeApp(s); a.ctx.NOWV = () => s.now; a.v("Date.now=()=>NOWV()"); a.v("noLocks=false"); a.v("boot()"); await flush(); return a; };
  let s = mk(js({ contacts: {}, memos })); await boot(s);
  assert.deepEqual([[...s.db.data.memos.keys()], { ...s.db.data.meta.get("orphans") }], [["m1", "m2", "m2.k2", "zz"], { m2: NOW, zz: NOW }], "처음 보면 지우지 않고 때만 적음");
  s.now = NOW + 23 * H; await boot(s);
  assert.deepEqual([s.db.data.memos.size, { ...s.db.data.meta.get("orphans") }], [4, { m2: NOW, zz: NOW }], "24시간 전에는 그대로(때를 새로 쓰지 않음)");
  s.now = NOW + 24 * H; await boot(s);
  assert.deepEqual([[...s.db.data.memos.keys()], { ...s.db.data.meta.get("orphans") }], [["m1", "m2.k2"], {}], "24시간 넘게 계속 안 쓰이면 지움, 표시도 지움");
  assert.equal(s.db.txs.filter(t => t[1] === "readwrite").at(-1)[0], "memos+meta", "지우기·표시는 한 트랜잭션");
  // 다시 쓰이는 그림(비정상 종료로 옛 참조가 돌아옴)은 지우지 않고 표시를 지움
  s = mk(js({ contacts: {}, memos: [...memos, { id: "zz", ts: 3, hasImg: true }] }), { zz: NOW - 48 * H, m2: NOW - 48 * H }); await boot(s);
  assert.deepEqual([[...s.db.data.memos.keys()], { ...s.db.data.meta.get("orphans") }], [["m1", "m2.k2", "zz"], {}]);
  // 미래 시각(시계가 거꾸로)·숫자 아님은 처음 본 것으로, 다른 키 표시는 무시
  s = mk(js({ contacts: {}, memos }), { m2: NOW + 99 * H, zz: "x", gone: NOW - 99 * H }); await boot(s);
  assert.deepEqual([s.db.data.memos.size, { ...s.db.data.meta.get("orphans") }], [4, { m2: NOW, zz: NOW }]);
  // 고아가 없고 표시도 없으면 쓰지 않음
  s = mk(js({ contacts: {}, memos: [...memos, { id: "zz", ts: 3, hasImg: true }, { id: "m2x", ts: 4, hasImg: true, img: "m2" }] })); await boot(s);
  assert.deepEqual([s.db.data.meta.has("orphans"), s.db.txs.filter(t => t[1] === "readwrite").length], [false, 0]);
  for (const bad of ["{깨짐", js({ contacts: {}, memos: [null] }), js({ contacts: {}, memos: "x" })]) {
    s = mk(bad, { zz: NOW - 48 * H }); await boot(s);
    assert.deepEqual([s.db.data.memos.size, { ...s.db.data.meta.get("orphans") }], [4, { zz: NOW - 48 * H }], bad);
  }
  s = mk(js({ contacts: {}, memos }), { zz: NOW - 48 * H });
  const a0 = makeApp(s); a0.ctx.NOWV = () => s.now; a0.v("Date.now=()=>NOWV()"); a0.v("noLocks=false");
  a0.v("idbGet=async()=>undefined"); // 표시를 못 읽음 → 아무것도 안 함(sweep만 부름)
  await a0.v("sweepMemoImgs()");
  assert.deepEqual([s.db.data.memos.size, s.db.txs.filter(t => t[1] === "readwrite").length], [4, 0], "표시를 읽지 못하면 지우지도 쓰지도 않음");
  s = mk(js({ contacts: {}, memos }), { zz: NOW - 48 * H });
  const a = makeApp(s); a.ctx.NOWV = () => s.now; a.v("Date.now=()=>NOWV()"); a.v("appStart()"); await flush();
  assert.deepEqual([a.v("noLocks"), a.v("appReady"), s.db.data.memos.size, { ...s.db.data.meta.get("orphans") }], [true, true, 4, { zz: NOW - 48 * H }], "창 겹침 보호가 없으면 지우지도 표시하지도 않음");
});

test("한 창만 — 다른 창이 열려 있으면 안내만 보이고 사진 저장소도 열지 않음, 그 창이 닫히면 시작, 잠금을 쓸 수 없는 브라우저는 열되 복원을 막음", async () => {
  const locks = fakeLocks();
  const first = makeApp({ locks }); first.v("appStart()"); await flush();
  assert.deepEqual([first.v("appReady"), first.v("noLocks"), locks.held.has("worklog-han-app")], [true, false, true]);
  const second = makeApp({ locks }); second.v("appStart()"); await flush();
  assert.deepEqual([second.shown(), second.msg(), second.btn().style.display, second.v("appReady"), second.db.opens], [true, OTHER, "none", false, 0]);
  locks.release("worklog-han-app"); await flush();
  assert.deepEqual([second.v("appReady"), second.shown()], [true, false]);
  const rej = makeApp({ locks: { request: () => Promise.reject(new Error("SecurityError")) } }); rej.v("appStart()"); await flush();
  assert.deepEqual([rej.v("noLocks"), rej.v("appReady")], [true, true]);
  const ev = { target: { files: [{ text: js(NEW()) }], value: "x" } };
  rej.ctx.ev = ev; rej.v("doRestore(ev)"); await flush();
  assert.deepEqual([rej.toasts, ev.target.value, rej.db.data.meta.size], [["이 브라우저는 창 겹침 보호가 없어 복원을 쓸 수 없습니다 — 크롬 최신판에서 해 주세요"], "", 0]);
});

test("복원 파일 고르기 — 메모 저장·다른 사진 작업 중이면 읽지 않음, 파일을 못 읽으면 알리고 잠금을 풂, 읽는 동안 '복원' 잠금을 쥠", async () => {
  const d = oldDevice(), a = await booted({ ...d, locks: undefined });
  a.v("noLocks=false");
  const pick = file => { const ev = { target: { files: [file], value: "x" } }; a.ctx.ev = ev; a.v("doRestore(ev)"); return ev; };
  a.v("memoSaving=true"); let ev = pick({ text: js(NEW()) }); await flush();
  assert.deepEqual([a.toasts.at(-1), ev.target.value, a.v("photoBusy")], ["메모를 저장하는 중입니다 — 끝난 뒤 다시 해 주세요", "", ""]);
  a.v("memoSaving=false; photoBusy='사진팩'"); ev = pick({ text: js(NEW()) }); await flush();
  assert.deepEqual([a.toasts.at(-1), a.v("photoBusy")], ["사진을 가져오는 중입니다 — 끝난 뒤 다시 해 주세요", "사진팩"]);
  a.v("photoBusy=''"); ev = pick({ fail: true }); await flush();
  assert.deepEqual([a.toasts.at(-1), ev.target.value, a.v("photoBusy")], ["복원 실패: 파일을 읽지 못했습니다 — " + SAME, "", ""]);
  unchanged(d, a);
  ev = pick({ text: js(NEW()) });
  assert.equal(a.v("photoBusy"), "복원");
  assert.equal(await a.v("snapBackup()"), "busy", "복원하는 동안 백업 사본을 만들지 않음");
  await flush();
  assert.deepEqual([a.v("photoBusy"), a.toasts.at(-1), d.db.data.meta.get("restore").state], ["", "복원 완료 — 달력에서 날짜를 선택하세요", "committed"]);
});

test("새 기기(키 없음) 복원이 실패해도 — 지금 상태를 먼저 써 두어, 되돌린 뒤 이어 쓴 일지·명단이 다음에 켤 때 지워지지 않음", async () => {
  const db = fakeIDB(), ls = fakeLS(), a = await booted({ ls, db });
  db.plan.push("ok", "abort");
  await restore(a, NEW());
  const rec = db.data.meta.get("restore");
  assert.deepEqual([rec.state, typeof rec.oldData, typeof rec.oldRoster, ls.getItem(DK) === rec.oldData, ls.getItem(RK) === rec.oldRoster], ["pending", "string", "string", true, true]);
  a.v("DB.journal.push({id:'x',kind:'일반',body:'되돌린 뒤 씀',date:'2026-12-18'}); save()");
  a.ctx.pend = [{ hak: "1401", name: "새로 올린 명단", grade: 1, room: "" }];
  a.v("pendingRoster=null"); // 명단 교체 함수 대신 같은 모양으로 씀(세대 이어 쓰기)
  a.v("localStorage.setItem(ROSTER_KEY,JSON.stringify({students:pend,meta:rosterMeta,_rgen:rosterGen}))");
  const d1 = ls.getItem(DK), r1 = ls.getItem(RK);
  await booted({ ls, db });
  assert.deepEqual([db.data.meta.get("restore").state, ls.getItem(DK), ls.getItem(RK)], ["pending", d1, r1]);
  assert.ok(d1.includes("되돌린 뒤 씀"));
});

test("백업 사본 — 메모 저장·사진 작업 중이면 만들지 않음, '백업' 잠금 안에서 한 읽기로 끝까지 읽었을 때만, 메모가 가리키는 그림만, 만든 사본은 복원 검사를 통과", async () => {
  const ls = fakeLS({ [DK]: js({ contacts: {}, memos: [{ id: "m1", ts: 1, hasImg: true }, { id: "m2", ts: 2, hasImg: true, img: "m2.k" }, { id: "m3", ts: 3, hasImg: false }] }) });
  const db = fakeIDB(); [["m1", "a"], ["m2.k", "b"], ["m3", "c"], ["zz", "d"]].forEach(([k, t]) => db.data.memos.set(k, img(t))); db.data.photos.set("1101", img("p"));
  const a = await booted({ ls, db });
  a.v("memoSaving=true"); assert.equal(await a.v("snapBackup()"), "busy"); a.v("memoSaving=false");
  a.v("photoBusy='사진'"); assert.equal(await a.v("snapBackup()"), "busy"); assert.equal(a.v("photoBusy"), "사진"); a.v("photoBusy=''");
  db.readFail = true; assert.equal(await a.v("snapBackup()"), null); assert.equal(a.v("photoBusy"), ""); db.readFail = false;
  const p = a.v("snapBackup()");
  assert.equal(a.v("photoBusy"), "백업", "읽는 동안 사진·복원·메모 저장을 막음");
  assert.equal(a.v("photoLock('사진팩')"), false);
  const b = await p;
  assert.equal(a.v("photoBusy"), "");
  const o = JSON.parse(b.json);
  assert.deepEqual([b.nPhotos, b.miss, Object.keys(o.memoImgs), Object.keys(o.photos), o._ver, o._app], [1, 0, ["m1", "m2.k"], ["1101"], 2, "dormJournal"]);
  const c = chk(a, b.json);
  assert.deepEqual([c.why, c.imgs.map(x => x[0]), c.photos.length], [undefined, ["m1", "m2.k"], 1], "내 백업은 복원 검사를 통과");
  // 결정 13 — 펜 표시 메모의 그림이 기기에 없어도 사본은 만들되 몇 장 빠졌는지 셈, 직접 누른 백업은 알림
  db.data.memos.delete("m2.k");
  const b2 = await a.v("snapBackup()");
  assert.deepEqual([b2.miss, Object.keys(JSON.parse(b2.json).memoImgs)], [1, ["m1"]]);
  assert.equal(a.v("missNote")(b2), " · 메모 그림 1장이 기기에 없어 백업에 빠졌습니다");
  assert.equal(a.v("missNote")(b), "");
  a.ctx.Blob = class {}; a.ctx.URL = { createObjectURL: () => "u", revokeObjectURL() {} }; a.ctx.document.createElement = () => ({ click() {} }); a.ctx.nowStamp = () => "t";
  await a.v("doBackup()");
  assert.ok(a.toasts.at(-1).startsWith("백업 완료") && a.toasts.at(-1).endsWith(" · 메모 그림 1장이 기기에 없어 백업에 빠졌습니다"), a.toasts.at(-1));
});

test("드라이브 백업 — 날짜 이름은 사본을 만든 때, 두 파일에 같은 사본, 날짜 파일 실패·작업 중·읽기 실패·인증 만료는 각각 알림, 자동은 조용히, 한 번에 하나", async () => {
  const set = gd => fakeLS({ [DK]: js({ contacts: {}, memos: [], settings: { supervisor: "", gdrive: { clientId: "c", ...gd } } }) });
  const puts = [];
  const mk = async (drive = {}, gd = {}) => { puts.length = 0; return booted({ ls: set(gd), drive: { gPutFile: async (n, body) => { puts.push([n, body]); return { name: n }; }, ...drive } }); };
  let a = await mk({}, { keepDays: 7 });
  await a.v("driveBackupNow(true)");
  const day = puts[1][0], t = new Date();
  assert.equal(day, `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}.json`, "날짜 이름은 사본을 만든 날");
  assert.deepEqual([puts.map(p => p[0])[0], puts[0][1] === puts[1][1], a.toasts.at(-1), a.calls.filter(c => c.startsWith("clean"))], ["최신.json", true, "드라이브 업로드 완료: " + day, ["clean 7"]]);
  for (const [k, want] of [["abc", 30], [0, 30], [3651, 30], [1.5, 30], ["14", 14], [3650, 3650], [1, 1]]) {
    a = await mk({}, { keepDays: k });
    assert.equal(a.v("keepDaysOf()"), want, String(k));
  }
  a = await mk({ gPutFile: async (n, body) => { puts.push([n, body]); if (n !== "최신.json") throw new Error("net"); return { name: n }; } });
  await a.v("driveBackupNow(true)");
  assert.deepEqual([a.toasts.at(-1), a.calls.filter(c => c.startsWith("clean"))], [`최신.json만 바뀌고 날짜 파일(${puts[1][0]})은 올리지 못했습니다 — 연결 확인 뒤 다시 해 주세요`, []]);
  a = await mk(); a.v("photoBusy='사진팩'"); await a.v("driveBackupNow(true)");
  assert.deepEqual([a.toasts.at(-1), puts.length], ["사진·메모 작업 중입니다 — 끝난 뒤 다시 해 주세요", 0]);
  a = await mk(); a.db.readFail = true; await a.v("driveBackupNow(true)");
  assert.deepEqual([a.toasts.at(-1), puts.length], ["사진·그림을 읽지 못해 백업하지 않았습니다 — 잠시 뒤 다시 해 주세요", 0]);
  a = await mk({ gFindFile: async () => { throw new Error("auth"); } }); await a.v("driveBackupNow(true)");
  assert.equal(a.toasts.at(-1), "구글 인증이 끝났습니다 — [구글 연결]을 다시 눌러 주세요");
  a = await mk({ gFindFile: async () => { throw new Error("net"); } }); await a.v("driveBackupNow(true)");
  assert.equal(a.toasts.at(-1), "업로드 실패 — 연결/권한 확인");
  a = await mk({ gFindFile: async () => { throw new Error("net"); } }); const n = a.toasts.length; await a.v("driveBackupNow(false)");
  assert.equal(a.toasts.length, n, "자동 백업은 실패해도 조용히");
  a = await mk();
  const one = a.v("driveBackupNow(true)"), two = a.v("driveBackupNow(true)");
  await one; await two;
  assert.deepEqual([puts.length, a.toasts.includes("드라이브 백업이 이미 진행 중입니다"), a.v("driveBusy")], [2, true, false]);
});

test("메모 목록·상세 — 메모 ID를 HTML 속성·인라인 이벤트에 넣지 않고 데이터로 넘김, 그림은 img 속성으로만", async () => {
  for (const f of ["function renderMemoList(){", "function renderJrMemoPanel(){"]) {
    const src = cut(f, "\n}\n");
    assert.ok(!/onclick/.test(src) && src.includes('data-i="${i}"') && src.includes("memoListClicks(box,"), f);
  }
  const shown = [], handlers = [], body = { innerHTML: "", kids: [], appendChild(x) { this.kids.push(x); } };
  const evil = "x');alert(1);('", data = 'data:image/png;base64,AAAA" onerror="alert(1)';
  const ctx = vm.createContext({
    DB: { memos: [{ id: evil, ts: 1, text: "", hasImg: true }] }, memoSaving: false, curMemoId: null, memoStamp: () => "t", esc: s => String(s), showOv: id => shown.push(id),
    memoImgKey: m => m.img || m.id, memoImgGet: async k => (k === evil ? data : null),
    document: { getElementById: id => (id === "memoview-body" ? body : { textContent: "" }), createElement: tag => ({ tag }) },
  });
  vm.runInContext(MEMO, ctx);
  const box = { querySelectorAll: () => [{ dataset: { i: "0" }, addEventListener: (t, f) => handlers.push([t, f]) }, { dataset: { i: "5" }, addEventListener: (t, f) => handlers.push([t, f]) }] };
  ctx.box = box; vm.runInContext("memoListClicks(box,'.memo-item')", ctx);
  assert.deepEqual(handlers.map(h => h[0]), ["click"], "없는 번호는 건너뜀");
  await handlers[0][1](); await flush();
  assert.deepEqual([shown, body.kids.map(k => [k.tag, k.src, k.className]), body.innerHTML.includes("onerror")], [["ov-memoview"], [["img", data, "memoview-img"]], false]);
});

test("되돌리기·켤 때 다시 쓰기 — 두 키를 먼저 지워 공간을 비운 뒤 옛것을 씀(옛 일지가 크고 새 명단이 커도 되돌림)", async () => {
  const big = d => { d.oldData = js({ ...JSON.parse(d.oldData), journal: Array.from({ length: 300 }, (_, i) => ({ id: "j" + i, kind: "일반", body: "옛 일지 ".repeat(10), date: "2026-12-01" })) }); d.ls.m.set(DK, d.oldData); return d; };
  const students = Array.from({ length: 300 }, (_, i) => ({ hak: String(1000 + i), name: "새 학생", grade: 1, room: "201" }));
  const B = { ...NEW(), roster: { students, meta: { source: "큰 명단" } } };
  const dry = big(oldDevice()), a0 = await booted(dry); await restore(a0, B); // 크기만 잼
  const Dn = dry.ls.getItem(DK).length, Rn = dry.ls.getItem(RK).length, Do = dry.oldData.length, Ro = dry.oldRoster.length;
  const LIMIT = Math.max(Do + Ro, Dn + Rn) + 50;
  assert.ok(Do + Rn > LIMIT, "옛 일지 + 새 명단은 넘쳐야 시험이 됨");
  const quota = ls => (k, v) => [...ls.m].filter(([x]) => x !== k).reduce((s, [, y]) => s + y.length, 0) + v.length > LIMIT;
  const d = big(oldDevice()), a = await booted(d);
  d.ls.fail = quota(d.ls); d.db.plan.push("ok", "abort");
  await restore(a, B);
  assert.deepEqual([d.ls.getItem(DK) === d.oldData, d.ls.getItem(RK) === d.oldRoster, a.shown(), a.toasts.at(-1)], [true, true, false, "복원 실패: 사진 저장소에 쓰지 못했습니다(저장 공간) — " + SAME]);
  const rec = d.db.data.meta.get("restore");
  const e = big(oldDevice()); e.ls.m.set(DK, rec.newData); e.ls.m.set(RK, rec.newRoster); e.db.data.meta.set("restore", rec); e.ls.fail = quota(e.ls);
  const b = await booted(e);
  assert.deepEqual([e.ls.getItem(DK) === e.oldData, e.ls.getItem(RK) === e.oldRoster, b.v("appReady")], [true, true, true], "켤 때도 같은 방법으로 되돌림");
});

test("명단 색인 — 프로토타입 없는 객체라 __proto__·constructor 같은 이름·호실도 그대로 들어감", () => {
  const a = makeApp();
  const x = JSON.parse(a.v(`(()=>{const r=rosterIndex([{hak:"1101",name:"__proto__",grade:1,room:"constructor"},{hak:"1102",name:"constructor",grade:1,room:""}]);
    return JSON.stringify({N:Object.keys(r.N),R:Object.keys(r.R),n:r.N["__proto__"].length,c:r.R["constructor"].length,F:r.F})})()`));
  assert.deepEqual(x, { N: ["__proto__", "constructor"], R: ["constructor", "미배정"], n: 1, c: 1, F: ["c", "기타"] });
  a.ls.m.set(RK, js({ students: [{ hak: "1101", name: "가", grade: 1, room: "" }], meta: {}, _rgen: "G7" })); a.v("loadRoster()");
  assert.equal(a.v("rosterGen"), "G7");
  a.ls.m.set(RK, js({ students: [{ hak: "1101", name: "가", grade: 1, room: "" }], meta: {} })); a.v("loadRoster()");
  assert.equal(a.v("rosterGen"), "", "세대 없는 명단을 다시 읽으면 세대도 비움(앞 세대를 이어 쓰지 않음)");
  a.ls.m.delete(RK); a.v("rosterGen='G7'; loadRoster()");
  assert.equal(a.v("rosterGen"), "", "기본 명단도 세대 없음");
});

test("저장 상태 — 사진 수는 한 번 세어 보이고, 세지 못하면 0이 아니라 '확인할 수 없음'", async () => {
  const d = oldDevice(), a = await booted(d);
  a.els["save-status"] = { innerHTML: "" };
  a.v(cut("async function renderSaveStatus(){", "\n}\n") + "\n}");
  await a.v("renderSaveStatus()");
  assert.ok(a.els["save-status"].innerHTML.endsWith("사진 <b>1</b>명"), a.els["save-status"].innerHTML);
  d.db.readFail = true; await a.v("renderSaveStatus()");
  assert.ok(a.els["save-status"].innerHTML.endsWith("사진 <b>확인할 수 없음</b>"));
});

test("메모 삭제 — 일지 저장이 실패하면 메모를 되돌림, 그림은 그 자리에서 지우지 않음(켤 때 청소가 지움)", async () => {
  const dels = [], toasts = [];
  const ctx = vm.createContext({ DB: { memos: [{ id: "a", ts: 1, hasImg: true }] }, memoSaving: false, photoBusy: "", curMemoId: "a", confirm: () => true, save: () => false,
    memoImgDel: async k => dels.push(k), closeOv() {}, renderMemoList() {}, toast: m => toasts.push(m), photoBusyToast() {} });
  vm.runInContext(cut("async function delCurMemo(){", "\n\n/* 근무일지 메모 패널 */"), ctx);
  await vm.runInContext("delCurMemo()", ctx);
  assert.deepEqual([vm.runInContext("DB.memos.length", ctx), vm.runInContext("curMemoId", ctx), dels, toasts], [1, "a", [], []]);
  vm.runInContext("save=()=>true", ctx); await vm.runInContext("delCurMemo()", ctx);
  assert.deepEqual([vm.runInContext("DB.memos.length", ctx), dels, toasts], [0, [], ["메모 삭제됨"]], "성공해도 그림은 청소가 지움");
});

// ── 제미나이 코드 검토 지적(gemini-review.md) 고침 시험
test("상벌점 항목 — 묶음 이름이 __proto__·constructor·toString인 백업도 검사를 통과하고, 선택지를 만들 때 깨지지 않음(프로토타입 없는 묶음 색인)", async () => {
  const d = oldDevice(), a = await booted(d), it = (g, name) => ({ g, name, pt: 1 });
  await restore(a, backup({ data: { cats: { demerit: [it("__proto__", "가"), it("constructor", "나"), it("__proto__", "다")], merit: [it("toString", "라")] } } }));
  assert.equal(a.toasts.at(-1), "복원 완료 — 달력에서 날짜를 선택하세요");
  vm.runInContext(CATS, a.ctx);
  const h = a.v("catOptionsHTML()");
  assert.deepEqual([h.match(/label="[^"]+"/g), (h.match(/<option /g) || []).length], [['label="벌점 · __proto__"', 'label="벌점 · constructor"', 'label="상점 · toString"'], 4]);
});

test("복원 — 확인을 누른 때부터 화면을 막고 일지 저장을 멈춤(되돌리기 기록을 쓰는 동안에도), 빈 키 쓰기·기록 쓰기가 실패하면 풀고 알림", async () => {
  const d = oldDevice(), a = await booted(d), seen = [];
  d.db.onTx = (stores, mode) => { if (mode === "readwrite" && stores.join() === "meta") seen.push([a.v("restoring"), a.shown(), a.msg(), a.v("save()")]); };
  await restore(a, NEW());
  assert.deepEqual(seen[0], [true, true, "복원 중 — 잠시 기다려 주세요", false], "기록을 쓰는 동안 저장은 막힘");
  assert.equal(d.db.data.meta.get("restore").oldData, d.oldData);
  const ls = fakeLS(), db = fakeIDB(), b = await booted({ ls, db });
  ls.fail = () => true;
  await restore(b, NEW()); ls.fail = null;
  assert.deepEqual([b.v("restoring"), b.shown(), b.toasts.at(-1), db.data.meta.size, b.v("save()")], [false, false, "복원 실패: 저장 공간이 모자랍니다 — " + SAME, 0, true], "새 기기 빈 키 쓰기 실패 — 풀고 알림");
  const e = oldDevice(), c = await booted(e); c.ctx.uid = () => { throw new Error("x"); };
  await restore(c, NEW());
  assert.deepEqual([c.v("restoring"), c.shown(), c.toasts.at(-1), e.db.data.meta.size], [false, false, "복원 실패: 파일을 확인하세요 — " + SAME, 0], "기록 전 예외 — 풀고 알림");
  unchanged(e, c);
  for (const how of ["조용히 남음", "예외"]) { // 새 기기에서 먼저 쓴 키를 지우지 못하면 "그대로"라고 하지 않음
    const ls2 = fakeLS(), db2 = fakeIDB(), g = await booted({ ls: ls2, db: db2 });
    ls2.removeItem = how === "예외" ? () => { throw new Error("x"); } : () => {};
    db2.plan.push("abort");
    await restore(g, NEW());
    assert.deepEqual([g.v("restoring"), ls2.m.has(DK), db2.data.meta.size, g.toasts.at(-1)], [false, true, 0, "복원 실패: 사진 저장소에 쓰지 못했습니다(저장 공간) — 새로 만든 빈 일지·명단을 지우지 못했습니다"], how);
  }
});

test("복원 — 저장 공간 때문에 업무 공유 받은 목록을 비웠으면(키가 실제로 줄었을 때만) 실패·성공 문구에 알림, 빈 키를 먼저 쓸 때도", async () => {
  const HC = "handover_cache_v3", FREED = " · 업무 공유 받은 목록을 비웠습니다(다시 받음)";
  const withHO = a => { a.ctx.Handover = a.ctx.window.Handover = { version: 2, freeSpace: () => { a.ls.removeItem(HC); return true; } }; }; // 브라우저처럼 window.Handover = 전역 Handover
  let ls = fakeLS({ [HC]: "x" }), db = fakeIDB(), a = await booted({ ls, db }); withHO(a);
  ls.fail = () => ls.m.has(HC); db.plan.push("abort");
  await restore(a, NEW());
  assert.deepEqual([ls.m.has(HC), a.v("restoring"), a.toasts.at(-1)], [false, false, `복원 실패: 사진 저장소에 쓰지 못했습니다(저장 공간) — ${SAME}${FREED}`], "새 기기 — 빈 키 쓰기에서 비움, 기록 실패");
  ls = fakeLS({ [HC]: "x" }); db = fakeIDB(); a = await booted({ ls, db }); withHO(a); ls.fail = () => ls.m.has(HC);
  await restore(a, NEW());
  assert.equal(a.toasts.at(-1), "복원 완료 — 달력에서 날짜를 선택하세요" + FREED, "새 기기 — 끝까지 되면 성공 문구에");
  const e = oldDevice(); e.ls.m.set(HC, "x"); a = await booted(e); withHO(a);
  e.ls.fail = (k, v) => e.ls.m.has(HC) && v.includes('"_rgen":"G'); e.db.plan.push("ok", "abort");
  await restore(a, NEW()); e.ls.fail = null;
  unchanged(e, a);
  assert.equal(a.toasts.at(-1), `복원 실패: 사진 저장소에 쓰지 못했습니다(저장 공간) — ${SAME}${FREED}`, "④에서 비우고 ⑤ 실패");
  const d = oldDevice(); a = await booted(d); withHO(a);
  d.ls.fail = (k, v) => v.includes('"_rgen":"G');
  await restore(a, NEW()); d.ls.fail = null;
  assert.equal(a.toasts.at(-1), `복원 실패: 저장 공간이 모자랍니다 — ${SAME}`, "받은 목록이 없으면 freeSpace가 참이어도 '비웠습니다'를 붙이지 않음");
});

test("되돌리기 실패로 화면을 막은 뒤에는 '복원' 잠금을 쥔 채 — 백업 사본·드라이브 백업을 하지 않음, 켤 때 정리 전에도 하지 않음", async () => {
  const puts = [], drive = { gPutFile: async n => { puts.push(n); return { name: n }; } };
  const d = oldDevice({ gdrive: { clientId: "c" } }), a = await booted({ ...d, locks: undefined, drive });
  a.v("noLocks=false");
  d.ls.fail = (k, v) => { if (v.includes('"_rgen":"G')) d.ls.dead = true; return d.ls.dead; };
  const ev = { target: { files: [{ text: js(NEW()) }], value: "x" } }; a.ctx.ev = ev; a.v("doRestore(ev)"); await flush();
  assert.deepEqual([a.shown(), a.v("restoring"), a.v("photoBusy"), ev.target.value], [true, true, "복원", ""]);
  assert.equal(await a.v("snapBackup()"), "busy");
  await a.v("driveBackupNow(true)"); await a.v("driveBackupNow(false)");
  assert.deepEqual([puts, a.toasts.at(-1)], [[], "복원 중입니다 — 끝난 뒤 다시 해 주세요"]);
  const f = oldDevice(), c = await booted(f);
  f.ls.fail = (k, v) => { if (v.includes('"_rgen":"G')) f.ls.dead = true; return f.ls.dead; };
  await restore(c, NEW());
  assert.deepEqual([c.v("restoring"), c.v("photoBusy"), await c.v("snapBackup()")], [true, "", "busy"], "잠금 없이 복원 중이어도 사본을 만들지 않음");
  const b = makeApp({ ls: fakeLS({ [DK]: js({ contacts: {}, memos: [], settings: { gdrive: { clientId: "c" } } }) }), drive });
  assert.equal(await b.v("snapBackup()"), "busy");
  await b.v("driveBackupNow(true)");
  assert.deepEqual([puts, b.toasts.at(-1)], [[], "관리일지를 여는 중입니다"]);
});

test("켤 때 정리 — 확정된 복원(committed)을 마무리하다 저장 공간이 모자라면 '마무리하는 중'으로 알리고 [다시 시도]", async () => {
  const oldData = js({ contacts: {}, journal: [] }), newData = js({ contacts: {}, journal: [], _rgen: "G9" });
  const ls = fakeLS({ [DK]: oldData }), db = fakeIDB();
  db.data.meta.set("restore", { state: "committed", gen: "G9", oldData, oldRoster: null, newData, newRoster: js({ students: [], _rgen: "G9" }) });
  ls.fail = () => true;
  const a = await booted({ ls, db });
  assert.deepEqual([a.shown(), a.msg(), a.btn().textContent, a.v("appReady")], [true, "복원을 마무리하는 중 저장 공간이 모자랍니다.", "다시 시도", false]);
  ls.fail = null; a.btn().onclick(); await flush();
  assert.deepEqual([a.v("appReady"), ls.getItem(DK)], [true, newData]);
});

test("복원 ④ — 기록을 쓴 뒤라 두 키를 먼저 지우고 새것을 씀(옛 명단이 크고 새 일지가 커도 복원됨)", async () => {
  const students = Array.from({ length: 300 }, (_, i) => ({ hak: String(1000 + i), name: "옛 학생", grade: 1, room: "301" }));
  const bigRoster = d => { d.oldRoster = js({ students, meta: { source: "큰 옛 명단" } }); d.ls.m.set(RK, d.oldRoster); return d; };
  const journal = Array.from({ length: 300 }, (_, i) => ({ id: "j" + i, kind: "일반", body: "새 일지 ".repeat(10), date: "2026-12-01" }));
  const B = { ...NEW(), data: { ...NEW().data, journal }, roster: { students: [{ hak: "1101", name: "가", grade: 1, room: "" }], meta: {} } };
  const dry = bigRoster(oldDevice()), a0 = await booted(dry); await restore(a0, B); // 크기만 잼
  assert.equal(a0.toasts.at(-1), "복원 완료 — 달력에서 날짜를 선택하세요");
  const Dn = dry.ls.getItem(DK).length, Rn = dry.ls.getItem(RK).length, Do = dry.oldData.length, Ro = dry.oldRoster.length;
  const LIMIT = Math.max(Do + Ro, Dn + Rn) + 50;
  assert.ok(Dn + Ro > LIMIT, "새 일지 + 옛 명단은 넘쳐야 시험이 됨");
  const d = bigRoster(oldDevice()), a = await booted(d);
  d.ls.fail = (k, v) => [...d.ls.m].filter(([x]) => x !== k).reduce((s, [, y]) => s + y.length, 0) + v.length > LIMIT;
  await restore(a, B);
  assert.deepEqual([d.db.data.meta.get("restore").state, a.toasts.at(-1), JSON.parse(d.ls.getItem(RK)).students.length], ["committed", "복원 완료 — 달력에서 날짜를 선택하세요", 1]);
});

// ── 감사실장 final 고침(결정 10~13) 시험 ──
test("켤 때 읽기 예외 — 기록 맞추기·일지·명단에서 저장소를 읽지 못하면 빈 일지로 시작하지 않고 [다시 시도](기록은 그대로), 깨진 일지 글은 지금처럼 빈 일지로", async () => {
  for (const [where, key, withRec] of [["기록 없음·일지", DK, false], ["기록 없음·명단", RK, false], ["기록 맞추기", DK, true]]) {
    const d = oldDevice(), get = d.ls.getItem; let broken = true;
    d.ls.getItem = k => { if (broken && k === key) throw Object.assign(new Error("x"), { name: "SecurityError" }); return get(k); };
    if (withRec) d.db.data.meta.set("restore", { state: "committed", gen: "G9", oldData: d.oldData, oldRoster: d.oldRoster, newData: d.oldData, newRoster: d.oldRoster });
    const a = await booted(d);
    assert.deepEqual([a.shown(), a.msg(), a.btn().textContent, a.v("appReady"), a.calls.includes("render"), a.v("save()")], [true, "관리일지 저장소를 읽지 못했습니다.", "다시 시도", false, false, false], where);
    assert.equal(d.ls.m.get(DK), d.oldData, where + " — 일지를 덮지 않음");
    broken = false; a.btn().onclick(); await flush();
    assert.deepEqual([a.v("appReady"), a.shown(), a.v("DB.journal[0].body"), a.v("STUDENTS.length")], [true, false, "옛 일지", 1], where);
    if (withRec) assert.ok(d.db.data.meta.has("restore"), "기록은 그대로");
  }
  const c = await booted({ ls: fakeLS({ [DK]: "{깨짐" }) });
  assert.deepEqual([c.v("appReady"), c.v("DB.journal.length")], [true, 0], "깨진 일지 글은 지금처럼 빈 일지");
});

test("켤 때 청소가 예외를 던져도 — 시작은 막지 않음(다음에 켤 때 다시)", async () => {
  const d = oldDevice(), a = makeApp(d);
  a.v("memoImgKeys=async()=>{throw new Error('x')}; noLocks=false");
  await a.v("boot()"); await flush();
  assert.deepEqual([a.v("appReady"), a.shown(), d.db.data.memos.size], [true, false, 1]);
});

test("복원 확정 뒤 일지를 다시 읽지 못하면 — 막힌 채(복원 중·일지 안 씀) '다시 열기', 다시 열면 기록으로 새것을 읽음", async () => {
  const d = oldDevice(), a = await booted(d), get = d.ls.getItem;
  d.ls.getItem = k => { if (k === DK && d.db.data.meta.get("restore")?.state === "committed") throw new Error("SecurityError"); return get(k); };
  await restore(a, NEW());
  assert.deepEqual([a.shown(), a.msg(), a.btn().textContent, a.v("restoring"), a.v("save()")], [true, "복원은 끝났지만 일지를 다시 읽지 못했습니다.\n앱을 다시 열어 주세요.", "다시 열기", true, false]);
  a.btn().onclick(); assert.ok(a.calls.includes("reload"));
  d.ls.getItem = get;
  const b = await booted(d);
  assert.deepEqual([b.v("appReady"), b.v("DB.memos[0].id")], [true, "n1"]);
});

test("안내 화면 — 떠 있는 동안 아래 화면을 inert로(키보드 Tab·Enter로도 못 누름), 걷히면 풂, 원인 한 줄을 덧붙임", () => {
  const a = makeApp(), g = a.els["app-gate"], x = {}, y = {};
  a.ctx.document.body = { children: [x, g, y] };
  a.v("gate('rollback','복원 실패 원인: 저장 공간이 모자랍니다')");
  assert.deepEqual([x.inert, y.inert, g.inert, a.shown(), a.msg()], [true, true, undefined, true, "복원을 되돌리지 못했습니다(저장 공간).\n앱을 다시 열면 복원 전으로 되돌립니다.\n복원 실패 원인: 저장 공간이 모자랍니다"]);
  a.v("gate('open')");
  assert.ok(!a.msg().includes("원인"));
  a.v("gate()");
  assert.deepEqual([x.inert, y.inert, a.shown()], [false, false, false]);
});

test("켤 때 정리 전·복원 중에는 — 복원·사진·메모 저장·할 일 알림을 시작하지 않음(일지·그림을 읽기 전이거나 바뀌는 중)", async () => {
  const a = makeApp(oldDevice());
  a.v(cut("async function saveMemo(){", "\nasync function saveMemoNow(){") + "\n" + cut("function checkTodoNotify(){", "\nfunction notifyCheckTodo("));
  const calls = [];
  a.ctx.saveMemoNow = async () => calls.push("save"); a.ctx.todayStr = () => (calls.push("today"), "2026-12-18"); a.ctx.photoBusyToast = () => calls.push("busyToast");
  const tryAll = async () => {
    const ev = { target: { files: [{ text: js(NEW()) }], value: "x" } }; a.ctx.ev = ev; a.toasts.length = 0; calls.length = 0;
    a.v("doRestore(ev)"); await a.v("saveMemo()"); a.v("checkTodoNotify()"); const lock = a.v("photoLock('사진')"); await flush();
    return [lock, a.v("photoBusy"), ev.target.value, calls.slice(), a.toasts.slice()];
  };
  const OPEN = "관리일지를 여는 중입니다", RESTORING = "복원 중입니다 — 끝난 뒤 다시 해 주세요";
  assert.deepEqual(await tryAll(), [false, "", "", [], [OPEN, OPEN, OPEN]], "정리 전(다른 창 대기 포함)");
  await a.v("boot()"); await flush();
  a.v("restoring=true");
  assert.deepEqual(await tryAll(), [false, "", "", [], [RESTORING, RESTORING, RESTORING]], "복원 중");
  a.v("restoring=false"); calls.length = 0;
  await a.v("saveMemo()"); a.v("checkTodoNotify()");
  assert.deepEqual(calls, ["save", "today"], "정리 뒤에는 그대로");
});

test("파일 가져오기(특이사항·귀가·연락처) — 고른 뒤 읽는 사이 복원이 시작됐거나 일지가 바뀌었으면 적용하지 않음, 아니면 지금처럼", async () => {
  const a = await booted(oldDevice());
  a.v(cut("/* 특이사항 파일 연동", "\n/* 사진팩(JSON"));
  const calls = [];
  a.ctx.XLSX = { read: () => { calls.push("read"); throw new Error("stop"); } };
  a.ctx.mark = n => calls.push(n);
  a.v("importNotesXlsx=(b,ev)=>mark('xlsx'); importNotesHwp=(b,ev)=>mark('hwp')");
  a.ctx.FileReader = class { readAsArrayBuffer(f) { setImmediate(() => { if (f.during) f.during(); this.onload({ target: { result: new ArrayBuffer(1) } }); }); } };
  const run = async (fn, during) => { calls.length = 0; const ev = { target: { files: [{ name: "a.xlsx", during }], value: "x" } }; a.ctx.ev = ev; a.v(fn + "(ev)"); await flush(); return [calls.slice(), ev.target.value, a.toasts.at(-1)]; };
  for (const [fn, applied] of [["importNotes", "xlsx"], ["importHomeleave", "read"], ["importContacts", "read"]]) {
    assert.deepEqual((await run(fn))[0], [applied], fn + " — 그대로면 적용");
    assert.deepEqual(await run(fn, () => a.v("restoring=true")), [[], "", "복원 중이라 가져오지 않았습니다 — 끝난 뒤 다시 해 주세요"], fn + " — 복원 중");
    a.v("restoring=false");
    assert.deepEqual(await run(fn, () => a.v("DB=loadData()")), [[], "", "그 사이 일지가 바뀌어 가져오지 않았습니다 — 다시 해 주세요"], fn + " — 복원이 끝나 일지가 바뀜");
  }
});

test("메모 그림 열쇠 — 메모 ID가 길어도 64자 안(복원 검사가 받는 길이), 짧으면 ID 그대로 앞에", () => {
  const a = makeApp(), id = "가".repeat(64);
  const long = a.v(`newImgKey(${js(id)})`), short = a.v("newImgKey('m1')");
  assert.ok(long.length <= 64 && long.startsWith("가".repeat(40)), long);
  assert.ok(/^m1\.[a-z0-9]+$/.test(short) && short.length <= 64, short);
  const c = chk(a, backup({ data: { memos: [{ id, ts: 1, hasImg: true, img: long }] }, memoImgs: { [long]: img("g") } }));
  assert.deepEqual([c.why, c.imgs.map(x => x[0])], [undefined, [long]], "64자 ID의 그림 열쇠도 복원 검사를 통과");
});

test("백업의 그림 — 지금 모양이면 그대로, 옛 판의 다른 형식·큰 그림은 긴 변 1600 JPEG로 바꿔 받음, 열 수 없거나 너무 큰 그림·바꾸기 실패는 받지 않음", async () => {
  const dims = { BMP: [100, 50], BIG: [8000, 4000], EDGE: [6000, 6000], HUGE: [20000, 10], ZERO: [0, 0], BAD: null };
  const canv = []; let mode = "ok";
  class Img { set src(v) { setImmediate(() => { const k = Object.keys(dims).find(x => v.includes(x)); const d = k ? dims[k] : [10, 10]; if (!d) return this.onerror(); [this.naturalWidth, this.naturalHeight] = d; this.onload(); }); } }
  const ctx = vm.createContext({ Image: Img, setImmediate, document: { createElement: () => { const cv = { getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: (t, q) => { cv.out = [t, q]; if (mode === "throw") throw new Error("SecurityError"); return mode === "bad" ? "data:," : "data:image/jpeg;base64,T1VU"; } }; canv.push(cv); return cv; } } });
  vm.runInContext(CHECK, ctx);
  const norm = s => vm.runInContext(`imgNorm(${js(s)})`, ctx), OUT = "data:image/jpeg;base64,T1VU";
  const jpg = img("작은"), bmp = "data:image/bmp;base64,QBMPAA==", big = "data:image/jpeg;base64,BIGAAA==", edge = "data:image/png;base64,EDGEAA==";
  assert.deepEqual([await norm(jpg), await norm(edge), canv.length], [jpg, edge, 0], "지금 모양(6000 이하)은 그대로");
  assert.equal(await norm(bmp), OUT);
  assert.deepEqual([canv.at(-1).width, canv.at(-1).height, canv.at(-1).out], [100, 50, ["image/jpeg", 0.85]], "작은 그림은 크기 그대로 JPEG");
  assert.equal(await norm(big), OUT);
  assert.deepEqual([canv.at(-1).width, canv.at(-1).height], [1600, 800], "큰 그림은 긴 변 1600");
  for (const s of ["data:image/png;base64,HUGEAA==", "data:image/png;base64,ZEROAA==", "data:image/gif;base64,BADAAA=="]) assert.equal(await norm(s), null, s);
  assert.equal(await norm("data:image/svg+xml;base64,PHN2Zz4="), OUT, "SVG도 그대로 두지 않고 JPEG로");
  mode = "throw"; assert.equal(await norm(bmp), null, "바꾸기 예외");
  mode = "bad"; assert.equal(await norm(bmp), null, "바꾼 값이 지금 모양이 아님");
});

test("복원 — 메모가 가리키지 않는 그림도 열리는지 확인해 하나라도 못 열면 아무것도 바꾸지 않음, 옛 판의 BMP 그림은 JPEG로 바꿔 받음", async () => {
  let d = oldDevice(), a = await booted({ ...d, decodeBad: ["QkFE"] });
  const N = NEW(); N.memoImgs.orphan = "data:image/jpeg;base64,QkFEQkFE";
  await restore(a, N);
  unchanged(d, a);
  assert.equal(a.toasts.at(-1), "복원 실패: 열 수 없는 그림이 있습니다(orphan) — " + SAME);
  d = oldDevice(); a = await booted(d);
  a.ctx.document.createElement = () => ({ getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => "data:image/jpeg;base64,SlBH" });
  const M = NEW(); M.photos = { 1101: "data:image/bmp;base64,Qk0A" };
  d.db.data.meta.set("orphans", { old: 1 }); a.ctx.checkTodoNotify = () => a.calls.push("todo"); a.ctx.closeOv = id => a.calls.push("close " + id);
  await restore(a, M);
  assert.deepEqual([d.db.data.meta.has("orphans"), a.calls.includes("todo"), a.calls.includes("close ov-todonotify")], [false, true, true], "그림을 통째로 바꾸므로 청소 표시도 처음부터, 옛 일지로 띄운 할 일 알림은 닫고 다시 셈");
  assert.deepEqual([a.toasts.at(-1), d.db.data.photos.get("1101"), d.db.data.memos.get("n1.k")], ["복원 완료 — 달력에서 날짜를 선택하세요", "data:image/jpeg;base64,SlBH", img("새그림")]);
});

test("사진·메모 그림 한 장 쓰기도 strict(꺼짐 뒤에도 남게), 저장 공간 오류일 때만 '(저장 공간)'이라 알림", async () => {
  const d = oldDevice(), a = await booted(d);
  for (const [call, store] of [["photoSet('1101','x')", "photos"], ["memoImgAdd('k','x')", "memos"], ["memoImgDel('k')", "memos"]]) {
    assert.equal(await a.v(call), true, call);
    assert.deepEqual(d.db.txs.at(-1), [store, "readwrite", "strict"], call);
  }
  d.db.plan.push("abort"); assert.deepEqual([await a.v("photoSet('1101','y')"), a.v("idbWhy()")], [false, "사진 저장소에 쓰지 못했습니다(저장 공간)"]);
  d.db.plan.push("abortx"); assert.deepEqual([await a.v("photoSet('1101','y')"), a.v("idbWhy()")], [false, "사진 저장소에 쓰지 못했습니다"]);
  d.db.plan.push("throw"); assert.deepEqual([await a.v("memoImgAdd('k2','y')"), a.v("idbWhy()")], [false, "사진 저장소에 쓰지 못했습니다"]);
});

test("한 창만 — 기다리는 창은 일지·명단을 읽지도 않음(시작 전 화면은 빈 일지, 저장 안 함), 앞 창이 닫히면 그때 읽음", async () => {
  const locks = fakeLocks();
  const first = makeApp({ locks }); first.v("appStart()"); await flush();
  const d = oldDevice(), reads = [], get = d.ls.getItem; d.ls.getItem = k => (reads.push(k), get(k));
  const second = makeApp({ ...d, locks }); second.v("appStart()"); await flush();
  assert.deepEqual([reads.slice(), second.v("DB.journal.length"), second.v("save()"), d.ls.m.get(DK)], [[], 0, false, d.oldData]);
  locks.release("worklog-han-app"); await flush();
  assert.deepEqual([reads.includes(DK), second.v("DB.journal[0].body")], [true, "옛 일지"]);
});

test("켤 때 정리 — 저장 공간 때문에 업무 공유 받은 목록을 비웠으면 시작 뒤 알림, 그래도 모자라면 안내 화면에 함께", async () => {
  const HC = "handover_cache_v3";
  const setup = () => {
    const oldData = js({ contacts: {}, journal: [] }), newData = js({ contacts: {}, journal: [], _rgen: "G9" }), ls = fakeLS({ [DK]: oldData, [HC]: "x" }), db = fakeIDB();
    db.data.meta.set("restore", { state: "committed", gen: "G9", oldData, oldRoster: null, newData, newRoster: js({ students: [], _rgen: "G9" }) });
    return { ls, db };
  };
  const withHO = (a, ls) => { a.ctx.Handover = a.ctx.window.Handover = { version: 2, freeSpace: () => { ls.removeItem(HC); return true; } }; };
  let s = setup(); s.ls.fail = () => s.ls.m.has(HC);
  let a = makeApp(s); withHO(a, s.ls); await a.v("boot()"); await flush();
  assert.deepEqual([a.v("appReady"), a.toasts.at(-1), s.ls.m.has(HC)], [true, "복원을 마무리하며 업무 공유 받은 목록을 비웠습니다(다시 받음)", false]);
  s = setup(); s.ls.fail = k => k !== HC;
  a = makeApp(s); withHO(a, s.ls); await a.v("boot()"); await flush();
  assert.deepEqual([a.v("appReady"), a.msg()], [false, "복원을 마무리하는 중 저장 공간이 모자랍니다.\n업무 공유 받은 목록을 비웠습니다(다시 받음)"]);
  s = setup(); a = makeApp(s); withHO(a, s.ls); await a.v("boot()"); await flush();
  assert.equal(a.toasts.length, 0, "비우지 않았으면 알리지 않음");
});

// ── 드라이브 진짜 함수 — 가짜 fetch(방법·풀어 쓴 주소·원래 주소 기록)
const GDRIVE = cut("const BUSY_NOTE=", "\nasync function doBackup(){") + "\n" + cut("/* ===== 구글 드라이브 백업 ===== */", "\nfunction toggleDriveSettings(){");
function driveApp({ cfg = {}, title = "기숙사 관리일지", routes = () => [200, {}], google, snap } = {}) {
  const reqs = [], toasts = [], timers = [], saves = [];
  const res = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => { if (body instanceof Error) throw body; return body; } });
  const ctx = vm.createContext({
    DB: { title, settings: { gdrive: { clientId: "c", ...cfg } } }, save: () => saves.push(1), toast: m => toasts.push(m), restoring: false, appReady: true,
    FormData: class { append() {} }, Blob: class {}, google, renderDriveStatus() {},
    fetch: async (url, opts = {}) => { const m = opts.method || "GET"; reqs.push([m, decodeURIComponent(url), url]); const r = routes(m, decodeURIComponent(url)); if (r instanceof Error) throw r; return res(...r); },
    setTimeout: f => (timers.push(f), timers.length), clearTimeout: id => { timers[id - 1] = null; },
    snapBackup: snap || (async () => ({ at: new Date(2026, 11, 18), json: "{}", miss: 0 })),
  });
  vm.runInContext(GDRIVE + "\ngAccessToken='t'; gTokenExp=Date.now()+36e5;", ctx);
  return { ctx, v: s => vm.runInContext(s, ctx), reqs, toasts, timers, saves };
}

test("드라이브 폴더(결정 12) — 이 기기에 저장된 폴더 ID를 제목과 상관없이 씀, 없어졌거나 휴지통이면 자동 백업은 멈추고 [구글 연결]에서만 새로 정함, 확인·검색·만들기 오류는 실패", async () => {
  let d = driveApp({ cfg: { folderId: "F/1" }, title: "복원한 다른 제목", routes: (m, u) => (u.includes("/files/F/1?") ? [200, { id: "F/1", trashed: false }] : [500, {}]) });
  assert.equal(await d.v("gEnsureFolder(false)"), "F/1");
  assert.deepEqual([d.reqs.length, d.reqs[0][2].includes("/files/F%2F1?"), d.saves.length], [1, true, 0], "제목으로 찾지 않음, ID는 경로에 인코딩");
  for (const [name, check] of [["휴지통", [200, { id: "F1", trashed: true }]], ["없어짐", [404, {}]]]) {
    d = driveApp({ cfg: { folderId: "F1" }, routes: (m, u) => (u.includes("/files/F1?") ? check : u.includes("files?q=") ? [200, { files: [] }] : m === "POST" ? [200, { id: "F2" }] : [500, {}]) });
    await assert.rejects(d.v("gEnsureFolder(false)"), { message: "folder" }, name);
    assert.equal(d.reqs.length, 1, name + " — 자동 백업은 새 폴더를 찾거나 만들지 않음");
    assert.equal(await d.v("gEnsureFolder(true)"), "F2", name);
    assert.deepEqual([d.v("gd().folderId"), d.saves.length], ["F2", 1], name);
  }
  d = driveApp({ cfg: { folderId: "F1" }, routes: () => [500, {}] });
  await assert.rejects(d.v("gEnsureFolder(true)"), { message: "folder 500" });
  assert.equal(d.reqs.length, 1, "확인하지 못하면 다른 폴더로 바꾸지 않음");
  d = driveApp({ title: "선생님's \\ 일지", routes: (m, u) => (u.includes("files?q=") ? [503, {}] : [200, { id: "N" }]) });
  await assert.rejects(d.v("gEnsureFolder(true)"), { message: "folder search 503" });
  assert.deepEqual([d.reqs.length, d.reqs[0][1].includes("name='선생님\\'s \\\\ 일지_백업'")], [1, true], "검색 오류면 만들지 않음, 따옴표·역슬래시는 이스케이프");
  d = driveApp({ routes: (m, u) => (u.includes("files?q=") ? [200, { files: [] }] : [403, {}]) });
  await assert.rejects(d.v("gEnsureFolder(true)"), { message: "folder create 403" });
  assert.equal(d.saves.length, 0);
  let r; r = driveApp({ google: { accounts: { oauth2: { initTokenClient: () => ({ requestAccessToken() {} }) } } }, routes: (m, u) => { r.ctx.restoring = true; return [200, { files: [{ id: "S" }] }]; } });
  await assert.rejects(r.v("gEnsureFolder(true)"), { message: "restoring" });
  assert.deepEqual([r.v("gd().folderId"), r.saves.length], [undefined, 0], "찾는 사이 복원이 시작되면 설정을 쓰지 않음");
  const q = driveApp({ routes: () => [200, { files: [] }] }); q.ctx.restoring = true; // [구글 연결]의 인증을 기다리는 사이 복원이 시작됨
  await assert.rejects(q.v("gEnsureFolder(true)"), { message: "restoring" });
  assert.equal(q.reqs.length, 0, "복원 중이면 폴더를 찾거나 만들지 않음");
  let w; w = driveApp({ cfg: { folderId: "F1" }, routes: (m, u) => { w.ctx.restoring = true; return u.includes("/files/F1?") ? [404, {}] : [200, { files: [] }]; } });
  await assert.rejects(w.v("gEnsureFolder(true)"), { message: "restoring" });
  assert.equal(w.reqs.length, 1, "저장된 폴더를 확인하는 사이 복원이 시작되면 새 폴더를 찾지 않음");
  r.toasts.length = 0; r.ctx.restoring = false; await r.v("driveConnect()");
  assert.equal(r.toasts.at(-1), "복원 중입니다 — 끝난 뒤 다시 해 주세요", "[구글 연결]도 같은 문구");
});

test("드라이브 파일 — 검색 오류는 '없음'이 아니라 실패, 보냈는데 답을 못 받으면 'unknown', 인증 만료는 'auth', 보관 정리는 날짜 이름 파일만 지움", async () => {
  let d = driveApp({ routes: () => [500, {}] });
  await assert.rejects(d.v(`gFindFile("최신.json","F'1")`), { message: "find 500" });
  assert.ok(d.reqs[0][1].includes("name='최신.json' and 'F\\'1' in parents"), d.reqs[0][1]);
  d = driveApp({ routes: () => new TypeError("network") });
  await assert.rejects(d.v("gPutFile('a.json','{}','F','x/y')"), { message: "unknown" });
  assert.ok(d.reqs[0][2].includes("/files/x%2Fy?"));
  d = driveApp({ routes: () => [401, {}] });
  await assert.rejects(d.v("gPutFile('a.json','{}','F',null)"), { message: "auth" });
  d = driveApp({ routes: () => [500, {}] });
  await assert.rejects(d.v("gPutFile('a.json','{}','F',null)"), { message: "upload 500" });
  d = driveApp({ routes: () => [200, new SyntaxError("json")] });
  await assert.rejects(d.v("gPutFile('a.json','{}','F',null)"), { message: "unknown" });
  const old = "2020-01-01T00:00:00Z", now = new Date().toISOString();
  d = driveApp({ routes: m => (m === "GET" ? [200, { files: [{ id: "1", name: "2020-01-01.json", createdTime: old }, { id: "2", name: "최신.json", createdTime: old }, { id: "3", name: "메모 2020-01-01.json", createdTime: old }, { id: "4", name: "2020-01-01.json.bak", createdTime: old }, { id: "5/x", name: "2020-01-02.json", createdTime: old }, { id: "6", name: "2026-12-17.json", createdTime: now }] }] : [204, {}]) });
  await d.v("gCleanOld('F',30)");
  assert.deepEqual(d.reqs.filter(q => q[0] === "DELETE").map(q => q[2].split("/files/")[1]), ["1", "5%2Fx"], "날짜 이름 파일만, ID는 인코딩");
  d = driveApp({ routes: m => (m === "GET" ? [500, { files: [{ id: "1", name: "2020-01-01.json", createdTime: old }] }] : [204, {}]) });
  await d.v("gCleanOld('F',30)");
  assert.equal(d.reqs.filter(q => q[0] === "DELETE").length, 0, "목록을 못 읽으면 지우지 않음");
});

test("드라이브 백업 문구 — 날짜 파일이 결과 모름·인증 만료·실패면 각각 다르게, 폴더가 없어졌으면 [구글 연결] 안내(올리지 않음), 성공 문구에 빠진 메모 그림", async () => {
  const mk = (dayRes, { miss = 0, folder = [200, { id: "F", trashed: false }] } = {}) => { let n = 0; return driveApp({ cfg: { folderId: "F" }, snap: async () => ({ at: new Date(2026, 11, 18), json: "{}", miss }),
    routes: (m, u) => (u.includes("/files/F?") ? folder : u.includes("files?q=") ? [200, { files: [] }] : u.includes("/upload/") ? (n++ === 0 ? [200, { id: "L", name: "최신.json" }] : dayRes) : [200, {}]) }); };
  const say = async d => { await d.v("driveBackupNow(true)"); return d.toasts.at(-1); };
  assert.equal(await say(mk(new TypeError("net"))), "최신.json은 바뀌었고 날짜 파일(2026-12-18.json)은 올라갔는지 확인하지 못했습니다 — 연결 확인 뒤 다시 해 주세요");
  assert.equal(await say(mk([401, {}])), "최신.json만 바뀌고 날짜 파일(2026-12-18.json)은 구글 인증이 끝나 올리지 못했습니다 — [구글 연결]을 다시 눌러 주세요");
  assert.equal(await say(mk([500, {}])), "최신.json만 바뀌고 날짜 파일(2026-12-18.json)은 올리지 못했습니다 — 연결 확인 뒤 다시 해 주세요");
  assert.equal(await say(mk([200, { id: "D", name: "2026-12-18.json" }], { miss: 2 })), "드라이브 업로드 완료: 2026-12-18.json · 메모 그림 2장이 기기에 없어 백업에 빠졌습니다");
  const gone = mk([200, {}], { folder: [404, {}] });
  assert.equal(await say(gone), "드라이브 폴더를 찾지 못했습니다 — [구글 연결]을 다시 눌러 주세요");
  assert.deepEqual([gone.reqs.filter(q => q[1].includes("/upload/")).length, gone.v("gd().folderId")], [0, "F"], "올리지 않고 폴더도 바꾸지 않음");
  let mid; mid = driveApp({ cfg: { folderId: "F" }, routes: (m, u) => { if (u.includes("/files/F?")) { mid.ctx.restoring = true; return [200, { id: "F", trashed: false }]; } return [200, { files: [] }]; } });
  assert.equal(await say(mid), "복원 중입니다 — 끝난 뒤 다시 해 주세요");
  assert.equal(mid.reqs.length, 1, "폴더를 확인하는 사이 복원이 시작되면 올리지 않음");
});

test("구글 인증 — 요청은 한 번에 하나(겹치면 같은 결과), 취소·실패·예외·2분 무응답은 false로 끝나 다음 요청을 막지 않음, 사본을 못 만들면 인증도 안 함, 인증을 기다리는 사이 복원이 시작되면 올리지 않음", async () => {
  const mkG = () => { const g = { reqs: 0, cfg: null, throwNext: false }; g.accounts = { oauth2: { initTokenClient: c => ((g.cfg = c), { requestAccessToken: () => { g.reqs++; if (g.throwNext) { g.throwNext = false; throw new Error("popup"); } } }) } }; return g; };
  const g = mkG(), d = driveApp({ google: g });
  d.v("gAccessToken=''; gTokenExp=0");
  const p1 = d.v("gGetToken(false)"), p2 = d.v("gGetToken(true)");
  assert.equal(g.reqs, 1, "겹친 요청은 같은 결과를 기다림");
  g.cfg.callback({ access_token: "A", expires_in: 3600 });
  assert.deepEqual([await p1, await p2, d.v("gTokenP")], [true, true, null]);
  d.v("gAccessToken=''");
  const p3 = d.v("gGetToken(true)"); g.cfg.error_callback();
  assert.deepEqual([await p3, d.v("gTokenP"), d.v("gTokenCb")], [false, null, null], "취소·실패");
  const p4 = d.v("gGetToken(true)"); g.cfg.callback({});
  assert.equal(await p4, false, "토큰 없는 답");
  g.throwNext = true;
  assert.deepEqual([await d.v("gGetToken(true)"), d.v("gTokenP")], [false, null], "요청 예외");
  const p5 = d.v("gGetToken(true)");
  d.timers.filter(Boolean).at(-1)();
  assert.deepEqual([await p5, d.v("gTokenP"), d.v("gTokenCb")], [false, null, null], "2분 무응답");
  assert.equal(g.reqs, 5);
  const g3 = mkG(), d3 = driveApp({ google: g3, snap: async () => "busy" }); d3.v("gAccessToken=''");
  await d3.v("driveBackupNow(true)");
  assert.deepEqual([g3.reqs, d3.reqs.length, d3.toasts.at(-1)], [0, 0, "사진·메모 작업 중입니다 — 끝난 뒤 다시 해 주세요"], "사본을 못 만들면 인증·폴더를 건드리지 않음");
  const g2 = mkG(), d2 = driveApp({ google: g2, cfg: { folderId: "F" }, routes: () => [200, { id: "F", trashed: false, files: [] }] });
  d2.v("gAccessToken=''; gTokenExp=0");
  const run = d2.v("driveBackupNow(true)"); await flush();
  d2.ctx.restoring = true; g2.cfg.callback({ access_token: "A" });
  await run;
  assert.deepEqual([d2.reqs.length, d2.toasts.at(-1)], [0, "복원 중입니다 — 끝난 뒤 다시 해 주세요"], "인증을 기다리는 사이 복원이 시작되면 폴더도 건드리지 않음");
});
