// 새 서버(cf-server) 시험 1 — 인증·요청 모양·점검·글·확인·더하기·취소·볼 수 있는 글·목록·rev·하루 한도(지금 서버 시험 handover-server를 옮김)
import test from "node:test";
import assert from "node:assert/strict";
import { boot, makeBoard, post, hid, rq, today, codeFor, stamp, jpeg, photoBody, NOW, DAY, enc } from "./cf-fake.mjs";
import { HO, randomText, metaHeader } from "../cf-server/src/rules.mjs";

const NEW = "앱을 새로 고쳐 주세요(옛 판에서 온 요청입니다)";

test("인증: 맞는 코드면 서버가 정한 me, 띄어쓰기·하이픈·소문자는 정리 — 틀린 코드·모양 다름·없음은 auth(me 없음)", async () => {
  const s = await boot(["김사감", ["박교사", "교사"]]);
  const r = await s.call(0, "list");
  assert.deepEqual(r.me, { id: "S01", name: "김사감", team: "사감" });
  const loose = " " + s.staff[1].code.toLowerCase().replace(/-/g, " - ") + " ";
  assert.deepEqual((await s.call(loose, "list")).me, { id: "S02", name: "박교사", team: "교사" });
  for (const bad of [codeFor(9), "ABCD", "", "0000-0000-0000", null, 12]) {
    const x = await s.send({ op: "list", code: bad });
    assert.deepEqual(x, { ok: false, error: "auth" });
  }
  assert.deepEqual(await s.send({ op: "list" }), { ok: false, error: "auth" });
});

test("인증: 상태가 정확히 '사용'일 때만 — 중지·코드 다시 만들기 뒤 옛 코드는 auth, 새 코드는 통과", async () => {
  const s = await boot(["김사감", "이사감"]);
  assert.equal((await s.admin({ cmd: "stop", id: "S02" })).ok, true);
  assert.deepEqual(await s.call(1, "list"), { ok: false, error: "auth" });
  await s.admin({ cmd: "start", id: "S02" });
  assert.equal((await s.call(1, "list")).ok, true);
  const rc = await s.admin({ cmd: "recode", id: "S02" });
  assert.match(rc.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.deepEqual(await s.call(1, "list"), { ok: false, error: "auth" });
  assert.equal((await s.call(rc.code, "list")).me.id, "S02");
});

test("틀린 코드 제한: 같은 접속 주소에서 10분에 20번 — 21번째는 맞는 코드도 busy, 다른 주소는 그대로, 10분 뒤·Board 재시작 뒤 풀림", async () => {
  const s = await boot(["김사감"]);
  for (let i = 0; i < 20; i++) assert.equal((await s.send({ op: "list", code: codeFor(30) }, undefined, { ip: "198.51.100.1" })).error, "auth");
  const blocked = await s.call(0, "list", undefined, undefined, { ip: "198.51.100.1" });
  assert.equal(blocked.error, "busy");
  assert.equal(blocked.me, undefined);
  assert.equal((await s.call(0, "list", undefined, undefined, { ip: "198.51.100.2" })).ok, true);
  s.clock.now += 600001;
  assert.equal((await s.call(0, "list", undefined, undefined, { ip: "198.51.100.1" })).ok, true);
  for (let i = 0; i < 20; i++) await s.send({ op: "list", code: "bad" }, undefined, { ip: "198.51.100.3" });
  assert.equal((await s.call(0, "list", undefined, undefined, { ip: "198.51.100.3" })).error, "busy");
  s.restart();
  assert.equal((await s.call(0, "list", undefined, undefined, { ip: "198.51.100.3" })).ok, true);
  // 틀린 코드는 저장소에 쓰지 않음
  const before = s.storage.st.writes;
  await s.send({ op: "list", code: codeFor(31) });
  assert.equal(s.storage.st.writes, before);
});

test("판 번호: 옛 판(없음·1~4)·숫자 아닌 판은 인증 전에 '새로 고쳐' bad, me 없음", async () => {
  const s = await boot(["김사감"]);
  for (const proto of [undefined, 1, 2, 3, 4, "5"]) {
    const head = { op: "list", code: s.staff[0].code };
    if (proto !== undefined) head.proto = proto;
    const r = await s.send(JSON.stringify(head));
    assert.deepEqual(r, { ok: false, error: "bad", message: NEW });
  }
});

test("요청 모양: JSON 아님·배열·빈 본문·머리 2만 바이트 넘음은 인증 전 bad, 글 요청 뒤 내용·file_put 내용 없음·모르는 요청은 bad", async () => {
  const s = await boot(["김사감"]);
  const shape = { ok: false, error: "bad", message: "요청 형식이 맞지 않습니다" };
  assert.deepEqual(await s.send("{깨짐"), shape);
  assert.deepEqual(await s.send("[1,2]"), shape);
  assert.deepEqual(await s.send(""), shape);
  assert.deepEqual(await s.send(JSON.stringify({ proto: 5, op: "list", code: s.staff[0].code, pad: "x".repeat(20001) })), shape);
  // 머리 끝 줄바꿈이 2만 바이트 안이면 그 뒤가 길어도 머리는 읽힘(인증 뒤에 판단)
  assert.deepEqual(await s.call(0, "list", undefined, "뒤"), shape);
  assert.deepEqual(await s.call(0, "file_put", { id: "a".repeat(20) }), shape);
  assert.deepEqual(await s.call(0, "nope"), { ok: false, error: "bad", message: "알 수 없는 요청입니다" });
  // 틀린 코드는 모양 검사보다 먼저 auth
  assert.deepEqual(await s.call(codeFor(9), "list", undefined, "뒤"), { ok: false, error: "auth" });
  // 머리가 UTF-8이 아니면 bad
  assert.deepEqual(await s.send(new TextDecoder("latin1").decode(Uint8Array.of(0x7b, 0xff, 0x7d))), shape);
});

test("쓴 사람(who): 글 쓰기 요청의 who가 코드 주인과 다르면 쓰지 않고 who", async () => {
  const s = await boot(["김사감", "이사감"]);
  const id = hid();
  const r = await s.send({ op: "post", code: s.staff[0].code, who: "S02", data: { id, date: today(), time: "09:00", place: "", body: "x", scope: "직접", to: ["S02"], urgent: false, need: false } });
  assert.deepEqual(r, { ok: false, error: "who", message: "개인 코드의 주인이 바뀌었습니다 — 목록을 다시 받습니다" });
  assert.equal(s.rows("SELECT * FROM posts").length, 0);
  // 목록은 who를 보지 않음
  assert.equal((await s.send({ op: "list", code: s.staff[0].code, who: "S09" })).ok, true);
});

test("점검 모드: 켜면 모든 요청이 maint(인증 전·me 없음, 틀린 코드도), 끄면 그대로", async () => {
  const s = await boot(["김사감", "이사감"]);
  await post(s);
  assert.deepEqual(await s.admin({ cmd: "maint", on: true }), { ok: true, maint: true, proto: 5 });
  const m = { ok: false, error: "maint", message: "점검 중입니다 — 잠시 뒤 다시 됩니다" };
  assert.deepEqual(await s.call(0, "list"), m);
  assert.deepEqual(await s.send({ op: "list", code: "x" }), m);
  assert.deepEqual(await s.send("{깨짐"), m);
  // 재시작해도 점검 유지(state 한 줄)
  s.restart();
  assert.deepEqual(await s.call(1, "list"), m);
  await s.admin({ cmd: "maint", on: false });
  assert.equal((await s.call(1, "list")).items.length, 1);
});

test("post: 작성자는 서버가 정함, 처음 값 그대로, 응답 item이 목록과 같고, 같은 번호 재전송은 같은 item(한 줄)", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s, 0, { place: "  2층 ", body: "  원문 그대로  " });
  const it = p.r.item;
  assert.equal(it.sid, "S01");
  assert.equal(it.name, "김사감");
  assert.equal(it.place, "2층");
  assert.equal(it.body, "  원문 그대로  ");
  assert.equal(it.v, 3);
  assert.equal(it.rev, 0);
  assert.deepEqual(it.to, [{ id: "S02", name: "이사감", on: true }]);
  assert.deepEqual((await s.call(1, "list")).items[0], it);
  const again = await s.call(0, "post", p.data);
  assert.deepEqual(again.item, it);
  assert.equal(s.rows("SELECT * FROM posts").length, 1);
  // 같은 번호에 다른 처음 값
  for (const k of [{ body: "다름" }, { place: "3층" }, { urgent: true }, { need: false }, { scope: "전체", to: ["S02"] }]) {
    assert.deepEqual(await s.call(0, "post", { ...p.data, ...k }), { ok: false, error: "bad", message: "같은 번호로 다른 내용의 글이 이미 있습니다 — 다시 써 주세요" });
  }
  // 다른 사람이 같은 번호
  assert.deepEqual(await s.call(1, "post", { ...p.data, to: ["S01"] }), { ok: false, error: "bad", message: "글 번호가 겹칩니다 — 다시 써 주세요" });
  // 취소된 글을 다시 보내면 gone
  await s.call(0, "withdraw", { id: p.id });
  assert.deepEqual(await s.call(0, "post", p.data), { ok: true, gone: true, me: { id: "S01", name: "김사감", team: "사감" } });
});

test("post: 입력 검사", async () => {
  const s = await boot(["김사감", "이사감"]);
  const base = { id: hid(), date: today(), time: "09:00", place: "", body: "x", scope: "직접", to: ["S02"], urgent: false, need: false };
  const cases = [
    [null, "글 형식이 맞지 않습니다"], [{ ...base, id: "a" }, "글 번호 형식이 맞지 않습니다"], [{ ...base, date: "2026-02-30" }, "날짜는 14일 전부터 내일까지만 됩니다"],
    [{ ...base, time: "24:00" }, "시각 형식이 맞지 않습니다"], [{ ...base, place: "가".repeat(31) }, "근무지는 30자까지입니다"],
    [{ ...base, body: "   " }, "내용은 1~2000자입니다"], [{ ...base, body: "가".repeat(2001) }, "내용은 1~2000자입니다"],
    [{ ...base, scope: "모두" }, "받는 사람을 고르세요"], [{ ...base, to: ["S02", "S02"] }, "받는 사람 형식이 맞지 않습니다"],
    [{ ...base, to: "S02" }, "받는 사람 형식이 맞지 않습니다"], [{ ...base, to: Array.from({ length: 21 }, (_, i) => "S" + (10 + i)) }, "받는 사람 형식이 맞지 않습니다"],
    [{ ...base, urgent: "예" }, "긴급·조치 필요 형식이 맞지 않습니다"], [{ ...base, to: [] }, "받는 사람이 없습니다 — 다시 골라 주세요"]
  ];
  for (const [d, msg] of cases) assert.deepEqual(await s.call(0, "post", d), { ok: false, error: "bad", message: msg }, msg);
  assert.equal((await s.call(0, "post", { ...base, body: "가".repeat(2000) })).ok, true);
  assert.equal(s.rows("SELECT * FROM posts").length, 1);
});

test("post: 받는 사람 재계산 — 전체·사감·교사는 지금 '사용'인 그 소속(작성자 뺌), 다르면 '받는 사람이 바뀌었습니다', 직접은 사용 중인 사람만", async () => {
  const s = await boot(["김사감", "이사감", ["박교사", "교사"], ["최교사", "교사"]]);
  const changed = { ok: false, error: "bad", message: "받는 사람이 바뀌었습니다 — 다시 골라 주세요" };
  assert.equal((await post(s, 0, { scope: "전체", to: ["S02", "S03", "S04"] })).r.ok, true);
  assert.equal((await post(s, 0, { scope: "교사", to: ["S03", "S04"] })).r.ok, true);
  assert.equal((await post(s, 2, { scope: "교사", to: ["S04"] })).r.ok, true);
  assert.deepEqual((await post(s, 0, { scope: "사감", to: [], allowFail: true })).r, { ok: false, error: "bad", message: "받는 사람이 없습니다 — 다시 골라 주세요" });
  assert.deepEqual((await post(s, 0, { scope: "전체", to: ["S02", "S03"], allowFail: true })).r, changed);
  await s.admin({ cmd: "stop", id: "S04" });
  assert.deepEqual((await post(s, 0, { scope: "교사", to: ["S03", "S04"], allowFail: true })).r, changed);
  assert.deepEqual((await post(s, 0, { to: ["S04"], allowFail: true })).r, changed);
  assert.deepEqual((await post(s, 0, { to: ["S01"], allowFail: true })).r, changed);
  assert.deepEqual((await post(s, 0, { to: ["S09"], allowFail: true })).r, changed);
  await s.admin({ cmd: "team", id: "S02", team: "교사" });
  assert.equal((await post(s, 0, { scope: "교사", to: ["S02", "S03"] })).r.ok, true);
});

test("post: 날짜 범위는 새 글에만 — 14일 전~내일, 이미 받은 글은 날짜가 지난 뒤 다시 보내도 ok", async () => {
  const s = await boot(["김사감", "이사감"]);
  const bad = { ok: false, error: "bad", message: "날짜는 14일 전부터 내일까지만 됩니다" };
  const mk = date => ({ id: hid(), date, time: "09:00", place: "", body: "x", scope: "직접", to: ["S02"], urgent: false, need: false });
  assert.equal((await s.call(0, "post", mk(today(NOW - 14 * DAY)))).ok, true);
  assert.deepEqual(await s.call(0, "post", mk(today(NOW - 15 * DAY))), bad);
  assert.equal((await s.call(0, "post", mk(today(NOW + DAY)))).ok, true);
  assert.deepEqual(await s.call(0, "post", mk(today(NOW + 2 * DAY))), bad);
  const d = mk(today(NOW - 14 * DAY));
  await s.call(0, "post", d);
  s.clock.now += 5 * DAY;
  assert.equal((await s.call(0, "post", d)).ok, true);
});

test("볼 수 있는 글: 전체는 모두, 그 밖은 작성자·받는 사람만 — 숨은 글은 응답 어디에도 한 글자도 없음", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  await post(s, 0, { scope: "전체", to: ["S02", "S03"], body: "전체비밀아님" });
  const hidden = await post(s, 0, { to: ["S02"], body: "숨은본문가나다" });
  for (const i of [0, 1]) assert.match(JSON.stringify(await s.call(i, "list")), /숨은본문가나다/);
  const r3 = await s.call(2, "list");
  assert.equal(r3.items.length, 1);
  assert.doesNotMatch(JSON.stringify(r3), new RegExp("숨은본문가나다|" + hidden.id));
  for (const [op, d] of [["ack", { id: hidden.id, kind: "ack" }], ["withdraw", { id: hidden.id }], ["addto", { id: hidden.id, req: rq(), ids: ["S01"] }],
    ["act", { id: hidden.id, req: rq(), memo: "x" }], ["close", { id: hidden.id, req: rq(), memo: "x" }]]) {
    const r = await s.call(2, op, d);
    assert.deepEqual(r, { ok: false, error: "bad", message: "없는 글입니다" }, op);
  }
  assert.deepEqual(await s.call(2, "ack", { id: hid(), kind: "ack" }), { ok: false, error: "bad", message: "없는 글입니다" });
});

test("볼 수 있는 글: 올린 뒤 소속·상태가 바뀌거나 새 팀원이 와도 누가 보는지는 그대로 — 새 팀원은 전체 글만(사진 번호 없음)", async () => {
  const s = await boot(["김사감", "이사감", ["박교사", "교사"]]);
  const all = await post(s, 0, { scope: "전체", to: ["S02", "S03"] });
  const t = await post(s, 0, { scope: "교사", to: ["S03"] });
  await s.admin({ cmd: "team", id: "S03", team: "사감" });
  await s.admin({ cmd: "team", id: "S02", team: "교사" });
  assert.deepEqual((await s.call(2, "list")).items.map(x => x.id).sort(), [all.id, t.id].sort());
  assert.deepEqual((await s.call(1, "list")).items.map(x => x.id), [all.id]);
  const add = await s.admin({ cmd: "add", name: "새사감", team: "교사" });
  assert.equal(add.id, "S04");
  const r = await s.call(add.code, "list");
  assert.deepEqual(r.items.map(x => x.id), [all.id]);
  assert.deepEqual(r.items[0].to.map(x => x.id), ["S02", "S03"]);
  // 새 팀원은 받는 사람이 아니라 확인·조치 못 함
  assert.deepEqual(await s.send({ op: "ack", code: add.code, who: "S04", data: { id: all.id, kind: "ack" } }), { ok: false, error: "bad", message: "받는 사람만 확인합니다" });
  // 받는 사람이 중지돼도 목록의 받는 사람 칸은 그대로(on만 false)
  await s.admin({ cmd: "stop", id: "S02" });
  assert.deepEqual((await s.call(0, "list")).items.find(x => x.id === all.id).to, [{ id: "S02", name: "이사감", on: false }, { id: "S03", name: "박교사", on: true }]);
});

test("ack: 받는 사람만(작성자·남 안 됨), 중복은 한 건, 취소된 글은 gone, 옛 앱 조치(kind done)·메모는 bad", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const p = await post(s, 0, { scope: "전체", to: ["S02", "S03"], need: false });
  assert.deepEqual(await s.call(0, "ack", { id: p.id, kind: "ack" }), { ok: false, error: "bad", message: "내 글은 확인하지 않습니다" });
  assert.equal((await s.call(1, "ack", { id: p.id, kind: "ack" })).ok, true);
  assert.equal((await s.call(1, "ack", { id: p.id, kind: "ack" })).ok, true);
  const it = (await s.call(0, "list")).items[0];
  assert.deepEqual(it.acks.map(a => a.sid), ["S02"]);
  assert.equal(it.rev, 1);
  assert.deepEqual(await s.call(1, "ack", { id: p.id, kind: "done" }), { ok: false, error: "bad", message: "조치는 [조치했어요]로 보냅니다 — 앱을 새로 고쳐 주세요" });
  assert.deepEqual(await s.call(1, "ack", { id: p.id, kind: "ack", memo: "메모" }), { ok: false, error: "bad", message: "확인에는 메모를 쓰지 않습니다" });
  assert.equal((await s.call(1, "ack", { id: p.id, kind: "ack", memo: "  " })).ok, true);
  assert.deepEqual(await s.call(1, "ack", { id: "!", kind: "ack" }), { ok: false, error: "bad", message: "글 번호 형식이 맞지 않습니다" });
  await s.call(0, "withdraw", { id: p.id });
  assert.equal((await s.call(2, "ack", { id: p.id, kind: "ack" })).gone, true);
  assert.equal(JSON.parse(s.rows("SELECT acks FROM posts")[0].acks).length, 1);
});

test("addto: 작성자만 — 같은 요청 번호는 같은 팀원일 때만 ok, 전체 글·중지·자신·이미 받는 사람·20명 넘음은 bad, 더해진 사람은 목록에서 봄", async () => {
  const names = ["김사감", "이사감", "박사감"].concat(Array.from({ length: 22 }, (_, i) => "팀원" + i));
  const s = await boot(names);
  const p = await post(s, 0, { to: ["S02"] });
  const req = rq();
  assert.deepEqual(await s.call(1, "addto", { id: p.id, req, ids: ["S03"] }), { ok: false, error: "forbidden", message: "작성자만 받는 사람을 더할 수 있습니다" });
  const a = await s.call(0, "addto", { id: p.id, req, ids: ["S03"] });
  assert.deepEqual(a.item.to.map(x => x.id), ["S02", "S03"]);
  assert.deepEqual(a.item.adds.map(x => x.ids), [["S03"]]);
  assert.equal(a.item.rev, 1);
  assert.deepEqual((await s.call(0, "addto", { id: p.id, req, ids: ["S03"] })).item, a.item);
  assert.deepEqual(await s.call(0, "addto", { id: p.id, req, ids: ["S04"] }), { ok: false, error: "bad", message: "같은 요청 번호로 다른 팀원을 더했습니다 — 다시 골라 주세요" });
  assert.deepEqual((await s.call(2, "list")).items.map(x => x.id), [p.id]);
  const bad = m => ({ ok: false, error: "bad", message: m });
  assert.deepEqual(await s.call(0, "addto", { id: p.id, req: rq(), ids: ["S01"] }), bad("더할 수 없는 팀원이 있습니다 — 다시 골라 주세요"));
  assert.deepEqual(await s.call(0, "addto", { id: p.id, req: rq(), ids: ["S99"] }), bad("더할 수 없는 팀원이 있습니다 — 다시 골라 주세요"));
  await s.admin({ cmd: "stop", id: "S05" });
  assert.deepEqual(await s.call(0, "addto", { id: p.id, req: rq(), ids: ["S05"] }), bad("더할 수 없는 팀원이 있습니다 — 다시 골라 주세요"));
  assert.deepEqual(await s.call(0, "addto", { id: p.id, req: rq(), ids: ["S02"] }), bad("이미 받는 사람인 팀원이 있습니다 — 다시 골라 주세요"));
  assert.deepEqual(await s.call(0, "addto", { id: p.id, req: "x", ids: ["S04"] }), bad("요청 번호 형식이 맞지 않습니다"));
  assert.deepEqual(await s.call(0, "addto", { id: p.id, req: rq(), ids: [] }), bad("더할 팀원을 고르세요"));
  const ten = Array.from({ length: 10 }, (_, i) => "S" + String(i + 6).padStart(2, "0"));
  assert.equal((await s.call(0, "addto", { id: p.id, req: rq(), ids: ten })).ok, true);
  const more = Array.from({ length: 10 }, (_, i) => "S" + String(i + 16).padStart(2, "0"));
  assert.deepEqual(await s.call(0, "addto", { id: p.id, req: rq(), ids: more }), bad("더하는 사람은 모두 20명까지입니다"));
  assert.equal((await s.call(0, "addto", { id: p.id, req: rq(), ids: more.slice(0, 9) })).ok, true);
  const g = await post(s, 0, { scope: "전체", to: names.slice(1).map((_, i) => "S" + String(i + 2).padStart(2, "0")).filter(x => x !== "S05") });
  assert.deepEqual(await s.call(0, "addto", { id: g.id, req: rq(), ids: ["S05"] }), bad("전체 글은 이미 팀원 모두가 봅니다"));
  await s.call(0, "withdraw", { id: p.id });
  assert.equal((await s.call(0, "addto", { id: p.id, req: rq(), ids: ["S04"] })).gone, true);
});

test("withdraw: 작성자만, 숨은 글은 '없는 글', 두 번 해도 같음, 목록에서 빠짐", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const p = await post(s);
  assert.deepEqual(await s.call(1, "withdraw", { id: p.id }), { ok: false, error: "forbidden", message: "작성자만 취소할 수 있습니다" });
  assert.deepEqual(await s.call(2, "withdraw", { id: p.id }), { ok: false, error: "bad", message: "없는 글입니다" });
  assert.equal((await s.call(0, "withdraw", { id: p.id })).ok, true);
  assert.equal((await s.call(0, "withdraw", { id: p.id })).ok, true);
  assert.equal((await s.call(0, "list")).items.length, 0);
  assert.equal((await s.call(1, "list")).items.length, 0);
  assert.equal(s.rows("SELECT st, open FROM posts")[0].st, "취소");
  assert.equal(s.rows("SELECT st, open FROM posts")[0].open, 0);
});

test("list: 14일 안·최신순, 볼 수 있는 미조치는 나이와 상관없이 먼저(150개 — 넘으면 openMore), 합계 400", async () => {
  const s = await boot(["김사감", "이사감"]);
  const t0 = NOW;
  const old = await post(s, 0, { need: true });
  const oldDone = await post(s, 0, { need: false });
  s.clock.now = t0 + 20 * DAY;
  const fresh = await post(s, 0, { need: false });
  let r = await s.call(1, "list");
  assert.deepEqual(r.items.map(x => x.id), [fresh.id, old.id]);
  assert.ok(!r.items.some(x => x.id === oldDone.id));
  // 한 사람 하루 쓰기 200번 한도를 이 시험에서는 비움
  for (let i = 0; i < 151; i++) { s.clock.now += 1000; s.core.pp.m = {}; await post(s, 0, { need: true }); }
  for (let i = 0; i < 300; i++) { s.clock.now += 1000; s.core.pp.m = {}; await post(s, 0, { need: false }); }
  r = await s.call(1, "list");
  assert.equal(r.openMore, true);
  assert.equal(r.items.length, 400);
  assert.equal(r.items.filter(x => x.need).length, 150);
  assert.ok(!r.items.some(x => x.id === old.id));
  const at = r.items.map(x => x.at);
  assert.deepEqual(at, at.slice().sort().reverse());
  // 목록 한 번에 읽은 행 — 미조치 151 + 최근 250 + 팀원·문장
  const before = s.storage.st.reads;
  await s.call(1, "list");
  assert.ok(s.storage.st.reads - before <= 600, "읽은 행 " + (s.storage.st.reads - before));
});

test("list: 팀원은 지금 '사용'만(이름·소속), 자주 쓰는 문장 함께", async () => {
  const s = await boot(["김사감", "이사감", ["박교사", "교사"]]);
  await s.admin({ cmd: "stop", id: "S02" });
  await s.admin({ cmd: "phrases", rows: [["순찰", "이상 없음"], ["", "빈 분류"], ["시설", "x".repeat(101)], ["순찰", "이상 없음"], ["일반", " 확인 "]] });
  const r = await s.call(0, "list");
  assert.deepEqual(r.team, [{ id: "S01", name: "김사감", team: "사감" }, { id: "S03", name: "박교사", team: "교사" }]);
  assert.deepEqual(r.phrases, [{ cat: "순찰", text: "이상 없음" }, { cat: "일반", text: "확인" }]);
});

test("rev: 글을 바꾸는 쓰기마다 같은 구역에서 1씩(확인을 함께 적는 조치도 하나 — 감사 지적), 목록과 쓰기 응답이 같은 값", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const p = await post(s, 0, { to: ["S02", "S03"] });
  await s.call(1, "ack", { id: p.id, kind: "ack" });
  const a = await s.call(0, "addto", { id: p.id, req: rq(), ids: [] }).catch(() => null);
  assert.equal(a.ok, false);
  const act = await s.call(2, "act", { id: p.id, req: rq(), memo: "했음" });
  assert.equal(act.item.rev, 2);
  const cl = await s.call(0, "close", { id: p.id, req: rq(), memo: "끝" });
  assert.equal(cl.item.rev, 3);
  assert.equal((await s.call(0, "list")).items[0].rev, 3);
});

test("하루 한도: 목록 500·쓰기 200(사람마다), 자정(한국)에 풀림, 전체 행 한도에 닿으면 모두 busy(오전 9시 — Cloudflare 하루는 UTC, 결정 13), 재시작 뒤에도 적어 둔 값부터", async () => {
  const s = await boot(["김사감", "이사감"]);
  for (let i = 0; i < 500; i++) assert.equal((await s.call(0, "list")).ok, true);
  assert.deepEqual(await s.call(0, "list"), { ok: false, error: "busy", message: "오늘 목록을 너무 많이 받았습니다 — 자정 뒤 다시 됩니다" });
  assert.deepEqual(await s.call(0, "files"), { ok: false, error: "busy", message: "오늘 목록을 너무 많이 받았습니다 — 자정 뒤 다시 됩니다" });
  assert.equal((await s.call(1, "list")).ok, true);
  const p = await post(s, 1, { to: ["S01"], need: false });
  for (let i = 0; i < 200; i++) assert.equal((await s.call(0, "ack", { id: p.id, kind: "ack" })).ok, true);
  assert.deepEqual(await s.call(0, "ack", { id: p.id, kind: "ack" }), { ok: false, error: "busy", message: "오늘 보낸 횟수(200번)를 다 썼습니다 — 자정 뒤 다시 됩니다" });
  // 재시작 — 50번마다 적은 값부터(최대 49번 잃음)
  s.restart();
  let n = 0;
  while ((await s.call(0, "list")).ok) n++;
  assert.ok(n <= 49, "재시작 뒤 더 받은 횟수 " + n);
  // 한국 자정 지나면 풀림
  s.clock.now = Date.parse("2026-11-26T00:00:01+09:00");
  assert.equal((await s.call(0, "list")).ok, true);
  s.core.use.read = 4000000;
  assert.deepEqual(await s.call(1, "list"), { ok: false, error: "busy", message: "오늘 서버 사용량이 무료 한도에 닿았습니다 — 오전 9시 뒤 다시 됩니다" });
  s.core.use.read = 0;
  s.core.use.written = 80000;
  assert.equal((await s.call(1, "ack", { id: p.id, kind: "ack" })).error, "busy");
});

test("자료: 코드 원문은 저장소 어디에도 없고 해시만", async () => {
  const s = await boot(["김사감", "이사감"]);
  const dump = JSON.stringify(s.rows("SELECT * FROM staff")) + JSON.stringify(s.rows("SELECT * FROM state"));
  for (const x of s.staff) {
    assert.ok(!dump.includes(x.code));
    assert.ok(!dump.includes(x.code.replace(/-/g, "")));
  }
  assert.match(s.rows("SELECT hash FROM staff")[0].hash, /^[0-9a-f]{64}$/);
});

test("빈 본문·본문 없는 요청도 응답은 HTTP 200 JSON", async () => {
  const s = makeBoard();
  const res = await s.core.handle(new Request("https://board/", { method: "POST", headers: { "x-share-len": "0" } }));
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(await res.text()), { ok: false, error: "bad", message: "요청 형식이 맞지 않습니다", proto: 5 });
  void enc;
});

test("머리 줄 한도 — 줄바꿈이 20,000바이트 뒤에 오면 사진이 맞아도 bad(머리를 읽지 않음)", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s, 0);
  const ph = photoBody([jpeg(3000, 1)]);
  const head = { proto: 5, op: "act", code: s.staff[1].code, who: "S02", data: { id: p.id, req: rq(), memo: "x", photos: ph.photos } };
  const long = { ...head, pad: "x".repeat(HO.REQ_MAX) };
  assert.deepEqual(await s.send(long, ph.rest), { ok: false, error: "bad", message: "요청 형식이 맞지 않습니다" });
  assert.equal(s.bucket.log.length, 0);
  // 같은 요청이 한도 안이면 됨
  assert.equal((await s.send(head, ph.rest)).ok, true);
});

test("점검을 요청 처리 도중(머리 읽기·해시를 기다리는 사이)에 켜면 구역 안에서 maint", async () => {
  const s = await boot(["김사감"]);
  const p = s.call(0, "list");
  s.core.maint = true;
  assert.equal((await p).error, "maint");
});

test("코드 해시용 비밀 값이 32자보다 짧으면 server(그 값으로 해시를 만들지 않음)", async () => {
  const s = makeBoard({ secret: "short-secret" });
  assert.deepEqual(await s.send({ op: "list", code: codeFor(1) }), { ok: false, error: "server" });
  assert.match(s.logs.join("\n"), /비밀 값이 없습니다/);
});

test("장부를 직접 고친 글 — 받는 사람 아닌 사람의 확인 줄은 세지 않고, 작성자가 받는 사람 칸에 든 글은 깨진 글(작성자만 bad로 봄)", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const p = await post(s, 0);
  s.storage.db.prepare("UPDATE posts SET acks = ? WHERE id = ?").run(JSON.stringify([{ sid: "S03", name: "박사감", at: stamp(NOW) }]), p.id);
  assert.deepEqual((await s.call(0, "list")).items.find(x => x.id === p.id).acks, []);
  // 저장 때마다 다시 계산하는 열림 칸·목록 색인도 깨진 글에 맞게(0)
  s.storage.db.prepare("UPDATE posts SET to_ids = ?, open = 0 WHERE id = ?").run("S01,S02", p.id);
  s.storage.db.prepare("UPDATE views SET k = 0 WHERE hid = ?").run(p.id);
  assert.equal((await s.call(1, "list")).items.some(x => x.id === p.id), false);
  assert.equal((await s.call(0, "list")).items.find(x => x.id === p.id).bad, true);
});

test("규칙 단위 — 무작위 글자는 32자 표만, 받기 메타 머리글은 +·/가 나올 내용도 base64url", () => {
  assert.throws(() => randomText(5, "A".repeat(31)), /32자/);
  assert.equal(randomText(24, HO.CODE_CHARS).length, 24);
  const o = { name: "~~~?>>>", size: 3 };
  assert.match(Buffer.from(JSON.stringify(o)).toString("base64"), /[+/]/);
  const h = metaHeader(o);
  assert.match(h, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url").toString("utf8")), o);
});

test("틀린 코드 제한 — 같은 주소에서 동시에 몰려 해시를 기다리는 사이 한도를 넘어도, 20번 뒤로는 명단을 보지 않고 busy", async () => {
  const s = await boot(["김사감"]);
  const ip = { ip: "198.51.100.77" };
  const rs = await Promise.all(Array.from({ length: 26 }, (_, i) => s.call(codeFor(100 + i), "list", undefined, undefined, ip)));
  assert.deepEqual([rs.filter(r => r.error === "auth").length, rs.filter(r => r.error === "busy").length], [20, 6]);
  assert.equal((await s.call(0, "list", undefined, undefined, ip)).error, "busy");
});

test("관리 열쇠 실패 제한 — 동시에 몰린 틀린 열쇠도 10번 뒤로는 결과를 알려 주지 않고 locked(맞는 열쇠도)", async () => {
  const s = await boot(["김사감"]);
  const rs = await Promise.all(Array.from({ length: 14 }, (_, i) => s.admin({ cmd: "status" }, "wrong-admin-key-" + i + "-0123456789abcdef0123456789")));
  assert.deepEqual([rs.filter(r => r.error === "admin").length, rs.filter(r => r.error === "locked").length], [10, 4]);
  assert.equal((await s.admin({ cmd: "status" })).error, "locked");
  s.clock.now += 600001;
  assert.equal((await s.admin({ cmd: "status" })).ok, true);
});

test("점검 명령 — on이 참·거짓이 아니면 bad(점검 상태는 그대로)", async () => {
  const s = await boot(["김사감"]);
  await s.admin({ cmd: "maint", on: true });
  for (const o of [{ cmd: "maint" }, { cmd: "maint", on: "false" }, { cmd: "maint", on: 0 }]) {
    assert.equal((await s.admin(o)).error, "bad", JSON.stringify(o));
    assert.equal(s.core.maint, true);
  }
  assert.deepEqual(await s.admin({ cmd: "maint", on: false }), { ok: true, maint: false, proto: 5 });
});

test("머리 줄을 1바이트씩 잘게 나눠 보내도 같은 결과, 사진 바이트도 잃지 않음 — 줄바꿈이 한도 뒤면 bad", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s, 0);
  const ph = photoBody([jpeg(3000, 4)]);
  const head = { proto: 5, op: "act", code: s.staff[1].code, who: "S02", data: { id: p.id, req: rq(), memo: "잘게", photos: ph.photos } };
  const r = await s.send(head, ph.rest, { chunk: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.item.dones[0].memo, "잘게");
  assert.deepEqual(await s.send({ ...head, pad: "x".repeat(HO.REQ_MAX) }, ph.rest, { chunk: 7 }), { ok: false, error: "bad", message: "요청 형식이 맞지 않습니다" });
});

test("목록·파일 목록 — 큰 표(글·색인·사진·파일)를 통째로 훑거나 모아 정렬하지 않음(SQLite 실행 계획), 남의 미조치 글이 많아도 내 줄만 읽음", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  for (let i = 0; i < 40; i++) await post(s, i % 2, { to: [i % 2 ? "S01" : "S02"] });
  const all = await post(s, 0, { scope: "전체", to: ["S02", "S03"] });
  const seen = [], exec = s.storage.sql.exec;
  s.storage.sql.exec = (q, ...a) => { if (/^\s*SELECT/i.test(q)) seen.push([q, a]); return exec(q, ...a); };
  const before = s.storage.st.reads;
  const r = await s.call(2, "list");
  const files = await s.call(2, "files", {});
  const byCat = await s.call(2, "files", { cat: HO.CATS_FIRST[0] });
  s.storage.sql.exec = exec;
  assert.deepEqual([r.items.map(x => x.id), files.ok, byCat.ok], [[all.id], true, true]);
  // 박사감은 남의 글 40개를 읽지 않음 — 이 세 요청이 읽은 줄은 명단·문장·분류·상태와 내 글 한 줄 수준
  assert.ok(s.storage.st.reads - before < 40, String(s.storage.st.reads - before));
  // 글 표는 번호로만 찾고(남의 글을 거르지 않음), 색인 표는 내 줄(sid)로만, 파일 표는 정렬된 색인 범위로만 — 큰 표를 훑거나 모아 정렬하지 않음
  let checked = 0;
  for (const [q, a] of seen) {
    if (!/\b(posts|views|photos|files|dels)\b/.test(q)) continue;
    for (const d of s.storage.db.prepare("EXPLAIN QUERY PLAN " + q).all(...a).map(x => x.detail)) {
      checked++;
      if (/\b(posts|p)\b/.test(d)) assert.match(d, /^SEARCH (posts|p) USING INDEX sqlite_autoindex_posts_1 \(id=\?\)$/, q + " → " + d);
      else if (/\b(views|v)\b/.test(d)) assert.match(d, /^SEARCH v USING INDEX views_list \(sid=\?/, q + " → " + d);
      else if (/\bfiles\b/.test(d)) assert.match(d, /^SEARCH files USING INDEX files_(list|cat) \(st=\?/, q + " → " + d);
      else assert.doesNotMatch(d, /SCAN (photos|dels)|TEMP B-TREE/, q + " → " + d);
    }
  }
  assert.ok(checked >= 6, String(checked));
});

test("뒤에 추가한 팀원도 살아 있는 전체 글을 목록에서 봄, 취소한 글은 목록 색인에서 빠짐", async () => {
  const s = await boot(["김사감", "이사감"]);
  const all = await post(s, 0, { scope: "전체", to: ["S02"] });
  const mine = await post(s, 0, { to: ["S02"] });
  await s.call(0, "withdraw", { id: mine.id });
  // 장부를 직접 고쳐 깨진 전체 글(작성자가 받는 사람 칸에) — 뒤에 추가한 팀원의 색인 줄을 만들지 않음
  const broken = await post(s, 0, { scope: "전체", to: ["S02"] });
  s.storage.db.prepare("UPDATE posts SET to_ids = ? WHERE id = ?").run("S01,S02", broken.id);
  const add = await s.admin({ cmd: "add", name: "새사감" });
  const r = await s.call(add.code, "list");
  assert.deepEqual(r.items.map(x => x.id), [all.id]);
  assert.deepEqual(s.rows("SELECT sid FROM views WHERE hid = ? ORDER BY sid", mine.id), []);
  assert.deepEqual(s.rows("SELECT sid FROM views WHERE hid = ? ORDER BY sid", all.id).map(x => x.sid), ["S01", "S02", add.id]);
  assert.equal(s.rows("SELECT sid FROM views WHERE hid = ? AND sid = ?", broken.id, add.id).length, 0);
});
