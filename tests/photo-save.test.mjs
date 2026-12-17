// 사진·메모 그림 저장 시험(WORKLOG-PHOTO-SAVE) — index.html의 IndexedDB 쓰기·사진 작업 잠금과 부르는 곳(사진 찍기·사진팩·PDF·복원·명단 교체·메모)을 원문 그대로 잘라 가짜 저장소·문서로 돌린다
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";

const HTML = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const cut = (from, to) => {
  const a = HTML.indexOf(from), b = HTML.indexOf(to, a + 1);
  assert.ok(a > 0 && b > a, `index.html에서 ${from} … ${to}를 찾지 못함`);
  return HTML.slice(a, b);
};
const flush = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setImmediate(r)); };
const deferred = () => { let res; const p = new Promise(r => (res = r)); return { p, res }; };
const LOCK = cut("let photoBusy=", "\n\n/* ===== 유틸 ===== */"); // 사진 작업 잠금·저장 실패 문구 도우미
const FAIL = " — 태블릿 저장 공간을 확인하세요";

// ── 가짜 IndexedDB: 쓰기마다 결과를 고른다 — ok(완료), abort(요청은 성공한 뒤 트랜잭션 중단 = 저장 공간), reqError(요청 오류 → 중단), throw(트랜잭션 만들기 예외)
function fakeIndexedDB({ openFail = false, failFirst = 0, blocked = false, blockFirst = 0, plan = [] } = {}) {
  const ops = [], data = { photos: new Map(), memos: new Map() }, held = [];
  let n = 0, opens = 0, closed = 0;
  const makeDb = () => ({
    onversionchange: null, onclose: null, isClosed: false,
    close() { closed++; this.isClosed = true; },
    transaction(store, mode) {
      const how = mode === "readwrite" ? plan[n++] || "ok" : "ok";
      if (how === "throw") throw new Error("InvalidStateError");
      if (how === "closed") throw Object.assign(new Error("closed"), { name: "InvalidStateError" });
      const pending = [];
      const tx = { oncomplete: null, onabort: null };
      const req = apply => {
        const r = { onsuccess: null, onerror: null };
        pending.push(() => {
          if (how === "reqError") { r.onerror && r.onerror({ target: r }); tx.onabort && tx.onabort(); return; }
          if (how === "ok") apply();
          r.result = apply.read ? apply.read() : undefined;
          r.onsuccess && r.onsuccess({ target: r });
          if (how === "abort") tx.onabort && tx.onabort(); else tx.oncomplete && tx.oncomplete();
        });
        return r;
      };
      tx.objectStore = name => ({
        put: (v, k) => { ops.push([how, name, "put", k]); return req(() => data[name].set(k, v)); },
        delete: k => { ops.push([how, name, "delete", k]); return req(() => data[name].delete(k)); },
        clear: () => { ops.push([how, name, "clear"]); return req(() => data[name].clear()); },
        get: k => { const f = () => {}; f.read = () => data[name].get(k); return req(f); },
      });
      setImmediate(() => pending.forEach(f => f()));
      return tx;
    },
  });
  const fake = {
    ops, data, dbs: [],
    release() { held.splice(0).forEach(r => { const db = makeDb(); fake.dbs.push(db); r.onsuccess && r.onsuccess({ target: { result: db } }); }); },
    get opens() { return opens; }, get closed() { return closed; },
    open() {
      opens++;
      const r = { onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
      if (opens <= blockFirst) { setImmediate(() => { r.onblocked && r.onblocked(); }); held.push(r); return r; }
      if (held.length) { held.push(r); return r; } // 대기열 — 앞 요청이 끝날 때까지 뒤 요청은 신호 없음
      setImmediate(() => {
        if (openFail || opens <= failFirst) return r.onerror && r.onerror(new Error("open"));
        if (blocked) return r.onblocked && r.onblocked();
        const db = makeDb(); fake.dbs.push(db); r.onsuccess && r.onsuccess({ target: { result: db } });
      });
      return r;
    },
  };
  return fake;
}
function idbBlock(fake) {
  const ctx = vm.createContext({ indexedDB: fake, setImmediate, toast() {} });
  vm.runInContext(cut("let _idb=null", "/* ===== 유틸 ===== */"), ctx);
  return ctx;
}
const WRITES = ["photoSet('1101','data:image/jpeg;x')", "photoClear()", "memoImgSet('m1','data:image/jpeg;y')", "memoImgDel('m1')", "memoImgClear()"];

test("쓰기 함수 — 트랜잭션 완료에서만 true, 요청이 성공해도 트랜잭션이 중단되면(저장 공간) false, 요청 오류·트랜잭션 예외도 false", async () => {
  for (const [how, want] of [["ok", true], ["abort", false], ["reqError", false], ["throw", false]]) {
    for (const call of WRITES) assert.equal(await vm.runInContext(call, idbBlock(fakeIndexedDB({ plan: [how] }))), want, `${how} · ${call}`);
  }
});

test("쓰기 함수 — DB 열기 실패·막힘(다른 창의 옛 연결)에도 거부하지 않고 false", async () => {
  const within = p => Promise.race([p, new Promise(r => setTimeout(() => r("멈춤 — 답이 오지 않음"), 2000))]);
  for (const opt of [{ openFail: true }, { blocked: true }]) {
    for (const call of WRITES) assert.equal(await within(vm.runInContext(call, idbBlock(fakeIndexedDB(opt)))), false, `${JSON.stringify(opt)} · ${call}`);
  }
});

test("메모 그림 확인 — 있음은 값, 없음은 null, 읽지 못함(열기 실패·막힘)은 undefined", async () => {
  const fake = fakeIndexedDB();
  const ctx = idbBlock(fake);
  await vm.runInContext("memoImgSet('m1','data:image/jpeg;B')", ctx);
  assert.equal(await vm.runInContext("memoImgPeek('m1')", ctx), "data:image/jpeg;B");
  assert.equal(await vm.runInContext("memoImgPeek('m2')", ctx), null);
  for (const opt of [{ openFail: true }, { blocked: true }]) assert.equal(await vm.runInContext("memoImgPeek('m1')", idbBlock(fakeIndexedDB(opt))), undefined);
});

test("쓰기 함수 — 저장하는 키·값·연산은 그대로(photos·memos에 put·delete·clear), 성공한 값은 읽기 함수가 읽음", async () => {
  const fake = fakeIndexedDB();
  const ctx = idbBlock(fake);
  assert.equal(await vm.runInContext("photoSet('1101','data:image/jpeg;A')", ctx), true);
  assert.equal(await vm.runInContext("memoImgSet('m1','data:image/jpeg;B')", ctx), true);
  assert.equal(await vm.runInContext("memoImgGet('m1')", ctx), "data:image/jpeg;B");
  assert.equal(await vm.runInContext("memoImgDel('m1')", ctx), true);
  assert.equal(await vm.runInContext("photoClear()", ctx), true);
  assert.deepEqual(fake.ops, [["ok", "photos", "put", "1101"], ["ok", "memos", "put", "m1"], ["ok", "memos", "delete", "m1"], ["ok", "photos", "clear"]]);
  assert.equal(fake.data.memos.has("m1"), false);
  assert.equal(fake.opens, 1, "연결은 한 번 열어 다시 씀");
});

test("DB 연결 — 열기가 한 번 실패해도 다음 쓰기는 새로 연다(실패한 요청을 붙잡아 두지 않음)", async () => {
  const fake = fakeIndexedDB({ failFirst: 1 });
  const ctx = idbBlock(fake);
  assert.equal(await vm.runInContext("photoSet('1101','a')", ctx), false);
  assert.equal(await vm.runInContext("photoSet('1102','b')", ctx), true);
  assert.equal(fake.opens, 2);
});

test("DB 연결 — 다른 판이 버전을 올리면(versionchange) 연결을 닫고, 다음 쓰기는 새로 연다", async () => {
  const fake = fakeIndexedDB();
  const ctx = idbBlock(fake);
  assert.equal(await vm.runInContext("photoSet('1101','a')", ctx), true);
  fake.dbs[0].onversionchange();
  assert.equal(fake.closed, 1);
  assert.equal(await vm.runInContext("photoSet('1102','b')", ctx), true);
  assert.equal(fake.opens, 2);
});

test("DB 연결 — 브라우저가 연결을 끊거나(onclose) 닫힌 연결로 쓰기가 실패하면 붙잡아 둔 연결을 버리고 다음은 새로 연다", async () => {
  const fake = fakeIndexedDB();
  const ctx = idbBlock(fake);
  assert.equal(await vm.runInContext("photoSet('1101','a')", ctx), true);
  fake.dbs[0].onclose();
  assert.equal(await vm.runInContext("photoSet('1102','b')", ctx), true);
  assert.equal(fake.opens, 2);
  const f2 = fakeIndexedDB({ plan: ["ok", "closed"] });
  const c2 = idbBlock(f2);
  assert.equal(await vm.runInContext("photoSet('1101','a')", c2), true);
  assert.equal(await vm.runInContext("photoSet('1102','b')", c2), false);
  assert.equal(await vm.runInContext("photoSet('1103','c')", c2), true);
  assert.equal(f2.opens, 2, "닫힌 연결 다음 쓰기는 새로 연다");
  const f3 = fakeIndexedDB({ plan: ["ok", "throw"] });
  const c3 = idbBlock(f3);
  await vm.runInContext("photoSet('1101','a')", c3); await vm.runInContext("photoSet('1102','b')", c3); await vm.runInContext("photoSet('1103','c')", c3);
  assert.equal(f3.opens, 1, "다른 예외로는 연결을 버리지 않음");
});

test("DB 연결 — 열기 요청은 하나만: 막힌 요청이 남아 있으면 뒤 쓰기는 대기열에 줄 서지 않고 바로 false(사진팩이 멈추지 않음), 늦게 열리면 그 연결 하나를 씀", async () => {
  const within = p => Promise.race([p, new Promise(r => setTimeout(() => r("멈춤 — 답이 오지 않음"), 2000))]);
  const fake = fakeIndexedDB({ blockFirst: 1 });
  const ctx = idbBlock(fake);
  assert.equal(await within(vm.runInContext("photoSet('1101','a')", ctx)), false);
  assert.equal(await within(vm.runInContext("photoSet('1102','b')", ctx)), false);
  assert.equal(await within(vm.runInContext("memoImgPeek('m1')", ctx)), undefined, "읽기도 '읽지 못함'");
  assert.equal(fake.opens, 1, "막힌 요청 뒤에 새 열기 요청을 쌓지 않음");
  fake.release(); await flush();
  assert.equal(await vm.runInContext("photoSet('1103','c')", ctx), true);
  assert.deepEqual([fake.opens, fake.dbs.map(d => d.isClosed)], [1, [false]]);
  const f3 = fakeIndexedDB();
  const c3 = idbBlock(f3);
  const both = await Promise.all([vm.runInContext("photoSet('1101','a')", c3), vm.runInContext("photoSet('1102','b')", c3)]);
  assert.deepEqual([both, f3.opens], [[true, true], 1], "동시에 불러도 열기 요청은 하나");
  const f2 = fakeIndexedDB({ blockFirst: 1 });
  const c2 = idbBlock(f2);
  assert.equal(await vm.runInContext("photoSet('1101','a')", c2), false);
  f2.release(); await flush();
  assert.equal(await vm.runInContext("photoSet('1102','b')", c2), true);
  assert.deepEqual([f2.opens, f2.dbs.map(d => d.isClosed)], [1, [false]]);
});

// ── 부르는 곳 — 쓰기 함수는 가짜(키마다 성공·실패), 잠금·문구 도우미는 원문, 나머지 화면 함수는 가짜 ──
function el(extra = {}) {
  return { value: "", textContent: "", innerHTML: "", style: {}, classList: { add() {}, remove() {}, contains: () => true }, ...extra };
}
function fileReaderFor(content, { fail = false, abort = false, throwSync = false } = {}) {
  return class {
    readAsText() { if (throwSync) throw new Error("NotReadableError"); setImmediate(() => (fail ? this.onerror && this.onerror() : abort ? this.onabort && this.onabort() : this.onload({ target: { result: content } }))); }
    readAsDataURL() { setImmediate(() => this.onload({ target: { result: "data:image/png;base64,AAA" } })); }
  };
}
function context(extra) {
  const ctx = vm.createContext(extra);
  vm.runInContext(LOCK, ctx);
  return ctx;
}
const setBusy = (ctx, busy) => { if (busy) vm.runInContext(`photoBusy=${JSON.stringify(busy)}`, ctx); };

function runPack(pack, { failKeys = [], busy = "", readFail = false, readAbort = false, readThrow = false, curStu = null, photoGetWait = null, byHak = { "1101": {}, "1102": {}, "1103": {} }, prog = el() } = {}) {
  const toasts = [], saved = [], els = { "photo-progress": prog, "stu-photo": el() };
  const ctx = context({
    document: { getElementById: id => els[id] },
    FileReader: fileReaderFor(typeof pack === "string" ? pack : JSON.stringify(pack), { fail: readFail, abort: readAbort, throwSync: readThrow }),
    byHak, photoSet: async k => { saved.push(k); return !failKeys.includes(k); },
    photoGet: async () => { if (photoGetWait) await photoGetWait; return "data:image/jpeg;G"; },
    render() {}, curStu, toast: m => toasts.push(m),
  });
  setBusy(ctx, busy);
  vm.runInContext(cut("function importPhotoPack(ev){", "\n/* 사진명렬표 PDF"), ctx);
  const ev = { target: { files: [{}], value: "x" } };
  vm.runInContext("importPhotoPack", ctx)(ev);
  return { toasts, saved, prog: els["photo-progress"], els, ev, ctx, busy: () => vm.runInContext("photoBusy", ctx) };
}
const PACK = { "1101": "data:image/jpeg;a", "1102": "data:image/jpeg;b", "1103": "data:image/jpeg;c", "9999": "data:image/jpeg;z" };

test("사진팩 — 실패 0은 지금 문구 그대로, 일부 실패는 등록에서 빼고 진행 줄·토스트 모두 건수와 할 일, 성공 0·실패 있음은 '등록 0명', 명단 불일치는 지금 문구", async () => {
  const ok = runPack(PACK); await flush();
  assert.equal(ok.prog.textContent, "완료: 사진 3명 등록 · 제외 1");
  assert.deepEqual(ok.toasts, ["사진팩 3명 등록"]);
  const part = runPack(PACK, { failKeys: ["1102"] }); await flush();
  assert.equal(part.prog.textContent, `사진 2명 등록 · 제외 1 · 저장 실패 1명${FAIL}`);
  assert.deepEqual(part.toasts, [`사진팩 2명 등록 · 저장 실패 1명${FAIL}`]);
  const none = runPack(PACK, { failKeys: ["1101", "1102", "1103"] }); await flush();
  assert.equal(none.prog.textContent, `등록 0명 · 저장 실패 3명${FAIL}`);
  assert.deepEqual(none.toasts, [`등록 0명 · 저장 실패 3명${FAIL}`]);
  const nomatch = runPack({ "9999": "data:image/jpeg;z" }); await flush();
  assert.equal(nomatch.prog.textContent, "명단과 맞는 사진이 없습니다.");
  assert.deepEqual(nomatch.toasts, ["등록된 사진 없음"]);
  for (const r of [ok, part, none, nomatch]) assert.deepEqual([r.busy(), r.ev.target.value], ["", ""], "끝나면 잠금을 풂");
});

test("사진팩 — 중간 진행 줄도 저장 실패 수와 할 일을 보임(성공·실패·제외를 합쳐 40건마다)", async () => {
  const pack = {}, byHak = {}, seen = [];
  for (let i = 0; i < 40; i++) { pack[String(1100 + i)] = "data:image/jpeg;" + i; byHak[String(1100 + i)] = {}; }
  const prog = { style: {}, set textContent(v) { seen.push(v); }, get textContent() { return seen.at(-1); } };
  runPack(pack, { failKeys: ["1100"], byHak, prog }); await flush();
  assert.ok(seen.includes(`등록 중... 39명 · 저장 실패 1명${FAIL}`), seen.join(" | "));
  const seen2 = [];
  const prog2 = { style: {}, set textContent(v) { seen2.push(v); }, get textContent() { return seen2.at(-1); } };
  runPack(pack, { byHak, prog: prog2 }); await flush();
  assert.ok(seen2.includes("등록 중... 40명"), "실패 0은 지금 문구");
});

test("사진팩 — JSON 오류·파일 읽기 실패에도 잠금을 풀고 지금 문구", async () => {
  const bad = runPack("{없음"); await flush();
  assert.deepEqual([bad.prog.textContent, bad.toasts, bad.busy()], ["사진팩(JSON)을 읽을 수 없습니다.", ["JSON 형식 오류"], ""]);
  const rf = runPack(PACK, { readFail: true }); await flush();
  assert.deepEqual([rf.prog.textContent, rf.toasts, rf.busy(), rf.saved], ["사진팩(JSON)을 읽을 수 없습니다.", ["JSON 형식 오류"], "", []]);
  for (const opt of [{ readAbort: true }, { readThrow: true }]) {
    const r = runPack(PACK, opt); await flush();
    assert.deepEqual([r.prog.textContent, r.toasts, r.busy(), r.saved, r.ev.target.value], ["사진팩(JSON)을 읽을 수 없습니다.", ["JSON 형식 오류"], "", [], ""], JSON.stringify(opt));
  }
});

test("사진 작업 잠금 — 다른 사진 작업 중이면 사진팩은 시작하지 않고 진행 줄을 건드리지 않음, 남의 잠금을 풀지 않음", async () => {
  for (const [busy, msg] of [["복원", "복원 중입니다 — 끝난 뒤 다시 해 주세요"], ["PDF", "사진을 가져오는 중입니다 — 끝난 뒤 다시 해 주세요"], ["사진", "사진을 저장하는 중입니다 — 끝난 뒤 다시 해 주세요"]]) {
    const r = runPack(PACK, { busy }); await flush();
    assert.deepEqual([r.toasts, r.saved, r.prog.textContent, r.busy(), r.ev.target.value], [[msg], [], "", busy, ""]);
  }
});

test("사진팩 — 끝난 뒤 상세 사진은 읽기 전과 같은 학생을 보고 있을 때만 바꿈", async () => {
  const same = runPack(PACK, { curStu: { hak: "1101" } }); await flush();
  assert.equal(same.els["stu-photo"].style.backgroundImage, "url('data:image/jpeg;G')");
  const wait = deferred();
  const moved = runPack(PACK, { curStu: { hak: "1101" }, photoGetWait: wait.p });
  await flush();
  vm.runInContext("curStu={hak:'1102'}", moved.ctx);
  wait.res(); await flush();
  assert.equal(moved.els["stu-photo"].style.backgroundImage, undefined);
  assert.deepEqual(moved.toasts, ["사진팩 3명 등록"]);
});

// PDF 사진명렬표 — 쪽마다(=반) 사진 칸 셋(1101~1103, 1201~1203 …)
function runPdf({ failKeys = [], pages = 1, breakPage = 0, busy = "", curStu = null, photoGetWait = null, noPdf = false, name = "1학년 사진명렬표.pdf", answer = "1" } = {}) {
  const toasts = [], saved = [], seen = [], els = { "photo-progress": el(), "stu-photo": el() };
  const prog = els["photo-progress"];
  Object.defineProperty(prog, "textContent", { set(v) { seen.push(v); }, get() { return seen.at(-1) ?? ""; } });
  const OPS = { save: 1, restore: 2, transform: 3, paintFormXObjectBegin: 4, paintFormXObjectEnd: 5, paintImageXObject: 6, paintInlineImageXObject: 7, paintImageXObjectRepeat: 8 };
  const fnArray = [], argsArray = [];
  for (const x of [0, 100, 200]) { fnArray.push(1, 3, 6, 2); argsArray.push(null, [40, 0, 0, 50, x, 0], null, null); }
  const page = {
    getViewport: () => ({ width: 300, height: 100, convertToViewportPoint: (x, y) => [x, y] }),
    render: () => ({ promise: Promise.resolve() }),
    getOperatorList: async () => ({ fnArray, argsArray }),
  };
  const canvas = () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }), toDataURL: () => "data:image/jpeg;base64,P" });
  const byHak = {};
  for (let b = 1; b <= pages; b++) for (let i = 1; i <= 3; i++) byHak[`1${b}0${i}`] = {};
  const ctx = context({
    document: { getElementById: id => els[id], createElement: canvas },
    pdfjsLib: noPdf ? undefined : { GlobalWorkerOptions: { workerSrc: "w" }, OPS, getDocument: () => ({ promise: Promise.resolve({ numPages: pages, getPage: async p => { if (p === breakPage) throw new Error("render"); return page; } }) }) },
    byHak, photoSet: async k => { saved.push(k); return !failKeys.includes(k); },
    photoGet: async () => { if (photoGetWait) await photoGetWait; return "data:image/jpeg;G"; }, render() {}, curStu,
    toast: m => toasts.push(m), prompt: () => { toasts.push("학년 묻기"); return answer; }, console: { error() {} },
  });
  setBusy(ctx, busy);
  vm.runInContext(cut("async function importPhotos(ev){", "\n/* 상벌점 항목 편집"), ctx);
  const ev = { target: { files: [{ name, arrayBuffer: async () => new ArrayBuffer(1) }], value: "x" } };
  return { done: vm.runInContext("importPhotos", ctx)(ev), toasts, saved, seen, prog, els, ev, ctx, busy: () => vm.runInContext("photoBusy", ctx) };
}

test("PDF 사진명렬표 — 실패 0은 지금 문구 그대로, 일부 실패는 등록에서 빼고 진행 줄·토스트 모두 건수와 할 일, 성공 0·실패 있음은 빨간 '등록 0명'과 할 일", async () => {
  const ok = runPdf(); await ok.done;
  assert.equal(ok.prog.textContent, "완료: 1학년 사진 3명 등록 (명단 외 0 · 사진인식 3)");
  assert.deepEqual(ok.toasts, ["사진 3명 등록 (1학년)"]);
  assert.ok(ok.seen.includes("처리 중... 1/1 · 사진인식 3 · 등록 3명"));
  const part = runPdf({ failKeys: ["1102"] }); await part.done;
  assert.equal(part.prog.textContent, `1학년 사진 2명 등록 (명단 외 0 · 사진인식 3) · 저장 실패 1명${FAIL}`);
  assert.deepEqual(part.toasts, [`사진 2명 등록 (1학년) · 저장 실패 1명${FAIL}`]);
  assert.ok(part.seen.includes(`처리 중... 1/1 · 사진인식 3 · 등록 2명 · 저장 실패 1명${FAIL}`), "중간 진행 줄에도");
  const none = runPdf({ failKeys: ["1101", "1102", "1103"] }); await none.done;
  assert.equal(none.prog.innerHTML, `<b style="color:#dc2626">등록 0명</b> · 저장 실패 3명${FAIL}`);
  assert.deepEqual(none.toasts, [`등록 0명 · 저장 실패 3명${FAIL}`]);
  for (const r of [ok, part, none]) assert.deepEqual([r.busy(), r.ev.target.value], ["", ""]);
});

test("PDF 사진명렬표 — 뒷쪽 오류로 멈춰도 앞쪽의 등록·저장 실패 수(와 할 일)를 진행 줄·토스트 모두에, 아무것도 쓰기 전 오류는 지금 문구 그대로", async () => {
  const r = runPdf({ pages: 2, breakPage: 2, failKeys: ["1102"] }); await r.done;
  assert.equal(r.prog.textContent, `PDF 처리 실패 — 파일/인터넷을 확인하세요 (그 전까지 등록 2명 · 저장 실패 1명${FAIL})`);
  assert.deepEqual(r.toasts, [`PDF를 읽을 수 없습니다 (그 전까지 등록 2명 · 저장 실패 1명${FAIL})`]);
  assert.equal(r.busy(), "");
  const ok3 = runPdf({ pages: 2, breakPage: 2 }); await ok3.done;
  assert.equal(ok3.prog.textContent, "PDF 처리 실패 — 파일/인터넷을 확인하세요 (그 전까지 등록 3명)");
  assert.deepEqual(ok3.toasts, ["PDF를 읽을 수 없습니다 (그 전까지 등록 3명)"]);
  const first = runPdf({ pages: 2, breakPage: 1 }); await first.done;
  assert.deepEqual([first.prog.textContent, first.toasts, first.busy()], ["PDF 처리 실패 — 파일/인터넷을 확인하세요", ["PDF를 읽을 수 없습니다"], ""]);
});

test("PDF 사진명렬표 — 잠금은 파일을 고른 바로 뒤(모듈 확인·학년 묻기보다 먼저), 모듈 없음·학년 취소에도 잠금을 풂", async () => {
  const b = runPdf({ busy: "복원", noPdf: true, name: "사진명렬표.pdf" }); await b.done;
  assert.deepEqual([b.toasts, b.busy()], [["복원 중입니다 — 끝난 뒤 다시 해 주세요"], "복원"]);
  const np = runPdf({ noPdf: true }); await np.done;
  assert.deepEqual([np.toasts, np.busy(), np.ev.target.value], [["PDF 모듈 로딩 실패(인터넷 필요)"], "", ""]);
  const cancel = runPdf({ name: "사진명렬표.pdf", answer: null }); await cancel.done;
  assert.deepEqual([cancel.toasts, cancel.busy(), cancel.saved], [["학년 묻기", "학년을 확인하세요"], "", []]);
});

test("PDF 사진명렬표 — 다른 사진 작업 중이면 시작하지 않음, 끝난 뒤 상세 사진은 같은 학생을 보고 있을 때만", async () => {
  const b = runPdf({ busy: "사진팩" }); await b.done;
  assert.deepEqual([b.toasts, b.saved, b.seen, b.busy()], [["사진을 가져오는 중입니다 — 끝난 뒤 다시 해 주세요"], [], [], "사진팩"]);
  const same = runPdf({ curStu: { hak: "1101" } }); await same.done;
  assert.equal(same.els["stu-photo"].style.backgroundImage, "url('data:image/jpeg;G')");
  const wait = deferred();
  const moved = runPdf({ curStu: { hak: "1101" }, photoGetWait: wait.p });
  await flush();
  vm.runInContext("curStu={hak:'1102'}", moved.ctx);
  wait.res(); await moved.done;
  assert.equal(moved.els["stu-photo"].style.backgroundImage, undefined);
});

// 백업 복원
function runRestore({ photoFail = [], memoFail = [], photoClearOk = true, memoClearOk = true, busy = "", memos = [], memoImgs = { m1: "i1" }, text, saveSeq = [], memoSaving = false, readFail = false, readAbort = false, readThrow = false } = {}) {
  const toasts = [], calls = [];
  const backup = { data: { contacts: {}, memos }, photos: { "1101": "p1", "1102": "p2" }, memoImgs };
  const ctx = context({
    FileReader: fileReaderFor(text ?? JSON.stringify(backup), { fail: readFail, abort: readAbort, throwSync: readThrow }), confirm: () => { calls.push("confirm"); return true; },
    migrate: d => d, save: () => { calls.push("save"); return saveSeq.length ? saveSeq.shift() : true; }, buildRoster() {}, localStorage: { setItem() {} }, ROSTER_KEY: "r", rosterMeta: null, STUDENTS: [],
    photoClear: async () => { calls.push("photoClear"); return photoClearOk; },
    photoSet: async k => { calls.push("photoSet " + k); return !photoFail.includes(k); },
    memoImgClear: async () => { calls.push("memoImgClear"); return memoClearOk; },
    memoImgSet: async k => { calls.push("memoImgSet " + k); return !memoFail.includes(k); },
    renderTabs() {}, render() {}, renderRosterStatus() {}, closeOv() {}, openJournal() {}, openCalendar() {},
    toast: m => toasts.push(m), DB: null, curGrade: 0, memoSaving,
  });
  setBusy(ctx, busy);
  vm.runInContext(cut("function doRestore(ev){", "\n/* 방배정 명단"), ctx);
  const ev = { target: { files: [{}], value: "x" } };
  vm.runInContext("doRestore", ctx)(ev);
  return { toasts, calls, ctx, ev, busy: () => vm.runInContext("photoBusy", ctx) };
}

test("백업 복원 — 모두 성공은 지금 문구, 지우기·저장이 하나라도 실패하면 '복원했지만 …' 과 건수·할 일, 실패해도 끝까지 시도하고 '복원 실패: 파일을 확인하세요'로 빠지지 않음", async () => {
  const ok = runRestore(); await flush();
  assert.deepEqual(ok.toasts, ["복원 완료 — 달력에서 날짜를 선택하세요"]);
  assert.deepEqual(ok.calls, ["confirm", "save", "photoClear", "photoSet 1101", "photoSet 1102", "memoImgClear", "memoImgSet m1"]);
  const p = runRestore({ photoFail: ["1102"] }); await flush();
  assert.deepEqual(p.toasts, [`복원했지만 사진 1장 저장 실패${FAIL}`]);
  const all = runRestore({ photoFail: ["1101", "1102"], memoFail: ["m1"], photoClearOk: false, memoClearOk: false }); await flush();
  assert.deepEqual(all.toasts, [`복원했지만 옛 사진 지우기 실패·사진 2장 저장 실패·옛 메모 그림 지우기 실패·메모 그림 1장 저장 실패${FAIL}`]);
  assert.deepEqual(all.calls, ok.calls);
  for (const r of [ok, p, all]) assert.deepEqual([r.busy(), r.ev.target.value], ["", ""]);
  const bad = runRestore({ text: "{없음" }); await flush();
  assert.deepEqual([bad.toasts, bad.busy()], [["복원 실패: 파일을 확인하세요"], ""]);
});

test("백업 복원 — 그림이 저장되지 않았거나 백업에 없는 메모는 펜 표시(hasImg)를 끄고 다시 저장, 저장된 그림의 메모는 그대로", async () => {
  const memos = [{ id: "m1", hasImg: true }, { id: "m2", hasImg: true }, { id: "m3", hasImg: false }];
  const r = runRestore({ memos: structuredClone(memos) }); await flush();
  assert.equal(vm.runInContext("DB.memos.map(m=>m.id+':'+m.hasImg).join(',')", r.ctx), "m1:true,m2:false,m3:false");
  assert.equal(r.calls.filter(c => c === "save").length, 2, "펜 표시를 고친 뒤 한 번 더 저장");
  const f = runRestore({ memos: structuredClone(memos), memoFail: ["m1"] }); await flush();
  assert.equal(vm.runInContext("DB.memos.map(m=>m.id+':'+m.hasImg).join(',')", f.ctx), "m1:false,m2:false,m3:false");
  const same = runRestore({ memos: [{ id: "m1", hasImg: true }] }); await flush();
  assert.equal(same.calls.filter(c => c === "save").length, 1, "고칠 것이 없으면 다시 저장하지 않음");
  const sf = runRestore({ memos: structuredClone(memos), saveSeq: [true, false] }); await flush();
  assert.deepEqual(sf.toasts, [`복원했지만 메모 펜 표시 저장 실패${FAIL}`], "펜 표시를 고친 저장이 실패하면 '복원 완료'로 덮지 않음");
});

test("백업 복원 — 사진 작업 중이면 묻지도 바꾸지도 않음(두 복원이 섞이지 않음), 남의 잠금을 풀지 않음", async () => {
  const r = runRestore({ busy: "사진팩" }); await flush();
  assert.deepEqual([r.toasts, r.calls, r.busy(), r.ev.target.value], [["사진을 가져오는 중입니다 — 끝난 뒤 다시 해 주세요"], [], "사진팩", ""]);
  assert.equal(vm.runInContext("DB", r.ctx), null);
  const twice = runRestore({ busy: "복원" }); await flush();
  assert.deepEqual([twice.toasts, twice.calls], [["복원 중입니다 — 끝난 뒤 다시 해 주세요"], []]);
  const memo = runRestore({ memoSaving: true }); await flush();
  assert.deepEqual([memo.toasts, memo.calls, memo.busy(), memo.ev.target.value], [["메모를 저장하는 중입니다 — 끝난 뒤 다시 해 주세요"], [], "", ""]);
});

test("백업 복원 — 파일을 고른 때부터 잠그고(읽는 사이 다른 복원·사진 작업이 끼지 않음), 읽기 실패·중단·시작 예외·확인 취소·잘못된 파일에도 잠금을 풂", async () => {
  const r = runRestore();
  assert.equal(r.busy(), "복원", "파일을 읽기 전부터 잠금");
  await flush();
  assert.equal(r.busy(), "");
  for (const opt of [{ readFail: true }, { readAbort: true }, { readThrow: true }]) {
    const x = runRestore(opt); await flush();
    assert.deepEqual([x.toasts, x.calls, x.busy(), x.ev.target.value], [["복원 실패: 파일을 확인하세요"], [], "", ""], JSON.stringify(opt));
  }
  const wrong = runRestore({ text: JSON.stringify({ data: {} }) }); await flush();
  assert.deepEqual([wrong.toasts, wrong.busy()], [["올바른 백업 파일이 아닙니다"], ""]);
  const no = runRestore(); vm.runInContext("confirm=()=>false", no.ctx); await flush();
  assert.deepEqual([no.toasts, no.calls, no.busy()], [[], [], ""]);
});

test("명단 교체 — 사진 작업 중이면 묻지도 바꾸지도 않음, 아니면 지금처럼", () => {
  const run = busy => {
    const toasts = [], calls = [];
    const els = { "roster-apply": el(), "roster-preview": el() };
    const ctx = context({
      document: { getElementById: id => els[id] }, pendingRoster: [{ hak: "1101" }], pendingMeta: {}, confirm: () => { calls.push("confirm"); return true; },
      localStorage: { setItem: () => calls.push("setItem") }, ROSTER_KEY: "r", rosterMeta: null, buildRoster: () => calls.push("buildRoster"),
      renderTabs() {}, render() {}, renderRosterStatus() {}, curGrade: 0, toast: m => toasts.push(m),
    });
    setBusy(ctx, busy);
    vm.runInContext(cut("function applyRoster(){", "\n/* 특이사항 파일 연동"), ctx);
    vm.runInContext("applyRoster()", ctx);
    return { toasts, calls, busy: vm.runInContext("photoBusy", ctx), gen: vm.runInContext("photoGen", ctx) };
  };
  assert.deepEqual(run("PDF"), { toasts: ["사진을 가져오는 중입니다 — 끝난 뒤 다시 해 주세요"], calls: [], busy: "PDF", gen: 0 });
  assert.deepEqual(run(""), { toasts: ["명단이 교체되었습니다"], calls: ["confirm", "setItem", "buildRoster"], busy: "", gen: 1 }, "명단 교체는 일괄 작업 차례를 올림 — 그 전에 고른 사진은 쓰지 않음");
});

// 메모 저장(새 메모·수정) — 전부 저장하거나 아무것도 바꾸지 않음
function runMemo({ editing = false, imgOk = true, drawn = true, hadImg = false, saveOk = true, text = " 순찰 메모 ", prevImg = "data:image/jpeg;OLD", restoreOk = true, busy = "", swapDB = false } = {}) {
  let sets = 0, ctx; const vals = [], lockSeen = [];
  const toasts = [], calls = [], els = { "memo-text": el({ value: text }), "memo-canvas": el({ toDataURL: () => "data:image/jpeg;M" }),
    "memo-modal-title": el(), "memo-save-btn": el(), "memo-cancel-edit-btn": el() };
  const DB = { memos: editing ? [{ id: "e1", ts: 1, text: "옛", hasImg: hadImg }] : [] };
  ctx = context({
    document: { getElementById: id => els[id] }, DB, memoEditingId: editing ? "e1" : null, memoDrawn: drawn, memoSaving: false, memoEditTok: 0, memoDrawing: true,
    memoImgPeek: async id => { calls.push("memoImgPeek " + id); return prevImg === "읽지 못함" ? undefined : prevImg; },
    memoImgSet: async (id, v) => { calls.push("memoImgSet " + id); vals.push(v); if (sets === 0 && swapDB) vm.runInContext("DB={memos:[]}", ctx); const first = sets++ === 0;
      await new Promise(r => setImmediate(r)); lockSeen.push(vm.runInContext("memoSaving", ctx)); return first ? imgOk : restoreOk; },
    memoImgDel: async id => { calls.push("memoImgDel " + id); await new Promise(r => setImmediate(r)); lockSeen.push(vm.runInContext("memoSaving", ctx)); return restoreOk; },
    save: () => { calls.push("save"); if (saveOk === "throw") throw new Error("x"); return saveOk; }, uid: () => "n1", toast: m => toasts.push(m),
    memoSetupCanvas: () => calls.push("setupCanvas"), memoTab: t => calls.push("tab " + t),
  });
  setBusy(ctx, busy);
  vm.runInContext(cut("async function saveMemo(){", "\nfunction cancelMemoEdit("), ctx);
  return { done: vm.runInContext("saveMemo", ctx)(), toasts, calls, vals, lockSeen, DB, els, ctx };
}
const IMG_FAIL = "그림 저장 실패 — 태블릿 저장 공간을 확인하세요(메모는 저장하지 않았습니다)";
const memoRows = r => JSON.stringify(r.DB.memos.map(m => [m.id, m.text, m.ts === 1 ? 1 : "new", m.hasImg]));

test("새 메모 — 성공은 지금처럼, 그림 저장 실패면 메모를 만들지 않고 글·그림 입력을 그대로, 일지 저장 실패면 메모를 빼고 먼저 저장한 그림도 지움", async () => {
  let r = runMemo(); await r.done;
  assert.deepEqual([memoRows(r), r.toasts, r.els["memo-text"].value], ['[["n1","순찰 메모","new",true]]', ["메모 저장됨"], ""]);
  r = runMemo({ imgOk: false }); await r.done;
  assert.deepEqual([r.DB.memos.length, r.toasts, r.els["memo-text"].value, r.calls], [0, [IMG_FAIL], " 순찰 메모 ", ["memoImgSet n1"]]);
  r = runMemo({ imgOk: false, text: "" }); await r.done;
  assert.deepEqual([r.DB.memos.length, r.toasts, r.calls], [0, [IMG_FAIL], ["memoImgSet n1"]], "그림만 그린 메모도 빈 메모로 남지 않고 그림이 지워지지 않음");
  r = runMemo({ drawn: false }); await r.done;
  assert.deepEqual([memoRows(r), r.toasts], ['[["n1","순찰 메모","new",false]]', ["메모 저장됨"]]);
  r = runMemo({ saveOk: false }); await r.done;
  assert.deepEqual([r.DB.memos.length, r.toasts, r.els["memo-text"].value, r.calls], [0, [], " 순찰 메모 ", ["memoImgSet n1", "save", "memoImgDel n1"]]);
  r = runMemo({ saveOk: false, drawn: false }); await r.done;
  assert.deepEqual([r.DB.memos.length, r.calls], [0, ["save"]]);
});

test("메모 수정 — 그림이 저장됐을 때만 hasImg를 켜고, 그림 저장 실패·일지 저장 실패면 메모를 되돌리고 수정 중 상태와 입력을 그대로", async () => {
  let r = runMemo({ editing: true }); await r.done;
  assert.deepEqual([memoRows(r), r.toasts, vm.runInContext("memoEditingId", r.ctx)], ['[["e1","순찰 메모","new",true]]', ["메모 수정됨"], null]);
  r = runMemo({ editing: true, imgOk: false }); await r.done;
  assert.deepEqual([memoRows(r), r.toasts, vm.runInContext("memoEditingId", r.ctx), r.els["memo-text"].value], ['[["e1","옛",1,false]]', [IMG_FAIL], "e1", " 순찰 메모 "]);
  r = runMemo({ editing: true, imgOk: false, hadImg: true }); await r.done;
  assert.equal(memoRows(r), '[["e1","옛",1,true]]', "옛 그림은 그대로 보임(저장 실패는 옛 값을 바꾸지 않음)");
  r = runMemo({ editing: true, drawn: false, hadImg: true }); await r.done;
  assert.deepEqual([memoRows(r), r.toasts], ['[["e1","순찰 메모","new",true]]', ["메모 수정됨"]]);
  r = runMemo({ editing: true, saveOk: false }); await r.done;
  assert.deepEqual([memoRows(r), r.toasts, vm.runInContext("memoEditingId", r.ctx), r.els["memo-text"].value], ['[["e1","옛",1,false]]', [], "e1", " 순찰 메모 "]);
});

test("메모 수정 — 일지 저장이 실패하면 그림도 전 상태로(옛 그림은 다시 쓰고 없던 그림은 지움), 되돌리기도 실패하면 알림, 그리지 않았으면 그림은 건드리지 않음", async () => {
  let r = runMemo({ editing: true, hadImg: true, saveOk: false }); await r.done;
  assert.deepEqual([r.calls, r.vals, memoRows(r), r.toasts], [["memoImgPeek e1", "memoImgSet e1", "save", "memoImgSet e1"], ["data:image/jpeg;M", "data:image/jpeg;OLD"], '[["e1","옛",1,true]]', []]);
  r = runMemo({ editing: true, hadImg: false, saveOk: false }); await r.done;
  assert.deepEqual([r.calls, memoRows(r)], [["memoImgSet e1", "save", "memoImgDel e1"], '[["e1","옛",1,false]]']);
  r = runMemo({ editing: true, hadImg: true, saveOk: false, prevImg: "읽지 못함" }); await r.done;
  assert.deepEqual([r.calls, memoRows(r), r.toasts, r.els["memo-text"].value], [["memoImgPeek e1"], '[["e1","옛",1,true]]', ["옛 그림을 읽지 못해 저장하지 않았습니다 — 잠시 뒤 다시 해 주세요"], " 순찰 메모 "], "옛 그림을 읽지 못하면 덮어쓰지 않음(없음과 구분)");
  r = runMemo({ editing: true, hadImg: true, saveOk: false, prevImg: null }); await r.done;
  assert.deepEqual(r.calls, ["memoImgPeek e1", "memoImgSet e1", "save", "memoImgDel e1"], "옛 그림이 이미 없었으면 새 그림을 지움");
  for (const hadImg of [true, false]) {
    r = runMemo({ editing: true, hadImg, saveOk: false, restoreOk: false }); await r.done;
    assert.deepEqual(r.toasts, ["저장 공간 부족 — 그림을 되돌리지 못했습니다. 백업 후 정리하세요"]);
  }
  r = runMemo({ editing: true, hadImg: true, drawn: false, saveOk: false }); await r.done;
  assert.deepEqual(r.calls, ["save"]);
  r = runMemo({ editing: true, hadImg: true }); await r.done;
  assert.deepEqual([r.calls, r.toasts], [["memoImgPeek e1", "memoImgSet e1", "save", "setupCanvas", "tab list"], ["메모 수정됨"]], "성공이면 되돌리지 않음");
});

test("메모 저장 — 일지 저장 실패 뒤 그림 지우기·되돌리기가 끝날 때까지 잠금을 쥐고, 지우기도 실패하면 알림, 그림을 쓰는 사이 일지가 바뀌면(복원) 저장하지 않고 그림을 되돌림", async () => {
  let r = runMemo({ saveOk: false }); await r.done;
  assert.deepEqual([r.lockSeen, vm.runInContext("memoSaving", r.ctx)], [[true, true], false]);
  r = runMemo({ saveOk: false, restoreOk: false }); await r.done;
  assert.deepEqual([r.DB.memos.length, r.toasts], [0, ["저장 공간 부족 — 그림을 되돌리지 못했습니다. 백업 후 정리하세요"]]);
  r = runMemo({ swapDB: true }); await r.done;
  assert.deepEqual([vm.runInContext("DB.memos.length", r.ctx), r.calls, r.toasts], [0, ["memoImgSet n1", "memoImgDel n1"], ["그 사이 일지가 바뀌어 메모를 저장하지 않았습니다"]]);
  r = runMemo({ editing: true, hadImg: true, swapDB: true }); await r.done;
  assert.deepEqual([memoRows(r), r.calls, r.vals, r.toasts], ['[["e1","옛",1,true]]', ["memoImgPeek e1", "memoImgSet e1", "memoImgSet e1"], ["data:image/jpeg;M", "data:image/jpeg;OLD"], ["그 사이 일지가 바뀌어 메모를 저장하지 않았습니다"]]);
  r = runMemo(); await r.done;
  assert.equal(vm.runInContext("memoDrawing", r.ctx), false, "저장을 누르면 펜을 내린 채라도 획을 끊음");
  assert.equal(vm.runInContext("memoEditTok", r.ctx), 1, "저장하고 캔버스를 비우면 예약된 수정 불러오기를 버림");
  r = runMemo({ editing: true }); await r.done;
  assert.equal(vm.runInContext("memoEditTok", r.ctx), 1);
  r = runMemo({ editing: true, hadImg: true, saveOk: false }); await r.done;
  assert.deepEqual(r.lockSeen, [true, true], "옛 그림을 다시 쓰는 것도 잠금 안에서");
});

test("메모 저장 — 복원 중이면 저장하지 않고 입력을 그대로(사진팩·PDF 중에는 저장), 저장 중에 다시 누르면 한 번만 저장, 끝나면(실패·예외도) 잠금을 풂", async () => {
  let r = runMemo({ busy: "복원" }); await r.done;
  assert.deepEqual([r.DB.memos.length, r.calls, r.toasts, r.els["memo-text"].value], [0, [], ["복원 중입니다 — 끝난 뒤 다시 해 주세요"], " 순찰 메모 "]);
  r = runMemo({ busy: "사진팩" }); await r.done;
  assert.deepEqual([r.DB.memos.length, r.toasts], [1, ["메모 저장됨"]]);
  r = runMemo();
  const again = vm.runInContext("saveMemo", r.ctx)();
  await r.done; await again;
  assert.deepEqual([r.DB.memos.length, r.calls.filter(c => c.startsWith("memoImgSet")).length, r.toasts, vm.runInContext("memoSaving", r.ctx)], [1, 1, ["메모 저장됨"], false]);
  r = runMemo({ drawn: false });
  const again2 = vm.runInContext("saveMemo", r.ctx)();
  await r.done; await again2;
  assert.equal(r.DB.memos.length, 1, "그림 없는 메모도 두 번 생기지 않음");
  r = runMemo({ imgOk: false }); await r.done;
  assert.equal(vm.runInContext("memoSaving", r.ctx), false);
  r = runMemo({ saveOk: "throw" }); await r.done.catch(() => {});
  assert.equal(vm.runInContext("memoSaving", r.ctx), false, "예외에도 잠금을 풂");
});

test("메모 저장 중 잠금 — 저장하는 동안 메모장 열기·지우기·수정 취소·다른 메모 수정·삭제를 받지 않음, 복원 중에는 삭제하지 않음", async () => {
  const calls = [], toasts = [];
  const els = { "memo-text": el({ value: "쓰는 중" }), "memo-modal-title": el(), "memo-save-btn": el(), "memo-cancel-edit-btn": el(), "ov-memo": el(), "memoview-title": el(), "memoview-body": el() };
  const ctx = context({
    document: { getElementById: id => els[id] }, DB: { memos: [{ id: "e1", text: "옛" }] }, window: { devicePixelRatio: 1 },
    confirm: () => { calls.push("confirm"); return true; }, closeOv: () => calls.push("closeOv"), showOv: () => calls.push("showOv"),
    memoTab: () => calls.push("memoTab"), renderMemoList: () => calls.push("list"), requestAnimationFrame: () => calls.push("raf"),
    memoSetupCanvas: () => calls.push("setup"), save: () => true, memoImgDel: async () => true, toast: m => toasts.push(m),
    memoImgGet: async () => { calls.push("get"); return null; }, memoStamp: () => "", esc: x => x,
  });
  vm.runInContext([cut("let memoCtx=null", "\nfunction memoTab("), cut("function memoClear(){", "\nasync function saveMemo(){"),
    cut("function cancelMemoEdit(){", "\nasync function startEditMemo("), cut("async function startEditMemo(){", "\nfunction memoStamp("),
    cut("async function viewMemo(id){", "\nasync function delCurMemo(){"), cut("async function delCurMemo(){", "\n\n/* 근무일지 메모 패널 */")].join("\n"), ctx);
  vm.runInContext("memoSaving=true; memoEditingId='x'; curMemoId='e1'", ctx);
  vm.runInContext("openMemo(); memoClear(); cancelMemoEdit(); startEditMemo()", ctx);
  await vm.runInContext("viewMemo('e1')", ctx);
  await vm.runInContext("delCurMemo()", ctx);
  assert.deepEqual([calls, vm.runInContext("memoEditingId", ctx), els["memo-text"].value, vm.runInContext("DB.memos.length", ctx)], [[], "x", "쓰는 중", 1]);
  vm.runInContext("memoSaving=false; photoBusy='복원'", ctx);
  await vm.runInContext("delCurMemo()", ctx);
  assert.deepEqual([calls, toasts, vm.runInContext("DB.memos.length", ctx)], [[], ["복원 중입니다 — 끝난 뒤 다시 해 주세요"], 1]);
  vm.runInContext("photoBusy=''", ctx);
  vm.runInContext("memoClear(); cancelMemoEdit()", ctx);
  await vm.runInContext("delCurMemo()", ctx);
  assert.deepEqual([calls.slice(0, 3), vm.runInContext("DB.memos.length", ctx)], [["setup", "setup", "confirm"], 0], "잠금이 없으면 지금처럼");
  vm.runInContext("DB.memos=[{id:'e2',text:'둘'}]", ctx);
  await vm.runInContext("viewMemo('e2')", ctx);
  assert.ok(calls.includes("showOv"), "잠금이 없으면 상세를 엶");
  vm.runInContext("openMemo()", ctx);
  assert.ok(calls.includes("showOv"));
});

test("메모 작성 탭 — 저장 중에는 작성 탭이 캔버스를 다시 준비하지 않고, 저장 전에 예약된 준비도 저장 중이면 하지 않음", () => {
  const frames = [], setups = [], toggles = [];
  const tab = id => el({ classList: { toggle: (c, on) => toggles.push(id + ":" + on) } });
  const els = { "memo-tab-new": tab("tn"), "memo-tab-list": tab("tl"), "memo-new": tab("n"), "memo-listpane": tab("l") };
  const ctx = vm.createContext({ document: { getElementById: id => els[id] }, requestAnimationFrame: f => frames.push(f), memoSetupCanvas: () => setups.push(1), renderMemoList() {}, memoSaving: true });
  vm.runInContext(cut("function memoTab(which){", "\nfunction memoSetupCanvas("), ctx);
  vm.runInContext(cut("function openMemo(){", "\nfunction memoTab("), ctx);
  vm.runInContext("memoSaving=false; memoEditTok=0; showOv=()=>{}; openMemo(); memoSaving=true", ctx);
  frames.splice(0).forEach(f => f());
  assert.deepEqual([setups.length, vm.runInContext("memoEditTok", ctx)], [0, 1], "메모장을 연 뒤 저장이 시작되면 예약된 캔버스 준비를 하지 않음");
  toggles.length = 0;
  vm.runInContext("memoTab('new')", ctx);
  assert.deepEqual([toggles, frames.length], [[], 0]);
  vm.runInContext("memoTab('list')", ctx);
  assert.equal(toggles.length, 4, "목록 탭은 지금처럼(저장 성공 뒤 목록으로 감)");
  vm.runInContext("memoSaving=false; memoTab('new')", ctx);
  vm.runInContext("memoSaving=true", ctx);
  frames.splice(0).forEach(f => f());
  assert.equal(setups.length, 0);
  vm.runInContext("memoSaving=false; memoTab('new')", ctx);
  frames.splice(0).forEach(f => f());
  assert.equal(setups.length, 1);
});

// 메모 수정 화면 — 옛 그림을 불러오는 동안 그리기를 받지 않고, 캔버스를 다시 준비하면 늦게 온 그림은 버림
function runEdit({ data = "data:image/jpeg;OLD", hasImg = true, holdFrame = false } = {}) {
  const draws = [], strokes = [], frames = [], gets = [], wait = deferred(), imgWait = deferred();
  const ctx2d = { setTransform() {}, fillRect() {}, drawImage: (...a) => draws.push(a), beginPath() {}, moveTo() {}, lineTo() {}, stroke: () => strokes.push(1) };
  const cv = el({ clientWidth: 340, getContext: () => ctx2d, getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture() {} });
  const els = { "memo-canvas": cv, "memo-modal-title": el(), "memo-save-btn": el(), "memo-cancel-edit-btn": el(), "memo-text": el(), "ov-memo": el(), "memo-size": el({ value: "3" }) };
  let holdImg = false;
  class Img { set src(v) { (holdImg ? imgWait.p : Promise.resolve()).then(() => setImmediate(() => this.onload && this.onload())); } }
  const ctx = vm.createContext({
    document: { getElementById: id => els[id] }, window: { devicePixelRatio: 1 }, Image: Img,
    DB: { memos: [{ id: "e1", text: "옛", hasImg }] }, closeOv() {}, showOv() {}, memoTab() {}, renderMemoList() {},
    requestAnimationFrame: f => (holdFrame ? frames.push(f) : f()), memoImgGet: async () => { gets.push(1); await wait.p; return data; },
  });
  vm.runInContext([cut("let memoCtx=null", "\nfunction memoTab("), cut("function memoSetupCanvas(", "\nfunction memoPen("), cut("function memoClear(){", "\nasync function saveMemo(){"),
    cut("function cancelMemoEdit(){", "\nasync function startEditMemo("), cut("async function startEditMemo(){", "\nfunction memoStamp(")].join("\n"), ctx);
  vm.runInContext("curMemoId='e1'; startEditMemo()", ctx);
  const down = () => cv.onpointerdown && cv.onpointerdown({ preventDefault() {}, pointerId: 1, clientX: 5, clientY: 5 });
  const move = () => cv.onpointermove && cv.onpointermove({ preventDefault() {}, clientX: 9, clientY: 9 });
  const v = name => vm.runInContext(name, ctx);
  return { wait, imgWait, hold: () => (holdImg = true), draws, strokes, frames, gets, down, move, v, ctx };
}

test("메모 수정 — 옛 그림을 불러오는 동안 그리기를 받지 않고, 그려지면 받음(그 사이 획이 덮이거나 저장에서 빠지지 않음)", async () => {
  const r = runEdit();
  await flush();
  assert.equal(r.v("memoLoading"), true);
  r.down();
  assert.equal(r.v("memoDrawing"), false, "불러오는 중의 획은 받지 않음");
  r.wait.res(); await flush();
  assert.deepEqual([r.draws.length, r.v("memoLoading"), r.v("memoDrawn")], [1, false, false]);
  r.down();
  assert.equal(r.v("memoDrawing"), true);
  vm.runInContext("memoDrawing=false; memoSaving=true", r.ctx);
  r.down();
  assert.equal(r.v("memoDrawing"), false, "메모를 저장하는 동안의 획은 받지 않음");
  vm.runInContext("memoDrawing=true", r.ctx); r.move();
  assert.equal(r.strokes.length, 0, "펜을 내린 채여도 저장 중 이동은 그리지 않음");
  vm.runInContext("memoSaving=false; memoLoading=true", r.ctx); r.move();
  assert.equal(r.strokes.length, 0, "옛 그림을 불러오는 중 이동도 그리지 않음");
  vm.runInContext("memoLoading=false", r.ctx); r.move();
  assert.equal(r.strokes.length, 1);
  vm.runInContext("memoSetupCanvas()", r.ctx);
  assert.equal(r.v("memoDrawing"), false, "캔버스를 다시 준비하면 그리던 획을 끊음");
});

test("메모 수정 — 수정을 연 뒤 다음 프레임 전에 지우기·취소·다른 요청이 오면 옛 그림을 불러오지 않음, 저장 중이어도", async () => {
  const r = runEdit({ holdFrame: true });
  vm.runInContext("memoClear()", r.ctx);
  r.frames.splice(0).forEach(f => f()); r.wait.res(); await flush();
  assert.deepEqual([r.gets.length, r.draws.length, r.v("memoLoading")], [0, 0, false]);
  for (const call of ["cancelMemoEdit()", "openMemo()"]) {
    const c = runEdit({ holdFrame: true });
    vm.runInContext(call, c.ctx);
    c.frames.splice(0).forEach(f => f()); c.wait.res(); await flush();
    assert.deepEqual([c.gets.length, c.draws.length], [0, 0], call);
  }
  const s = runEdit({ holdFrame: true });
  vm.runInContext("memoSaving=true", s.ctx);
  s.frames.splice(0).forEach(f => f()); s.wait.res(); await flush();
  assert.equal(s.gets.length, 0);
  const ok = runEdit({ holdFrame: true });
  ok.frames.splice(0).forEach(f => f()); ok.wait.res(); await flush();
  assert.deepEqual([ok.gets.length, ok.draws.length], [1, 1], "아무 일 없으면 지금처럼 불러옴");
});

test("메모 수정 — 불러오는 중에 캔버스를 다시 준비하면(지우기·취소·다른 메모) 늦게 온 옛 그림은 그리지 않음, 그림이 없으면 바로 그리기를 받음", async () => {
  const r = runEdit();
  await flush();
  vm.runInContext("memoSetupCanvas()", r.ctx);
  assert.equal(r.v("memoLoading"), false);
  r.wait.res(); await flush();
  assert.deepEqual([r.draws.length, r.v("memoLoading")], [0, false]);
  const none = runEdit({ data: null });
  none.wait.res(); await flush();
  assert.deepEqual([none.draws.length, none.v("memoLoading")], [0, false]);
  const noImg = runEdit({ hasImg: false }); await flush();
  assert.equal(noImg.v("memoLoading"), false);
  // 그림 자료는 받았고 그려지기 직전에 다시 준비해도 그리지 않음
  const late = runEdit(); late.hold();
  late.wait.res(); await flush();
  vm.runInContext("memoSetupCanvas()", late.ctx);
  late.imgWait.res(); await flush();
  assert.deepEqual([late.draws.length, late.v("memoLoading")], [0, false]);
});

// 사진 찍기·고르기
function runPhoto(ok, { switchTo = null, busy = "", busyMid = "", genMid = false } = {}) {
  const toasts = [], saved = [], clicks = [], reads = [], els = { "stu-photo": el(), "pho-1101": el(), "photo-input": el({ click: () => clicks.push("click") }) };
  const Reader = fileReaderFor("");
  let ctx;
  class Img { set src(v) { this.width = 600; this.height = 800; setImmediate(() => { if (switchTo) vm.runInContext(`curStu={hak:${JSON.stringify(switchTo)}}`, ctx); if (busyMid) vm.runInContext(`photoBusy=${JSON.stringify(busyMid)}`, ctx); if (genMid) vm.runInContext("photoGen++", ctx); this.onload(); }); } }
  ctx = context({
    document: { getElementById: id => els[id] || null, createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => "data:image/jpeg;S" }) },
    FileReader: class extends Reader { constructor() { super(); reads.push("read"); } }, Image: Img, curStu: { hak: "1101" }, photoSet: async k => { saved.push(k + ":" + vm.runInContext("photoBusy", ctx)); return ok; }, toast: m => toasts.push(m),
  });
  setBusy(ctx, busy);
  vm.runInContext(cut("function pickPhoto(){", "\nfunction catOptionsHTML("), ctx);
  const ev = { target: { files: [{}], value: "x" } };
  vm.runInContext("onPhoto", ctx)(ev);
  return { toasts, els, saved, clicks, reads, ev, ctx };
}

test("사진 찍기 — 저장이 실패하면 화면 사진을 바꾸지 않고 할 일을 알림, 성공은 지금처럼 바꾸고 '사진 저장됨'", async () => {
  const bad = runPhoto(false); await flush();
  assert.deepEqual([bad.toasts, bad.saved, vm.runInContext("photoBusy", bad.ctx)], [[`사진 저장 실패${FAIL}`], ["1101:사진"], ""], "쓰는 동안 잠금을 쥐고 끝나면 풂");
  assert.equal(bad.els["stu-photo"].style.backgroundImage, undefined);
  assert.equal(bad.els["pho-1101"].style.backgroundImage, undefined);
  const good = runPhoto(true); await flush();
  assert.deepEqual(good.toasts, ["사진 저장됨"]);
  assert.equal(good.els["stu-photo"].style.backgroundImage, "url('data:image/jpeg;S')");
  assert.equal(good.els["pho-1101"].style.backgroundImage, "url('data:image/jpeg;S')");
});

test("사진 찍기 — 처리 중에 다른 학생을 열어도 고른 때의 학번에 쓰고, 상세 사진은 그 학생을 보고 있을 때만 바꿈(목록 사진은 그 학번)", async () => {
  const r = runPhoto(true, { switchTo: "1102" }); await flush();
  assert.deepEqual(r.saved, ["1101:사진"]);
  assert.equal(r.els["stu-photo"].style.backgroundImage, undefined);
  assert.equal(r.els["pho-1101"].style.backgroundImage, "url('data:image/jpeg;S')");
  assert.deepEqual(r.toasts, ["사진 저장됨"]);
});

test("사진 찍기 — 사진팩·PDF·복원 중이면 카메라를 열지 않고, 고른 뒤에도 쓰지 않으며, 처리하는 사이 작업이 시작돼도 쓰지 않음", async () => {
  for (const [busy, msg] of [["복원", "복원 중입니다 — 끝난 뒤 다시 해 주세요"], ["PDF", "사진을 가져오는 중입니다 — 끝난 뒤 다시 해 주세요"]]) {
    const r = runPhoto(true, { busy }); await flush();
    assert.deepEqual([r.saved, r.reads, r.toasts, r.ev.target.value, r.els["stu-photo"].style.backgroundImage], [[], [], [msg], "", undefined], "고른 사진을 읽지도 않음");
    vm.runInContext("pickPhoto()", r.ctx);
    assert.deepEqual([r.clicks, r.toasts.length], [[], 2]);
  }
  const mid = runPhoto(true, { busyMid: "사진팩" }); await flush();
  assert.deepEqual([mid.saved, mid.toasts, mid.els["stu-photo"].style.backgroundImage], [[], ["사진을 가져오는 중입니다 — 끝난 뒤 다시 해 주세요"], undefined]);
  const gen = runPhoto(true, { genMid: true }); await flush();
  assert.deepEqual([gen.saved, gen.toasts, gen.els["pho-1101"].style.backgroundImage], [[], ["그 사이 명단·사진을 바꿔 저장하지 않았습니다 — 다시 찍어 주세요"], undefined], "고른 뒤 복원·명단 교체·가져오기가 있었으면 쓰지 않음");
  const free = runPhoto(true); await flush();
  vm.runInContext("pickPhoto()", free.ctx);
  assert.deepEqual([free.clicks, vm.runInContext("photoGen", free.ctx)], [["click"], 0], "사진 한 장 저장은 일괄 작업 차례를 올리지 않음");
});

test("머리 아이콘 — 아이콘 링크는 모두 저장소에 있는 파일을 가리킴(매니페스트 아이콘과 같은 파일)", () => {
  const links = [...HTML.matchAll(/<link\s+rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)].map(m => m[1]);
  assert.equal(links.length, 3, "아이콘 링크 세 줄");
  const man = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")).icons.map(i => i.src);
  for (const h of links) {
    assert.ok(existsSync(new URL("../" + h, import.meta.url)), `${h}가 저장소에 없음`);
    assert.ok(man.includes(h), `${h}가 매니페스트 아이콘과 다름`);
  }
});
