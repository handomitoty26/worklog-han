// 새 서버(cf-server) 시험 2 — 조치·끝내기·사진 조치·사진 받기·기다림 사이 끼어든 일·새벽 정리·지우기 대기열(지금 서버 시험 handover-done을 옮김)
import test from "node:test";
import assert from "node:assert/strict";
import { boot, post, rq, hid, jpeg, sha, photoBody, cat, enc, codeFor, NOW, DAY } from "./cf-fake.mjs";

const bad = m => ({ ok: false, error: "bad", message: m });
const ME = (id, name) => ({ id, name, team: "사감" });
const holds = s => s.rows("SELECT k FROM holds WHERE until_ms > ?", s.clock.now).map(r => r.k);
const hour = s => Math.floor(s.clock.now / 3600000);

async function photoAct(s, who, id, list, o = {}) {
  const ph = photoBody(list);
  const req = o.req || rq();
  const r = await s.call(who, "act", { id, req, memo: o.memo ?? "사진 조치", photos: o.photos || ph.photos }, o.rest || ph.rest, o);
  return { r, req };
}

test("act: 받는 사람이 내용을 적으면 확인과 조치가 한 번에(글 변경 하나라 rev +1 — 감사 지적) — 이미 확인했으면 조치만, 응답·목록이 같음", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const p = await post(s, 0, { to: ["S02", "S03"] });
  const a = await s.call(1, "act", { id: p.id, req: rq(), memo: "  고쳤습니다  " });
  assert.deepEqual(a.item.acks.map(x => x.sid), ["S02"]);
  assert.deepEqual(a.item.dones.map(x => [x.sid, x.memo, x.ph]), [["S02", "고쳤습니다", []]]);
  assert.equal(a.item.rev, 1);
  await s.call(2, "ack", { id: p.id, kind: "ack" });
  const b = await s.call(2, "act", { id: p.id, req: rq(), memo: "저도" });
  assert.equal(b.item.acks.length, 2);
  assert.equal(b.item.rev, 3);
  assert.deepEqual((await s.call(0, "list")).items[0], b.item);
  assert.equal(b.me.id, "S03");
});

test("act·close 입력 검사 — 형식이 틀리면 아무것도 쓰지 않음, 내용은 앞뒤 빈칸을 뺀 1~200자", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  const cases = [
    ["act", null, "조치 형식이 맞지 않습니다"], ["act", { id: "!", req: rq(), memo: "x" }, "글 번호 형식이 맞지 않습니다"],
    ["act", { id: p.id, req: "짧음", memo: "x" }, "요청 번호 형식이 맞지 않습니다"], ["act", { id: p.id, req: rq(), memo: "   " }, "조치 내용을 1~200자로 적어 주세요"],
    ["act", { id: p.id, req: rq(), memo: "가".repeat(201) }, "조치 내용을 1~200자로 적어 주세요"], ["act", { id: p.id, req: rq() }, "조치 내용을 1~200자로 적어 주세요"],
    ["close", null, "끝내기 형식이 맞지 않습니다"], ["close", { id: p.id, req: rq(), memo: "" }, "끝내는 내용을 1~200자로 적어 주세요"],
    ["close", { id: p.id, req: rq(), memo: "끝", photos: [] }, "끝내기에는 사진을 붙이지 않습니다"]
  ];
  for (const [op, d, m] of cases) assert.deepEqual(await s.call(op === "act" ? 1 : 0, op, d), bad(m), m);
  assert.equal(s.rows("SELECT rev FROM posts")[0].rev, 0);
  assert.equal((await s.call(1, "act", { id: p.id, req: rq(), memo: "가".repeat(200) })).ok, true);
});

test("act·close 권한 — 작성자는 끝내기만, 받는 사람만 조치, 숨은 글은 없는 글, 조치 필요가 아닌 글은 거절, 취소된 글은 쓰지 않고 gone", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const p = await post(s);
  assert.deepEqual(await s.call(0, "act", { id: p.id, req: rq(), memo: "x" }), bad("작성자는 [끝내기]를 씁니다"));
  assert.deepEqual(await s.call(2, "act", { id: p.id, req: rq(), memo: "x" }), bad("없는 글입니다"));
  assert.deepEqual(await s.call(1, "close", { id: p.id, req: rq(), memo: "x" }), { ok: false, error: "forbidden", message: "작성자만 끝낼 수 있습니다" });
  const all = await post(s, 0, { scope: "전체", to: ["S02", "S03"] });
  const nw = await s.admin({ cmd: "add", name: "새사감" });
  // 전체 글은 뒤에 들어온 팀원에게도 보이지만 처음 받는 사람이 아니라 조치는 못 함
  assert.deepEqual(await s.call(nw.code, "act", { id: all.id, req: rq(), memo: "x" }, undefined, { head: { who: nw.id } }), bad("받는 사람만 조치를 적습니다"));
  const n = await post(s, 0, { need: false });
  assert.deepEqual(await s.call(1, "act", { id: n.id, req: rq(), memo: "x" }), bad("조치 필요 글이 아닙니다"));
  assert.deepEqual(await s.call(0, "close", { id: n.id, req: rq(), memo: "x" }), bad("조치 필요 글이 아닙니다"));
  await s.call(0, "withdraw", { id: p.id });
  const g = await s.call(1, "act", { id: p.id, req: rq(), memo: "x" });
  assert.deepEqual(g, { ok: true, gone: true, me: ME("S02", "이사감") });
  assert.equal(s.rows("SELECT dones FROM posts WHERE id = ?", p.id)[0].dones, "[]");
});

test("close: 작성자의 끝내기 — 끝냄 한 줄, 뒤의 조치는 closed(항목 함께), 끝난 글은 미조치가 아님", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const p = await post(s, 0, { to: ["S02", "S03"] });
  await s.call(1, "act", { id: p.id, req: rq(), memo: "했음" });
  const c = await s.call(0, "close", { id: p.id, req: rq(), memo: "  마무리  " });
  assert.equal(c.item.close.memo, "마무리");
  assert.equal(c.item.close.sid, "S01");
  const x = await s.call(2, "act", { id: p.id, req: rq(), memo: "늦음" });
  assert.equal(x.error, "closed");
  assert.equal(x.message, "작성자가 끝낸 글입니다");
  assert.equal(x.item.id, p.id);
  assert.equal(s.rows("SELECT open FROM posts")[0].open, 0);
  assert.equal((await s.call(0, "close", { id: p.id, req: rq(), memo: "또" })).error, "conflict");
});

test("같은 요청 번호 — 같은 입력이면 같은 결과(한 줄), 같은 번호의 다른 입력은 bad(첫 입력을 30일 고정 — 감사 지적), 다른 요청 번호는 conflict(항목 함께), 취소된 글에 같은 요청은 saved", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const p = await post(s, 0, { to: ["S02", "S03"] });
  const req = rq();
  const a = await s.call(1, "act", { id: p.id, req, memo: "같음" });
  assert.deepEqual((await s.call(1, "act", { id: p.id, req, memo: " 같음 " })).item, a.item);
  assert.equal(JSON.parse(s.rows("SELECT dones FROM posts")[0].dones).length, 1);
  assert.deepEqual(await s.call(1, "act", { id: p.id, req, memo: "다름" }), bad("같은 요청 번호로 다른 조치를 보냈습니다 — 다시 적어 주세요"));
  const r = await s.call(1, "act", { id: p.id, req: rq(), memo: "같음" });
  assert.equal(r.error, "conflict");
  assert.equal(r.message, "이미 조치가 기록돼 있습니다");
  assert.deepEqual(r.item, a.item);
  const creq = rq();
  const c = await s.call(0, "close", { id: p.id, req: creq, memo: "끝" });
  assert.deepEqual((await s.call(0, "close", { id: p.id, req: creq, memo: "끝" })).item, c.item);
  await s.call(0, "withdraw", { id: p.id });
  assert.deepEqual(await s.call(1, "act", { id: p.id, req, memo: "같음" }), { ok: true, gone: true, saved: true, me: ME("S02", "이사감") });
  assert.deepEqual(await s.call(0, "close", { id: p.id, req: creq, memo: "끝" }), { ok: true, gone: true, saved: true, me: ME("S01", "김사감") });
  assert.deepEqual(await s.call(2, "act", { id: p.id, req: rq(), memo: "x" }), { ok: true, gone: true, me: ME("S03", "박사감") });
});

test("끝남은 기록만으로 — 받는 사람 모두 조치하면 끝(작성자 끝내기는 closed), 받는 사람을 더하면 다시 열려 작성자가 끝낼 수 있음", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const p = await post(s);
  await s.call(1, "act", { id: p.id, req: rq(), memo: "다 함" });
  assert.equal(s.rows("SELECT open FROM posts")[0].open, 0);
  assert.deepEqual((await s.call(0, "close", { id: p.id, req: rq(), memo: "끝" })).message, "받는 사람이 모두 조치해 이미 끝난 글입니다");
  await s.call(0, "addto", { id: p.id, req: rq(), ids: ["S03"] });
  assert.equal(s.rows("SELECT open FROM posts")[0].open, 1);
  assert.equal((await s.call(2, "list")).items[0].id, p.id);
  assert.equal((await s.call(0, "close", { id: p.id, req: rq(), memo: "끝" })).ok, true);
});

test("사진 조치: 장마다 R2에(지문 확인), 조치 사진 칸에 번호 — 작성자·받는 사람은 받아 봄(바이트·메타 같음), 다른 사람·없는 번호는 '사진이 없습니다'", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const p = await post(s, 0, { scope: "전체", to: ["S02", "S03"] });
  const imgs = [jpeg(1000, 1), jpeg(2000, 2), jpeg(3000, 3)];
  const { r } = await photoAct(s, 1, p.id, imgs);
  assert.equal(r.ok, true);
  const ph = r.item.dones[0].ph;
  assert.equal(ph.length, 3);
  assert.equal(s.bucket.m.size, 3);
  assert.deepEqual(s.rows("SELECT st FROM photos").map(x => x.st), ["used", "used", "used"]);
  assert.equal(s.core.space(), 6000);
  for (const who of [0, 1]) {
    for (let n = 0; n < 3; n++) {
      const g = await s.call(who, "photo_get", { id: p.id, fid: ph[n] });
      assert.deepEqual(g.bytes, imgs[n]);
      assert.deepEqual(g.meta, { proto: 5, ok: true, me: ME(who ? "S02" : "S01", who ? "이사감" : "김사감"), size: imgs[n].length, sha256: sha(imgs[n]) });
    }
  }
  // 전체 글이라 S03은 글을 보지만, 받는 사람이라 사진도 봄 — 새 팀원은 글은 봐도 사진 번호를 못 받고 받기도 안 됨
  const add = await s.admin({ cmd: "add", name: "새사감" });
  const seen = (await s.call(add.code, "list")).items[0];
  assert.deepEqual(seen.dones[0].ph, []);
  assert.deepEqual(await s.call(add.code, "photo_get", { id: p.id, fid: ph[0] }), bad("사진이 없습니다"));
  assert.deepEqual(await s.call(0, "photo_get", { id: p.id, fid: "a".repeat(24) }), bad("사진이 없습니다"));
  assert.deepEqual(await s.call(0, "photo_get", { id: p.id, fid: "!" }), bad("사진 번호 형식이 맞지 않습니다"));
  assert.deepEqual(await s.call(0, "photo_get", { id: hid(), fid: ph[0] }), bad("사진이 없습니다"));
  assert.deepEqual(holds(s), []);
});

test("사진 검사 — JPEG·장수·크기·지문 모양·본문 길이·내용(R2 지문)이 틀리면 R2에 남는 것 없이 거절, 확인 기록도 없음", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  const ok = jpeg(500);
  const png = jpeg(500); png[0] = 0x89;
  const cases = [
    [{ list: [png] }, "사진(JPEG)만 붙일 수 있습니다"],
    [{ photos: [1, 2, 3, 4].map(() => ({ size: 500, sha: sha(ok) })), rest: cat(ok, ok, ok, ok) }, "사진은 3장까지입니다"],
    [{ photos: [{ size: 1572865, sha: sha(ok) }], rest: ok }, "사진은 한 장 1.5MB까지입니다"],
    [{ photos: [{ size: 2, sha: sha(ok) }], rest: ok }, "사진은 한 장 1.5MB까지입니다"],
    [{ photos: [{ size: 500, sha: "X".repeat(64) }], rest: ok }, "사진 지문 형식이 맞지 않습니다"],
    [{ photos: [{ size: 500, sha: sha(ok) }], rest: ok.slice(0, 499) }, "사진 내용이 맞지 않습니다 — 다시 골라 주세요"],
    [{ photos: [{ size: 500, sha: sha(ok) }], rest: cat(ok, enc.encode("x")) }, "사진 내용이 맞지 않습니다 — 다시 골라 주세요"],
    [{ photos: [{ size: 500, sha: sha(jpeg(500, 9)) }], rest: ok }, "사진 내용이 맞지 않습니다 — 다시 골라 주세요"],
    [{ photos: "사진", rest: ok }, "사진은 3장까지입니다"],
    [{ photos: [], rest: ok }, "사진 형식이 맞지 않습니다"],
    [{ photos: [{ size: 500, sha: sha(ok) }] }, "사진 형식이 맞지 않습니다"]
  ];
  for (const [o, m] of cases) {
    const ph = o.list ? photoBody(o.list) : { photos: o.photos, rest: o.rest };
    const r = await s.call(1, "act", { id: p.id, req: rq(), memo: "x", photos: ph.photos }, ph.rest);
    assert.deepEqual(r, bad(m), m);
  }
  // 본문 길이 머리글이 실제와 다르면(앞문이 확인한 값) 바이트를 읽기 전에 거절
  const ph = photoBody([ok]);
  assert.deepEqual(await s.call(1, "act", { id: p.id, req: rq(), memo: "x", photos: ph.photos }, ph.rest, { len: 99999 }), bad("사진 내용이 맞지 않습니다 — 다시 골라 주세요"));
  assert.equal(s.bucket.m.size, 0);
  assert.equal(s.rows("SELECT rev FROM posts")[0].rev, 0);
  assert.deepEqual(holds(s), []);
  // 지문이 틀린 장은 R2가 거절 — 장부 줄은 예약(hold)으로만 남아 하루 뒤 정리
  assert.ok(s.rows("SELECT st FROM photos").every(x => x.st === "hold"));
});

test("사진 재전송 — 확정 전에 끊기면 같은 요청 번호로 앞서 만든 장을 다시 씀(새 줄·새 공간 없음), 다른 사진·다른 글은 거절", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  const imgs = [jpeg(800, 1), jpeg(900, 2)];
  let n = 0;
  s.bucket.hooks.put = async () => { if (++n === 2) throw new Error("network lost"); };
  const first = await photoAct(s, 1, p.id, imgs);
  assert.deepEqual(first.r, { ok: false, error: "server" });
  assert.equal(s.rows("SELECT * FROM photos").length, 2);
  assert.equal(s.core.space(), 1700);
  assert.deepEqual(holds(s), []);
  s.bucket.hooks.put = null;
  assert.deepEqual((await photoAct(s, 1, p.id, [jpeg(800, 5), imgs[1]], { req: first.req })).r, bad("같은 요청 번호로 다른 사진을 보냈습니다 — 사진을 다시 골라 주세요"));
  const again = await photoAct(s, 1, p.id, imgs, { req: first.req });
  assert.equal(again.r.ok, true);
  assert.equal(s.rows("SELECT * FROM photos").length, 2);
  assert.equal(s.core.space(), 1700);
  assert.equal(s.bucket.m.size, 2);
  // 확정된 같은 요청을 다시 보내면 R2에 다시 쓰지 않고 바이트 지문만 장부와 대조(감사 지적) — 같은 결과, 새 줄·새 공간 없음, 하루 사진 횟수는 셈
  const puts = s.bucket.log.filter(x => x[0] === "put").length, used = s.core.per("S02").p;
  const third = await photoAct(s, 1, p.id, imgs, { req: first.req });
  assert.deepEqual(third.r.item, again.r.item);
  assert.equal(s.bucket.log.filter(x => x[0] === "put").length, puts);
  assert.deepEqual([s.rows("SELECT * FROM photos").length, s.core.space(), s.core.per("S02").p, holds(s)], [2, 1700, used + 1, []]);
  // 머리의 지문은 같은데 바이트가 다르면(JPEG 아님·다른 사진) 거절, R2의 원래 사진은 그대로
  const keys = s.rows("SELECT key FROM photos ORDER BY n").map(r => r.key), before = keys.map(k => Buffer.from(s.bucket.m.get(k).bytes));
  const fake = jpeg(800, 9);
  const head = { proto: 5, op: "act", code: s.staff[1].code, who: "S02", data: { id: p.id, req: first.req, memo: "사진 조치", photos: imgs.map(b => ({ size: b.length, sha: sha(b) })) } };
  assert.deepEqual(await s.send(head, cat(fake, imgs[1])), bad("사진 내용이 맞지 않습니다 — 다시 골라 주세요"));
  const notJpeg = new Uint8Array(800).fill(7);
  assert.deepEqual(await s.send(head, cat(notJpeg, imgs[1])), bad("사진 내용이 맞지 않습니다 — 다시 골라 주세요"));
  assert.deepEqual(keys.map(k => Buffer.from(s.bucket.m.get(k).bytes)), before);
  assert.deepEqual(holds(s), []);
  // 다른 글에 같은 요청 번호
  const q = await post(s);
  assert.deepEqual((await photoAct(s, 1, q.id, imgs, { req: first.req })).r, bad("같은 요청 번호로 다른 조치를 보냈습니다 — 다시 적어 주세요"));
});

test("사진 재전송 — 앞서 만든 장이 정리(gone)됐으면 거절, 확정 직전에 정리됐으면 쓰지 않고 다시 올린 열쇠는 지우기 대기열로", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  const imgs = [jpeg(700)];
  s.bucket.hooks.put = async () => { throw new Error("network lost"); };
  const first = await photoAct(s, 1, p.id, imgs);
  s.bucket.hooks.put = null;
  s.storage.db.prepare("UPDATE photos SET st = 'gone'").run();
  assert.deepEqual((await photoAct(s, 1, p.id, imgs, { req: first.req })).r, bad("앞서 올린 사진을 운영자가 지웠거나 옮겼거나 바꿨습니다 — 사진을 다시 골라 주세요"));
  // 새 요청 — R2에 올리는 사이 장부 줄이 정리되면 확정하지 않음
  s.bucket.hooks.put = async () => { s.storage.db.prepare("UPDATE photos SET st = 'gone' WHERE st = 'hold'").run(); };
  const r = await photoAct(s, 1, p.id, imgs);
  assert.deepEqual(r.r, bad("올린 사진을 확인하지 못했습니다 — 사진을 다시 골라 주세요"));
  s.bucket.hooks.put = null;
  assert.equal(s.rows("SELECT dones FROM posts")[0].dones, "[]");
  const key = s.rows("SELECT key FROM photos WHERE req = ?", r.req)[0].key;
  assert.deepEqual(s.rows("SELECT key FROM dels").map(x => x.key), [key]);
});

test("사진 조치 사이 — 같은 사람의 다른 보내기는 busy, 파일 받기도 자리 busy, 다른 사람은 그대로, 끝나면 예약·자리를 풂", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const p = await post(s, 0, { to: ["S02", "S03"] });
  const seen = [];
  s.bucket.hooks.put = async () => {
    s.bucket.hooks.put = null;
    seen.push(await s.call(1, "act", { id: p.id, req: rq(), memo: "다른 것" }));
    seen.push(await s.call(1, "file_get", { id: "a".repeat(24) }));
    seen.push(await s.call(2, "act", { id: p.id, req: rq(), memo: "저는 사진 없이" }));
    seen.push(holds(s).sort());
  };
  const { r } = await photoAct(s, 1, p.id, [jpeg(600)]);
  assert.equal(r.ok, true);
  assert.deepEqual(seen[0], { ok: false, error: "busy", message: "앞선 보내기가 아직 끝나지 않았습니다 — 잠시 뒤 다시 누르세요" });
  assert.deepEqual(seen[1], { ok: false, error: "busy", message: "다른 파일을 올리거나 받는 중입니다 — 끝난 뒤 다시 누르세요" });
  assert.equal(seen[2].ok, true);
  assert.deepEqual(seen[3], ["act:" + p.id + ":S02", "sid:S02", "slot:0"]);
  assert.deepEqual(holds(s), []);
  assert.equal(r.item.dones.length, 2);
});

test("사진 조치 사이 바뀐 것 — 확정 직전 구역에서 다시 확인: 작성자 끝냄은 closed, 사감 중지는 auth, 점검은 maint, 6분 지나 다른 요청이 예약을 잡았으면 busy(그 예약은 풀지 않음)", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const mk = async () => post(s, 0, { to: ["S02", "S03"] });
  let p = await mk();
  s.bucket.hooks.put = async () => { s.bucket.hooks.put = null; await s.call(0, "close", { id: p.id, req: rq(), memo: "끝" }); };
  let r = (await photoAct(s, 1, p.id, [jpeg(600)])).r;
  assert.equal(r.error, "closed");
  assert.equal(r.item.close.memo, "끝");
  p = await mk();
  s.bucket.hooks.put = async () => { s.bucket.hooks.put = null; await s.admin({ cmd: "stop", id: "S02" }); };
  assert.deepEqual((await photoAct(s, 1, p.id, [jpeg(600)])).r, { ok: false, error: "auth" });
  await s.admin({ cmd: "start", id: "S02" });
  s.bucket.hooks.put = async () => { s.bucket.hooks.put = null; await s.admin({ cmd: "maint", on: true }); };
  assert.equal((await photoAct(s, 1, p.id, [jpeg(600)])).r.error, "maint");
  await s.admin({ cmd: "maint", on: false });
  // 6분이 지나 예약이 풀렸고 그사이 같은 (글, 사람)의 다른 요청이 예약을 잡음 — 늦게 끝난 요청은 확정하지 않고 남의 예약도 풀지 않음
  const q = await mk();
  const k = "act:" + q.id + ":S02";
  s.bucket.hooks.put = async () => {
    s.bucket.hooks.put = null;
    s.clock.now += 361000;
    s.storage.db.prepare("UPDATE holds SET token = 'someone-else', until_ms = ? WHERE k = ?").run(s.clock.now + 360000, k);
  };
  assert.deepEqual((await photoAct(s, 1, q.id, [jpeg(600)])).r, { ok: false, error: "busy", message: "다른 보내기와 겹쳤습니다 — 잠시 뒤 다시 누르세요" });
  assert.deepEqual(s.rows("SELECT token FROM holds WHERE k = ?", k).map(x => x.token), ["someone-else"]);
  assert.equal(s.rows("SELECT dones FROM posts WHERE id = ?", q.id)[0].dones, "[]");
});

test("사진 공간·자리·하루 한도 — 공간 2GB를 넘으면 만들지 않음, 자리 4개가 모두 차면 busy, 사람마다 하루 사진 조치 50번", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  s.storage.db.prepare("INSERT OR REPLACE INTO state (k, v) VALUES ('space', ?)").run(String(2147483648 - 100));
  assert.deepEqual((await photoAct(s, 1, p.id, [jpeg(600)])).r, bad("공간이 찼습니다 — 운영자에게 알려 주세요"));
  assert.equal(s.rows("SELECT * FROM photos").length, 0);
  assert.deepEqual(holds(s), []);
  s.storage.db.prepare("UPDATE state SET v = '0' WHERE k = 'space'").run();
  for (let i = 0; i < 4; i++) s.storage.db.prepare("INSERT INTO holds (k, token, sid, until_ms) VALUES (?, 't', 'S09', ?)").run("slot:" + i, s.clock.now + 1000);
  assert.deepEqual((await photoAct(s, 1, p.id, [jpeg(600)])).r, { ok: false, error: "busy", message: "지금 파일을 주고받는 사람이 많습니다 — 잠시 뒤 다시 누르세요" });
  s.clock.now += 2000;
  s.core.per("S02").p = 50;
  assert.deepEqual((await photoAct(s, 1, p.id, [jpeg(600)])).r, { ok: false, error: "busy", message: "오늘 사진 조치(50번)를 다 썼습니다 — 사진 없이 적거나 자정 뒤 다시 하세요" });
  assert.equal((await s.call(1, "act", { id: p.id, req: rq(), memo: "사진 없이" })).ok, true);
});

test("한 시간 300MB — 올리기도 셈, 다 썼으면 받기를 시작하지 않고, 넘을 것 같으면 싣지 않음(시간 칸은 시작 때 것)", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  const img = jpeg(5000);
  const { r } = await photoAct(s, 1, p.id, [img]);
  assert.equal(s.rows("SELECT bytes FROM usage WHERE sid = 'S02'")[0].bytes, 5000);
  const fid = r.item.dones[0].ph[0];
  const set = n => s.storage.db.prepare("INSERT OR REPLACE INTO usage (sid, hour, bytes) VALUES ('S01', ?, ?)").run(hour(s), n);
  set(314572800);
  assert.deepEqual(await s.call(0, "photo_get", { id: p.id, fid }), { ok: false, error: "busy", message: "한 시간에 받을 수 있는 양(300MB)을 다 썼습니다 — 다음 정시 뒤에 받으세요" });
  set(314572800 - 4999);
  assert.deepEqual(await s.call(0, "photo_get", { id: p.id, fid }), { ok: false, error: "busy", message: "한 시간에 받을 수 있는 양(300MB)을 넘습니다 — 다음 정시 뒤에 받으세요" });
  // 정각 1초 전에 시작해 R2를 여는 사이 정각을 넘김 — 시작한 시간 칸에 더함
  s.clock.now = (hour(s) + 1) * 3600000 - 1000;
  set(314572800 - 5000);
  const h0 = hour(s);
  s.bucket.hooks.get = async () => { s.bucket.hooks.get = null; s.clock.now += 2000; };
  assert.deepEqual((await s.call(0, "photo_get", { id: p.id, fid })).bytes, img);
  assert.equal(s.rows("SELECT bytes FROM usage WHERE sid = 'S01' AND hour = ?", h0)[0].bytes, 314572800);
  assert.deepEqual(holds(s), []);
  // 올리기 — 그 시간에 쓴 양을 넘으면 사진 조치를 시작하지 않음
  s.storage.db.prepare("INSERT OR REPLACE INTO usage (sid, hour, bytes) VALUES ('S02', ?, ?)").run(hour(s), 314572800 - 10);
  const q = await post(s);
  assert.deepEqual((await photoAct(s, 1, q.id, [img])).r, { ok: false, error: "busy", message: "한 시간에 주고받을 수 있는 양(300MB)을 넘습니다 — 다음 정시 뒤에 하세요" });
  assert.equal(s.rows("SELECT * FROM photos WHERE hid = ?", q.id).length, 0);
});

test("사진 받기 — R2를 여는 사이 글 취소·사감 중지·점검은 첫 바이트 전에 멈춤, R2 내용이 장부 지문과 다르면 싣지 않음(스트림 취소)", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  const img = jpeg(4000);
  const { r } = await photoAct(s, 1, p.id, [img]);
  const fid = r.item.dones[0].ph[0], key = s.rows("SELECT key FROM photos")[0].key;
  s.bucket.hooks.get = async () => { s.bucket.hooks.get = null; await s.admin({ cmd: "stop", id: "S01" }); };
  assert.deepEqual(await s.call(0, "photo_get", { id: p.id, fid }), { ok: false, error: "auth" });
  await s.admin({ cmd: "start", id: "S01" });
  s.bucket.hooks.get = async () => { s.bucket.hooks.get = null; await s.admin({ cmd: "maint", on: true }); };
  assert.equal((await s.call(0, "photo_get", { id: p.id, fid })).error, "maint");
  await s.admin({ cmd: "maint", on: false });
  // 같은 크기의 다른 내용
  const other = jpeg(4000, 7);
  s.bucket.m.set(key, { ...s.bucket.m.get(key), bytes: other, sha: sha(other) });
  assert.deepEqual(await s.call(0, "photo_get", { id: p.id, fid }), bad("사진이 없습니다"));
  s.bucket.m.set(key, { ...s.bucket.m.get(key), bytes: img, sha: sha(img) });
  s.bucket.hooks.get = async () => { s.bucket.hooks.get = null; await s.call(0, "withdraw", { id: p.id }); };
  assert.deepEqual(await s.call(0, "photo_get", { id: p.id, fid }), bad("사진이 없습니다"));
  assert.equal(s.rows("SELECT COALESCE(SUM(bytes), 0) AS b FROM usage WHERE sid = 'S01'")[0].b, 0);
  assert.deepEqual(holds(s), []);
  // R2에 없으면
  s.bucket.m.delete(key);
  assert.deepEqual(await s.call(1, "photo_get", { id: p.id, fid }), bad("사진이 없습니다"));
});

test("더함 기록이 깨지면 그 사람은 받는 사람이 아님 — 목록·조치·사진 열람이 같은 명단", async () => {
  const s = await boot(["김사감", "이사감", "박사감"]);
  const p = await post(s);
  await s.call(0, "addto", { id: p.id, req: rq(), ids: ["S03"] });
  const { r } = await photoAct(s, 1, p.id, [jpeg(600)]);
  const fid = r.item.dones[0].ph[0];
  assert.equal((await s.call(2, "photo_get", { id: p.id, fid })).bytes.length, 600);
  s.storage.db.prepare("UPDATE posts SET adds = ?").run(JSON.stringify([{ req: "x", ids: ["S03"] }]));
  assert.equal((await s.call(2, "list")).items.length, 0);
  assert.deepEqual(await s.call(2, "photo_get", { id: p.id, fid }), bad("사진이 없습니다"));
  assert.deepEqual(await s.call(2, "act", { id: p.id, req: rq(), memo: "x" }), bad("없는 글입니다"));
});

test("새벽 정리 — 1년 지난 끝난 글(취소·조치 필요 아님·끝남)과 그 사진만, 글·기록·사진마다 10%를 넘으면 멈춤, 강제 정리는 지움(R2·공간까지)", async () => {
  const s = await boot(["김사감", "이사감"]);
  const old = await post(s, 0, { need: true });
  await photoAct(s, 1, old.id, [jpeg(900)]);
  const keep = await post(s, 0, { need: true });
  const cancelled = await post(s, 0, { need: true });
  await s.call(0, "withdraw", { id: cancelled.id });
  s.clock.now += 366 * DAY;
  const fresh = [];
  for (let i = 0; i < 8; i++) fresh.push((await post(s, 0, { need: true })).id);
  // 지울 것 2(끝난 old·취소)/11 → 글 10% 넘음
  let c = await s.admin({ cmd: "cleanup" });
  assert.match(c.clean.stopped, /글 2\/11/);
  assert.equal(s.rows("SELECT * FROM posts").length, 11);
  for (let i = 0; i < 10; i++) fresh.push((await post(s, 0, { need: true })).id);
  // 다음 날(분모를 그날 처음 잼) 글 2/21 → 기록 2/2(old의 확인+조치)에서 멈춤
  s.clock.now += DAY;
  c = await s.admin({ cmd: "cleanup" });
  assert.match(c.clean.stopped, /기록 2\/2/);
  for (const id of fresh) await s.call(1, "act", { id, req: rq(), memo: "x" });
  // 다음 날 기록 2/38 → 사진 1/1에서 멈춤
  s.clock.now += DAY;
  c = await s.admin({ cmd: "cleanup" });
  assert.match(c.clean.stopped, /사진 1\/1/);
  c = await s.admin({ cmd: "cleanup", force: true });
  assert.equal(c.clean.stopped, "");
  assert.equal(c.clean.posts, 2);
  assert.equal(c.clean.photos, 1);
  assert.equal(c.clean.swept, 1);
  assert.deepEqual(s.rows("SELECT id FROM posts WHERE id IN (?, ?, ?)", old.id, keep.id, cancelled.id).map(x => x.id), [keep.id]);
  // 지운 글의 목록 색인 줄도 함께 지움(남은 글 keep의 줄은 그대로)
  assert.equal(s.rows("SELECT * FROM views WHERE hid IN (?, ?)", old.id, cancelled.id).length, 0);
  assert.ok(s.rows("SELECT * FROM views WHERE hid = ?", keep.id).length > 0);
  assert.equal(s.rows("SELECT * FROM photos").length, 0);
  assert.equal(s.bucket.m.size, 0);
  assert.equal(s.core.space(), 0);
  assert.equal(s.rows("SELECT * FROM dels").length, 0);
  const st = await s.admin({ cmd: "status" });
  assert.equal(st.clean.posts, 2);
});

test("새벽 정리 — 하루 150글까지(강제도 같은 하루 몫), 다음 날 나머지, 점검 중이면 아무것도 지우지 않음", async () => {
  const s = await boot(["김사감", "이사감"]);
  for (let i = 0; i < 160; i++) await post(s, 0, { need: false });
  s.clock.now += 366 * DAY;
  await s.admin({ cmd: "maint", on: true });
  let c = await s.admin({ cmd: "cleanup", force: true });
  assert.equal(c.clean, null);
  assert.equal(s.rows("SELECT COUNT(*) AS n FROM posts")[0].n, 160);
  assert.match(JSON.parse(s.rows("SELECT v FROM state WHERE k = 'clean'")[0].v).skip, /점검/);
  await s.admin({ cmd: "maint", on: false });
  c = await s.admin({ cmd: "cleanup", force: true });
  assert.equal(c.clean.posts, 150);
  // 같은 날 점검 중에 한 번 건너뛰어도 그날 지운 수가 남아, 점검을 끈 뒤 다시 돌려도 더 지우지 않음(제미나이 지적)
  await s.admin({ cmd: "maint", on: true });
  assert.equal((await s.admin({ cmd: "cleanup", force: true })).clean, null);
  assert.equal(JSON.parse(s.rows("SELECT v FROM state WHERE k = 'clean'")[0].v).posts, 150);
  await s.admin({ cmd: "maint", on: false });
  c = await s.admin({ cmd: "cleanup", force: true });
  assert.equal(c.clean.posts, 150);
  assert.equal(s.rows("SELECT COUNT(*) AS n FROM posts")[0].n, 10);
  s.clock.now += DAY;
  c = await s.admin({ cmd: "cleanup", force: true });
  assert.equal(c.clean.posts, 10);
  assert.equal(s.rows("SELECT COUNT(*) AS n FROM posts")[0].n, 0);
});

test("새벽 정리 — 하루 넘게 확정되지 않은 사진·파일 예약은 지우기 대기열로, 지난 예약·시간당 양 줄도 정리, 공간 다시 셈", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  let n = 0;
  s.bucket.hooks.put = async () => { if (++n === 2) throw new Error("network lost"); };
  await photoAct(s, 1, p.id, [jpeg(800, 1), jpeg(900, 2)]);
  s.bucket.hooks.put = null;
  assert.equal(s.bucket.m.size, 1);
  s.storage.db.prepare("UPDATE state SET v = '123456' WHERE k = 'space'").run();
  s.clock.now += DAY + 1000;
  const c = await s.admin({ cmd: "cleanup" });
  assert.equal(c.clean.swept, 2);
  assert.equal(s.bucket.m.size, 0);
  assert.equal(s.rows("SELECT * FROM photos").length, 0);
  assert.equal(s.rows("SELECT * FROM usage").length, 1);
  assert.equal(s.core.space(), 0);
  s.clock.now += 3 * DAY;
  await s.admin({ cmd: "cleanup" });
  assert.equal(s.rows("SELECT * FROM usage").length, 0);
});

test("지우기 대기열 — R2 지우기가 실패하면 대기열에 남아 다음에 다시, 묶음마다 점검 확인(점검을 켜면 진행 중 묶음이 끝난 뒤 '켜짐')", async () => {
  const s = await boot(["김사감"]);
  const ins = s.storage.db.prepare("INSERT INTO dels (key, at_ms) VALUES (?, ?)");
  for (let i = 0; i < 150; i++) { const k = "x/" + String(i).padStart(3, "0"); ins.run(k, s.clock.now + i); s.bucket.m.set(k, { bytes: new Uint8Array(1), sha: "", etag: "" }); }
  s.bucket.hooks.delete = async () => { s.bucket.hooks.delete = null; throw new Error("r2 down"); };
  assert.deepEqual(await s.admin({ cmd: "sweep" }), { ok: false, error: "server", message: "R2 지우기가 실패했습니다 — 대기열에 남았고 다시 합니다", swept: 0, proto: 5 });
  assert.equal(s.rows("SELECT COUNT(*) AS n FROM dels")[0].n, 150);
  // 실패 이유·남은 수는 상태에 남음(관리 상태 경고·알람 1시간 뒤 다시 — 감사 지적)
  const sw = JSON.parse(s.rows("SELECT v FROM state WHERE k = 'sweep'")[0].v);
  assert.deepEqual([sw.err.includes("r2 down"), sw.left], [true, 150]);
  let release, order = [];
  const gate = new Promise(r => { release = r; });
  s.bucket.hooks.delete = async () => { s.bucket.hooks.delete = null; order.push("묶음 시작"); await gate; order.push("묶음 끝"); };
  const sweep = s.admin({ cmd: "sweep" });
  await new Promise(r => setTimeout(r, 0));
  const m = s.admin({ cmd: "maint", on: true }).then(x => { order.push("점검 켜짐"); return x; });
  // 관리 열쇠 확인(비동기 해시)이 끝나 점검 표시가 설 때까지 — 한 번의 setTimeout(0)으로는 가끔 모자람
  for (let i = 0; i < 200 && !s.core.maint; i++) await new Promise(r => setTimeout(r, 1));
  assert.equal(s.core.maint, true);
  assert.deepEqual(order, ["묶음 시작"]);
  release();
  assert.equal((await sweep).swept, 100);
  await m;
  assert.deepEqual(order, ["묶음 시작", "묶음 끝", "점검 켜짐"]);
  assert.equal(s.rows("SELECT COUNT(*) AS n FROM dels")[0].n, 50);
  assert.equal(s.bucket.m.size, 50);
  await s.admin({ cmd: "maint", on: false });
  assert.equal((await s.admin({ cmd: "sweep" })).swept, 50);
  assert.equal(s.bucket.m.size, 0);
});

test("알람 — R2 지우기가 실패하거나 대기열이 남으면 retry(1시간 뒤 다시 — 감사 지적), 다 지우면 retry 없음", async () => {
  const s = await boot(["김사감"]);
  await s.admin({ cmd: "cleanup" });
  const ins = s.storage.db.prepare("INSERT INTO dels (key, at_ms) VALUES (?, ?)");
  for (let i = 0; i < 3; i++) { const k = "x/" + i; ins.run(k, s.clock.now); s.bucket.m.set(k, { bytes: new Uint8Array(1), sha: "", etag: "" }); }
  s.bucket.hooks.delete = async () => { throw new Error("r2 down"); };
  assert.deepEqual(await s.core.alarm(), { retry: true });
  assert.equal(s.bucket.m.size, 3);
  s.bucket.hooks.delete = null;
  assert.deepEqual(await s.core.alarm(), { retry: false });
  assert.equal(s.bucket.m.size, 0);
});

// 한 번에 한 조각씩 내주며 얼마나 읽혔는지 세는 본문
function counted(bytes, step = 65536) {
  const st = { read: 0, ended: false };
  let i = 0;
  st.stream = new ReadableStream({ pull(c) { if (i >= bytes.length) { st.ended = true; c.close(); return; } const b = bytes.slice(i, i + step); i += b.length; st.read = i; c.enqueue(b); } });
  return st;
}

test("본문 끝까지 받기 — 인증된 요청은 일찍 답해도(같은 요청 번호 재전송·없는 글) 남은 본문을 다 읽은 뒤 답함, 틀린 코드·중지된 사감은 머리만 읽고 닫음", async () => {
  const s = await boot(["김사감", "이사감", ["박사감", "사감", "중지"]]);
  const p = await post(s, 0);
  const list = [jpeg(300000, 1), jpeg(500000, 2)];
  const first = await photoAct(s, 1, p.id, list);
  assert.equal(first.r.ok, true);
  const send = async (code, who, id, req) => {
    const ph = photoBody(list);
    const head = { proto: 5, op: "act", code, who, data: { id, req, memo: "사진 조치", photos: ph.photos } };
    const st = counted(cat(enc.encode(JSON.stringify(head)), enc.encode("\n"), ph.rest));
    const r = await s.send(head, ph.rest, { stream: st.stream });
    return { r, st };
  };
  // 같은 요청 번호 재전송 — 사진을 다시 읽을 일은 없지만 본문은 끝까지 받고 같은 결과
  const again = await send(s.staff[1].code, "S02", p.id, first.req);
  assert.equal(again.r.ok, true);
  assert.equal(again.st.ended, true);
  // 없는 글 — 거절이어도 인증된 사람이면 끝까지
  const none = await send(s.staff[1].code, "S02", hid(), rq());
  assert.equal(none.r.ok, false);
  assert.equal(none.st.ended, true);
  // 틀린 코드·중지된 사감 — 머리 조각(과 미리 받은 한 조각)만
  for (const [code, who] of [[codeFor(40), "S02"], [s.staff[2].code, "S03"]]) {
    const x = await send(code, who, p.id, rq());
    assert.equal(x.r.error, "auth");
    assert.equal(x.st.ended, false);
    assert.ok(x.st.read <= 2 * 65536, "읽은 양 " + x.st.read);
  }
});

test("사진 조치 본문 — 머리에 적은 길이와 맞아도 실제 바이트가 남거나(끝에 1바이트) 모자라면(뒤가 잘림) bad, 조치 없음 — 남으면 올린 장은 예약(하루 뒤 정리), 모자라면 R2에 남지 않고 공간도 바로 돌려줌", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s, 0);
  const pic = jpeg(3000, 1), ph = photoBody([pic]);
  const out = [];
  for (const rest of [cat(ph.rest, Uint8Array.of(9)), ph.rest.subarray(0, 2000)]) {
    const head = { proto: 5, op: "act", code: s.staff[1].code, who: "S02", data: { id: p.id, req: rq(), memo: "x", photos: ph.photos } };
    const want = enc.encode(JSON.stringify(head)).length + 1 + pic.length;
    assert.deepEqual(await s.send(head, rest, { len: want }), bad("사진 내용이 맞지 않습니다 — 다시 골라 주세요"));
    out.push([s.bucket.m.size, s.core.space(), holds(s)]);
  }
  // 흘려 올리므로 R2 올리기는 시작함(감사 지적 — 메모리에 모으지 않음). 잘린 장은 R2가 저장하지 않음
  assert.deepEqual(out, [[1, 3000, []], [1, 3000, []]]);
  assert.equal(s.rows("SELECT dones FROM posts WHERE id = ?", p.id)[0].dones, "[]");
  s.clock.now += 2 * DAY;
  await s.admin({ cmd: "cleanup" });
  await s.admin({ cmd: "sweep" });
  assert.deepEqual([s.bucket.m.size, s.core.space()], [0, 0]);
});

test("장부를 직접 고친 사진 — 채택이 풀렸거나(st) 요청 번호가 조치 줄과 다르면 받을 수 없음", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s, 0);
  const { r } = await photoAct(s, 1, p.id, [jpeg(3000, 1), jpeg(4000, 2)]);
  const [f0, f1] = r.item.dones[0].ph;
  assert.equal((await s.call(0, "photo_get", { id: p.id, fid: f0 })).bytes.length, 3000);
  s.storage.db.prepare("UPDATE photos SET st = 'hold' WHERE id = ?").run(f0);
  assert.deepEqual(await s.call(0, "photo_get", { id: p.id, fid: f0 }), bad("사진이 없습니다"));
  s.storage.db.prepare("UPDATE photos SET req = ? WHERE id = ?").run(rq(), f1);
  assert.deepEqual(await s.call(0, "photo_get", { id: p.id, fid: f1 }), bad("사진이 없습니다"));
});

test("새벽 정리 — 같은 날 다시 돌리면 그날 지운 누적과 그날 처음 잰 분모로 10%를 봄(늦게 대상이 된 글로 하루 10%를 넘지 않음)", async () => {
  const s = await boot(["김사감", "이사감"]);
  const t0 = s.clock.now;
  for (let i = 0; i < 3; i++) await post(s, 0, { need: false });
  for (let i = 0; i < 25; i++) await post(s, 0, { need: true });
  s.clock.now = t0 + 6 * 3600000;
  for (let i = 0; i < 2; i++) await post(s, 0, { need: false });
  // 1년 + 1시간 뒤(13시) — 처음 3글만 대상, 3/30은 10%를 넘지 않아 지움
  s.clock.now = t0 + 365 * DAY + 3600000;
  let c = await s.admin({ cmd: "cleanup" });
  assert.deepEqual([c.clean.stopped, c.clean.posts, c.clean.base.posts], ["", 3, 30]);
  // 같은 날 19시 — 뒤의 2글도 대상, 이번만 보면 2/27이지만 그날 누적 5/30이라 멈춤
  s.clock.now = t0 + 365 * DAY + 7 * 3600000;
  c = await s.admin({ cmd: "cleanup" });
  assert.match(c.clean.stopped, /글 5\/30/);
  assert.equal(c.clean.posts, 3);
  assert.equal(s.rows("SELECT COUNT(*) AS n FROM posts")[0].n, 27);
});

test("같은 요청 번호의 사진 장수도 첫 요청으로 고정 — 한 장으로 시작해 끊긴 요청을 두 장으로 다시 보내면 거절", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  const a = jpeg(800, 1), b = jpeg(900, 2);
  s.bucket.hooks.put = async () => { throw new Error("network lost"); };
  const first = await photoAct(s, 1, p.id, [a]);
  assert.deepEqual(first.r, { ok: false, error: "server" });
  s.bucket.hooks.put = null;
  assert.deepEqual((await photoAct(s, 1, p.id, [a, b], { req: first.req })).r, bad("같은 요청 번호로 다른 사진을 보냈습니다 — 사진을 다시 골라 주세요"));
  assert.equal(s.rows("SELECT * FROM photos").length, 1);
  assert.equal((await photoAct(s, 1, p.id, [a], { req: first.req })).r.ok, true);
});

test("사진을 올리는 사이 그 장이 정리되고 점검·중지로 끝나도, 다시 올린 열쇠는 지우기 대기열로(R2에 고아가 남지 않음)", async () => {
  for (const stop of ["maint", "auth"]) {
    const s = await boot(["김사감", "이사감"]);
    const p = await post(s);
    let n = 0;
    s.bucket.hooks.put = async () => { if (++n === 1) throw new Error("network lost"); };
    const first = await photoAct(s, 1, p.id, [jpeg(800, 1)]);
    assert.deepEqual(first.r, { ok: false, error: "server" });
    const key = s.rows("SELECT key FROM photos")[0].key;
    // 다시 보낸 요청이 R2에 올리는 사이 — 그 장이 정리(gone·대기열에서 지워짐)되고 점검이 켜지거나 사감이 중지됨
    s.bucket.hooks.put = async () => {
      s.bucket.hooks.put = null;
      s.storage.db.prepare("UPDATE photos SET st = 'gone'").run();
      if (stop === "maint") s.core.maint = true; else s.storage.db.prepare("UPDATE staff SET st = '중지' WHERE id = 'S02'").run();
    };
    const r = await photoAct(s, 1, p.id, [jpeg(800, 1)], { req: first.req });
    assert.equal(r.r.error, stop, stop);
    assert.deepEqual(s.rows("SELECT key FROM dels").map(x => x.key), [key], stop);
  }
});

test("사진 받기 — 스트림이 끝난 뒤 자리 풀기가 실패해도 처리되지 않은 오류가 아니라 기록만 남김", async () => {
  const s = await boot(["김사감", "이사감"]);
  const p = await post(s);
  const { r } = await photoAct(s, 1, p.id, [jpeg(700, 3)]);
  const free = s.core.freeSlot;
  s.core.freeSlot = () => { throw new Error("저장소 멈춤"); };
  const g = await s.call(0, "photo_get", { id: p.id, fid: r.item.dones[0].ph[0] });
  assert.equal(g.bytes.length, 700);
  s.core.freeSlot = free;
  assert.match(s.logs.join("\n"), /받기 자리 풀기 실패: 저장소 멈춤/);
});
