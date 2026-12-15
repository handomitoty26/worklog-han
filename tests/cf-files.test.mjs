// 새 서버(cf-server) 시험 3 — 공용 파일(목록·올리기·받기·재시도·공간·자리), 관리 명령(가져오기·추가·코드·지우기·점검·내보내기), 앞문(CORS·길이·경로)
import test from "node:test";
import assert from "node:assert/strict";
import { boot, makeBoard, rq, sha, bytesOf, codeFor, stamp, cat, enc, NOW, DAY, ADMIN } from "./cf-fake.mjs";
import { HO } from "../cf-server/src/rules.mjs";
import { front } from "../cf-server/src/front.mjs";

const bad = m => ({ ok: false, error: "bad", message: m });
const holds = s => s.rows("SELECT k FROM holds WHERE until_ms > ?", s.clock.now).map(r => r.k);

async function put(s, who, bytes, o = {}) {
  const id = o.id || rq();
  const data = { id, cat: o.cat ?? "양식", name: o.name ?? "가정통신문.hwpx", size: o.size ?? bytes.length, sha: o.sha ?? sha(bytes), ...o.data };
  const r = await s.call(who, "file_put", data, o.rest ?? bytes, o);
  return { id, r, data };
}

test("file_put: R2에 올리고 목록·받기가 같은 바이트, 올린 사람은 올릴 때 이름, 받기 메타에 이름·크기·지문", async () => {
  const s = await boot(["김사감", "이사감"]);
  const b = bytesOf(5000);
  const { r } = await put(s, 0, b, { name: "  3월\u0007 식단/표.xlsx " });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.file).sort(), ["at", "by", "cat", "id", "name", "sid", "size"]);
  assert.equal(r.file.name, "3월 식단표.xlsx");
  assert.equal(r.file.by, "김사감");
  assert.equal(r.file.at, stamp(NOW));
  const l = await s.call(1, "files");
  assert.deepEqual(l.items, [r.file]);
  assert.deepEqual(l.cats, ["양식", "명단", "규정", "공문", "기타"]);
  assert.deepEqual(l.oldCats, []);
  assert.equal(l.next, "");
  const g = await s.call(1, "file_get", { id: r.file.id });
  assert.deepEqual(g.bytes, b);
  assert.deepEqual(g.meta, { proto: 5, ok: true, me: { id: "S02", name: "이사감", team: "사감" }, name: "3월 식단표.xlsx", size: 5000, sha256: sha(b) });
  // 이름을 바꾼 뒤에도 올린 사람 칸은 올릴 때 이름
  assert.deepEqual(s.rows("SELECT st, kept FROM files"), [{ st: "pub", kept: 1 }]);
  assert.equal(s.core.space(), 5000);
  assert.deepEqual(holds(s), []);
});

test("file_put: 이름 규칙·크기·지문·내용·번호·분류 모양이 틀리면 bad, R2·장부에 아무것도 없음 — 10MB 딱은 됨", async () => {
  const s = await boot(["김사감"]);
  const b = bytesOf(100);
  const cases = [
    [{ data: { id: "짧음" } }, "올리기 번호 형식이 맞지 않습니다"], [{ cat: "" }, "분류를 고르세요"], [{ cat: "가".repeat(21) }, "분류를 고르세요"],
    [{ name: "실행.exe" }, "허용하는 형식이 아닙니다(한글·PDF·워드·엑셀·파워포인트·글·사진만)"], [{ name: ".pdf" }, "허용하는 형식이 아닙니다(한글·PDF·워드·엑셀·파워포인트·글·사진만)"],
    [{ name: "  .pdf" }, "허용하는 형식이 아닙니다(한글·PDF·워드·엑셀·파워포인트·글·사진만)"], [{ name: 7 }, "파일 이름이 맞지 않습니다"],
    [{ size: 0 }, "파일은 10MB까지입니다"], [{ size: 10485761 }, "파일은 10MB까지입니다"], [{ size: 1.5 }, "파일은 10MB까지입니다"],
    [{ sha: "x" }, "파일 지문 형식이 맞지 않습니다"], [{ size: 99 }, "파일 내용이 맞지 않습니다 — 다시 고르세요"],
    [{ sha: sha(bytesOf(100, 9)) }, "파일 내용이 맞지 않습니다 — 다시 고르세요"], [{ cat: "없는분류" }, "없는 분류입니다 — 목록을 새로 받으세요"]
  ];
  for (const [o, m] of cases) assert.deepEqual((await put(s, 0, b, o)).r, bad(m), m);
  assert.deepEqual(await s.call(0, "file_put", null, b), bad("파일 형식이 맞지 않습니다"));
  assert.equal(s.bucket.m.size, 0);
  assert.ok(s.rows("SELECT st FROM files").every(x => x.st === "hold"), "지문이 틀린 것만 예약 줄(하루 뒤 정리)");
  // 확장자를 지키며 100자로 줄임
  const long = await put(s, 0, b, { name: "가".repeat(150) + ".hwpx" });
  assert.equal(Array.from(long.r.file.name).length, 100);
  assert.ok(long.r.file.name.endsWith(".hwpx"));
  const big = bytesOf(10485760);
  assert.equal((await put(s, 0, big)).r.file.size, 10485760);
});

test("file_put 재시도: 같은 번호·같은 내용은 파일 하나(분류가 사라지고 공간이 차도 같은 결과), 다른 내용·분류·이름·사람이면 bad", async () => {
  const s = await boot(["김사감", "이사감"]);
  const b = bytesOf(300);
  const first = await put(s, 0, b, { cat: "공문" });
  await s.admin({ cmd: "cats", list: ["양식"] });
  s.storage.db.prepare("UPDATE state SET v = ? WHERE k = 'space'").run(String(2147483648));
  const again = await put(s, 0, b, { id: first.id, cat: "공문" });
  assert.deepEqual(again.r.file, first.r.file);
  assert.equal(s.rows("SELECT * FROM files").length, 1);
  const same = { id: first.id, cat: "공문" };
  assert.deepEqual((await put(s, 0, bytesOf(300, 8), same)).r, bad("같은 올리기 번호로 다른 파일을 보냈습니다 — 새로 올리세요"));
  assert.deepEqual((await put(s, 0, b, { ...same, cat: "양식" })).r, bad("같은 올리기 번호로 다른 파일을 보냈습니다 — 새로 올리세요"));
  assert.deepEqual((await put(s, 0, b, { ...same, name: "다른이름.hwpx" })).r, bad("같은 올리기 번호로 다른 파일을 보냈습니다 — 새로 올리세요"));
  assert.deepEqual((await put(s, 1, b, same)).r, bad("같은 올리기 번호로 다른 파일을 보냈습니다 — 새로 올리세요"));
  // 머리(크기·지문)는 같고 본문만 다르면 R2가 거절 — 공개된 파일은 그대로
  const forged = bytesOf(300, 4);
  assert.deepEqual((await put(s, 0, b, { ...same, rest: forged })).r, bad("파일 내용이 맞지 않습니다 — 다시 고르세요"));
  assert.deepEqual((await s.call(1, "file_get", { id: first.r.file.id })).bytes, b);
});

test("file_put: 앞선 실행이 죽어 '올리는 중'(예약)이 남았으면 6분 안은 busy, 지나면 같은 줄로 끝냄 — 다른 사람의 올리는 중 번호는 bad", async () => {
  const s = await boot(["김사감", "이사감"]);
  const b = bytesOf(400);
  s.bucket.hooks.put = async () => { throw new Error("connection reset"); };
  const first = await put(s, 0, b);
  assert.deepEqual(first.r, { ok: false, error: "server" });
  s.bucket.hooks.put = null;
  // 죽은 실행을 흉내 — 예약 줄을 다시 살려 둠
  s.storage.db.prepare("INSERT INTO holds (k, token, sid, until_ms) VALUES (?, 'dead', 'S01', ?)").run("put:" + first.id, s.clock.now + 360000);
  assert.deepEqual((await put(s, 0, b, { id: first.id })).r, { ok: false, error: "busy", message: "앞선 올리기가 아직 끝나지 않았습니다 — 잠시 뒤 다시 누르세요" });
  assert.deepEqual((await put(s, 1, b, { id: first.id })).r, bad("올리기 번호가 겹칩니다 — 새로 올리세요"));
  s.clock.now += 360001;
  const done = await put(s, 0, b, { id: first.id });
  assert.equal(done.r.ok, true);
  assert.equal(s.rows("SELECT * FROM files").length, 1);
  assert.equal(s.core.space(), 400);
});

test("file_put: 올리는 사이 '중지'된 사감은 auth — 새 파일은 공개하지 않고 지우기 대기열로, 운영자가 지운 번호로 다시 보내면 새로 만들지 않음", async () => {
  const s = await boot(["김사감", "이사감"]);
  const b = bytesOf(500);
  s.bucket.hooks.put = async () => { s.bucket.hooks.put = null; await s.admin({ cmd: "stop", id: "S01" }); };
  const r = await put(s, 0, b);
  assert.deepEqual(r.r, { ok: false, error: "auth" });
  assert.deepEqual(s.rows("SELECT st FROM files").map(x => x.st), ["del"]);
  assert.equal(s.rows("SELECT * FROM dels").length, 1);
  assert.deepEqual((await s.call(1, "files")).items, []);
  await s.admin({ cmd: "start", id: "S01" });
  assert.deepEqual((await put(s, 0, b, { id: r.id })).r, bad("이미 올린 파일을 운영자가 지웠거나 옮겼습니다 — 다시 올리려면 파일을 새로 고르세요"));
  // 공개된 파일의 재전송 사이 운영자가 지우는 경우는 '공개된 파일의 재전송' 시험에서(R2에 다시 쓰지 않음)
});

test("file_put 공간: 지우지 않은 파일·사진 합 + 이번 파일이 2GB를 넘으면 bad, 지운 것이 R2에서 확인되면 공간이 돌아옴", async () => {
  const s = await boot(["김사감"]);
  const b = bytesOf(1000);
  const a = await put(s, 0, b);
  s.storage.db.prepare("UPDATE state SET v = ? WHERE k = 'space'").run(String(2147483648 - 999));
  assert.deepEqual((await put(s, 0, b)).r, bad("공간이 찼습니다 — 운영자에게 알려 주세요"));
  const f = s.rows("SELECT * FROM files WHERE st = 'pub'")[0];
  const d = await s.admin({ cmd: "file_del", id: f.id, etag: f.etag });
  assert.equal(d.ok, true);
  assert.equal(d.swept, 1);
  assert.equal(s.core.space(), 2147483648 - 1999);
  assert.equal((await put(s, 0, b)).r.ok, true);
  void a;
});

test("files: 분류 거르기·최신 먼저·100개씩 다음 쪽, 옛 분류(지금 분류에 없는 것)는 첫 쪽에만 50개까지(넘으면 oldMore), 이상한 분류·쪽 표시는 bad", async () => {
  const s = await boot(["김사감"]);
  const list = Array.from({ length: 53 }, (_, i) => "옛" + i);
  await s.admin({ cmd: "cats", list: list.slice(0, 20) });
  const ids = [];
  for (let i = 0; i < 53; i++) {
    s.core.pp.m = {};
    s.clock.now += 1000;
    if (i === 20) await s.admin({ cmd: "cats", list: list.slice(20, 40) });
    if (i === 40) await s.admin({ cmd: "cats", list: list.slice(40, 53).concat(["양식"]) });
    ids.push((await put(s, 0, bytesOf(10, i), { cat: list[i] })).r.file.id);
  }
  for (let i = 0; i < 110; i++) { s.core.pp.m = {}; s.clock.now += 1000; ids.push((await put(s, 0, bytesOf(10, i), { cat: "양식" })).r.file.id); }
  let r = await s.call(0, "files");
  assert.equal(r.items.length, 100);
  assert.equal(r.items[0].id, ids[ids.length - 1]);
  assert.equal(r.oldCats.length, 40);
  assert.equal(r.oldMore, undefined);
  const r2 = await s.call(0, "files", { page: r.next });
  assert.equal(r2.items.length, 63);
  assert.equal(r2.oldCats, undefined);
  assert.equal(r2.next, "");
  assert.deepEqual(r.items.concat(r2.items).map(x => x.id), ids.slice().reverse());
  r = await s.call(0, "files", { cat: "옛3" });
  assert.deepEqual(r.items.map(x => x.id), [ids[3]]);
  await s.admin({ cmd: "cats", list: ["양식"] });
  r = await s.call(0, "files");
  assert.equal(r.oldCats.length, 50);
  assert.equal(r.oldMore, true);
  assert.deepEqual(await s.call(0, "files", { cat: 3 }), bad("분류 형식이 맞지 않습니다"));
  assert.deepEqual(await s.call(0, "files", { page: "x" }), bad("쪽 표시가 맞지 않습니다"));
  assert.deepEqual(await s.call(0, "files", { page: "1.a" }), bad("쪽 표시가 맞지 않습니다"));
  assert.deepEqual(await s.call(0, "files", "x"), bad("요청 형식이 맞지 않습니다"));
});

test("file_get: 지운 파일·없는 파일·모양 틀린 번호는 bad, R2에 없거나 내용이 다르면 bad, 받는 사이 지우기·중지면 싣지 않음", async () => {
  const s = await boot(["김사감", "이사감"]);
  const b = bytesOf(700);
  const { r } = await put(s, 0, b);
  const f = s.rows("SELECT * FROM files")[0];
  const none = bad("파일이 없습니다 — 목록을 새로 받으세요");
  assert.deepEqual(await s.call(1, "file_get", { id: "!" }), bad("파일 번호 형식이 맞지 않습니다"));
  assert.deepEqual(await s.call(1, "file_get", { id: "a".repeat(24) }), none);
  s.bucket.hooks.get = async () => { s.bucket.hooks.get = null; await s.admin({ cmd: "stop", id: "S02" }); };
  assert.deepEqual(await s.call(1, "file_get", { id: r.file.id }), { ok: false, error: "auth" });
  await s.admin({ cmd: "start", id: "S02" });
  const other = bytesOf(700, 5);
  s.bucket.m.set(f.key, { ...s.bucket.m.get(f.key), bytes: other, sha: sha(other) });
  assert.deepEqual(await s.call(1, "file_get", { id: r.file.id }), none);
  s.bucket.m.set(f.key, { ...s.bucket.m.get(f.key), bytes: b, sha: sha(b) });
  s.bucket.hooks.get = async () => { s.bucket.hooks.get = null; await s.admin({ cmd: "file_del", id: f.id, etag: f.etag }); };
  assert.deepEqual(await s.call(1, "file_get", { id: r.file.id }), none);
  assert.deepEqual(await s.call(1, "file_get", { id: r.file.id }), none);
  assert.equal(s.rows("SELECT COALESCE(SUM(bytes), 0) AS b FROM usage WHERE sid = 'S02'")[0].b, 0);
  // 허용 밖 이름(운영자가 장부를 고침)
  const g = await put(s, 0, b);
  s.storage.db.prepare("UPDATE files SET name = '이상한.exe' WHERE put = ?").run(g.id);
  assert.deepEqual(await s.call(1, "file_get", { id: g.r.file.id }), bad("받을 수 없는 파일 이름입니다 — 운영자에게 알려 주세요"));
  assert.deepEqual(holds(s), []);
});

test("사용 한도: 사감마다 한 번에 하나, 전체 4자리, 6분 지나면 빈자리, 글 작업은 상관없음 — 받기는 정시 기준 한 시간 300MB", async () => {
  const s = await boot(["김사감", "이사감", "박사감", "최사감", "정사감"]);
  const b = bytesOf(1000);
  const { r } = await put(s, 0, b);
  // S01이 받는 사이 — S01의 다른 받기·올리기는 busy, 목록은 됨, S02는 다른 자리로 받음
  const seen = [];
  s.bucket.hooks.get = async () => {
    s.bucket.hooks.get = null;
    seen.push(await s.call(0, "file_get", { id: r.file.id }));
    seen.push(await s.call(0, "file_put", { id: rq(), cat: "양식", name: "a.pdf", size: 3, sha: sha(bytesOf(3)) }, bytesOf(3)));
    seen.push((await s.call(0, "list")).ok);
    seen.push((await s.call(1, "file_get", { id: r.file.id })).bytes.length);
  };
  const g = await s.call(0, "file_get", { id: r.file.id });
  assert.deepEqual(g.bytes, b);
  const mine = { ok: false, error: "busy", message: "다른 파일을 올리거나 받는 중입니다 — 끝난 뒤 다시 누르세요" };
  assert.deepEqual(seen, [mine, mine, true, 1000]);
  assert.deepEqual(holds(s), []);
  // 자리를 손으로 채워 확인
  const now = s.clock.now;
  const ins = s.storage.db.prepare("INSERT OR REPLACE INTO holds (k, token, sid, until_ms) VALUES (?, 't', ?, ?)");
  ins.run("sid:S01", "S01", now + 1000);
  assert.deepEqual(await s.call(0, "file_get", { id: r.file.id }), { ok: false, error: "busy", message: "다른 파일을 올리거나 받는 중입니다 — 끝난 뒤 다시 누르세요" });
  for (let i = 0; i < 4; i++) ins.run("slot:" + i, "S09", now + 1000);
  assert.deepEqual(await s.call(1, "file_get", { id: r.file.id }), { ok: false, error: "busy", message: "지금 파일을 주고받는 사람이 많습니다 — 잠시 뒤 다시 누르세요" });
  assert.equal((await s.call(1, "list")).ok, true);
  s.clock.now += 1001;
  assert.deepEqual((await s.call(1, "file_get", { id: r.file.id })).bytes, b);
  // 한 시간 300MB
  const hr = Math.floor(s.clock.now / 3600000);
  s.storage.db.prepare("INSERT OR REPLACE INTO usage (sid, hour, bytes) VALUES ('S02', ?, ?)").run(hr, 314572800 - 999);
  assert.deepEqual(await s.call(1, "file_get", { id: r.file.id }), { ok: false, error: "busy", message: "한 시간에 받을 수 있는 양(300MB)을 넘습니다 — 다음 정시 뒤에 받으세요" });
  s.clock.now = (hr + 1) * 3600000;
  assert.deepEqual((await s.call(1, "file_get", { id: r.file.id })).bytes, b);
});

test("받기 스트림이 끝나야 자리를 풂 — 끊기면(취소) 풂, 자리는 자기 토큰일 때만 풂", async () => {
  const s = await boot(["김사감"]);
  const b = bytesOf(2000);
  const { r } = await put(s, 0, b);
  const req = new Request("https://board/", { method: "POST", headers: { "x-share-ip": "1.1.1.1", "x-share-len": "1" },
    body: JSON.stringify({ proto: 5, op: "file_get", code: s.staff[0].code, data: { id: r.file.id } }) });
  const res = await s.core.handle(req);
  assert.equal(res.headers.get("content-type"), "application/octet-stream");
  assert.deepEqual(holds(s).sort(), ["sid:S01", "slot:0"]);
  await res.body.cancel();
  await new Promise(x => setTimeout(x, 5));
  assert.deepEqual(holds(s), []);
  // 6분 지나 다른 작업이 잡은 자리는 늦게 끝난 작업이 풀지 않음
  const res2 = await s.core.handle(new Request("https://board/", { method: "POST", headers: { "x-share-ip": "1.1.1.1", "x-share-len": "1" },
    body: JSON.stringify({ proto: 5, op: "file_get", code: s.staff[0].code, data: { id: r.file.id } }) }));
  s.storage.db.prepare("UPDATE holds SET token = 'other' WHERE k = 'slot:0'").run();
  await res2.arrayBuffer();
  await new Promise(x => setTimeout(x, 5));
  assert.deepEqual(s.rows("SELECT k, token FROM holds"), [{ k: "slot:0", token: "other" }]);
});

test("하루 파일 올리기 20개 — 21번째는 새 올리기도 재전송도 busy(재전송도 셈 — 감사 지적), 자정 뒤 재전송은 R2에 다시 쓰지 않고 같은 파일", async () => {
  const s = await boot(["김사감"]);
  let last = null;
  for (let i = 0; i < 20; i++) last = await put(s, 0, bytesOf(10, i));
  const full = { ok: false, error: "busy", message: "오늘 파일 올리기(20개)를 다 썼습니다 — 자정 뒤 다시 올리세요" };
  assert.deepEqual((await put(s, 0, bytesOf(10, 99))).r, full);
  assert.deepEqual((await put(s, 0, bytesOf(10, 19), { id: last.id })).r, full);
  s.clock.now = Date.parse("2026-11-26T00:00:01+09:00");
  const puts = s.bucket.log.filter(x => x[0] === "put").length;
  const again = await put(s, 0, bytesOf(10, 19), { id: last.id });
  assert.deepEqual(again.r.file, last.r.file);
  assert.equal(s.bucket.log.filter(x => x[0] === "put").length, puts);
});

test("인증 먼저: 틀린 코드의 큰 올리기는 본문을 읽지 않고 auth, R2 호출 없음", async () => {
  const s = await boot(["김사감"]);
  const big = bytesOf(5000000);
  const r = await s.send({ op: "file_put", code: codeFor(40), data: { id: rq(), cat: "양식", name: "a.pdf", size: big.length, sha: sha(big) } }, big, { chunk: 65536 });
  assert.deepEqual(r, { ok: false, error: "auth" });
  assert.equal(s.bucket.log.length, 0);
});

test("관리: 열쇠가 틀리면 admin, 10분에 10번 틀리면 맞는 열쇠도 잠김, 모르는 명령·형식은 bad", async () => {
  const s = makeBoard();
  for (let i = 0; i < 10; i++) assert.deepEqual(await s.admin({ cmd: "status" }, "wrong-key-" + i), { ok: false, error: "admin", proto: 5 });
  assert.equal((await s.admin({ cmd: "status" })).error, "locked");
  s.clock.now += 600001;
  assert.equal((await s.admin({ cmd: "status" })).ok, true);
  assert.equal((await s.admin({ cmd: "nope" })).message, "모르는 관리 명령입니다");
  const short = makeBoard({ admin: "short" });
  assert.equal((await short.admin({ cmd: "status" }, "short")).error, "admin");
});

test("관리 가져오기: 처음 한 번만, 한 줄이라도 틀리면 아무것도 쓰지 않음(원문 없이 줄 번호), 빈 줄은 건너뜀, 다음 번호는 가장 큰 ID부터", async () => {
  const s = makeBoard();
  const row = (i, o = {}) => ({ id: "S" + String(i).padStart(2, "0"), name: "사감" + i, code: codeFor(i), st: "사용", team: "사감", ...o });
  const r = await s.admin({ cmd: "import", rows: [row(1), row(2, { code: codeFor(1) }), row(3, { name: "사감1" }), row(4, { st: "쉼" }), row(5, { id: "X5" }), row(6, { team: "직원" }), row(7, { code: "AAAA" })] });
  assert.equal(r.error, "bad");
  assert.equal(r.problems.length, 6);
  assert.ok(r.problems.every(p => /^\d+번째 줄: /.test(p)));
  assert.ok(!JSON.stringify(r).includes(codeFor(1)));
  assert.equal(s.rows("SELECT * FROM staff").length, 0);
  const ok = await s.admin({ cmd: "import", rows: [row(1), { id: "", name: "", code: "", st: "" }, row(7, { st: "중지", team: "" })] });
  assert.deepEqual(ok, { ok: true, count: 2, on: 1, next: 7, proto: 5 });
  assert.equal((await s.admin({ cmd: "import", rows: [row(9)] })).message, "이미 다른 명단이 있습니다 — 가져오기는 처음 한 번만 합니다");
  // 같은 명단을 다시 보내면 이미 끝난 것으로(응답을 잃은 가져오기를 같은 명령으로 마침 — 감사 지적)
  assert.deepEqual(await s.admin({ cmd: "import", rows: [row(1), row(7, { st: "중지", team: "" })] }), { ok: true, already: true, count: 2, on: 1, next: 7, proto: 5 });
  const add = await s.admin({ cmd: "add", name: "새사람", team: "교사" });
  assert.equal(add.id, "S08");
  assert.equal((await s.admin({ cmd: "add", name: "새사람" })).message, "이름이 다른 팀원과 겹칩니다 — 구분되게 적으세요");
  s.staff = [{ id: "S01", code: codeFor(1) }];
  assert.equal((await s.call(0, "list")).me.id, "S01");
  assert.deepEqual(await s.send({ op: "list", code: codeFor(7) }), { ok: false, error: "auth" });
  // 지운 ID를 다시 쓰지 않음 — 다음 번호는 계속 올라감
  assert.equal((await s.admin({ cmd: "add", name: "또사람" })).id, "S09");
});

test("관리: 소속·문장·분류 바꾸기, 파일 목록·지우기(etag가 다르면 멈춤), 상태·내보내기에 코드·해시 없음", async () => {
  const s = await boot(["김사감", "이사감"]);
  assert.equal((await s.admin({ cmd: "team", id: "S02", team: "교사" })).team, "교사");
  assert.equal((await s.admin({ cmd: "team", id: "S02", team: "직원" })).error, "bad");
  assert.equal((await s.admin({ cmd: "team", id: "S99", team: "" })).message, "없는 팀원입니다");
  assert.equal((await s.admin({ cmd: "cats", list: ["가", "가", "", "나".repeat(21), "다"] })).count, 2);
  const b = bytesOf(100);
  const { r } = await put(s, 0, b, { cat: "가" });
  const files = (await s.admin({ cmd: "files" })).files;
  assert.equal(files.length, 1);
  assert.equal((await s.admin({ cmd: "file_del", id: r.file.id, etag: "다른값" })).message, "파일이 바뀌었습니다 — 목록을 다시 보세요");
  assert.equal((await s.admin({ cmd: "file_del", id: r.file.id, etag: files[0].etag })).ok, true);
  assert.equal((await s.admin({ cmd: "file_del", id: r.file.id, etag: files[0].etag })).already, true);
  const st = await s.admin({ cmd: "status" });
  const ex = await s.admin({ cmd: "export" });
  const dump = JSON.stringify(st) + JSON.stringify(ex);
  for (const x of s.staff) assert.ok(!dump.includes(x.code) && !dump.includes(x.code.replace(/-/g, "")));
  assert.ok(!/"hash"/.test(dump));
  assert.equal(st.staff.length, 2);
});

test("코드 새로 만들기: 응답에만 한 번, 저장소엔 해시만, 옛 코드는 바로 auth", async () => {
  const s = await boot(["김사감"]);
  const old = s.staff[0].code;
  const r = await s.admin({ cmd: "recode", id: "S01" });
  assert.notEqual(r.code, old);
  const dump = JSON.stringify(s.rows("SELECT * FROM staff")) + JSON.stringify(s.rows("SELECT * FROM state"));
  assert.ok(!dump.includes(r.code.replace(/-/g, "")));
  assert.deepEqual(await s.send({ op: "list", code: old }), { ok: false, error: "auth" });
});

// ── 앞문 ──
function frontEnv() {
  const calls = [];
  const stub = () => ({ fetch: async (url, init) => { calls.push({ url, init }); return new Response('{"ok":true,"proto":5}', { status: 200, headers: { "content-type": "application/json" } }); } });
  return { calls, env: { ALLOWED_ORIGIN: "https://app.example" }, stub };
}
const ORIGIN = "https://app.example";

test("앞문: 운영 출처만 CORS(X-Share-Meta 노출), 다른 출처는 403, 경로는 / 와 /admin 뿐, GET은 안내 글", async () => {
  const { env, stub, calls } = frontEnv();
  const pre = await front(new Request("https://w/", { method: "OPTIONS", headers: { origin: ORIGIN } }), env, stub);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal(pre.headers.get("access-control-allow-methods"), "POST");
  assert.equal((await front(new Request("https://w/", { method: "POST", headers: { origin: "https://evil.example", "content-length": "2" }, body: "{}" }), env, stub)).status, 403);
  assert.equal((await front(new Request("https://w/x", { method: "POST", body: "{}" }), env, stub)).status, 404);
  const g = await front(new Request("https://w/", { headers: { origin: ORIGIN } }), env, stub);
  assert.equal(await g.text(), "관리일지 업무 공유 서버입니다. 관리일지 앱에서만 씁니다.");
  const p = await front(new Request("https://w/", { method: "POST", headers: { origin: ORIGIN, "content-length": "2", "cf-connecting-ip": "203.0.113.9" }, body: "{}" }), env, stub);
  assert.equal(p.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal(p.headers.get("access-control-expose-headers"), "X-Share-Meta");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers["x-share-ip"], "203.0.113.9");
  assert.equal(calls[0].init.headers["x-share-len"], "2");
  assert.equal(calls[0].url, "https://board/");
});

test("앞문: 본문 길이가 0·1400만 넘으면 Board로 보내지 않고 bad(JSON, HTTP 200), 길이 머리글 없는 요청은 길이 빈칸으로 넘김(감사 지적)", async () => {
  const { env, stub, calls } = frontEnv();
  const mk = h => new Request("https://w/", { method: "POST", headers: { origin: ORIGIN, ...h }, body: "x" });
  for (const h of [{ "content-length": "0" }, { "content-length": "14000001" }]) {
    const res = await front(mk(h), env, stub);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: false, error: "bad", message: "요청 형식이 맞지 않습니다", proto: 5 });
  }
  const chunked = new Request("https://w/", { method: "POST", headers: { origin: ORIGIN }, body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array(1)); c.close(); } }), duplex: "half" });
  assert.equal((await (await front(chunked, env, stub)).json()).ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers["x-share-len"], "");
});

test("앞문 관리 입구: POST만, 길이 2MB까지, 열쇠·접속 주소 머리글만 넘기고(주소별 실패 한도 — 감사 지적) CORS 없음", async () => {
  const { env, stub, calls } = frontEnv();
  assert.equal((await front(new Request("https://w/admin"), env, stub)).status, 405);
  assert.equal((await front(new Request("https://w/admin", { method: "POST", headers: { "content-length": "2000001" }, body: "x" }), env, stub)).status, 413);
  const r = await front(new Request("https://w/admin", { method: "POST", headers: { "content-length": "2", authorization: "Bearer " + ADMIN, origin: ORIGIN, "cf-connecting-ip": "1.2.3.4" }, body: "{}" }), env, stub);
  assert.equal(r.headers.get("access-control-allow-origin"), null);
  assert.equal(calls[0].url, "https://board/admin");
  assert.deepEqual(calls[0].init.headers, { authorization: "Bearer " + ADMIN, "x-share-ip": "1.2.3.4" });
  void DAY;
});

test("file_put 본문 길이가 머리의 크기와 다르면 자리·공간·하루 개수·장부를 쓰지 않고 bad", async () => {
  const s = await boot(["김사감"]);
  const b = bytesOf(1000);
  assert.deepEqual((await put(s, 0, b, { rest: cat(b, Uint8Array.of(1)) })).r, bad("파일 내용이 맞지 않습니다 — 다시 고르세요"));
  assert.deepEqual([s.rows("SELECT * FROM files").length, s.core.space(), holds(s)], [0, 0, []]);
});

test("운영자가 지운 올리기 번호로 다시 보내면 R2에 다시 올리지 않고 안내", async () => {
  const s = await boot(["김사감"]);
  const b = bytesOf(1000);
  const a = await put(s, 0, b);
  const f = s.rows("SELECT * FROM files WHERE st = 'pub'")[0];
  assert.equal((await s.admin({ cmd: "file_del", id: f.id, etag: f.etag })).ok, true);
  const puts = () => s.bucket.log.filter(x => x[0] === "put").length, n = puts();
  assert.deepEqual((await put(s, 0, b, { id: a.id })).r, bad("이미 올린 파일을 운영자가 지웠거나 옮겼습니다 — 다시 올리려면 파일을 새로 고르세요"));
  assert.equal(puts(), n);
});

test("file_get — 공개되지 않은 파일·이번 시간 양을 넘을 파일은 R2를 열지 않고 거절", async () => {
  const s = await boot(["김사감", "이사감"]);
  await put(s, 0, bytesOf(1000));
  const f = s.rows("SELECT * FROM files WHERE st = 'pub'")[0];
  const gets = () => s.bucket.log.filter(x => x[0] === "get").length, g = gets();
  s.storage.db.prepare("UPDATE files SET st = 'hold' WHERE id = ?").run(f.id);
  assert.deepEqual(await s.call(1, "file_get", { id: f.id }), bad("파일이 없습니다 — 목록을 새로 받으세요"));
  s.storage.db.prepare("UPDATE files SET st = 'pub' WHERE id = ?").run(f.id);
  s.storage.db.prepare("INSERT INTO usage (sid, hour, bytes) VALUES (?, ?, ?)").run("S02", Math.floor(s.clock.now / 3600000), HO.HOUR_BYTES - 500);
  assert.equal((await s.call(1, "file_get", { id: f.id })).error, "busy");
  assert.equal(gets(), g);
  assert.equal((await s.call(0, "file_get", { id: f.id })).bytes.length, 1000);
});

test("file_put — 시간당 양(300MB)에 걸려 되돌린 올리기는 하루 파일 횟수(20개)를 쓰지 않음", async () => {
  const s = await boot(["김사감"]);
  s.storage.db.prepare("INSERT INTO usage (sid, hour, bytes) VALUES (?, ?, ?)").run("S01", Math.floor(s.clock.now / 3600000), HO.HOUR_BYTES - 10);
  for (let i = 0; i < 25; i++) assert.equal((await put(s, 0, bytesOf(100, i))).r.error, "busy");
  assert.equal(s.core.per("S01").f, 0);
  assert.deepEqual([s.rows("SELECT * FROM files").length, s.core.space()], [0, 0]);
  s.clock.now += 3600000;
  assert.equal((await put(s, 0, bytesOf(100))).r.ok, true);
  assert.equal(s.core.per("S01").f, 1);
});

test("file_put — 6분이 지나 다른 요청이 예약을 잡았으면 늦게 끝난 요청은 공개·지우기 표시를 하지 않고 busy", async () => {
  const s = await boot(["김사감"]);
  const b = bytesOf(1000);
  s.bucket.hooks.put = async () => {
    s.bucket.hooks.put = null;
    s.clock.now += 7 * 60000;
    s.storage.db.prepare("UPDATE holds SET token = 'other-request-token' WHERE k LIKE 'put:%'").run();
    s.storage.db.prepare("UPDATE staff SET st = '중지' WHERE id = 'S01'").run();
  };
  const { r } = await put(s, 0, b);
  assert.deepEqual(r, { ok: false, error: "busy", message: "다른 올리기와 겹쳤습니다 — 잠시 뒤 다시 누르세요" });
  assert.deepEqual(s.rows("SELECT st FROM files").map(x => x.st), ["hold"]);
  assert.deepEqual(s.rows("SELECT * FROM dels"), []);
});

test("file_put — 공개된 파일의 재전송은 R2에 다시 쓰지 않고 바이트 지문만 확인(감사 지적): 확인하는 사이 운영자가 지우면 bad, 점검·중지면 그 결과, 지운 객체가 되살아나지 않음", async () => {
  for (const stop of ["del", "maint", "auth"]) {
    const s = await boot(["김사감"]);
    const b = bytesOf(1000);
    const a = await put(s, 0, b);
    const f = s.rows("SELECT * FROM files WHERE st = 'pub'")[0];
    const head = { proto: 5, op: "file_put", code: s.staff[0].code, data: a.data };
    const body = cat(enc.encode(JSON.stringify(head)), enc.encode("\n"), b);
    // 본문을 두 조각으로 — 첫 조각을 읽은 뒤 운영자 조작
    let i = 0;
    const stream = new ReadableStream({ async pull(c) {
      if (i === 0) c.enqueue(body.slice(0, body.length - 300));
      else if (i === 1) {
        if (stop === "del") await s.admin({ cmd: "file_del", id: f.id, etag: f.etag });
        else if (stop === "maint") s.core.maint = true;
        else s.storage.db.prepare("UPDATE staff SET st = '중지' WHERE id = 'S01'").run();
        c.enqueue(body.slice(body.length - 300));
      } else c.close();
      i++;
    } });
    const puts = s.bucket.log.filter(x => x[0] === "put").length;
    const r = await s.send(head, b, { stream });
    if (stop === "del") assert.deepEqual(r, bad("이미 올린 파일을 운영자가 지웠거나 옮겼습니다 — 다시 올리려면 파일을 새로 고르세요"));
    else assert.equal(r.error, stop, stop);
    assert.equal(s.bucket.log.filter(x => x[0] === "put").length, puts, stop);
    assert.equal(s.bucket.m.has(f.key), stop !== "del", stop);
    assert.deepEqual(holds(s), [], stop);
  }
});

test("앞문 — 길이 머리글만 있고 본문이 없으면 500이 아니라 bad(관리 입구는 413), Board로 보내지 않음", async () => {
  const { env, stub, calls } = frontEnv();
  const res = await front(new Request("https://w/", { method: "POST", headers: { origin: ORIGIN, "content-length": "5" } }), env, stub);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: false, error: "bad", message: "요청 형식이 맞지 않습니다", proto: 5 });
  assert.equal((await front(new Request("https://w/admin", { method: "POST", headers: { "content-length": "5" } }), env, stub)).status, 413);
  assert.equal(calls.length, 0);
});

test("옛 분류 요약 — 지금 분류에 없는 분류는 그 분류의 마지막 공개 파일을 지우면 첫 쪽 oldCats에서 빠짐, 최신 파일 순서 유지", async () => {
  const s = await boot(["김사감"]);
  await s.admin({ cmd: "cats", list: ["옛분류", "또옛분류", "양식"] });
  const a = await put(s, 0, bytesOf(100, 1), { cat: "옛분류" });
  s.clock.now += 1000;
  const b1 = await put(s, 0, bytesOf(100, 2), { cat: "또옛분류" });
  s.clock.now += 1000;
  await put(s, 0, bytesOf(100, 3), { cat: "또옛분류" });
  await s.admin({ cmd: "cats", list: ["양식"] });
  assert.deepEqual((await s.call(0, "files", {})).oldCats, ["또옛분류", "옛분류"]);
  const fa = s.rows("SELECT * FROM files WHERE put = ?", a.id)[0];
  await s.admin({ cmd: "file_del", id: fa.id, etag: fa.etag });
  assert.deepEqual((await s.call(0, "files", {})).oldCats, ["또옛분류"]);
  const fb = s.rows("SELECT * FROM files WHERE put = ?", b1.id)[0];
  await s.admin({ cmd: "file_del", id: fb.id, etag: fb.etag });
  assert.deepEqual((await s.call(0, "files", {})).oldCats, ["또옛분류"]);
  assert.deepEqual(s.rows("SELECT cat FROM fcats ORDER BY cat").map(x => x.cat), ["또옛분류"]);
});

test("관리 가져오기 — 옛 시트가 앞글자 막기로 붙인 작은따옴표('-·'@·'=)는 벗겨 옮기고, 벗긴 이름이 다른 줄과 겹치면 멈춤", async () => {
  const row = (i, o = {}) => ({ id: "S" + String(i).padStart(2, "0"), name: "사감" + i, code: codeFor(i), st: "사용", team: "사감", ...o });
  const s = makeBoard();
  const clash = await s.admin({ cmd: "import", rows: [row(1, { name: "'-김" }), row(2, { name: "-김" })] });
  assert.equal(clash.error, "bad");
  assert.equal(clash.problems.length, 1);
  const ok = await s.admin({ cmd: "import", rows: [row(1, { name: "'-김", team: "교사" }), row(2, { name: "'@이" }), row(3, { name: "'박" })] });
  assert.equal(ok.ok, true);
  assert.deepEqual(s.rows("SELECT id, name, team FROM staff ORDER BY id").map(x => [x.id, x.name, x.team]), [["S01", "-김", "교사"], ["S02", "@이", "사감"], ["S03", "'박", "사감"]]);
});
