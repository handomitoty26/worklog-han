// 감사실장 최종 검토(DORM-SHARE-CF, 12-14) 지적을 고친 것을 하나씩 확인하는 새 서버 시험
import test from "node:test";
import assert from "node:assert/strict";
import { boot, makeBoard, fakeStorage, rq, sha, jpeg, bytesOf, cat, enc, codeFor, stamp, post, photoBody, NOW, DAY, ADMIN } from "./cf-fake.mjs";
import { HO, recs, shapeOf, postOk, nrecOf } from "../cf-server/src/rules.mjs";
import { front } from "../cf-server/src/front.mjs";
import { readHead } from "../cf-server/src/body.mjs";

const bad = m => ({ ok: false, error: "bad", message: m });
const busy = m => ({ ok: false, error: "busy", message: m });
const holds = s => s.rows("SELECT k FROM holds WHERE until_ms > ?", s.clock.now).map(r => r.k);
const state = (s, k) => { const r = s.rows("SELECT v FROM state WHERE k = ?", k)[0]; return r ? JSON.parse(r.v) : null; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ROWS_MSG = "오늘 서버 사용량이 무료 한도에 닿았습니다 — 오전 9시 뒤 다시 됩니다";
const R2_MSG = "이번 달 파일 저장소 무료 사용량에 닿았습니다 — 다음 달 1일 오전 9시 뒤 다시 됩니다";
const LATE = "시간이 너무 오래 걸렸습니다 — 다시 누르세요";

async function put(s, who, bytes, o = {}) {
  const id = o.id || rq();
  const data = { id, cat: o.cat ?? "양식", name: o.name ?? "가정통신문.hwpx", size: bytes.length, sha: o.sha ?? sha(bytes) };
  const r = await s.call(who, "file_put", data, bytes, o);
  return { id, r, data };
}

async function photoAct(s, who, id, list, o = {}) {
  const ph = photoBody(list);
  const req = o.req || rq();
  const r = await s.call(who, "act", { id, req, memo: o.memo ?? "사진 조치", photos: ph.photos }, ph.rest, o);
  return { r, req };
}

test("관리 열쇠 실패는 접속 주소마다 10분 10번 — 다른 주소의 실패가 운영 PC의 맞는 열쇠를 막지 않음", async () => {
  const s = makeBoard();
  for (let i = 0; i < 10; i++) assert.equal((await s.admin({ cmd: "status" }, "wrong-key-" + i, "203.0.113.50")).error, "admin");
  assert.equal((await s.admin({ cmd: "status" }, ADMIN, "203.0.113.50")).error, "locked");
  assert.equal((await s.admin({ cmd: "status" }, ADMIN, "198.51.100.9")).ok, true);
  s.clock.now += 600001;
  assert.equal((await s.admin({ cmd: "status" }, ADMIN, "203.0.113.50")).ok, true);
});

test("틀린 코드 기록이 가득 차도 차단된 주소는 밀려나지 않음 — 지난 기록·차단 안 된 주소부터 지우고, 차단만 남으면 새 주소는 한 칸('*')에 함께 셈", async () => {
  const keep = HO.IP_MAX;
  HO.IP_MAX = 5;
  try {
    const s = await boot(["김사감"]);
    const wrong = ip => s.send({ op: "list", code: codeFor(30) }, undefined, { ip });
    for (let i = 0; i < 20; i++) await wrong("10.0.0.1");
    for (let i = 2; i <= 12; i++) await wrong("10.0.0." + i);
    assert.equal((await s.call(0, "list", undefined, undefined, { ip: "10.0.0.1" })).error, "busy");
    assert.ok(s.core.fails.size <= 5);
    assert.equal((await s.call(0, "list", undefined, undefined, { ip: "10.0.0.12" })).ok, true);
    // 차단된 주소만으로 가득 참 — 새 주소들은 '*'에 모여 20번이면 함께 막힘, 차단된 주소는 그대로
    for (let k = 2; k <= 5; k++) for (let i = 0; i < 20; i++) await wrong("10.0.1." + k);
    for (let i = 0; i < 20; i++) await wrong("10.0.2." + i);
    assert.equal((await s.call(0, "list", undefined, undefined, { ip: "10.0.3.1" })).error, "busy");
    assert.equal((await s.call(0, "list", undefined, undefined, { ip: "10.0.0.1" })).error, "busy");
  } finally {
    HO.IP_MAX = keep;
  }
});

test("강제 정리는 불리언 true일 때만 — 문자열 'false'·1·null은 bad(10% 보호가 풀리지 않음)", async () => {
  const s = await boot(["김사감"]);
  for (const force of ["false", "true", 1, null]) assert.deepEqual(await s.admin({ cmd: "cleanup", force }), { ...bad("force는 true 또는 false로 적으세요"), proto: 5 });
  assert.equal((await s.admin({ cmd: "cleanup", force: false })).clean.force, false);
});

test("점검 중에는 관리 파일 지우기도 멈춤 — 장부·대기열을 바꾸지 않음", async () => {
  const s = await boot(["김사감"]);
  await put(s, 0, bytesOf(100));
  const f = s.rows("SELECT * FROM files WHERE st = 'pub'")[0];
  await s.admin({ cmd: "maint", on: true });
  assert.equal((await s.admin({ cmd: "file_del", id: f.id, etag: f.etag })).error, "maint");
  assert.deepEqual([s.rows("SELECT st FROM files")[0].st, s.rows("SELECT * FROM dels").length], ["pub", 0]);
  await s.admin({ cmd: "maint", on: false });
  assert.equal((await s.admin({ cmd: "file_del", id: f.id, etag: f.etag })).ok, true);
});

test("점검 켜기가 진행 중 지우기를 기다리는 사이 끄기가 끝나면, 켜기는 changed와 지금 상태(꺼짐)를 답함", async () => {
  const s = await boot(["김사감"]);
  s.storage.db.prepare("INSERT INTO dels (key, at_ms) VALUES ('x/1', ?)").run(s.clock.now);
  let release, entered = false;
  const gate = new Promise(r => { release = r; });
  s.bucket.hooks.delete = async () => { s.bucket.hooks.delete = null; entered = true; await gate; };
  const sweep = s.admin({ cmd: "sweep" });
  for (let i = 0; i < 200 && !entered; i++) await sleep(1);
  const on = s.admin({ cmd: "maint", on: true });
  for (let i = 0; i < 200 && !s.core.maint; i++) await sleep(1);
  assert.deepEqual(await s.admin({ cmd: "maint", on: false }), { ok: true, maint: false, proto: 5 });
  release();
  await sweep;
  assert.deepEqual(await on, { ok: false, error: "changed", message: "그사이 다른 점검 명령이 들어왔습니다 — 상태를 다시 보세요", maint: false, proto: 5 });
});

test("상태 경고(warn) — 지우기 실패·하루 넘은 대기열·저장 크기·행 수·R2 작업이 80%를 넘으면, 판 번호", async () => {
  const s = await boot(["김사감"]);
  let st = await s.admin({ cmd: "status" });
  assert.deepEqual([st.schema, st.warn], [HO.SCHEMA, []]);
  s.storage.db.prepare("INSERT INTO dels (key, at_ms) VALUES ('x/1', ?)").run(s.clock.now - 2 * DAY);
  s.bucket.hooks.delete = async () => { throw new Error("r2 down"); };
  await s.admin({ cmd: "sweep" });
  s.storage.st.size = HO.DB_MAX * 0.9;
  s.core.use.read = HO.ROWS.user[0] * 0.9;
  s.core.tx(() => s.core.setState("r2", JSON.stringify({ m: new Date(s.clock.now).toISOString().slice(0, 7), a: HO.R2_A_MONTH * 0.9, b: 0 })));
  st = await s.admin({ cmd: "status" });
  assert.equal(st.warn.length, 5, JSON.stringify(st.warn));
  for (const w of ["R2 지우기 실패", "하루 넘은 지우기 대기 1건", "저장 크기", "오늘 행 수", "이번 달 R2 작업"]) assert.ok(st.warn.some(x => x.includes(w)), w);
  assert.equal(st.r2.a, HO.R2_A_MONTH * 0.9);
});

test("전체 행 한도는 Cloudflare 하루(UTC — 한국 오전 9시)에 풀리고, 사람마다 횟수는 한국 자정에 풀림(결정 13)", async () => {
  const s = await boot(["김사감", "이사감"]);
  s.clock.now = Date.parse("2026-11-26T08:59:00+09:00");
  await s.call(0, "list");
  const l = s.core.pp.m.S01.l;
  s.core.use.read = HO.ROWS.user[0];
  assert.deepEqual(await s.call(1, "list"), busy(ROWS_MSG));
  s.clock.now = Date.parse("2026-11-26T09:00:01+09:00");
  assert.equal((await s.call(0, "list")).ok, true);
  assert.equal(s.core.pp.m.S01.l, l + 1);
  assert.ok(s.core.use.read < 10000);
});

test("전체 행 한도 관문은 이 일의 최악 행 수가 남았을 때만 — 몇 줄 남았어도 글은 busy, 목록은 됨", async () => {
  const s = await boot(["김사감", "이사감"]);
  s.core.use.written = HO.ROWS.user[1] - HO.COST.post[1] + 1;
  assert.deepEqual((await post(s, 0, { allowFail: true })).r, busy(ROWS_MSG));
  assert.equal((await s.call(0, "list")).ok, true);
  s.core.use.written = HO.ROWS.user[1] - HO.COST.post[1] - 100;
  assert.equal((await post(s, 0, { allowFail: true })).r.ok, true);
});

test("저장 크기(SQLite)가 1GB에 닿으면 글·확인·파일 올리기는 busy, 목록은 됨", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s, 0);
  s.storage.st.size = HO.DB_MAX;
  const full = busy("서버 저장 공간이 거의 찼습니다 — 운영자에게 알려 주세요");
  assert.deepEqual((await post(s, 0, { allowFail: true })).r, full);
  assert.deepEqual(await s.call(1, "ack", { id: p.id, kind: "ack" }), full);
  assert.deepEqual((await put(s, 0, bytesOf(10))).r, full);
  assert.equal((await s.call(1, "list")).ok, true);
  s.storage.st.size = null;
  assert.equal((await s.call(1, "ack", { id: p.id, kind: "ack" })).ok, true);
});

test("R2 무료 작업은 달마다(UTC) 부르기 전에 셈 — 쓰기 한도면 사진 조치·파일 올리기 busy(장부·공간 없음), 읽기 한도면 받기 busy, 다음 달엔 새로", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  const { r } = await photoAct(s, 1, p.id, [jpeg(500, 1), jpeg(600, 2)]);
  assert.deepEqual([state(s, "r2").a, state(s, "r2").b], [2, 0]);
  const fid = r.item.dones[0].ph[0];
  assert.equal((await s.call(0, "photo_get", { id: p.id, fid })).bytes.length, 500);
  assert.equal(state(s, "r2").b, 1);
  s.core.tx(() => s.core.setState("r2", JSON.stringify({ ...state(s, "r2"), a: HO.R2_A_MONTH - 1 })));
  const q = await post(s);
  assert.deepEqual((await photoAct(s, 1, q.id, [jpeg(500, 3), jpeg(600, 4)])).r, busy(R2_MSG));
  assert.deepEqual([s.rows("SELECT * FROM photos WHERE hid = ?", q.id).length, s.core.space(), holds(s)], [0, 1100, []]);
  assert.equal((await put(s, 0, bytesOf(10))).r.ok, true);
  assert.deepEqual((await put(s, 0, bytesOf(11))).r, busy(R2_MSG));
  s.core.tx(() => s.core.setState("r2", JSON.stringify({ ...state(s, "r2"), b: HO.R2_B_MONTH })));
  assert.deepEqual(await s.call(0, "photo_get", { id: p.id, fid }), busy(R2_MSG));
  s.clock.now = Date.parse("2026-12-01T09:00:01+09:00");
  assert.equal((await s.call(0, "photo_get", { id: p.id, fid })).bytes.length, 500);
  assert.deepEqual(state(s, "r2"), { m: "2026-12", a: 0, b: 1 });
});

test("사용량은 행을 쓴 구역마다 저장 — 받기만 계속해도(자리·시간당 양 쓰기) 재시작 뒤 쓴 행 수를 다시 내주지 않음", async () => {
  const s = await boot(["김사감"]);
  const a = await put(s, 0, bytesOf(100));
  for (let i = 0; i < 3; i++) assert.equal((await s.call(0, "file_get", { id: a.r.file.id })).bytes.length, 100);
  await Promise.all(s.waits);
  const w = s.core.use.written;
  s.restart();
  assert.ok(s.core.use.written >= w - 1, s.core.use.written + " < " + w);
});

test("시험 계정(전환 점검) — 1~120분 뒤 만료, 정식 팀원과 서로 보내지도 보지도 않음, 남아 있으면 가져오기 거절, 만료 하루 뒤 정리", async () => {
  const s = await boot(["김사감", "이사감"]);
  for (const t of [0, 121, "30", 1.5]) assert.equal((await s.admin({ cmd: "add", name: "시험" + t, test: t })).message, "시험 계정 시간은 1~120분입니다");
  const t1 = await s.admin({ cmd: "add", name: "시험1", test: 30 }), t2 = await s.admin({ cmd: "add", name: "시험2", test: 30 });
  assert.equal(t1.until, stamp(s.clock.now + 30 * 60000));
  s.staff.push({ id: t1.id, code: t1.code }, { id: t2.id, code: t2.code });
  const reg = await post(s, 0, { scope: "전체", to: ["S02"], need: false });
  // 시험 계정은 시험 계정끼리만 보이고, 정식 팀원의 전체 글은 보지 않음
  let l = await s.call(2, "list");
  assert.deepEqual([l.team.map(x => x.id), l.items], [[t1.id, t2.id], []]);
  assert.equal(s.rows("SELECT * FROM views WHERE sid = ? AND hid = ?", t1.id, reg.id).length, 0);
  assert.deepEqual(await s.call(2, "ack", { id: reg.id, kind: "ack" }), bad("없는 글입니다"));
  assert.deepEqual((await s.call(0, "list")).team.map(x => x.id), ["S01", "S02"]);
  // 시험 계정은 직접 고른 시험 계정에게만, 정식 팀원은 시험 계정에게 못 보냄
  assert.deepEqual((await post(s, 2, { scope: "전체", to: ["S01", "S02"], allowFail: true })).r, bad("시험 계정은 직접 고른 시험 계정에게만 보냅니다"));
  assert.deepEqual((await post(s, 2, { to: ["S01"], allowFail: true })).r, bad("받는 사람이 바뀌었습니다 — 다시 골라 주세요"));
  assert.deepEqual((await post(s, 0, { to: [t1.id], allowFail: true })).r, bad("받는 사람이 바뀌었습니다 — 다시 골라 주세요"));
  const tp = await post(s, 2, { to: [t2.id] });
  l = await s.call(3, "list");
  assert.deepEqual(l.items.map(x => x.id), [tp.id]);
  assert.ok(!(await s.call(1, "list")).items.some(x => x.id === tp.id));
  // 정식 팀원의 더하기에 시험 계정은 안 됨
  const rp = await post(s, 0, { to: ["S02"] });
  assert.equal((await s.call(0, "addto", { id: rp.id, req: rq(), ids: [t1.id] })).message, "더할 수 없는 팀원이 있습니다 — 다시 골라 주세요");
  // 가져오기는 시험 계정이 남아 있으면 거절
  const row = { id: "S01", name: "김사감", code: codeFor(1), st: "사용", team: "사감" };
  assert.equal((await s.admin({ cmd: "import", rows: [row] })).message, "시험 계정이 남아 있습니다 — 정리한 뒤 다시 하세요");
  // 30분 뒤 만료 — auth, 상태에 expired, 하루 뒤 정리에서 줄과 색인이 빠짐
  s.clock.now += 31 * 60000;
  assert.deepEqual(await s.call(2, "list"), { ok: false, error: "auth" });
  assert.deepEqual((await s.admin({ cmd: "status" })).staff.filter(x => x.test).map(x => x.expired), [true, true]);
  s.clock.now += DAY;
  await s.admin({ cmd: "cleanup" });
  assert.deepEqual(s.rows("SELECT id FROM staff ORDER BY id").map(x => x.id), ["S01", "S02"]);
  assert.equal(s.rows("SELECT * FROM views WHERE sid IN (?, ?)", t1.id, t2.id).length, 0);
});

test("정식 팀원 추가 — 살아 있는 전체 글의 목록 색인을 새 사람 줄만 채움(다른 사람 줄은 다시 쓰지 않음)", async () => {
  const s = await boot(["김사감", "이사감"]);
  const a = await post(s, 0, { scope: "전체", to: ["S02"], need: true });
  const b = await post(s, 0, { scope: "전체", to: ["S02"], need: false });
  await post(s, 0, { to: ["S02"] });
  const w = await post(s, 0, { scope: "전체", to: ["S02"] });
  await s.call(0, "withdraw", { id: w.id });
  const before = s.storage.st.writes;
  const n = await s.admin({ cmd: "add", name: "박사감" });
  assert.ok(s.storage.st.writes - before <= 6, "쓴 행 " + (s.storage.st.writes - before));
  assert.deepEqual(s.rows("SELECT hid FROM views WHERE sid = ?", n.id).map(x => x.hid).sort(), [a.id, b.id].sort());
  s.staff.push({ id: n.id, code: n.code });
  assert.deepEqual((await s.call(2, "list")).items.map(x => x.id).sort(), [a.id, b.id].sort());
});

test("사감 번호 — 가져오기에 옛 서버의 다음 번호(next)를 주면 그 뒤부터(지운 번호를 다시 주지 않음), 형식이 틀리면 bad, S9999 다음은 없음", async () => {
  const s = makeBoard();
  const row = i => ({ id: "S" + String(i).padStart(2, "0"), name: "사감" + i, code: codeFor(i), st: "사용", team: "사감" });
  for (const next of [-1, 10000, "17", 1.5]) assert.equal((await s.admin({ cmd: "import", rows: [row(1)], next })).message, "다음 번호 형식이 맞지 않습니다");
  assert.deepEqual(await s.admin({ cmd: "import", rows: [row(1), row(2)], next: 17 }), { ok: true, count: 2, on: 2, next: 17, proto: 5 });
  assert.equal((await s.admin({ cmd: "add", name: "새사람" })).id, "S18");
  s.storage.db.prepare("UPDATE state SET v = '9999' WHERE k = 'next'").run();
  assert.equal((await s.admin({ cmd: "add", name: "또사람" })).message, "사감 번호(S9999)를 다 썼습니다");
  assert.equal(s.rows("SELECT * FROM staff").length, 3);
});

test("저장소 판 — 판 표시가 없고 옛 표에 행이 있으면 사용을 막음(요청은 maint, 관리는 schema, 알람은 쉼), 빈 옛 표는 새로 만듦", async () => {
  const st = fakeStorage();
  st.db.exec("CREATE TABLE state (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  st.db.exec("CREATE TABLE posts (id TEXT)");
  st.db.exec("INSERT INTO posts VALUES ('x')");
  const s = makeBoard({ storage: st });
  const msg = "서버 저장소 판이 맞지 않습니다 — 운영자에게 알려 주세요";
  assert.deepEqual(await s.admin({ cmd: "status" }), { ok: false, error: "schema", message: msg, proto: 5 });
  assert.deepEqual(await s.send({ op: "list", code: codeFor(1) }), { ok: false, error: "maint", message: msg });
  assert.deepEqual(await s.core.alarm(), { retry: false });
  assert.equal(st.db.prepare("SELECT COUNT(*) AS n FROM posts").get().n, 1);
  const e = fakeStorage();
  e.db.exec("CREATE TABLE posts (id TEXT)");
  const s2 = makeBoard({ storage: e });
  const r = await s2.admin({ cmd: "status" });
  assert.deepEqual([r.ok, r.schema, r.posts], [true, HO.SCHEMA, 0]);
  assert.deepEqual(e.db.prepare("SELECT nrec FROM posts").all(), []);
});

test("지우기 대기열 세대 — 지우는 사이 같은 열쇠가 다시 들어오면(늦은 올리기가 되살림) 앞선 지우기는 새 줄을 빼지 않고 장부도 확정하지 않음", async () => {
  const s = await boot(["김사감"]);
  await put(s, 0, bytesOf(100));
  const f = s.rows("SELECT * FROM files WHERE st = 'pub'")[0];
  let n = 0;
  s.bucket.hooks.delete = async () => { if (++n === 1) s.core.tx(() => s.core.enqueue(f.key)); else throw new Error("r2 down"); };
  const d = await s.admin({ cmd: "file_del", id: f.id, etag: f.etag });
  assert.deepEqual([d.ok, d.swept], [true, 1]);
  assert.deepEqual([s.rows("SELECT kept FROM files")[0].kept, s.core.space(), s.rows("SELECT * FROM dels").length], [1, 100, 1]);
  s.bucket.hooks.delete = null;
  assert.deepEqual(await s.admin({ cmd: "sweep" }), { ok: true, swept: 1, proto: 5 });
  assert.deepEqual([s.rows("SELECT kept FROM files")[0].kept, s.core.space(), s.rows("SELECT * FROM dels").length], [0, 0, 0]);
});

test("새벽 정리 — 하루 넘은 사진 예약도 그 (글, 사람)의 보내기가 지금 진행 중이면 남김(같은 열쇠를 다시 쓰는 재시도를 깨지 않음)", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  s.bucket.hooks.put = async () => { throw new Error("network lost"); };
  assert.deepEqual((await photoAct(s, 1, p.id, [jpeg(700, 1)])).r, { ok: false, error: "server" });
  s.bucket.hooks.put = null;
  assert.equal(s.core.space(), 700);
  s.clock.now += 2 * DAY;
  s.core.tx(() => s.core.setHold("act:" + p.id + ":S02", "tok", "S02"));
  await s.admin({ cmd: "cleanup" });
  assert.deepEqual(s.rows("SELECT st FROM photos").map(x => x.st), ["hold"]);
  s.clock.now += 10 * 60000;
  await s.admin({ cmd: "cleanup" });
  assert.deepEqual([s.rows("SELECT st FROM photos").length, s.core.space()], [0, 0]);
});

test("R2가 저장하지 않은 것이 확실한 실패(지문 불일치·JPEG 아님)는 잡은 공간을 바로 돌려줌, 같은 번호로 바르게 다시 보내면 다시 잡음", async () => {
  const s = await boot(["김사감", "이사감"]);
  const b = bytesOf(1000), other = bytesOf(1000, 9);
  const r = await put(s, 0, other, { sha: sha(b) });
  assert.deepEqual(r.r, bad("파일 내용이 맞지 않습니다 — 다시 고르세요"));
  assert.deepEqual([s.core.space(), s.rows("SELECT kept, st FROM files")[0], s.bucket.m.size, holds(s)], [0, { kept: 0, st: "hold" }, 0, []]);
  assert.equal((await put(s, 0, b, { id: r.id })).r.ok, true);
  assert.equal(s.core.space(), 1000);
  const p = await post(s);
  assert.deepEqual((await photoAct(s, 1, p.id, [new Uint8Array(800).fill(7)])).r, bad("사진(JPEG)만 붙일 수 있습니다"));
  assert.deepEqual([s.core.space(), s.rows("SELECT kept FROM photos")[0].kept, holds(s)], [1000, 0, []]);
});

test("받기 — R2 객체의 etag가 장부와 다르면(같은 크기·지문이라도) 싣지 않음, 사진 장부에도 채택 때 etag", async () => {
  const s = await boot(["김사감", "이사감"]);
  const a = await put(s, 0, bytesOf(100));
  const f = s.rows("SELECT * FROM files")[0];
  assert.match(f.etag, /^[0-9a-f]{32}$/);
  s.bucket.m.get(f.key).etag = "other";
  assert.deepEqual(await s.call(1, "file_get", { id: a.r.file.id }), bad("파일이 없습니다 — 목록을 새로 받으세요"));
  const p = await post(s);
  const { r } = await photoAct(s, 1, p.id, [jpeg(700)]);
  const ph = s.rows("SELECT * FROM photos")[0];
  assert.equal(ph.etag, s.bucket.m.get(ph.key).etag);
  s.bucket.m.get(ph.key).etag = "other";
  assert.deepEqual(await s.call(0, "photo_get", { id: p.id, fid: r.item.dones[0].ph[0] }), bad("사진이 없습니다"));
  assert.deepEqual(holds(s), []);
});

test("받기 — 넘긴 스트림의 자리 풀기는 객체 생명주기(waitUntil)에 묶고, R2를 여는 사이 자리를 잃었으면 싣지 않음", async () => {
  const s = await boot(["김사감"]);
  const a = await put(s, 0, bytesOf(100));
  const n = s.waits.length;
  assert.equal((await s.call(0, "file_get", { id: a.r.file.id })).bytes.length, 100);
  assert.equal(s.waits.length, n + 1);
  await s.waits[n];
  assert.deepEqual(holds(s), []);
  s.bucket.hooks.get = async () => { s.bucket.hooks.get = null; s.storage.db.prepare("UPDATE holds SET token = 'other'").run(); };
  assert.deepEqual(await s.call(0, "file_get", { id: a.r.file.id }), busy(LATE));
});

test("시간당 양은 요청을 받기 시작한 시각의 정시 칸에 — 머리를 받는 사이 정각을 넘어도", async () => {
  const s = await boot(["김사감"]);
  s.clock.now = Math.floor(NOW / 3600000) * 3600000 + 3600000 - 500;
  const h0 = Math.floor(s.clock.now / 3600000);
  const b = bytesOf(1000);
  const head = { proto: 5, op: "file_put", code: s.staff[0].code, data: { id: rq(), cat: "양식", name: "a.hwpx", size: b.length, sha: sha(b) } };
  const body = cat(enc.encode(JSON.stringify(head)), enc.encode("\n"), b);
  let first = true;
  const stream = new ReadableStream({ pull(c) { if (first) { first = false; s.clock.now += 1000; c.enqueue(body); } else c.close(); } });
  assert.equal((await s.send(head, b, { stream })).ok, true);
  assert.deepEqual(s.rows("SELECT hour, bytes FROM usage WHERE sid = 'S01'"), [{ hour: h0, bytes: 1000 }]);
});

test("올리기는 장마다 길이 고정 스트림으로 R2에 흘려 보냄 — 바이트를 메모리에 모으지 않음", async () => {
  const s = await boot(["김사감", "이사감"]);
  const kinds = [];
  s.bucket.hooks.put = async (key, data) => { kinds.push(data instanceof ReadableStream); };
  const p = await post(s);
  assert.equal((await photoAct(s, 1, p.id, [jpeg(700, 1), jpeg(800, 2)])).r.ok, true);
  assert.equal((await put(s, 0, bytesOf(300))).r.ok, true);
  assert.deepEqual([kinds, s.bucket.putBytes], [[true, true, true], 1800]);
});

test("머리 읽기 — 한 조각에 머리와 큰 파일이 같이 와도 머리만 복사하고 나머지는 그대로 이어 받음, 줄바꿈이 한도 안에 없으면 null", async () => {
  const head = enc.encode('{"op":"x"}'), big = bytesOf(1000000);
  const one = (...chunks) => new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(x); c.close(); } });
  const rd = await readHead(one(cat(head, enc.encode("\n"), big)), 65536);
  assert.deepEqual([rd.nl, rd.headLen, Buffer.from(rd.head).toString(), rd.head.buffer.byteLength], [true, head.length, '{"op":"x"}', head.length]);
  const got = [];
  assert.equal(await rd.pump(big.length, b => { got.push(b); }), big.length);
  assert.ok(Buffer.from(cat(...got)).equals(Buffer.from(big)));
  assert.equal(await rd.end(), true);
  assert.equal(await readHead(one(cat(new Uint8Array(200000).fill(65), enc.encode("\n"))), 65536), null);
  const rd2 = await readHead(one(head.subarray(0, 3), cat(head.subarray(3), enc.encode("\nAB"))), 65536);
  assert.deepEqual([Buffer.from(rd2.head).toString(), rd2.nl, await rd2.end()], ['{"op":"x"}', true, false]);
});

test("앞문 — Board 호출이 실패해도 HTTP 200 JSON(server, 운영 출처 CORS 포함), 관리 입구도 JSON", async () => {
  const env = { ALLOWED_ORIGIN: "https://app.example" };
  const stub = () => ({ fetch: async () => { throw new Error("DO reset"); } });
  const r = await front(new Request("https://w/", { method: "POST", headers: { origin: "https://app.example", "content-length": "2" }, body: "{}" }), env, stub);
  assert.deepEqual([r.status, r.headers.get("access-control-allow-origin"), await r.json()], [200, "https://app.example", { ok: false, error: "server", proto: 5 }]);
  const a = await front(new Request("https://w/admin", { method: "POST", headers: { "content-length": "2" }, body: "{}" }), env, stub);
  assert.deepEqual([a.status, await a.json()], [200, { ok: false, error: "server", proto: 5 }]);
});

test("공유 취소도 글 변경이라 rev +1, 요청 번호 장부는 30일 뒤 정리", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  await s.call(1, "act", { id: p.id, req: rq(), memo: "했음" });
  await s.call(0, "withdraw", { id: p.id });
  assert.equal(s.rows("SELECT rev FROM posts")[0].rev, 2);
  assert.equal(s.rows("SELECT * FROM reqs").length, 1);
  s.clock.now += 29 * DAY;
  await s.admin({ cmd: "cleanup" });
  assert.equal(s.rows("SELECT * FROM reqs").length, 1);
  s.clock.now += 2 * DAY;
  await s.admin({ cmd: "cleanup" });
  assert.equal(s.rows("SELECT * FROM reqs").length, 0);
});

test("기록 채택 — 옛 서버 recs_·shape_ 조건 그대로: 깨진 끝냄, 글보다 앞선·이름 없는 기록, 작성자의 조치, 받는 사람 아닌 사람, 틀린 더함은 채택하지 않음", () => {
  const at = stamp(NOW), later = stamp(NOW + 60000), before = stamp(NOW - 60000);
  const base = { id: "h000001x", at, atMs: NOW, date: "2026-11-25", time: "10:00", place: "", sid: "S01", name: "김", body: "x", st: "정상", stAt: "", scope: "직접",
    to: ["S02", "S03"], urgent: "", need: "예", rev: 0, adds: [], acks: [], dones: [], close: null, broken: false };
  const R = p => recs(p, shapeOf(p));
  assert.equal(R({ ...base, close: { sid: "S01" } }).closed, false);
  assert.equal(R({ ...base, close: { sid: "S01", name: "김", at: later, memo: 5 } }).closed, false);
  assert.equal(R({ ...base, close: { sid: "S01", name: "김", at: before, memo: "끝" } }).closed, false);
  assert.equal(R({ ...base, close: { sid: "S02", name: "이", at: later, memo: "끝" } }).closed, false);
  assert.equal(R({ ...base, close: { sid: "S01", name: "김", at: later, memo: "끝" } }).closed, true);
  const d = (sid, t, o = {}) => ({ sid, name: "이", at: t, memo: "했음", ph: [], rid: "", ...o });
  assert.deepEqual(R({ ...base, dones: [d("S02", before), d("S02", later, { name: "" }), d("S01", later), d("S09", later), d("S03", later, { memo: "x".repeat(201) })] }).dones, []);
  assert.equal(R({ ...base, dones: [d("S02", later), d("S03", later)] }).closed, true);
  assert.deepEqual(R({ ...base, dones: [d("S02", later, { ph: ["bad"] })] }).dones[0].ph, []);
  const r = R({ ...base, dones: [d("S02", stamp(NOW + 120000), { memo: "둘째" }), d("S02", later, { memo: "첫째" })] });
  assert.deepEqual([r.dones.map(x => x.memo), r.acks.map(x => x.sid)], [["첫째"], ["S02"]]);
  assert.deepEqual(R({ ...base, at: "깨짐", dones: [d("S02", later)] }).dones, []);
  const add = (req, t, ids) => ({ req, at: t, ids });
  const sh = shapeOf({ ...base, adds: [add("x", later, ["S04"]), add("r" + "1".repeat(19), before, ["S05"]), add("r" + "2".repeat(19), later, ["S06"]),
    add("r" + "2".repeat(19), later, ["S07"]), add("r" + "3".repeat(19), later, ["S09", "S08"]), "깨짐"] });
  assert.deepEqual(sh.all, ["S02", "S03", "S06"]);
  assert.equal(postOk(base), true);
  assert.equal(postOk({ ...base, atMs: NOW + 5000 }), false);
  assert.equal(postOk({ ...base, st: "취소", stAt: "" }), false);
  assert.equal(postOk({ ...base, date: "2026-02-30" }), false);
  assert.equal(nrecOf({ ...base, adds: [1], acks: [1, 2], dones: [1], close: {} }), 5);
});

test("새벽 정리 — 오래된 후보를 200줄씩 최대 1000줄만 훑고(읽는 행 상한), 다음 정리는 이어서, 끝까지 읽으면 처음부터", async () => {
  const s = await boot(["김사감"]);
  const ins = s.storage.db.prepare(`INSERT INTO posts (id, at, at_ms, date, time, place, sid, name, body, st, st_at, scope, to_ids, urgent, need, adds, acks, dones, close, rev, open, nrec)
    VALUES (?, ?, ?, '2025-01-01', '10:00', '', 'XX', '', 'x', '정상', '', '직접', 'S01', 0, 1, '[]', '[]', '[]', '', 0, 0, 0)`);
  const t = NOW - 400 * DAY;
  for (let i = 0; i < 1500; i++) ins.run("h" + String(i).padStart(6, "0") + "x", stamp(t + i * 1000), t + i * 1000);
  const r0 = s.storage.st.reads;
  await s.admin({ cmd: "cleanup" });
  assert.ok(s.storage.st.reads - r0 <= 1300, "읽은 행 " + (s.storage.st.reads - r0));
  assert.equal(state(s, "ccur").id, "h000999x");
  s.clock.now += DAY;
  await s.admin({ cmd: "cleanup" });
  assert.equal(s.rows("SELECT v FROM state WHERE k = 'ccur'")[0].v, "");
  assert.equal(s.rows("SELECT COUNT(*) AS n FROM posts")[0].n, 1500);
});

// 명단 200명용 코드(codeFor는 32명마다 겹침)
function code200(i) {
  const C = HO.CODE_CHARS;
  let x = "QRST";
  for (let k = 0, n = i; k < 8; k++, n = Math.floor(n / 32)) x += C[n % 32];
  return x.slice(0, 4) + "-" + x.slice(4, 8) + "-" + x.slice(8);
}

test("사용 중인 정식 팀원은 51명까지(전체 글 받는 사람 50명과 맞춤) — 가져오기·추가·다시 사용 모두, 시험 계정은 따로", async () => {
  const s = makeBoard();
  const msg = "사용 중인 팀원은 51명까지입니다(전체 글 받는 사람 50명) — 다른 팀원을 중지한 뒤 하세요";
  const rows = Array.from({ length: 53 }, (_, i) => ({ id: "S" + String(i + 1).padStart(2, "0"), name: "사감" + (i + 1), code: code200(i + 1), st: "사용", team: "사감" }));
  assert.equal((await s.admin({ cmd: "import", rows: rows.slice(0, 52) })).message, msg);
  rows[51].st = "중지";
  rows[52].st = "중지";
  assert.equal((await s.admin({ cmd: "import", rows })).ok, true);
  assert.equal((await s.admin({ cmd: "add", name: "새사람" })).message, msg);
  assert.equal((await s.admin({ cmd: "start", id: "S52" })).message, msg);
  assert.equal((await s.admin({ cmd: "add", name: "시험", test: 10 })).ok, true);
  assert.equal((await s.admin({ cmd: "stop", id: "S01" })).ok, true);
  assert.equal((await s.admin({ cmd: "start", id: "S52" })).ok, true);
  assert.equal((await s.admin({ cmd: "start", id: "S52" })).ok, true);
});

test("행 수 상한 — 명단 200명(사용 51)·목록 400건(미조치 150 넘음)·받는 사람 40명 글에서도 요청 한 번에 읽고 쓴 행 × 3이 관문 비용(COST) 안", async () => {
  const s = makeBoard();
  const rows = Array.from({ length: 200 }, (_, i) => ({ id: "S" + String(i + 1).padStart(2, "0"), name: "사감" + (i + 1), code: code200(i + 1), st: i < 51 ? "사용" : "중지", team: i < 25 ? "사감" : "교사" }));
  assert.equal((await s.admin({ cmd: "import", rows })).ok, true);
  await s.admin({ cmd: "phrases", rows: HO.PH_FIRST });
  await s.admin({ cmd: "cats", list: HO.CATS_FIRST });
  s.staff = rows.map(r => ({ id: r.id, code: r.code }));
  const fresh = () => { s.core.pp.m = {}; s.core.use.read = 0; s.core.use.written = 0; s.clock.now += 1000; };
  const worst = {};
  const measure = async (op, fn) => {
    const r0 = s.storage.st.reads, w0 = s.storage.st.writes;
    const r = await fn();
    const m = [s.storage.st.reads - r0, s.storage.st.writes - w0];
    worst[op] = [Math.max(m[0], (worst[op] || [0, 0])[0]), Math.max(m[1], (worst[op] || [0, 0])[1])];
    return r;
  };
  for (let i = 0; i < 160; i++) { fresh(); await post(s, 0, { need: true }); }
  for (let i = 0; i < 260; i++) { fresh(); await post(s, 0, { need: false }); }
  // 받는 사람 20명 + 더함 20명, 모두 조치
  fresh();
  const big = await measure("post", () => post(s, 0, { to: rows.slice(1, 21).map(r => r.id) }));
  for (let k = 0; k < 20; k++) { fresh(); await measure("addto", () => s.call(0, "addto", { id: big.id, req: rq(), ids: [rows[21 + k].id] })); }
  for (let k = 1; k < 41; k++) { fresh(); assert.equal((await measure("act", () => s.call(k, "act", { id: big.id, req: rq(), memo: "했음" }))).ok, true); }
  fresh();
  const all = await measure("post", () => post(s, 1, { scope: "전체", to: rows.slice(0, 51).filter(r => r.id !== "S02").map(r => r.id), need: true }));
  fresh();
  await measure("ack", () => s.call(5, "ack", { id: all.id, kind: "ack" }));
  fresh();
  await measure("close", () => s.call(1, "close", { id: all.id, req: rq(), memo: "끝" }));
  fresh();
  const l = await measure("list", () => s.call(1, "list"));
  assert.deepEqual([l.items.length, l.openMore], [400, true]);
  fresh();
  await measure("withdraw", () => s.call(1, "withdraw", { id: all.id }));
  fresh();
  const f = await measure("file_put", () => put(s, 0, bytesOf(100)));
  fresh();
  await measure("files", () => s.call(3, "files"));
  fresh();
  await measure("file_get", async () => { const g = await s.call(3, "file_get", { id: f.r.file.id }); await Promise.all(s.waits); return g; });
  for (const [op, [r, w]] of Object.entries(worst)) {
    const c = HO.COST[op];
    assert.ok(r * 3 <= c[0] && w * 3 <= c[1], op + " 읽기 " + r + "·쓰기 " + w + " × 3 > " + c);
  }
});

test("상태 보기 — 명단에 코드 해시 없음, 점검 중이면 경고, liveReal은 정식 팀원의 살아 있는 글만(시험 계정 글·취소 글 빼고)", async () => {
  const s = await boot(["김사감", "이사감"]);
  const t1 = await s.admin({ cmd: "add", name: "시험1", test: 30 }), t2 = await s.admin({ cmd: "add", name: "시험2", test: 30 });
  s.staff.push({ id: t1.id, code: t1.code }, { id: t2.id, code: t2.code });
  await post(s, 0, { to: ["S02"] });
  const gone = await post(s, 0, { to: ["S02"] });
  assert.equal((await s.call(0, "withdraw", { id: gone.id })).ok, true);
  await post(s, 2, { to: [t2.id] });
  let st = await s.admin({ cmd: "status" });
  assert.deepEqual([st.live, st.liveReal], [2, 1]);
  assert.equal(st.staff.length, 4);
  for (const x of st.staff) assert.deepEqual(Object.keys(x).sort(), ["expired", "id", "made", "name", "st", "team", "test"]);
  for (const h of s.rows("SELECT hash FROM staff")) assert.ok(!JSON.stringify(st).includes(h.hash));
  assert.ok(!st.warn.includes("점검 중입니다"));
  assert.equal((await s.admin({ cmd: "maint", on: true })).ok, true);
  st = await s.admin({ cmd: "status" });
  assert.ok(st.warn.includes("점검 중입니다"), JSON.stringify(st.warn));
});

test("확인한 사람이 조치하면 확인 기록을 또 적지 않음 — 장부의 확인은 사람마다 한 줄", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s, 0, { to: ["S02"] });
  assert.equal((await s.call(1, "ack", { id: p.id, kind: "ack" })).ok, true);
  assert.equal((await s.call(1, "act", { id: p.id, req: rq(), memo: "처리했습니다" })).ok, true);
  assert.deepEqual(JSON.parse(s.rows("SELECT acks FROM posts WHERE id = ?", p.id)[0].acks).map(x => x.sid), ["S02"]);
});

test("완료된 사진 조치의 재전송도 하루 사진 조치 50번·시간당 양에 셈", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  const ph = [jpeg(700, 1)];
  const a1 = await photoAct(s, 1, p.id, ph);
  assert.equal(a1.r.ok, true);
  s.core.per("S02").p = HO.DAY_PHOTO_ACT;
  assert.deepEqual((await photoAct(s, 1, p.id, ph, { req: a1.req })).r, busy("오늘 사진 조치(50번)를 다 썼습니다 — 사진 없이 적거나 자정 뒤 다시 하세요"));
  s.core.per("S02").p = 0;
  const hour = Math.floor(s.clock.now / 3600000);
  s.core.tx(() => s.core.q("UPDATE usage SET bytes = ? WHERE sid = 'S02' AND hour = ?", HO.HOUR_BYTES - 699, hour));
  assert.deepEqual((await photoAct(s, 1, p.id, ph, { req: a1.req })).r, busy("한 시간에 주고받을 수 있는 양(300MB)을 넘습니다 — 다음 정시 뒤에 하세요"));
  s.core.tx(() => s.core.q("UPDATE usage SET bytes = ? WHERE sid = 'S02' AND hour = ?", HO.HOUR_BYTES - 700, hour));
  assert.equal((await photoAct(s, 1, p.id, ph, { req: a1.req })).r.ok, true);
});

test("R2가 바이트를 다 받은 뒤 다른 오류로 실패하면 결과 모름(server) — 지문 틀림으로 보지 않고 공간은 예약대로 둠", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  s.bucket.hooks.put = async (key, data) => { const r = data.getReader(); while (!(await r.read()).done); throw new Error("internal error"); };
  assert.deepEqual((await photoAct(s, 1, p.id, [jpeg(700, 1)])).r, { ok: false, error: "server" });
  assert.deepEqual([s.core.space(), s.rows("SELECT kept, st FROM photos")[0]], [700, { kept: 1, st: "hold" }]);
  assert.deepEqual((await put(s, 0, bytesOf(900))).r, { ok: false, error: "server" });
  assert.deepEqual([s.core.space(), s.rows("SELECT kept, st FROM files")[0]], [1600, { kept: 1, st: "hold" }]);
});

test("본문이 장 크기보다 먼저 끝나면(끊긴 연결) R2 올리기를 닫지 않고 끊음 — 공간은 바로 돌려줌", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  const img = jpeg(5000, 2);
  const head = enc.encode(JSON.stringify({ proto: 5, op: "act", code: s.staff[1].code, who: "S02",
    data: { id: p.id, req: rq(), memo: "사진 조치", photos: [{ size: img.length, sha: sha(img) }] } }));
  const body = cat(head, enc.encode("\n"), img.slice(0, 3000));
  const stream = new ReadableStream({ pull(c) { c.enqueue(body); c.close(); } });
  const r = await s.call(1, "act", {}, undefined, { stream, len: head.length + 1 + img.length });
  assert.deepEqual(r, bad("사진 내용이 맞지 않습니다 — 다시 골라 주세요"));
  assert.deepEqual([s.bucket.putBytes || 0, s.bucket.m.size, s.core.space(), holds(s)], [0, 0, 0, []]);
});

test("새벽 정리 — 하루 넘게 공개되지 않은 파일 올리기 예약은 지움 표시·대기열로(올리기가 진행 중이면 남김)", async () => {
  const s = await boot(["김사감"]);
  s.bucket.hooks.put = async () => { throw new Error("network lost"); };
  const f = await put(s, 0, bytesOf(900));
  assert.deepEqual(f.r, { ok: false, error: "server" });
  s.bucket.hooks.put = null;
  assert.deepEqual([s.core.space(), s.rows("SELECT st FROM files")[0].st], [900, "hold"]);
  s.clock.now += 2 * DAY;
  s.core.tx(() => s.core.setHold("put:" + f.id, "tok", "S01"));
  await s.admin({ cmd: "cleanup" });
  assert.deepEqual(s.rows("SELECT st, kept FROM files"), [{ st: "hold", kept: 1 }]);
  s.clock.now += 10 * 60000;
  await s.admin({ cmd: "cleanup" });
  assert.deepEqual([s.rows("SELECT st, kept FROM files"), s.core.space(), s.rows("SELECT * FROM dels").length], [[{ st: "del", kept: 0 }], 0, 0]);
});
