// 업무 공유 서버 판 4 시험 — 받는 사람마다의 조치(내용·사진)·작성자의 끝내기·같은 요청 번호·사진 열람·공간·받은 양·사진 정리·판 3 → 4 전환
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { makeServer, boot, stamp, NOW, DAY } from "./gas-fake.mjs";

const sha = b => createHash("sha256").update(b).digest("hex");
// 가짜 JPEG — 머리 FF D8 FF + 채움
const jpg = (n, fill = 7) => { const b = Buffer.alloc(n, fill); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b; };
// 인계 시트 한 줄(16칸) — 판 3 글(검증 값은 서버 함수로)
function HO3(s, o = {}) {
  const id = o.id ?? "post0001", sid = o.sid ?? "S01", scope = o.scope ?? "직접", to = o.to ?? "S02", ur = o.urgent ?? "", nd = o.need ?? "예";
  return [id, o.at ?? stamp(NOW), "2026-11-25", "09:00", "", sid, o.name ?? "김사감", o.body ?? "내용", o.st ?? "정상", "", "3", scope, to, ur, nd,
    s.ctx.postCell_(id, sid, scope, to, ur, nd)];
}
const SIX = ["김사감", "이사감", "박사감", ["최교사", "교사"], ["정교사", "교사"], ["한팀원", ""]];
const RQ = x => ("R" + x).replace(/[^A-Za-z0-9]/g, "").padEnd(20, "0").slice(0, 20);
const req = (s, who, op, data, rest) => s.call({ op, code: s.staff[who].code, data }, rest);
// 글 올리기 — 기본은 김사감(S01)이 이사감·박사감에게 조치 필요 글
function post(s, who, o = {}) {
  const d = { id: "need0001", date: stamp(s.clock.now).slice(0, 10), time: "09:30", place: "태하관", body: "조치 부탁", scope: "직접", urgent: false, need: true, to: ["S02", "S03"], ...o };
  return req(s, who, "post", d);
}
// 조치 — pics(Buffer 배열)가 있으면 머리에 장마다 크기·지문, 본문에 base64를 "."로 이어 붙임
function act(s, who, id, memo, o = {}) {
  const pics = o.pics ?? [];
  const data = { id, req: o.rq ?? RQ("a" + who + id), memo };
  if (o.photos !== undefined) data.photos = o.photos;
  else if (pics.length) data.photos = pics.map(b => ({ size: b.length, sha: sha(b) }));
  const rest = "rest" in o ? o.rest : pics.length ? pics.map(b => b.toString("base64")).join(".") : undefined;
  return req(s, who, "act", data, rest);
}
const close = (s, who, id, memo, rq) => req(s, who, "close", { id, req: rq ?? RQ("c" + who + id), memo });
const list = (s, who) => req(s, who, "list");
const item = (s, who, id) => list(s, who).items.find(x => x.id === id);
const pget = (s, who, id, fid) => req(s, who, "photo_get", { id, fid });
const PF = s => s.props.get("photoFolder");
const inFolder = s => [...s.drive.files.values()].filter(f => f.parents.includes(PF(s)));
const ackRows = s => s.sheet("확인").rowsOf(8);
const creates = s => s.drive.calls.filter(c => c[0] === "create").length;
const B = (msg, error = "bad") => ({ ok: false, error, message: msg });
// 쓰기 응답의 내 정보(me)는 빼고 비교
const noMe = r => { const { me, ...x } = r; return x; };

// ── 조치 ────────────────────────────────────────────────────

test("act: 받는 사람이 내용을 적으면 확인 줄과 조치 줄이 한 번에 — 응답·목록의 dones, 이미 확인했으면 조치 줄만", () => {
  const s = boot(SIX);
  assert.equal(post(s, 0).ok, true);
  const r = act(s, 1, "need0001", "  배관 고쳤습니다  ");
  assert.equal(r.ok, true);
  assert.deepEqual(r.item.dones, [{ sid: "S02", name: "이사감", at: stamp(NOW), memo: "배관 고쳤습니다", ph: [] }]);
  assert.deepEqual(r.item.acks, [{ sid: "S02", name: "이사감", at: stamp(NOW) }]);
  assert.equal(r.item.close, null);
  const rows = ackRows(s);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], ["need0001", "S02", "이사감", "확인", stamp(NOW), "", "", ""]);
  assert.deepEqual(rows[1].slice(0, 7), ["need0001", "S02", "이사감", "조치 완료", stamp(NOW), "배관 고쳤습니다", ""]);
  assert.match(rows[1][7], new RegExp("^" + RQ("a1need0001") + "\\.[0-9a-f]{16}$"), "요청 칸 = 요청 번호 + 입력 지문");
  // 작성자 목록에도 같은 모양
  assert.deepEqual(item(s, 0, "need0001").dones, r.item.dones);
  // 박사감은 먼저 확인한 뒤 조치 — 확인 줄을 더 쓰지 않음
  s.clock.now = NOW + 60000;
  assert.equal(req(s, 2, "ack", { id: "need0001", kind: "ack" }).ok, true);
  s.clock.now = NOW + 120000;
  const r2 = act(s, 2, "need0001", "확인 완료");
  assert.deepEqual(r2.item.dones.map(d => [d.sid, d.memo]), [["S02", "배관 고쳤습니다"], ["S03", "확인 완료"]]);
  assert.deepEqual(r2.item.acks.map(a => [a.sid, a.at]), [["S02", stamp(NOW)], ["S03", stamp(NOW + 60000)]]);
  assert.deepEqual(ackRows(s).map(x => x[3]), ["확인", "조치 완료", "확인", "조치 완료"]);
  // 받는 사람 모두 조치 — 끝난 글이라 작성자의 끝내기는 closed(기록과 항목을 함께)
  const c = close(s, 0, "need0001", "마무리");
  assert.equal(c.error, "closed");
  assert.equal(c.message, "받는 사람이 모두 조치해 이미 끝난 글입니다");
  assert.equal(c.item.dones.length, 2);
  assert.equal(ackRows(s).length, 4);
});

test("act·close 입력 검사 — 형식이 틀리면 아무것도 쓰지 않음, 내용은 앞뒤 빈칸을 뺀 1~200자", () => {
  const s = boot(SIX);
  post(s, 0);
  const before = s.sheet("확인").writes;
  const actBad = [
    [null, "조치 형식이 맞지 않습니다"],
    [{ id: "x", req: RQ("a"), memo: "끝" }, "글 번호 형식이 맞지 않습니다"],
    [{ id: "need0001", req: "짧음", memo: "끝" }, "요청 번호 형식이 맞지 않습니다"],
    [{ id: "need0001", req: "A".repeat(19) + "-", memo: "끝" }, "요청 번호 형식이 맞지 않습니다"],
    [{ id: "need0001", req: RQ("a") }, "조치 내용을 1~200자로 적어 주세요"],
    [{ id: "need0001", req: RQ("a"), memo: "   " }, "조치 내용을 1~200자로 적어 주세요"],
    [{ id: "need0001", req: RQ("a"), memo: 5 }, "조치 내용을 1~200자로 적어 주세요"],
    [{ id: "need0001", req: RQ("a"), memo: "가".repeat(201) }, "조치 내용을 1~200자로 적어 주세요"]
  ];
  for (const [d, m] of actBad) assert.deepEqual(req(s, 1, "act", d), B(m), JSON.stringify(d));
  const closeBad = [
    [null, "끝내기 형식이 맞지 않습니다"],
    [{ id: "need0001", req: RQ("c"), memo: "" }, "끝내는 내용을 1~200자로 적어 주세요"],
    [{ id: "need0001", req: RQ("c"), memo: "가".repeat(201) }, "끝내는 내용을 1~200자로 적어 주세요"],
    [{ id: "need0001", req: RQ("c"), memo: "끝", photos: [] }, "끝내기에는 사진을 붙이지 않습니다"]
  ];
  for (const [d, m] of closeBad) assert.deepEqual(req(s, 0, "close", d), B(m), JSON.stringify(d));
  // 끝내기는 본문(줄바꿈 뒤)을 받지 않음
  assert.deepEqual(req(s, 0, "close", { id: "need0001", req: RQ("c"), memo: "끝" }, "AAAA"), B("요청 형식이 맞지 않습니다"));
  assert.equal(s.sheet("확인").writes, before);
  // 200자는 됨
  assert.equal(act(s, 1, "need0001", "가".repeat(200)).item.dones[0].memo.length, 200);
});

test("act·close 권한 — 작성자는 끝내기만, 받는 사람만 조치, 숨은 글은 없는 글, 조치 필요가 아닌 글·옛 글은 거절, 취소된 글은 쓰지 않고 gone", () => {
  const s = boot(SIX);
  post(s, 0);
  post(s, 0, { id: "info0001", need: false });
  post(s, 0, { id: "allNeed1", scope: "전체", to: ["S02", "S03", "S04", "S05", "S06"] });
  const before = s.sheet("확인").writes;
  assert.deepEqual(act(s, 0, "need0001", "끝"), B("작성자는 [끝내기]를 씁니다"));
  assert.deepEqual(close(s, 1, "need0001", "끝"), B("작성자만 끝낼 수 있습니다", "forbidden"));
  assert.deepEqual(act(s, 3, "need0001", "끝"), B("없는 글입니다"), "받는 사람이 아니면 글이 보이지 않음");
  assert.deepEqual(close(s, 3, "need0001", "끝"), B("없는 글입니다"));
  assert.deepEqual(act(s, 1, "info0001", "끝"), B("조치 필요 글이 아닙니다"));
  assert.deepEqual(close(s, 0, "info0001", "끝"), B("조치 필요 글이 아닙니다"));
  assert.deepEqual(act(s, 1, "nope0001", "끝"), B("없는 글입니다"));
  // "전체" 글을 뒤에 들어온 팀원 — 글은 보이지만 받는 사람이 아님
  s.sheet("사감").put(8, ["", "늦은사감", "", "", "", "사감"]);
  s.ctx.issueCodes();
  s.staff = s.sheet("사감").rowsOf(6).map(r => ({ id: r[0], name: r[1], code: r[2], st: r[3], made: r[4], team: r[5] }));
  assert.ok(item(s, 6, "allNeed1"), "늦은 팀원도 전체 글은 봄");
  assert.deepEqual(act(s, 6, "allNeed1", "끝"), B("받는 사람만 조치를 적습니다"));
  assert.equal(s.sheet("확인").writes, before);
  // 취소된 글 — 받는 사람의 조치·작성자의 끝내기 모두 ok·gone, 쓰지 않음
  assert.equal(req(s, 0, "withdraw", { id: "need0001" }).ok, true);
  const w = s.sheet("확인").writes;
  assert.deepEqual(noMe(act(s, 1, "need0001", "끝")), { ok: true, gone: true });
  assert.deepEqual(noMe(close(s, 0, "need0001", "끝")), { ok: true, gone: true });
  assert.equal(s.sheet("확인").writes, w);
  // 중지된 팀원 — 인증 실패
  const x = s.staff[2];
  s.sheet("사감").put(4, [x.id, x.name, x.code, "중지", x.made, x.team]);
  assert.deepEqual(act(s, 2, "allNeed1", "끝"), { ok: false, error: "auth" });
  // 점검 중 — 쓰지 않음
  s.ctx.maintenanceOn();
  assert.equal(act(s, 1, "allNeed1", "끝").error, "maint");
  assert.equal(close(s, 0, "allNeed1", "끝").error, "maint");
  s.ctx.maintenanceOff();
  assert.equal(s.sheet("확인").writes, w);
});

test("close: 작성자의 끝내기 — 끝냄 한 줄, 뒤의 조치는 closed(항목 함께), 끝난 글은 미조치가 아님", () => {
  const s = boot(SIX);
  post(s, 0);
  act(s, 1, "need0001", "절반 했습니다");
  s.clock.now = NOW + 1000;
  const c = close(s, 0, "need0001", "나머지는 시설팀이");
  assert.equal(c.ok, true);
  assert.deepEqual(c.item.close, { sid: "S01", name: "김사감", at: stamp(NOW + 1000), memo: "나머지는 시설팀이" });
  const last = ackRows(s).at(-1);
  assert.deepEqual(last.slice(0, 7), ["need0001", "S01", "김사감", "끝냄", stamp(NOW + 1000), "나머지는 시설팀이", ""]);
  assert.match(last[7], /^[A-Za-z0-9]{20}\.[0-9a-f]{16}$/);
  // 끝난 뒤 박사감의 조치 — closed, 쓰지 않음
  const w = s.sheet("확인").writes;
  const a = act(s, 2, "need0001", "늦은 조치");
  assert.equal(a.error, "closed");
  assert.equal(a.message, "작성자가 끝낸 글입니다");
  assert.deepEqual(a.item.close, c.item.close);
  assert.equal(s.sheet("확인").writes, w);
  // 작성자의 다른 끝내기 — conflict(끝남보다 먼저 — 같은 사람 기록), 같은 요청이면 같은 결과
  assert.deepEqual(noMe(close(s, 0, "need0001", "나머지는 시설팀이")), noMe(c));
  const c2 = close(s, 0, "need0001", "다른 내용");
  assert.equal(c2.error, "conflict");
  assert.equal(c2.message, "이미 끝낸 글입니다");
  // 이사감의 같은 조치 다시 보내기는 끝난 뒤에도 같은 결과(재전송), 다른 내용은 conflict
  assert.equal(act(s, 1, "need0001", "절반 했습니다").ok, true);
  assert.equal(act(s, 1, "need0001", "고쳐 적기").error, "conflict");
  assert.equal(s.sheet("확인").writes, w);
});

test("같은 요청 번호 — 같은 입력이면 같은 결과(한 줄), 다른 입력·다른 요청 번호는 conflict(항목 함께), 한 번 적으면 그대로", () => {
  const s = boot(SIX);
  post(s, 0);
  const r1 = act(s, 1, "need0001", "끝", { rq: RQ("one") });
  const r2 = act(s, 1, "need0001", "끝", { rq: RQ("one") });
  assert.deepEqual(r2, r1);
  assert.equal(ackRows(s).filter(r => r[3] === "조치 완료").length, 1);
  for (const [memo, rq] of [["다른 내용", RQ("one")], ["끝", RQ("two")]]) {
    const c = act(s, 1, "need0001", memo, { rq });
    assert.equal(c.error, "conflict", memo + rq);
    assert.equal(c.message, "이미 조치가 기록돼 있습니다");
    assert.deepEqual(c.item.dones, r1.item.dones);
  }
  // 같은 요청 번호로 사진을 더해도 conflict(입력 지문에 사진 지문이 들어감)
  assert.equal(act(s, 1, "need0001", "끝", { rq: RQ("one"), pics: [jpg(30)] }).error, "conflict");
  assert.equal(inFolder(s).length, 0, "기록이 있으면 사진을 만들지 않음");
  assert.equal(ackRows(s).filter(r => r[3] === "조치 완료").length, 1);
});

test("저장 뒤 flush 실패 — 다시 보내면 같은 한 건(조치·끝내기)", () => {
  const s = boot(SIX);
  post(s, 0);
  s.failFlush = 1;
  assert.equal(act(s, 1, "need0001", "끝").error, "server");
  assert.equal(act(s, 1, "need0001", "끝").ok, true);
  s.failFlush = 1;
  assert.equal(close(s, 0, "need0001", "마무리").error, "server");
  assert.equal(close(s, 0, "need0001", "마무리").ok, true);
  assert.deepEqual(ackRows(s).map(r => r[3]), ["확인", "조치 완료", "끝냄"]);
});

// ── 조치 사진 ────────────────────────────────────────────────

test("사진 조치: 장마다 신원을 붙여 사진 폴더에, 조치 줄 사진 칸에 번호 — 작성자·받는 사람은 받아 봄", () => {
  const s = boot(SIX);
  post(s, 0);
  const a = jpg(40, 1), b = jpg(41, 2);
  const r = act(s, 1, "need0001", "사진 두 장", { pics: [a, b] });
  assert.equal(r.ok, true);
  const ph = r.item.dones[0].ph;
  assert.equal(ph.length, 2);
  assert.equal(ackRows(s).at(-1)[6], ph.join(","));
  const fs = inFolder(s);
  assert.deepEqual(fs.map(f => f.id).sort(), [...ph].sort());
  fs.forEach(f => {
    const n = ph.indexOf(f.id);
    assert.deepEqual(f.appProperties, { k: "act", hid: "need0001", by: "S02", req: RQ("a1need0001"), n: String(n), sha: sha([a, b][n]) });
    assert.equal(f.mimeType, "image/jpeg");
    assert.equal(f.name, "need0001-S02-" + (n + 1) + ".jpg");
  });
  // 받기 — 작성자·조치한 사람·다른 받는 사람
  for (const who of [0, 1, 2]) {
    const g = pget(s, who, "need0001", ph[1]);
    assert.deepEqual([g.ok, g.size, Buffer.from(g.b64, "base64").equals(b)], [true, 41, true], "받기 " + who);
  }
  // 받는 사람이 아니면 글도 없음 — 같은 "사진이 없습니다"
  assert.deepEqual(pget(s, 3, "need0001", ph[0]), B("사진이 없습니다"));
  // 조치 칸에 없는 번호·형식 틀림
  assert.deepEqual(pget(s, 0, "need0001", s.props.get("fileFolder")), B("사진이 없습니다"));
  assert.deepEqual(pget(s, 0, "need0001", "x"), B("사진 번호 형식이 맞지 않습니다"));
  // 받은 양은 시작할 때 정한 시간 칸에(41바이트 세 번)
  assert.equal(s.cache.get("fbytes:S03:" + Math.floor(NOW / 3600000)).v, "41");
  assert.equal(s.cache.get("fbytes:S01:" + Math.floor(NOW / 3600000)).v, "41");
});

test("사진 열람: \"전체\" 글을 뒤에 들어온 팀원은 목록에 사진 번호가 없고 받을 수도 없음, 시트에서 남의 조치 줄에 옮긴 번호·지운·옮긴·바뀐 파일은 없음", () => {
  const s = boot(SIX);
  post(s, 0, { id: "allNeed1", scope: "전체", to: ["S02", "S03", "S04", "S05", "S06"] });
  const r = act(s, 1, "allNeed1", "사진", { pics: [jpg(20)] });
  const fid = r.item.dones[0].ph[0];
  s.sheet("사감").put(8, ["", "늦은사감", "", "", "", "사감"]);
  s.ctx.issueCodes();
  s.staff = s.sheet("사감").rowsOf(6).map(r => ({ id: r[0], name: r[1], code: r[2], st: r[3], made: r[4], team: r[5] }));
  assert.deepEqual(item(s, 6, "allNeed1").dones, [{ sid: "S02", name: "이사감", at: stamp(NOW), memo: "사진", ph: [] }]);
  assert.deepEqual(pget(s, 6, "allNeed1", fid), B("사진이 없습니다"));
  assert.equal(pget(s, 2, "allNeed1", fid).ok, true);
  // 시트에서 사진 번호를 박사감의 조치 줄로 옮김 — 만든 사람(이사감)의 채택된 조치에 없으므로 없음
  const ak = s.sheet("확인"), rows = ackRows(s), i = rows.findIndex(x => x[3] === "조치 완료");
  ak.put(i + 2, [...rows[i].slice(0, 6), "", rows[i][7]]);
  ak.put(rows.length + 2, ["allNeed1", "S03", "박사감", "조치 완료", stamp(NOW + 1000), "남의 사진", fid, ""]);
  assert.deepEqual(item(s, 0, "allNeed1").dones.map(d => [d.sid, d.ph]), [["S02", []], ["S03", [fid]]]);
  assert.deepEqual(pget(s, 0, "allNeed1", fid), B("사진이 없습니다"));
  // 되돌리면 다시 보임
  ak.put(i + 2, rows[i]);
  assert.equal(pget(s, 0, "allNeed1", fid).ok, true);
  // 파일 쪽 — 다른 글 표시·폴더 밖·휴지통이면 없음
  const f = s.drive.files.get(fid);
  f.appProperties.hid = "other001";
  assert.deepEqual(pget(s, 0, "allNeed1", fid), B("사진이 없습니다"));
  f.appProperties.hid = "allNeed1";
  f.parents = [s.props.get("fileFolder")];
  assert.deepEqual(pget(s, 0, "allNeed1", fid), B("사진이 없습니다"));
  // 공용 폴더로 옮겨져도 공용 파일 목록·받기에 나오지 않음(제미나이 지적 — 공용 표시가 없는 조치 사진)
  for (const who of [0, 1, 2]) {
    const l = s.call({ op: "files", code: s.staff[who].code, data: {} });
    assert.equal(l.ok, true);
    assert.ok(!l.items.some(x => x.id === fid), "목록에 없음 " + who);
    assert.equal(s.call({ op: "file_get", code: s.staff[who].code, data: { id: fid } }).error, "bad", "받기 없음 " + who);
  }
  f.parents = [PF(s)];
  s.drive.trash(fid);
  assert.deepEqual(pget(s, 0, "allNeed1", fid), B("사진이 없습니다"));
  s.drive.trash(fid, false);
  // 취소된 글의 사진은 없음
  req(s, 0, "withdraw", { id: "allNeed1" });
  assert.deepEqual(pget(s, 0, "allNeed1", fid), B("사진이 없습니다"));
});

test("사진 받기: 드라이브를 읽는 사이 조치 줄이 바뀌면 싣지 않음, 시간 칸은 시작 때 것", () => {
  const s = boot(SIX);
  post(s, 0);
  const fid = act(s, 1, "need0001", "사진", { pics: [jpg(50)] }).item.dones[0].ph[0];
  // 읽는 사이 시계가 다음 시간으로 — 받은 양은 시작한 시간 칸에
  s.drive.onFetch = () => { s.clock.now = NOW + 3600000; };
  assert.equal(pget(s, 0, "need0001", fid).ok, true);
  assert.equal(s.cache.get("fbytes:S01:" + Math.floor(NOW / 3600000)).v, "50");
  assert.equal(s.cache.get("fbytes:S01:" + Math.floor((NOW + 3600000) / 3600000)), undefined);
  s.clock.now = NOW;
  // 읽는 사이 운영자가 조치 줄 사진 칸을 비움 — 확인 다시 해서 싣지 않음, 받은 양도 그대로
  const ak = s.sheet("확인"), rows = ackRows(s), i = rows.findIndex(x => x[3] === "조치 완료");
  s.drive.onFetch = () => { ak.put(i + 2, [...rows[i].slice(0, 6), "", rows[i][7]]); };
  assert.deepEqual(pget(s, 0, "need0001", fid), B("사진이 없습니다"));
  assert.equal(s.cache.get("fbytes:S01:" + Math.floor(NOW / 3600000)).v, "50");
});

test("사진 받기: 한 시간 300MB — 다 썼으면 시작하지 않고, 넘을 것 같으면 싣지 않음", () => {
  const s = boot(SIX);
  post(s, 0);
  const fid = act(s, 1, "need0001", "사진", { pics: [jpg(100)] }).item.dones[0].ph[0];
  const hk = "fbytes:S01:" + Math.floor(NOW / 3600000), H = 314572800;
  s.cache.set(hk, { v: String(H), until: NOW + 7200000 });
  assert.deepEqual(pget(s, 0, "need0001", fid), B("한 시간에 받을 수 있는 양(300MB)을 다 썼습니다 — 다음 정시 뒤에 받으세요", "busy"));
  s.cache.set(hk, { v: String(H - 10), until: NOW + 7200000 });
  assert.deepEqual(pget(s, 0, "need0001", fid), B("한 시간에 받을 수 있는 양(300MB)을 넘습니다 — 다음 정시 뒤에 받으세요", "busy"));
  assert.equal(s.cache.get(hk).v, String(H - 10));
  assert.equal(s.cache.has("fsid:S01"), false, "자리는 풂");
});

test("사진 검사 — JPEG·장수·크기·지문·본문 모양이 틀리면 파일을 만들지 않고 거절", () => {
  const s = boot(SIX);
  post(s, 0);
  const ok = jpg(30), png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const cases = [
    [{ pics: [png] }, "사진(JPEG)만 붙일 수 있습니다"],
    [{ pics: [ok, ok, ok, ok] }, "사진은 3장까지입니다"],
    [{ photos: [{ size: 1572865, sha: sha(ok) }], rest: ok.toString("base64") }, "사진은 한 장 1.5MB까지입니다"],
    [{ photos: [{ size: 2, sha: sha(ok) }], rest: ok.toString("base64") }, "사진은 한 장 1.5MB까지입니다"],
    [{ photos: [{ size: 30.5, sha: sha(ok) }], rest: ok.toString("base64") }, "사진은 한 장 1.5MB까지입니다"],
    [{ photos: [{ size: 30, sha: "ABC" }], rest: ok.toString("base64") }, "사진 지문 형식이 맞지 않습니다"],
    [{ photos: [{ size: 30, sha: sha(jpg(30, 9)) }], rest: ok.toString("base64") }, "사진 내용이 맞지 않습니다 — 다시 골라 주세요"],
    [{ photos: [{ size: 31, sha: sha(ok) }], rest: ok.toString("base64") }, "사진 내용이 맞지 않습니다 — 다시 골라 주세요"],
    [{ photos: [{ size: 30, sha: sha(ok) }], rest: ok.toString("base64").replace(/./, "*") }, "사진 내용이 맞지 않습니다 — 다시 골라 주세요"],
    [{ photos: [{ size: 30, sha: sha(ok) }], rest: ok.toString("base64") + "." + ok.toString("base64") }, "사진 형식이 맞지 않습니다"],
    [{ photos: [{ size: 30, sha: sha(ok) }], rest: undefined }, "사진 형식이 맞지 않습니다"],
    [{ photos: "x", rest: ok.toString("base64") }, "사진은 3장까지입니다"],
    [{ photos: [], rest: ok.toString("base64") }, "사진 형식이 맞지 않습니다"],
    [{ photos: [null], rest: ok.toString("base64") }, "사진은 한 장 1.5MB까지입니다"]
  ];
  for (const [o, m] of cases) assert.deepEqual(act(s, 1, "need0001", "끝", o), B(m), m + " " + JSON.stringify(o.photos ?? "pics"));
  assert.equal(creates(s), 2, "폴더 둘만(공용·사진)");
  assert.equal(ackRows(s).length, 0);
});

test("사진 재전송 — 확정 전에 끊기면 같은 요청 번호로 만든 장을 다시 씀(새로 만들지 않음), 다른 사진·지운 사진은 거절", () => {
  const s = boot(SIX);
  post(s, 0);
  const a = jpg(30, 1), b = jpg(30, 2);
  // 두 번째 잠금(확정)을 못 잡음 — 사진은 만들어졌지만 줄은 없음
  let base = s.lock.tries;
  s.lock.hook = n => n !== base + 2;
  assert.equal(act(s, 1, "need0001", "끝", { pics: [a, b] }).error, "busy");
  s.lock.hook = null;
  assert.equal(inFolder(s).length, 2);
  assert.equal(ackRows(s).length, 0);
  assert.equal(s.cache.has("act:need0001:S02"), false, "예약은 풂");
  assert.equal(s.cache.has("fsid:S02"), false);
  // 같은 요청·같은 사진 — 만든 장을 다시 씀
  const n0 = creates(s);
  const r = act(s, 1, "need0001", "끝", { pics: [a, b] });
  assert.equal(r.ok, true);
  assert.equal(creates(s), n0);
  assert.deepEqual([...r.item.dones[0].ph].sort(), inFolder(s).map(f => f.id).sort());
  // 다른 글에서 — 같은 요청 번호로 다른 사진
  post(s, 0, { id: "need0002" });
  base = s.lock.tries;
  s.lock.hook = n => n !== base + 2;
  assert.equal(act(s, 1, "need0002", "끝", { pics: [a], rq: RQ("x2") }).error, "busy");
  s.lock.hook = null;
  assert.deepEqual(act(s, 1, "need0002", "끝", { pics: [b], rq: RQ("x2") }), B("같은 요청 번호로 다른 사진을 보냈습니다 — 사진을 다시 골라 주세요"));
  // 운영자가 앞서 만든 장을 지움 — 되살리지 않고 거절
  const made = inFolder(s).find(f => f.appProperties.req === RQ("x2"));
  s.drive.trash(made.id);
  assert.deepEqual(act(s, 1, "need0002", "끝", { pics: [a], rq: RQ("x2") }), B("앞서 올린 사진을 운영자가 지웠거나 옮겼거나 바꿨습니다 — 사진을 다시 골라 주세요"));
  // 새 요청 번호로는 됨
  assert.equal(act(s, 1, "need0002", "끝", { pics: [a], rq: RQ("x3") }).ok, true);
});

test("사진 확정 직전 확인 — 만든 사진이 지워졌으면 줄을 쓰지 않음", () => {
  const s = boot(SIX);
  post(s, 0);
  const base = s.lock.tries;
  s.lock.hook = n => { if (n === base + 2) inFolder(s).forEach(f => s.drive.trash(f.id)); return true; };
  assert.deepEqual(act(s, 1, "need0001", "끝", { pics: [jpg(30)] }), B("올린 사진을 확인하지 못했습니다 — 사진을 다시 골라 주세요"));
  s.lock.hook = null;
  assert.equal(ackRows(s).length, 0);
});

test("사진 조치 중 같은 사람의 다른 보내기는 busy, 다른 사람은 그대로 — 끝나면 예약·자리를 풂", () => {
  const s = boot(SIX);
  post(s, 0);
  const inner = [];
  s.drive.afterCreate = () => {
    inner.push(act(s, 1, "need0001", "다른 기기", { rq: RQ("other") }));
    inner.push(act(s, 1, "need0001", "같은 요청", { rq: RQ("a1need0001"), pics: [jpg(30)] }));
    inner.push(pget(s, 1, "need0001", "drv00000001XyZ"));
    inner.push(act(s, 2, "need0001", "박사감 조치"));
  };
  const r = act(s, 1, "need0001", "끝", { pics: [jpg(30)] });
  assert.equal(r.ok, true);
  assert.deepEqual(inner[0], B("앞선 보내기가 아직 끝나지 않았습니다 — 잠시 뒤 다시 누르세요", "busy"));
  assert.deepEqual(inner[1], B("앞선 보내기가 아직 끝나지 않았습니다 — 잠시 뒤 다시 누르세요", "busy"));
  assert.deepEqual(inner[2], B("다른 파일을 올리거나 받는 중입니다 — 끝난 뒤 다시 누르세요", "busy"));
  assert.equal(inner[3].ok, true);
  assert.deepEqual(r.item.dones.map(d => d.sid), ["S03", "S02"], "같은 시각이면 시트에서 앞 줄 먼저");
  assert.deepEqual([...s.cache.keys()].filter(k => /^(act:|fsid:|fslot:)/.test(k)), []);
  // 풀리지 못하고 남은 예약도 시각(6분)이 지나면 막지 않음
  post(s, 0, { id: "need0002" });
  s.cache.set("act:need0002:S02", { v: "mark|" + (NOW - 1), until: NOW + 1000 });
  assert.equal(act(s, 1, "need0002", "끝", { pics: [jpg(30)] }).ok, true);
});

test("사진 공간 — 계정 남은 공간 1GB·이 앱 2GB(진행 중인 다른 예약 포함)를 넘으면 만들지 않음, 자리가 모두 차면 busy", () => {
  const s = boot(SIX);
  post(s, 0);
  const FULL = B("공간이 찼습니다 — 운영자에게 알려 주세요");
  s.drive.quota.usage = String(14 * 2 ** 30);
  assert.deepEqual(act(s, 1, "need0001", "끝", { pics: [jpg(30)] }), FULL);
  s.drive.quota.usage = String(2 ** 30);
  // 다른 자리의 예약 2GB
  s.cache.set("fslot:3", { v: (NOW + 300000) + ":other:" + 2 ** 31, until: NOW + 300000 });
  assert.deepEqual(act(s, 1, "need0001", "끝", { pics: [jpg(30)] }), FULL);
  assert.equal(inFolder(s).length, 0);
  // 끝난(시각이 지난) 예약은 세지 않음
  s.cache.set("fslot:3", { v: (NOW - 1) + ":other:" + 2 ** 31, until: NOW + 300000 });
  for (let i = 0; i < 4; i++) s.cache.set("fslot:" + i, { v: (NOW + 300000) + ":busy" + i + ":0", until: NOW + 300000 });
  assert.deepEqual(act(s, 1, "need0001", "끝", { pics: [jpg(30)] }), B("지금 파일을 주고받는 사람이 많습니다 — 잠시 뒤 다시 누르세요", "busy"));
  // 사진 없는 조치는 자리를 쓰지 않음
  assert.equal(act(s, 1, "need0001", "사진 없이").ok, true);
  assert.equal(s.cache.has("act:need0001:S02"), false);
});

test("사진 폴더가 없으면(운영자가 휴지통으로) 사진 조치는 거절, 사진 없는 조치는 됨", () => {
  const s = boot(SIX);
  post(s, 0);
  s.drive.trash(PF(s));
  assert.deepEqual(act(s, 1, "need0001", "끝", { pics: [jpg(30)] }), B("사진 폴더가 준비되지 않았습니다 — 운영자에게 알려 주세요"));
  assert.equal(act(s, 1, "need0001", "끝").ok, true);
});

// ── 끝남·다시 열림 ──────────────────────────────────────────

test("끝남은 기록만으로 — 받는 사람 모두 조치하면 끝, 받는 사람을 더하면 다시 열려 작성자가 끝낼 수 있음, 1년 지난 끝난 글만 정리", () => {
  const s = boot(SIX);
  s.clock.now = NOW - 400 * DAY;
  post(s, 0, { id: "done0001", to: ["S02"] });
  post(s, 0, { id: "open0001", to: ["S02", "S03"] });
  act(s, 1, "done0001", "끝");
  act(s, 1, "open0001", "절반");
  s.clock.now = NOW;
  post(s, 0, { id: "re000001", to: ["S02"] });
  act(s, 1, "re000001", "끝");
  assert.equal(close(s, 0, "re000001", "마무리").error, "closed");
  const ad = req(s, 0, "addto", { id: "re000001", req: "addreq0001", ids: ["S03"] });
  assert.equal(ad.ok, true);
  assert.equal(close(s, 0, "re000001", "마무리").ok, true, "더한 사람이 아직 조치하지 않아 다시 열림");
  // 정리 — 40줄을 더 넣어 10% 안으로
  const sh = s.sheet("인계"), ak = s.sheet("확인");
  for (let i = 0; i < 40; i++) {
    const id = "fill" + String(i).padStart(4, "0");
    sh.put(sh.getLastRow() + 1, HO3(s, { id, need: "" }));
    ak.put(ak.getLastRow() + 1, [id, "S02", "이사감", "확인", stamp(NOW), "", "", ""]);
  }
  s.trigger("cleanupOld");
  const hs = sh.rowsOf(16).map(r => r[0]);
  assert.ok(!hs.includes("done0001"), "끝난 옛 글은 지움");
  assert.ok(hs.includes("open0001"), "미조치 옛 글은 남김");
  assert.ok(!ackRows(s).some(r => r[0] === "done0001"));
});

// ── 사진 정리 ───────────────────────────────────────────────

test("사진 정리: 인계 탭 어느 줄에도 글 번호가 없는 조치 사진만 휴지통으로 — 10%를 넘으면 시트 정리 뒤 멈춤, 확인 실행은 지움", () => {
  const s = boot(SIX);
  s.clock.now = NOW - 400 * DAY;
  post(s, 0, { id: "old00001", to: ["S02"] });
  const oldFid = act(s, 1, "old00001", "끝", { pics: [jpg(30)] }).item.dones[0].ph[0];
  s.clock.now = NOW;
  post(s, 0, { id: "keep0001", to: ["S02"] });
  const keepFid = act(s, 1, "keep0001", "끝", { pics: [jpg(31)] }).item.dones[0].ph[0];
  post(s, 0, { id: "wd000001", to: ["S02"] });
  const wdFid = act(s, 1, "wd000001", "끝", { pics: [jpg(32)] }).item.dones[0].ph[0];
  req(s, 0, "withdraw", { id: "wd000001" });
  const sh = s.sheet("인계"), ak = s.sheet("확인");
  for (let i = 0; i < 40; i++) {
    const id = "fill" + String(i).padStart(4, "0");
    sh.put(sh.getLastRow() + 1, HO3(s, { id, need: "" }));
    ak.put(ak.getLastRow() + 1, [id, "S02", "이사감", "확인", stamp(NOW), "", "", ""]);
  }
  // 살아 있는 글의 사진 9장 + 어느 글에도 없는 사진 1장 + 폴더 밖·공용 파일(건드리지 않음)
  const mk = (hid, parents = [PF(s)], k = "act") => s.drive.addFile({ parents, appProperties: { k, hid, by: "S02", req: RQ(hid), n: "0", sha: "0".repeat(64) }, bytes: [255, 216, 255, 1] });
  for (let i = 0; i < 9; i++) mk("fill" + String(i).padStart(4, "0"));
  const lost = mk("lost0001"), outside = mk("lost0002", [s.props.get("fileFolder")]), other = mk("lost0003", [PF(s)], "xx");
  // 지울 것 2장(옛 글·어느 글에도 없음)/13장(폴더 밖·종류가 다른 파일은 세지 않음) — 10%를 넘어 멈춤(시트 정리는 이미 끝남)
  assert.match(String((() => { try { s.trigger("cleanupOld"); } catch (e) { return e.message; } })()), /사진 폴더에서 지울 사진이 너무 많습니다\(2\/13장\)/);
  assert.ok(!sh.rowsOf(16).some(r => r[0] === "old00001"));
  assert.equal(s.drive.files.get(oldFid).trashed, false);
  s.ctx.cleanupOldConfirm();
  assert.equal(s.logs.at(-1), "사진 정리: 2장을 휴지통으로 옮겼습니다");
  for (const id of [oldFid, lost]) assert.equal(s.drive.files.get(id).trashed, true, id);
  for (const id of [keepFid, wdFid, outside, other]) assert.equal(s.drive.files.get(id).trashed, false, id + " 남김(취소된 글도 줄이 있으면 남김)");
  // 다시 실행 — 지울 것이 없으면 사진 정리 기록 없음
  const n = s.logs.length;
  s.trigger("cleanupOld");
  assert.ok(!s.logs.slice(n).some(l => l.startsWith("사진 정리")));
});

// ── 판 3 → 4 전환 ───────────────────────────────────────────

test("전환: 판 3 표시(board 3)면 모든 요청이 점검 중·정리도 멈춤, setupSheets가 확인 탭을 8칸으로 늘리고 사진 폴더를 만듦 — 옛 조치 완료는 받는 사람이면 조치, 작성자면 끝냄", () => {
  const s = makeServer();
  s.ctx.setupSheets();
  // 판 3 서버가 쓰던 상태 — 확인 탭 6칸, 사진 폴더 없음, board 3
  s.props.set("board", "3");
  s.props.delete("photoFolder");
  s.props.delete("photoFolderScript");
  [...s.drive.files.values()].filter(f => f.name === s.ctx.HO.PHOTO_FOLDER_NAME).forEach(f => s.drive.files.delete(f.id));
  const ak = s.sheet("확인");
  ak.put(1, ["인계 id", "사감 ID", "이름", "종류", "시각", "메모", "", ""]);
  ["김사감", "이사감", "박사감"].forEach((n, i) => s.sheet("사감").put(i + 2, ["", n, "", "", "", "사감"]));
  s.ctx.issueCodes();
  s.staff = s.sheet("사감").rowsOf(6).map(r => ({ id: r[0], name: r[1], code: r[2] }));
  s.sheet("인계").put(2, HO3(s, { id: "need0001", to: "S02,S03" }));
  s.sheet("인계").put(3, HO3(s, { id: "need0002", to: "S02" }));
  [["need0001", "S02", "이사감", "확인", stamp(NOW + 1000), ""],
    ["need0001", "S02", "이사감", "조치 완료", stamp(NOW + 2000), "고쳤음"],
    ["need0001", "S03", "박사감", "조치 완료", stamp(NOW + 3000), ""],
    ["need0002", "S01", "김사감", "조치 완료", stamp(NOW + 4000), "작성자가 처리"]].forEach((r, i) => ak.put(i + 2, r));
  const M = { ok: false, error: "maint", message: "점검 중입니다 — 잠시 뒤 다시 됩니다" };
  assert.deepEqual(list(s, 0), M);
  assert.deepEqual(act(s, 1, "need0001", "끝"), M);
  assert.deepEqual(close(s, 0, "need0002", "끝"), M);
  assert.deepEqual(pget(s, 0, "need0001", "drv00000001XyZ"), M);
  assert.throws(() => s.trigger("cleanupOld"), /판 4 시트 준비 전/);
  s.ctx.setupSheets();
  assert.equal(s.props.get("board"), "4");
  assert.deepEqual(ak.cells[0].slice(0, 8), [...s.ctx.HO.SHEETS["확인"]]);
  const pf = s.drive.files.get(PF(s));
  assert.deepEqual([pf.name, pf.mimeType, pf.trashed], [s.ctx.HO.PHOTO_FOLDER_NAME, "application/vnd.google-apps.folder", false]);
  assert.equal(s.props.get("photoFolderScript"), s.ids.script);
  const i1 = item(s, 0, "need0001"), i2 = item(s, 0, "need0002");
  assert.deepEqual(i1.dones, [
    { sid: "S02", name: "이사감", at: stamp(NOW + 2000), memo: "고쳤음", ph: [] },
    { sid: "S03", name: "박사감", at: stamp(NOW + 3000), memo: "", ph: [] }]);
  assert.deepEqual(i1.acks, [{ sid: "S02", name: "이사감", at: stamp(NOW + 1000) }, { sid: "S03", name: "박사감", at: stamp(NOW + 3000) }], "확인 줄이 없는 옛 조치는 조치 시각을 확인으로");
  assert.equal(i1.close, null);
  assert.deepEqual([i2.dones, i2.close], [[], { sid: "S01", name: "김사감", at: stamp(NOW + 4000), memo: "작성자가 처리" }]);
  // 옛 조치(요청 칸 빔)가 있는 받는 사람의 새 조치는 conflict, 옛 끝냄이 있는 글의 끝내기도 conflict
  assert.equal(act(s, 1, "need0001", "다시").error, "conflict");
  assert.equal(close(s, 0, "need0002", "다시").error, "conflict");
  assert.equal(act(s, 1, "need0002", "늦은 조치").error, "closed");
  // 두 번 해도 됨(폴더 그대로)
  const folder = PF(s);
  s.ctx.setupSheets();
  assert.equal(PF(s), folder);
});

test("setupSheets: 사진 폴더를 운영자가 휴지통으로 보냈거나 복사본 스크립트면 새 사진 폴더를 만듦", () => {
  const s = boot();
  const first = PF(s);
  s.drive.trash(first);
  s.ctx.setupSheets();
  assert.notEqual(PF(s), first);
  const second = PF(s);
  s.props.set("photoFolderScript", "copy-script-id-not-real");
  s.ctx.setupSheets();
  assert.notEqual(PF(s), second);
});

test("옛 앱(판 3 조치 완료 단추) — ack의 kind done은 새로 고치라는 안내, 쓰지 않음", () => {
  const s = boot(SIX);
  post(s, 0);
  const w = s.sheet("확인").writes;
  assert.deepEqual(req(s, 1, "ack", { id: "need0001", kind: "done", memo: "끝" }), B("조치는 [조치했어요]로 보냅니다 — 앱을 새로 고쳐 주세요"));
  assert.equal(s.sheet("확인").writes, w);
});


// ── 결함 되살리기에서 놓친 겹친 방어선(12-10) ─────────────────

test("사진 조치 — 사진을 만드는 사이 바뀐 것은 확정 직전 잠금 안에서 다시 확인(중지·끝냄·만든 사진의 신원), 그사이 잡힌 다른 요청의 예약은 풀지 않음", () => {
  const stop = (s, i) => { const x = s.staff[i]; s.sheet("사감").put(i + 2, [x.id, x.name, x.code, "중지", x.made, x.team]); };
  const dones = s => ackRows(s).filter(r => r[3] === "조치 완료").length;
  // ① 만드는 사이 보내는 사람이 중지 — auth, 조치 줄 없음
  let s = boot(SIX);
  post(s, 0);
  s.drive.afterCreate = () => stop(s, 1);
  assert.equal(act(s, 1, "need0001", "중지 시험", { pics: [jpg(40)] }).error, "auth");
  assert.equal(dones(s), 0);
  // ② 만드는 사이 작성자가 끝냄 — closed(지금 글과 함께), 조치 줄 없음
  s = boot(SIX);
  post(s, 0);
  s.drive.afterCreate = () => { assert.equal(close(s, 0, "need0001", "먼저 끝냄").ok, true); };
  const r2 = act(s, 1, "need0001", "늦은 조치", { pics: [jpg(40)] });
  assert.deepEqual([r2.error, r2.message, r2.item.close.memo], ["closed", "작성자가 끝낸 글입니다", "먼저 끝냄"]);
  assert.equal(dones(s), 0);
  // ③ 만든 사진의 신원(지문)이 바뀜 — 확정하지 않음
  s = boot(SIX);
  post(s, 0);
  s.drive.afterCreate = f => { f.appProperties.sha = "0".repeat(64); };
  assert.deepEqual(noMe(act(s, 1, "need0001", "신원 시험", { pics: [jpg(40)] })), B("올린 사진을 확인하지 못했습니다 — 사진을 다시 골라 주세요"));
  assert.equal(dones(s), 0);
  // ④ 그사이 같은 (글, 사람) 예약을 다른 요청이 잡음(캐시가 예약을 일찍 비운 뒤를 흉내) — 확정하지 않고 busy, 끝날 때 남의 예약은 지우지 않음(결정 17)
  s = boot(SIX);
  post(s, 0);
  const rk = "act:need0001:S02", other = "other-mark|" + (NOW + 600000);
  s.drive.afterCreate = () => { s.cache.set(rk, { v: other, until: NOW + 600000 }); };
  const r4 = act(s, 1, "need0001", "예약 시험", { pics: [jpg(40)], rq: RQ("rsv1") });
  assert.deepEqual([r4.ok, r4.error, r4.message], [false, "busy", "다른 보내기와 겹쳤습니다 — 잠시 뒤 다시 누르세요"]);
  assert.equal(dones(s), 0);
  assert.equal(s.cache.get(rk)?.v, other);
  // 예약이 그냥 사라졌어도(캐시 비움) 확정하지 않음 — 같은 요청으로 다시 누르면 만든 사진을 다시 써서 확정
  s.cache.delete(rk);
  const made = s.drive.files.size;
  assert.equal(act(s, 1, "need0001", "예약 시험", { pics: [jpg(40)], rq: RQ("rsv1") }).ok, true);
  assert.deepEqual([dones(s), s.drive.files.size], [1, made]);
});

test("사진 받기 — 읽는 사이 사감이 중지되면 auth, 읽은 바이트가 파일 정보와 다르면 싣지 않음, 사진 표시가 아니거나(공용 표시·종류) 크기 밖이면 없음", () => {
  const s = boot(SIX);
  post(s, 0);
  const fid = act(s, 1, "need0001", "사진", { pics: [jpg(50)] }).item.dones[0].ph[0];
  const f = s.drive.files.get(fid), keep = { ...f.appProperties }, bytes = f.bytes;
  // 읽는 사이 받는 사람(박사감 S03)이 중지 — 싣지 않음
  const x = s.staff[2];
  s.drive.onFetch = () => { s.sheet("사감").put(4, [x.id, x.name, x.code, "중지", x.made, x.team]); };
  assert.equal(pget(s, 2, "need0001", fid).error, "auth");
  s.sheet("사감").put(4, [x.id, x.name, x.code, "사용", x.made, x.team]);
  // 읽는 사이 파일 바이트가 바뀜(읽기 전 정보의 크기와 다름) — 싣지 않음
  s.drive.onFetch = () => { f.bytes = jpg(60); };
  const r = pget(s, 0, "need0001", fid);
  assert.deepEqual([r.ok, r.b64], [false, undefined]);
  f.bytes = bytes;
  assert.equal(pget(s, 0, "need0001", fid).ok, true);
  // 사진 표시가 아닌 파일 — 공용 파일 표시(pub·hoId)·다른 종류는 같은 "사진이 없습니다"
  for (const ap of [{ ...keep, pub: "1" }, { ...keep, hoId: "abc" }, { ...keep, k: "pub" }]) {
    f.appProperties = ap;
    assert.deepEqual(pget(s, 0, "need0001", fid), B("사진이 없습니다"), JSON.stringify(ap));
  }
  f.appProperties = keep;
  // 크기 밖(1.5MB 넘음)
  f.bytes = jpg(1572865);
  assert.deepEqual(pget(s, 0, "need0001", fid), B("사진이 없습니다"));
  f.bytes = bytes;
  assert.equal(pget(s, 0, "need0001", fid).ok, true);
});

test("조치 줄 사진 칸 — 같은 번호 겹침·3장 넘음·번호 모양이 틀리면 그 칸 전체를 사진 없음으로 읽음", () => {
  const s = boot(SIX);
  post(s, 0);
  const ph = act(s, 1, "need0001", "사진", { pics: [jpg(50)] }).item.dones[0].ph;
  const ak = s.sheet("확인"), rows = ackRows(s), i = rows.findIndex(x => x[3] === "조치 완료"), id = ph[0];
  for (const cell of [`${id},${id}`, [id, "drvA000000001", "drvA000000002", "drvA000000003"].join(","), `${id},x`]) {
    ak.put(i + 2, [...rows[i].slice(0, 6), cell, rows[i][7]]);
    assert.deepEqual(item(s, 0, "need0001").dones[0].ph, [], cell);
  }
  ak.put(i + 2, rows[i]);
  assert.deepEqual(item(s, 0, "need0001").dones[0].ph, ph);
});

test("사진 검사 — base64 길이가 크기와 맞지 않으면 풀어 보기 전에 거절", () => {
  const s = boot(SIX);
  post(s, 0);
  const p = jpg(30), dec = s.ctx.Utilities.base64Decode;
  let n = 0;
  s.ctx.Utilities.base64Decode = t => { n++; return dec(t); };
  try {
    const long = p.toString("base64") + "A".repeat(4000);
    assert.deepEqual(noMe(act(s, 1, "need0001", "길이", { photos: [{ size: 30, sha: sha(p) }], rest: long })), B("사진 내용이 맞지 않습니다 — 다시 골라 주세요"));
    assert.equal(n, 0);
  } finally {
    s.ctx.Utilities.base64Decode = dec;
  }
});

test("사진 받기 — 같은 크기의 다른 내용(운영자가 새 버전을 올림)은 싣지 않음, 성공은 잠금 두 번(마지막 잠금에서 바로 응답)", () => {
  const s = boot(SIX);
  post(s, 0);
  const fid = act(s, 1, "need0001", "사진", { pics: [jpg(50)] }).item.dones[0].ph[0];
  const f = s.drive.files.get(fid), bytes = f.bytes;
  f.bytes = Uint8Array.from(jpg(50, 9));
  assert.deepEqual(pget(s, 0, "need0001", fid), B("사진이 없습니다"));
  // 읽는 사이에 같은 크기 다른 내용으로 바뀜 — 싣지 않음
  f.bytes = bytes;
  s.drive.onFetch = () => { f.bytes = Uint8Array.from(jpg(50, 9)); };
  assert.deepEqual(pget(s, 0, "need0001", fid), B("사진이 없습니다"));
  f.bytes = bytes;
  assert.equal(s.cache.has("fsid:S01"), false, "자리는 풂");
  const t0 = s.lock.tries;
  assert.equal(pget(s, 0, "need0001", fid).ok, true);
  assert.equal(s.lock.tries - t0, 2);
  assert.equal(s.cache.has("fsid:S01"), false);
});

test("사진 재전송 — 검색이 새 파일을 늦게 보여 주거나 만들기 응답을 잃어도 미리 받은 번호로 같은 장을 씀(겹쳐 만들지 않음), 재사용 장의 내용이 바뀌었으면 거절", () => {
  // ① 만들기는 됐는데 응답을 잃음(오류) — 같은 요청으로 다시 보내면 같은 번호의 장을 다시 씀
  let s = boot(SIX);
  post(s, 0);
  const a = jpg(30, 1), b = jpg(30, 2);
  s.drive.afterCreate = () => { s.drive.failNext.get = "끊김"; throw new Error("응답을 잃음"); };
  assert.equal(act(s, 1, "need0001", "끝", { pics: [a, b], rq: RQ("lag1") }).error, "server");
  assert.equal(inFolder(s).length, 1);
  // 검색이 아직 새 파일을 못 봄(드라이브 검색 지연) — 미리 받은 번호로 찾음
  const hide = s.drive.files.get(inFolder(s)[0].id);
  const keep = hide.appProperties;
  hide.appProperties = { ...keep, req: "hidden" };
  // 검색 동안은 숨기고, 번호로 직접 읽을 때(파일 정보)는 보임
  const g = id => { if (id === hide.id) hide.appProperties = keep; else s.drive.onGet = g; };
  s.drive.onGet = g;
  const c0 = creates(s);
  const r = act(s, 1, "need0001", "끝", { pics: [a, b], rq: RQ("lag1") });
  assert.equal(r.ok, true);
  assert.equal(inFolder(s).length, 2, "겹쳐 만들지 않음");
  assert.equal(creates(s) - c0, 1, "앞서 만든 장은 미리 받은 번호로 찾아 만들기를 다시 부르지 않음(둘째 장만)");
  assert.deepEqual([...r.item.dones[0].ph].sort(), inFolder(s).map(f => f.id).sort());
  // ② 재사용할 장의 내용을 운영자가 같은 크기로 바꿈 — 거절
  s = boot(SIX);
  post(s, 0);
  const base = s.lock.tries;
  s.lock.hook = n => n !== base + 2;
  assert.equal(act(s, 1, "need0001", "끝", { pics: [a], rq: RQ("chg1") }).error, "busy");
  s.lock.hook = null;
  inFolder(s)[0].bytes = Uint8Array.from(jpg(30, 5));
  assert.deepEqual(act(s, 1, "need0001", "끝", { pics: [a], rq: RQ("chg1") }), B("앞서 올린 사진을 운영자가 지웠거나 옮겼거나 바꿨습니다 — 사진을 다시 골라 주세요"));
  assert.equal(ackRows(s).length, 0);
  // ③ 요청 번호 검색이 두 쪽 이상 — 다음 쪽까지 읽어 찾음(앞 쪽만 보고 새로 만들지 않음)
  s = boot(SIX);
  post(s, 0);
  const rq = RQ("pg1");
  for (let i = 0; i < 55; i++) s.drive.files.set("old" + String(i).padStart(8, "0") + "XyZ", { id: "old" + String(i).padStart(8, "0") + "XyZ", name: "x.jpg", mimeType: "image/jpeg", parents: [PF(s)], trashed: true, createdTime: "", appProperties: { k: "act", req: rq, n: "9" }, bytes: Uint8Array.from(jpg(10)) });
  const base2 = s.lock.tries;
  s.lock.hook = n => n !== base2 + 2;
  assert.equal(act(s, 1, "need0001", "끝", { pics: [a], rq }).error, "busy");
  s.lock.hook = null;
  s.cache.delete("phid:" + rq);
  const n0 = creates(s);
  assert.equal(act(s, 1, "need0001", "끝", { pics: [a], rq }).ok, true);
  assert.equal(creates(s), n0, "두 번째 쪽의 장을 찾아 다시 씀");
});

test("조치·끝내기 — 글 시각이 깨졌거나 지금보다 뒤면 쓰지 않음(채택될 수 없는 줄), 쓴 줄이 채택될 때만 성공, 취소된 글에 같은 요청 재전송은 saved", () => {
  const s = boot(SIX);
  post(s, 0);
  const sh = s.sheet("인계"), row = sh.rowsOf(16)[0], put = at => sh.put(2, [row[0], at, ...row.slice(2)]);
  const NO = B("글 기록이 맞지 않아 적지 못했습니다 — 운영자에게 알려 주세요");
  for (const at of [stamp(NOW + DAY), "2026-13-01T09:00:00+09:00", ""]) {
    put(at);
    assert.deepEqual(noMe(act(s, 1, "need0001", "미래 글", { rq: RQ("fut") })), NO, at);
    assert.deepEqual(noMe(close(s, 0, "need0001", "미래 글", RQ("futc"))), NO, at);
  }
  assert.equal(ackRows(s).length, 0);
  put(row[1]);
  // 조치가 확정된 뒤 응답을 잃고 그사이 글이 취소됨 — 같은 요청 재전송은 saved(앱이 적은 내용을 정리), 다른 요청은 gone만
  assert.equal(act(s, 1, "need0001", "확정", { rq: RQ("sv1") }).ok, true);
  assert.equal(req(s, 0, "withdraw", { id: "need0001" }).ok, true);
  assert.deepEqual(noMe(act(s, 1, "need0001", "확정", { rq: RQ("sv1") })), { ok: true, gone: true, saved: true });
  assert.deepEqual(noMe(act(s, 1, "need0001", "다른 내용", { rq: RQ("sv2") })), { ok: true, gone: true });
  assert.deepEqual(noMe(act(s, 2, "need0001", "확정", { rq: RQ("sv1") })), { ok: true, gone: true });
});

test("더함 줄의 시각이 깨지면 그 사람은 받는 사람이 아님 — 목록·조치·사진 열람이 같은 명단", () => {
  const s = boot(SIX);
  post(s, 0);
  assert.equal(req(s, 0, "addto", { id: "need0001", req: "reqadd0001", ids: ["S04"] }).ok, true);
  const fid = act(s, 3, "need0001", "더한 사람 조치", { pics: [jpg(40)] }).item.dones.find(d => d.sid === "S04").ph[0];
  assert.equal(pget(s, 3, "need0001", fid).ok, true);
  const ak = s.sheet("확인"), i = ak.rowsOf(8).findIndex(r => r[3] === "더함");
  for (const at of ["", "2026-02-30T09:00:00+09:00", stamp(NOW - 400 * DAY)]) {
    const r = ak.rowsOf(8)[i];
    ak.put(i + 2, [r[0], r[1], r[2], r[3], at, r[5], r[6], r[7]]);
    assert.equal(item(s, 3, "need0001"), undefined, at);
    assert.deepEqual(pget(s, 3, "need0001", fid), B("사진이 없습니다"), at);
    assert.equal(item(s, 0, "need0001").to.some(t => t.id === "S04"), false, at);
  }
});

// 정리 시험 바탕 — 1년 지난 끝난 글 하나(oldId)와 새 글 40개(10% 한도 안에 들게)
function cleanBase(oldIds) {
  const s = boot(SIX);
  s.clock.now = NOW - 400 * DAY;
  for (const id of oldIds) { post(s, 0, { id, to: ["S02"] }); act(s, 1, id, "끝", { rq: RQ("c" + id) }); }
  s.clock.now = NOW;
  const sh = s.sheet("인계"), ak = s.sheet("확인");
  for (let i = 0; i < 40; i++) {
    const id = "fill" + String(i).padStart(4, "0");
    sh.put(sh.getLastRow() + 1, HO3(s, { id, need: "" }));
    ak.put(ak.getLastRow() + 1, [id, "S02", "이사감", "확인", stamp(NOW), "", "", ""]);
  }
  return s;
}
const hoIds = s => s.sheet("인계").rowsOf(16).map(r => r[0]);
const akIds = s => s.sheet("확인").rowsOf(8).map(r => r[0]);

test("정리 — 점검 모드면 아무것도 지우지 않음(자동·확인 실행 모두), 필수 칸이 깨진 글(날짜·시간·작성자 번호·길이)은 판정하지 않고 남김", () => {
  const s = cleanBase(["old00001", "baddate1", "badtime1", "badsid01", "badbody1"]);
  const sh = s.sheet("인계");
  const bend = (id, k, v) => { const i = hoIds(s).indexOf(id), r = sh.rowsOf(16)[i]; r[k] = v; sh.put(i + 2, r); };
  bend("baddate1", 2, "2025-13-40");
  bend("badtime1", 3, "25:00");
  bend("badsid01", 5, "X01");
  bend("badbody1", 7, "가".repeat(2001));
  s.props.set("maintenance", "1");
  s.trigger("cleanupOld");
  s.ctx.cleanupOldConfirm();
  assert.ok(hoIds(s).includes("old00001"));
  assert.match(s.logs.at(-1), /점검 모드라 정리를 건너뜁니다/);
  s.props.delete("maintenance");
  s.trigger("cleanupOld");
  assert.equal(hoIds(s).includes("old00001"), false);
  for (const id of ["baddate1", "badtime1", "badsid01", "badbody1"]) {
    assert.ok(hoIds(s).includes(id), id);
    assert.ok(akIds(s).includes(id), id + " 확인 줄도");
  }
});

test("정리 — 인계 줄을 지운 뒤 확인 줄 지우기가 실패하면 다음 정리가 이어 지움(인계 줄이 되살아난 글의 확인 줄은 둠)", () => {
  const s = cleanBase(["old00001", "old00002"]);
  const ak = s.sheet("확인"), orig = ak.deleteRows;
  ak.deleteRows = function () { ak.deleteRows = orig; throw new Error("지우기 실패(가짜)"); };
  assert.throws(() => s.trigger("cleanupOld"), /지우기 실패/);
  assert.equal(hoIds(s).includes("old00001"), false);
  assert.ok(akIds(s).includes("old00001"), "확인 줄은 남음");
  assert.deepEqual(JSON.parse(s.props.get("cleanPend")).sort(), ["old00001", "old00002"]);
  // 그사이 운영자가 old00002의 인계 줄을 되살림 — 그 글의 확인 줄은 이어 지우지 않음
  const sh = s.sheet("인계");
  sh.put(sh.getLastRow() + 1, HO3(s, { id: "old00002", need: "" }));
  s.trigger("cleanupOld");
  assert.equal(akIds(s).includes("old00001"), false);
  assert.ok(akIds(s).includes("old00002"));
  assert.equal(s.props.has("cleanPend"), false);
  assert.ok(s.logs.some(l => /정리 이어 하기: 확인 \d+줄을 지웠습니다/.test(l)));
});

test("사진 정리 — 휴지통으로 옮기기 직전 인계 탭을 다시 읽어, 그사이 되살린 글의 사진은 둠", () => {
  const s = boot(SIX);
  post(s, 0, { id: "keep0001", to: ["S02"] });
  const mk = hid => s.drive.addFile({ parents: [PF(s)], appProperties: { k: "act", hid, by: "S02", req: RQ(hid), n: "0", sha: "0".repeat(64) }, bytes: [255, 216, 255, 1] });
  const back = mk("back0001"), lost = mk("lost0001");
  const sh = s.sheet("인계");
  // 사진 정리가 back0001 사진을 확인하는 순간 운영자가 그 글 줄을 되살림
  const hook = id => { if (id === back) sh.put(sh.getLastRow() + 1, HO3(s, { id: "back0001", need: "" })); else s.drive.onGet = hook; };
  s.drive.onGet = hook;
  s.ctx.cleanupOldConfirm();
  assert.equal(s.drive.files.get(back).trashed, false);
  assert.equal(s.drive.files.get(lost).trashed, true);
});

test("setupSheets — 시트 반영(flush)이 실패하면 준비 표시(board)를 쓰지 않음, 다시 실행하면 씀", () => {
  const s = boot(SIX);
  s.props.delete("board");
  s.failFlush = 1;
  assert.throws(() => s.ctx.setupSheets(), /flush 실패/);
  assert.equal(s.props.has("board"), false);
  s.ctx.setupSheets();
  assert.equal(s.props.get("board"), "4");
});

test("공간·받은 양 — 방금 끝난 올리기의 바이트는 10분 더 셈(드라이브 목록이 늦어도), 시간 칸은 거울 키와 큰 값(키 하나가 비어도)", () => {
  const s = boot(SIX);
  post(s, 0);
  const FULL = B("공간이 찼습니다 — 운영자에게 알려 주세요");
  // 다른 사람의 사진 조치가 끝나 자리를 풂 — 그 바이트는 최근 기록에 남음
  assert.equal(act(s, 2, "need0001", "앞 조치", { pics: [jpg(30)] }).ok, true);
  const rec = JSON.parse(s.cache.get("frecent").v);
  assert.deepEqual(rec.map(e => e[1]), [30]);
  // 드라이브 목록이 방금 만든 파일을 아직 안 보여 줌(목록에서 숨김) — 이 앱 합계가 한도 바로 아래여도 최근 기록 30바이트로 넘음
  const made = inFolder(s)[0];
  s.drive.addFile({ parents: [s.props.get("fileFolder")], appProperties: { hoId: "big", pub: "1" }, size: 2 * 2 ** 30 - 50 });
  made.mimeType = "application/vnd.google-apps.folder";
  assert.deepEqual(act(s, 1, "need0001", "끝", { pics: [jpg(30)] }), FULL);
  made.mimeType = "image/jpeg";
  // 10분 뒤에는 세지 않음
  s.clock.now = NOW + 11 * 60000;
  assert.equal(s.ctx.recent_(s.ctx.CacheService.getScriptCache()), 0);
  // 받은 양 — 본 키가 비어도 거울 키로
  const fid = item(s, 0, "need0001").dones[0].ph[0];
  assert.equal(pget(s, 0, "need0001", fid).ok, true);
  const hk = "fbytes:S01:" + Math.floor(s.clock.now / 3600000);
  assert.deepEqual([s.cache.get(hk).v, s.cache.get(hk + ":m").v], ["30", "30"]);
  s.cache.set(hk + ":m", { v: String(314572800), until: s.clock.now + 7200000 });
  s.cache.delete(hk);
  assert.deepEqual(pget(s, 0, "need0001", fid), B("한 시간에 받을 수 있는 양(300MB)을 다 썼습니다 — 다음 정시 뒤에 받으세요", "busy"));
});

test("사진 확정·받기 — 마지막 잠금에서 크기·내용을 다시 봄(그사이 바뀌면 쓰지·싣지 않음), 쓴 줄이 읽히지 않으면 성공하지 않음(감사실장 final)", () => {
  // ① 만든 사진을 확정 잠금 직전에 운영자가 다른 크기로 바꿈 — 조치 줄을 쓰지 않음
  let s = boot(SIX);
  post(s, 0);
  let base = s.lock.tries;
  s.lock.hook = n => { if (n === base + 2) inFolder(s)[0].bytes = Uint8Array.from(jpg(31, 1)); return true; };
  assert.deepEqual(noMe(act(s, 1, "need0001", "끝", { pics: [jpg(30, 1)], rq: RQ("sz1") })), B("올린 사진을 확인하지 못했습니다 — 사진을 다시 골라 주세요"));
  s.lock.hook = null;
  assert.equal(ackRows(s).length, 0);
  // ② 사진 받기 — 바이트를 읽은 뒤 마지막 잠금 직전에 새 버전(다른 크기)으로 바뀜 — 싣지 않음
  s = boot(SIX);
  post(s, 0);
  const fid = act(s, 1, "need0001", "사진", { pics: [jpg(50)] }).item.dones[0].ph[0];
  base = s.lock.tries;
  s.lock.hook = n => { if (n === base + 2) s.drive.files.get(fid).bytes = Uint8Array.from(jpg(51, 9)); return true; };
  assert.deepEqual(pget(s, 0, "need0001", fid), B("사진이 없습니다"));
  s.lock.hook = null;
  assert.equal(s.cache.has("fsid:S01"), false, "자리는 풂");
  // ③ 쓴 줄이 시트에서 읽히지 않음(쓰기가 사라짐) — 성공이라고 하지 않음
  s = boot(SIX);
  post(s, 0);
  const ap = s.ctx.append_;
  s.ctx.append_ = (sh, rows) => { if (sh.getName() !== "확인") ap(sh, rows); };
  assert.deepEqual(noMe(act(s, 1, "need0001", "끝", { rq: RQ("lost1") })), B("적은 기록을 확인하지 못했습니다 — 운영자에게 알려 주세요"));
  assert.deepEqual(noMe(close(s, 0, "need0001", "끝", RQ("lost2"))), B("적은 기록을 확인하지 못했습니다 — 운영자에게 알려 주세요"));
  s.ctx.append_ = ap;
  assert.equal(act(s, 1, "need0001", "끝", { rq: RQ("lost1") }).ok, true);
});

test("사진 재전송 — 요청 번호 검색이 20쪽을 넘으면 새로 만들지 않고 다시 누르게(감사실장 final)", () => {
  const s = boot(SIX);
  post(s, 0);
  const rq = RQ("many1");
  const F = s.drive.Drive.Files, L = F.list;
  F.list = function (o) { const r = L.call(this, o); return o.q && o.q.includes(rq) ? { ...r, nextPageToken: "~!!~AI9+/p0==" } : r; };
  const r = act(s, 1, "need0001", "끝", { pics: [jpg(30, 1)], rq });
  F.list = L;
  assert.equal(r.error, "busy");
  assert.match(r.message, /앞서 올린 사진을 다 확인하지 못했습니다/);
  assert.equal(inFolder(s).length, 0);
  assert.equal(ackRows(s).length, 0);
});

test("정리 — 한 번에 150개 글까지, 나머지는 다음 정리(감사실장 final)", () => {
  const ids = Array.from({ length: 151 }, (_, i) => "lim" + String(i).padStart(5, "0"));
  const s = cleanBase(ids);
  s.ctx.cleanupOldConfirm();
  const left = hoIds(s).filter(id => id.startsWith("lim"));
  assert.equal(left.length, 1);
  assert.deepEqual([...new Set(akIds(s).filter(id => id.startsWith("lim")))], left, "남은 글의 확인 줄만 남음");
  s.ctx.cleanupOldConfirm();
  assert.equal(hoIds(s).filter(id => id.startsWith("lim")).length, 0);
  assert.equal(akIds(s).filter(id => id.startsWith("lim")).length, 0);
});

test("setupSheets — 반영 뒤 다시 읽은 머리줄이 다르면 준비 표시(board)를 쓰지 않음(감사실장 final)", () => {
  const s = boot(SIX);
  s.props.delete("board");
  const sa = s.ctx.SpreadsheetApp, F = sa.flush;
  sa.flush = () => { sa.flush = F; F(); s.sheet("확인").put(1, ["깨짐"]); };
  assert.throws(() => s.ctx.setupSheets(), /'확인' 시트 머리줄을 확인하지 못했습니다/);
  assert.equal(s.props.has("board"), false);
});
