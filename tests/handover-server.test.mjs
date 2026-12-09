// 업무 공유 서버(handover-server.gs) 시험 — 가짜 시트에서 인증·쓰기·볼 수 있는 글·받는 사람·더하기·목록·코드 발급·정리를 확인
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { makeServer, boot, stamp, NOW, DAY } from "./gas-fake.mjs";

const J = x => JSON.parse(JSON.stringify(x));
const byNum = (a, b) => Number(a.slice(1)) - Number(b.slice(1));
const P = (over = {}) => ({ id: "abc123def", date: "2026-11-25", time: "09:30", place: "태하관", body: "인계 내용", scope: "전체", urgent: false, need: false, ...over });
const CODE_FMT = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;
// 작성자 지문 — 서버 ownCheck_와 따로 계산(SHA-256 앞 16자, 칸 사이 \u001f)
const OWN = (id, sid) => createHash("sha256").update(["작성자", id, sid].join("\u001f"), "utf8").digest("hex").slice(0, 16);
// 인계 시트 한 줄(손으로 넣기용, 16칸) — 기본은 전환 때 표시한 옛 글(판 "2", 새 칸 빔, 검증 칸은 작성자 지문)
const HO = (o = {}) => {
  const id = o.id ?? "post0001", sid = o.sid ?? "S01", ver = o.ver ?? "2";
  return [id, o.at ?? stamp(NOW), o.date ?? "2026-11-25", o.time ?? "09:00", o.place ?? "", sid, o.name ?? "김사감", o.body ?? "내용", o.st ?? "정상", o.wat ?? "",
    ver, o.scope ?? "", o.to ?? "", o.urgent ?? "", o.need ?? "", o.check ?? (ver === "2" ? OWN(id, sid) : "")];
};
// 판 3 글 한 줄 — 검증 값은 서버 함수로(서버가 쓴 것과 같게)
function HO3(s, o = {}) {
  const r = HO({ ...o, ver: "3" });
  const scope = o.scope ?? "전체", to = o.to ?? "S02", ur = o.urgent ?? "", nd = o.need ?? "";
  r[11] = scope; r[12] = to; r[13] = ur; r[14] = nd;
  r[15] = o.check ?? s.ctx.postCell_(r[0], r[5], scope, to, ur, nd);
  return r;
}

function req(s, who, op, data) { return s.call({ op, code: s.staff[who].code, data }); }
// 묶음의 받는 사람 — 서버와 같은 계산(지금 "사용"인 팀원, 보내는 사람 뺌, 번호순)
function toFor(s, who, scope) {
  const rows = s.sheet("사감").rowsOf(6), me = rows[who][0];
  return rows.filter(r => r[3].trim() === "사용" && r[0] !== me && (scope === "전체" || r[5].trim() === scope)).map(r => r[0]).sort(byNum);
}
// 글 올리기 — to를 주지 않으면 묶음은 지금 명단으로 채움
function post(s, who, over = {}) {
  const d = P(over);
  if (!("to" in over)) d.to = d.scope === "직접" ? [] : toFor(s, who, d.scope);
  return req(s, who, "post", d);
}
const list = (s, who) => req(s, who, "list");
const ids = l => l.items.map(x => x.id);
const ME = (s, i) => ({ id: s.staff[i].id, name: s.staff[i].name, team: s.staff[i].team });
// 팀원 상태·소속 바꾸기(운영자가 시트에서)
function setStaff(s, i, o) {
  const x = s.staff[i];
  s.sheet("사감").put(i + 2, [o.id ?? x.id, o.name ?? x.name, o.code ?? x.code, o.st ?? x.st, x.made, o.team ?? x.team]);
}
// 여섯 팀원 — 사감 셋(S01~S03), 교사 둘(S04·S05), 소속 없음 하나(S06)
const SIX = ["김사감", "이사감", "박사감", ["최교사", "교사"], ["정교사", "교사"], ["한팀원", ""]];
// 조치·끝내기 요청 번호(영숫자 20자)
const RQ = x => ("R" + x).replace(/[^A-Za-z0-9]/g, "").padEnd(20, "0").slice(0, 20);
const act = (s, who, id, memo, rq) => req(s, who, "act", { id, req: rq ?? RQ(who + id), memo });

// ── 시트 준비 ───────────────────────────────────────────────

test("setupSheets: 시간대·머리줄·고정·텍스트 서식·상태·소속 규칙·문장 예시, 두 번 해도 됨", () => {
  const s = makeServer();
  s.ctx.setupSheets();
  s.ctx.setupSheets();
  assert.equal(s.ss.tz, "Asia/Seoul");
  assert.deepEqual(s.sheet("사감").cells[0].slice(0, 6), ["사감 ID", "이름", "코드", "상태", "만든 시각", "소속"]);
  assert.deepEqual(s.sheet("인계").cells[0].slice(0, 16), ["id", "받은 시각", "날짜", "시각", "근무지", "작성자 ID", "작성자 이름", "내용", "상태", "취소 시각", "판", "범위", "받는 사람", "긴급", "조치 필요", "검증"]);
  assert.deepEqual(s.sheet("확인").cells[0].slice(0, 6), ["인계 id", "사감 ID", "이름", "종류", "시각", "메모"]);
  assert.deepEqual(s.sheet("문장").cells[0].slice(0, 2), ["분류", "문장"]);
  assert.deepEqual(s.sheet("문장").rowsOf(2), [["순찰", "순찰 이상 없음"], ["시설", "시설팀 접수 필요"], ["일반", "확인 부탁드립니다"]], "예시는 한 번만");
  for (const n of ["사감", "인계", "확인", "문장"]) {
    const sh = s.sheet(n);
    assert.equal(sh.frozen, 1);
    assert.equal(sh.fmt[999][0], "@", n + " 끝 줄까지 텍스트 서식");
  }
  assert.equal(s.sheet("인계").fmt[999][15], "@", "인계 검증 칸까지 텍스트 서식");
  const vs = s.sheet("사감").validations;
  const st = vs.filter(v => v.col === 4).at(-1), team = vs.filter(v => v.col === 6).at(-1);
  assert.deepEqual(J(st.rule), { list: ["사용", "중지"], show: true, allowInvalid: false });
  assert.deepEqual(J(team.rule), { list: ["사감", "교사"], show: true, allowInvalid: false });
  assert.equal(st.row, 2);
  assert.equal(team.row, 2);
});

test("setupSheets: 머리줄이 다르면 아무것도 고치지 않고 멈춤(먼저 모두 검사)", () => {
  const s = makeServer();
  s.ctx.setupSheets();
  s.sheet("인계").put(1, ["다른 머리"]);
  assert.throws(() => s.ctx.setupSheets(), /머리줄/);
  // 옛 판 사감 탭 + 다른 머리줄 확인 탭 — 사감 탭도 늘리지 않음
  const t = makeServer();
  t.ctx.setupSheets();
  t.sheet("사감").put(1, ["사감 ID", "이름", "코드", "상태", "만든 시각", ""]);
  t.sheet("확인").put(1, ["인계 id", "사감 ID", "이름", "종류", "시각", "메모 바뀜"]);
  const writes = t.sheet("사감").writes;
  assert.throws(() => t.ctx.setupSheets(), /'확인' 시트/);
  assert.equal(t.sheet("사감").cells[0][5], "", "앞 탭을 먼저 고치지 않음");
  assert.equal(t.sheet("사감").writes, writes);
});

test("setupSheets: 옛 판 머리줄은 새 칸을 붙이고, 옛 인계 글에 판 \"2\"를 먼저 적음 — 옛 글은 작성자만 봄", () => {
  const s = makeServer({ maxCols: 10 });
  for (const [n, head] of [["사감", ["사감 ID", "이름", "코드", "상태", "만든 시각"]], ["인계", ["id", "받은 시각", "날짜", "시각", "근무지", "작성자 ID", "작성자 이름", "내용", "상태", "취소 시각"]],
    ["확인", ["인계 id", "사감 ID", "이름", "종류", "시각", "메모"]], ["분류", ["분류 이름"]]]) {
    const sh = s.ss.insertSheet(n);
    sh.put(1, head);
  }
  s.sheet("분류").put(2, ["내 분류"]);
  s.sheet("인계").put(2, HO({ id: "oldpost1" }).slice(0, 10));
  s.sheet("인계").put(3, HO({ id: "oldpost2", sid: "S02", name: "이사감" }).slice(0, 10));
  s.ctx.setupSheets();
  assert.equal(s.sheet("인계").maxCols, 16, "칸이 모자라면 늘림");
  assert.deepEqual(s.sheet("사감").cells[0].slice(0, 6), ["사감 ID", "이름", "코드", "상태", "만든 시각", "소속"]);
  assert.equal(s.sheet("인계").cells[0][15], "검증");
  assert.deepEqual(s.sheet("인계").rowsOf(16).map(r => r[10]), ["2", "2"]);
  assert.deepEqual(s.sheet("분류").rowsOf(1), [["내 분류"]], "있던 분류 탭에는 처음 값을 넣지 않음");
  assert.equal(s.sheet("문장").rowsOf(2).length, 3, "새로 만든 문장 탭만 예시");
  // 중간에 멈춘 뒤(판 칸 일부만 적힘·머리줄은 옛 판) 다시 하면 이어서
  const t = makeServer();
  t.ctx.setupSheets();
  t.sheet("인계").put(1, ["id", "받은 시각", "날짜", "시각", "근무지", "작성자 ID", "작성자 이름", "내용", "상태", "취소 시각", "", "", "", "", "", ""]);
  t.sheet("인계").put(2, HO({ id: "half0001" }));
  t.sheet("인계").put(3, HO({ id: "half0002", ver: "" }));
  t.ctx.setupSheets();
  assert.deepEqual(t.sheet("인계").rowsOf(16).map(r => r[10]), ["2", "2"]);
  assert.equal(t.sheet("인계").cells[0][10], "판");
  // 옛 글은 작성자만 봄(결정 13)
  t.sheet("사감").put(2, ["S01", "김사감", "", "", "", "사감"]);
  t.sheet("사감").put(3, ["S02", "이사감", "", "", "", "사감"]);
  t.ctx.issueCodes();
  t.staff = t.sheet("사감").rowsOf(6).map(r => ({ id: r[0], name: r[1], code: r[2] }));
  assert.deepEqual(ids(list(t, 0)), ["half0001", "half0002"]);
  assert.deepEqual(ids(list(t, 1)), [], "다른 사람은 옛 글을 보지 않음");
});

test("setupSheets: 문장 탭을 비워도 다시 채우지 않음", () => {
  const s = makeServer();
  s.ctx.setupSheets();
  s.sheet("문장").deleteRows(2, 3);
  s.ctx.setupSheets();
  assert.deepEqual(s.sheet("문장").rowsOf(2), []);
});

// ── 시트 연결(웹 앱·트리거는 setupSheets가 적은 시트를 ID로 연다) ──────

const FAKE_IDS = ["test-sheet-id-not-real", "test-script-id-not-real", "copy-script-id-not-real", "gone-sheet-id-not-real", "old-sheet-id-not-real", "old-script-id-not-real"];
// 응답·로그·오류 기록·던진 오류 문구 어디에도 시트·스크립트 ID가 없어야 함
function noIds(s, ...extra) {
  const all = [...s.logs, ...s.errors, ...extra.map(x => (typeof x === "string" ? x : JSON.stringify(x)))].join("\n");
  for (const id of FAKE_IDS) assert.ok(!all.includes(id), "ID가 새어 나감: " + id);
}
function thrownMessage(fn) {
  try { fn(); } catch (e) { return e.message; }
  assert.fail("오류가 나야 합니다");
}

test("setupSheets: 웹 앱이 열 시트·스크립트 ID를 적고, 다른 속성(maxStaffNo)은 그대로", () => {
  const s = makeServer();
  s.props.set("maxStaffNo", "5");
  s.ctx.setupSheets();
  s.ctx.setupSheets();
  assert.equal(s.props.get("sheetId"), "test-sheet-id-not-real");
  assert.equal(s.props.get("sheetScript"), "test-script-id-not-real");
  assert.equal(s.props.get("maxStaffNo"), "5");
  assert.equal(s.opens, 0, "setupSheets는 편집기에서 연 시트를 그대로 씀");
  noIds(s);
});

test("setupSheets: 머리줄이 달라 멈추면 기존 연결은 그대로", () => {
  const s = makeServer();
  s.ctx.setupSheets();
  s.props.set("sheetId", "old-sheet-id-not-real");
  s.props.set("sheetScript", "old-script-id-not-real");
  s.sheet("확인").put(1, ["다른 머리"]);
  const msg = thrownMessage(() => s.ctx.setupSheets());
  assert.match(msg, /머리줄/);
  assert.equal(s.props.get("sheetId"), "old-sheet-id-not-real");
  assert.equal(s.props.get("sheetScript"), "old-script-id-not-real");
  noIds(s, msg);
});

test("시트 연결: setupSheets 전에는 어떤 시트도 열지 않음 — 요청은 점검 중, 편집기 함수·트리거는 멈춤", () => {
  const s = makeServer();
  const r = s.call({ op: "list", code: "AAAA-AAAA-AAAA" });
  assert.deepEqual(r, { ok: false, error: "maint", message: "점검 중입니다 — 잠시 뒤 다시 됩니다" });
  const m1 = thrownMessage(() => s.ctx.issueCodes());
  assert.match(m1, /시트 연결이 없습니다/);
  const m2 = thrownMessage(() => s.trigger("cleanupOld"));
  assert.match(m2, /시트 연결이 없습니다/);
  assert.equal(s.opens, 0);
  assert.equal(s.violations.length, 0);
  noIds(s, r, m1, m2);
});

test("시트 연결: 연결 기록이 지워지면 요청이 시트를 열지 않고 server", () => {
  const s = boot();
  s.props.delete("sheetId");
  const opens = s.opens, writes = s.sheet("인계").writes;
  for (const op of ["list", "post"]) {
    const r = op === "post" ? post(s, 0, { to: ["S02"] }) : list(s, 0);
    assert.deepEqual(r, { ok: false, error: "server" }, op);
    assert.match(s.errors.at(-1), /시트 연결이 없습니다/, op);
    noIds(s, r);
  }
  assert.equal(s.opens, opens);
  assert.equal(s.sheet("인계").writes, writes);
  assert.equal(s.violations.length, 0);
});

test("시트 연결: 스크립트 ID가 다르면(시트 복사본) 원래 시트를 열지 않음", () => {
  const s = boot();
  s.ids.script = "copy-script-id-not-real";
  const opens = s.opens, writes = s.sheet("인계").writes;
  const r = post(s, 0, { to: ["S02"] });
  assert.deepEqual(r, { ok: false, error: "server" });
  assert.match(s.errors.at(-1), /시트 연결이 없습니다/);
  const m1 = thrownMessage(() => s.ctx.issueCodes());
  assert.match(m1, /시트 연결이 없습니다/);
  const m2 = thrownMessage(() => s.trigger("cleanupOld"));
  assert.match(m2, /시트 연결이 없습니다/);
  assert.equal(s.opens, opens);
  assert.equal(s.sheet("인계").writes, writes);
  assert.equal(s.violations.length, 0);
  noIds(s, r, m1, m2);
});

test("시트 연결: 적힌 시트를 못 열면 구글 오류 문구 대신 고정 문구만", () => {
  const s = boot();
  s.props.set("sheetId", "gone-sheet-id-not-real");
  const r = list(s, 0);
  assert.deepEqual(r, { ok: false, error: "server" });
  assert.match(s.errors.at(-1), /시트를 열지 못했습니다/);
  const m = thrownMessage(() => s.ctx.issueCodes());
  assert.match(m, /시트를 열지 못했습니다/);
  assert.ok(![...s.errors, m].some(x => x.includes("(가짜)")), "구글이 정한 원래 오류 문구를 흘리지 않음");
  noIds(s, r, m);
});

test("시트 연결: 정상 요청은 적힌 시트를 ID로 열고, 응답·기록에 ID가 없음", () => {
  const s = boot();
  const opens = s.opens;
  const outs = [post(s, 0), req(s, 1, "ack", { id: "abc123def", kind: "ack" }), list(s, 1), req(s, 0, "withdraw", { id: "abc123def" })];
  outs.forEach(r => assert.equal(r.ok, true));
  s.trigger("cleanupOld");
  assert.ok(s.opens > opens, "openById로 엶");
  assert.equal(s.violations.length, 0);
  noIds(s, ...outs);
});

// ── 점검 모드(되돌리기) ─────────────────────────────────────

test("점검 모드: 켜면 모든 요청이 maint(인증 전·me 없음), 끄면 그대로", () => {
  const s = boot();
  assert.equal(post(s, 0).ok, true);
  s.ctx.maintenanceOn();
  const writes = s.sheet("인계").writes;
  for (const r of [list(s, 0), post(s, 0, { id: "maint001" }), s.call({ op: "list", code: "AAAA-AAAA-AAAA" }), s.call("{")]) {
    assert.deepEqual(r, { ok: false, error: "maint", message: "점검 중입니다 — 잠시 뒤 다시 됩니다" });
  }
  assert.equal(s.sheet("인계").writes, writes);
  s.ctx.maintenanceOff();
  assert.equal(s.props.has("maintenance"), false);
  assert.deepEqual(ids(list(s, 1)), ["abc123def"]);
});

test("전환: 판 3 준비 표시 전에는 옛 시트가 연결돼 있어도 모든 요청이 점검 중·정리도 멈춤, setupSheets가 그때까지의 옛 글을 표시 — 표시 없는 줄은 작성자도 못 봄", () => {
  const s = makeServer({ maxCols: 10 });
  for (const [n, head] of [["사감", ["사감 ID", "이름", "코드", "상태", "만든 시각"]], ["인계", ["id", "받은 시각", "날짜", "시각", "근무지", "작성자 ID", "작성자 이름", "내용", "상태", "취소 시각"]],
    ["확인", ["인계 id", "사감 ID", "이름", "종류", "시각", "메모"]]]) s.ss.insertSheet(n).put(1, head);
  // 옛 판 서버가 쓰던 상태(시트 연결은 있음, board 없음) — 새 코드를 배포한 직후
  s.props.set("sheetId", "test-sheet-id-not-real");
  s.props.set("sheetScript", "test-script-id-not-real");
  s.sheet("인계").put(2, HO({ id: "oldpost1" }).slice(0, 10));
  const writes = s.sheet("인계").writes;
  for (const r of [s.call({ op: "list", code: "AAAA-AAAA-AAAA" }), s.call({ op: "post", code: "AAAA-AAAA-AAAA", who: "S01", data: P() })]) {
    assert.deepEqual(r, { ok: false, error: "maint", message: "점검 중입니다 — 잠시 뒤 다시 됩니다" });
  }
  assert.match(thrownMessage(() => s.trigger("cleanupOld")), /판 4 시트 준비 전/);
  assert.equal(s.sheet("인계").writes, writes);
  // 옛 판이 처리 중이던 글(배포 뒤 setupSheets 전에 끝남)도 표시됨
  s.sheet("인계").put(3, HO({ id: "oldpost2" }).slice(0, 10));
  s.ctx.setupSheets();
  assert.equal(s.props.get("board"), "4");
  assert.deepEqual(s.sheet("인계").rowsOf(16).map(r => [r[10], r[15]]), [["2", OWN("oldpost1", "S01")], ["2", OWN("oldpost2", "S01")]]);
  s.sheet("사감").put(2, ["S01", "김사감", "", "", "", "사감"]);
  s.sheet("사감").put(3, ["S02", "이사감", "", "", "", "사감"]);
  s.ctx.issueCodes();
  s.staff = s.sheet("사감").rowsOf(6).map(r => ({ id: r[0], name: r[1], code: r[2] }));
  assert.deepEqual(ids(list(s, 0)), ["oldpost1", "oldpost2"]);
  assert.deepEqual(ids(list(s, 1)), []);
  // 순서를 어겨 setupSheets 뒤에 들어온 옛 판 줄(판·검증 칸 빔) — 아무도 못 봄(전원 공개로도, 작성자에게도 넘기지 않음)
  s.sheet("인계").put(4, HO({ id: "latepost", at: stamp(NOW + 1000) }).slice(0, 10));
  assert.deepEqual(ids(list(s, 0)), ["oldpost1", "oldpost2"]);
  assert.deepEqual(ids(list(s, 1)), []);
  s.ctx.setupSheets();
  assert.deepEqual(ids(list(s, 0)), ["oldpost1", "oldpost2"], "머리줄이 이미 새 판이면 다시 표시하지 않음");
  assert.doesNotThrow(() => s.trigger("cleanupOld"));
});

// ── 코드 발급 ───────────────────────────────────────────────

test("issueCodes: ID·코드·상태·만든 시각, 코드는 서로 다르고 기록에 안 남음, 소속 칸은 그대로", () => {
  const s = boot(["김사감", "이사감", ["박교사", "교사"]]);
  assert.deepEqual(s.staff.map(x => x.id), ["S01", "S02", "S03"]);
  assert.deepEqual(s.staff.map(x => x.team), ["사감", "사감", "교사"]);
  for (const x of s.staff) {
    assert.match(x.code, CODE_FMT);
    assert.equal(x.st, "사용");
    assert.equal(x.made, stamp(NOW));
  }
  assert.equal(new Set(s.staff.map(x => x.code)).size, 3);
  const all = s.logs.join("\n") + s.errors.join("\n");
  for (const x of s.staff) {
    assert.ok(!all.includes(x.code) && !all.includes(x.code.replace(/-/g, "")), "코드가 기록에 남으면 안 됨");
  }
  assert.match(s.logs.at(-1), /3개/);
  assert.equal(s.lock.held, s.lock.released);
});

test("issueCodes: 다시 돌리면 있는 것은 그대로, 새 줄만 채움, 중지 유지", () => {
  const s = boot(["김사감", "이사감"]);
  const sh = s.sheet("사감");
  sh.put(3, [s.staff[1].id, "이사감", s.staff[1].code, "중지", s.staff[1].made]);
  sh.put(4, ["", "박사감"]);
  s.ctx.issueCodes();
  const rows = sh.rowsOf(5);
  assert.deepEqual(rows[0].slice(0, 3), [s.staff[0].id, "김사감", s.staff[0].code]);
  assert.equal(rows[1][3], "중지");
  assert.equal(rows[1][2], s.staff[1].code);
  assert.equal(rows[2][0], "S03");
  assert.match(rows[2][2], CODE_FMT);
  assert.match(s.logs.at(-1), /1개/);
});

test("issueCodes: 잘못된 표는 아무것도 쓰지 않고 멈춤", () => {
  const cases = [
    ["이름 겹침", r => { r.put(4, ["", "김사감"]); }, /이름이 다른 줄과 겹칩니다/],
    ["이름 비움", r => { r.put(4, ["", "", "", "사용"]); }, /이름이 비었습니다/],
    ["이름 41자", r => { r.put(4, ["", "가".repeat(41)]); }, /40자/],
    ["코드 모양", r => { r.put(4, ["", "박사감", "ABC"]); }, /코드가 이상하거나/],
    ["코드 겹침", (r, s) => { r.put(4, ["", "박사감", s.staff[0].code.toLowerCase()]); }, /코드가 이상하거나/],
    ["ID 모양", r => { r.put(4, ["X1", "박사감"]); }, /사감 ID/],
    ["ID 겹침", r => { r.put(4, ["S01", "박사감"]); }, /사감 ID/],
    ["상태", r => { r.put(4, ["", "박사감", "", "정지"]); }, /상태는/]
  ];
  for (const [label, mut, re] of cases) {
    const s = boot(["김사감", "이사감"]);
    const sh = s.sheet("사감");
    mut(sh, s);
    const before = JSON.stringify(sh.cells.slice(0, 5));
    const writes = sh.writes;
    assert.throws(() => s.ctx.issueCodes(), re, label);
    assert.equal(sh.writes, writes, label + " — 쓰지 않음");
    assert.equal(JSON.stringify(sh.cells.slice(0, 5)), before, label);
    assert.equal(s.lock.held, s.lock.released, label + " — 잠금 풂");
  }
});

test("issueCodes: 사감 ID는 다시 쓰지 않음(줄을 지워도, 작성자·받는 사람·더함 기록에만 남아도)", () => {
  const s = boot(["김사감", "이사감"]);
  const sh = s.sheet("사감");
  sh.put(3, ["", "", "", "", ""]);
  sh.put(4, ["", "박사감"]);
  s.ctx.issueCodes();
  assert.equal(sh.rowsOf(5)[2][0], "S03", "지운 S02를 다시 쓰지 않음");

  for (const [label, put, want] of [
    ["작성자", t => t.sheet("인계").put(2, HO({ sid: "S05" })), "S08"],
    ["받는 사람", t => t.sheet("인계").put(2, HO3(t, { sid: "S01", scope: "직접", to: "S02,S09" })), "S10"],
    ["더함", t => t.sheet("확인").put(3, ["post0001", "S01", "김", "더함", stamp(NOW), "reqabc123|S11,S12|0000"]), "S13"]
  ]) {
    const t = makeServer();
    t.ctx.setupSheets();
    t.sheet("확인").put(2, ["post0001", "S07", "누구", "확인", stamp(NOW), ""]);
    put(t);
    t.sheet("사감").put(2, ["", "새사감"]);
    t.ctx.issueCodes();
    assert.equal(t.sheet("사감").rowsOf(5)[0][0], want, label);
  }
});

test("issueCodes: 잠금을 못 잡으면 멈춤", () => {
  const s = makeServer();
  s.ctx.setupSheets();
  s.sheet("사감").put(2, ["", "김사감"]);
  s.lock.ok = false;
  assert.throws(() => s.ctx.issueCodes(), /다른 작업 중/);
  assert.deepEqual(s.sheet("사감").rowsOf(2), [["", "김사감"]]);
});

test("issueCodes: 코드가 이미 있으면 다시 뽑음", () => {
  let n = 0;
  const s = makeServer({ uuid: () => (n++ < 2 ? "same" : "other" + n) });
  s.clock.now = NOW;
  s.ctx.setupSheets();
  s.sheet("사감").put(2, ["", "김사감"]);
  s.sheet("사감").put(3, ["", "이사감"]);
  s.ctx.issueCodes();
  const rows = s.sheet("사감").rowsOf(5);
  assert.notEqual(rows[0][2], rows[1][2]);
});

// ── 인증(허용 목록) ─────────────────────────────────────────

test("인증: 맞는 코드면 서버가 정한 me(이름·소속)를 돌려줌, 띄어쓰기·하이픈·소문자는 정리", () => {
  const s = boot();
  const code = s.staff[0].code;
  for (const c of [code, code.replace(/-/g, ""), code.toLowerCase(), " " + code.replace(/-/g, " ") + " "]) {
    const r = s.call({ op: "list", code: c });
    assert.equal(r.ok, true, c);
    assert.deepEqual(r.me, { id: "S01", name: "김사감", team: "사감" });
  }
  for (const [team, want] of [["교사", "교사"], [" 교사 ", "교사"], ["", ""], ["태하관", ""]]) {
    setStaff(s, 0, { team });
    assert.equal(list(s, 0).me.team, want, JSON.stringify(team));
  }
});

test("인증: 코드가 없거나 틀리거나 모양이 다르면 auth", () => {
  const s = boot();
  const code = s.staff[0].code.replace(/-/g, "");
  for (const c of [undefined, null, "", 123, ["x"], code.slice(0, 11), code + "A", "ABCDEFGHJKLM", code.slice(0, 11) + "1", code.slice(0, 11) + "O"]) {
    const r = s.call({ op: "list", code: c });
    assert.deepEqual(r, { ok: false, error: "auth" }, String(c));
  }
});

test("인증: 상태가 정확히 '사용'일 때만(앞뒤 공백은 정리)", () => {
  for (const [st, ok] of [["사용", true], ["사용 ", true], [" 사용", true], ["중지", false], ["중지 ", false], ["정지", false], ["", false], ["사용중", false]]) {
    const s = boot(["김사감"]);
    const x = s.staff[0];
    s.sheet("사감").put(2, [x.id, x.name, x.code, st, x.made]);
    const r = s.call({ op: "list", code: x.code });
    assert.equal(r.ok, ok, JSON.stringify(st));
    if (!ok) assert.equal(r.error, "auth");
  }
});

test("인증: 같은 코드가 두 줄·같은 사감 ID가 두 줄이면 거부, ID·이름이 이상해도 거부", () => {
  const s = boot(["김사감", "이사감"]);
  const [a, b] = s.staff;
  s.sheet("사감").put(3, [b.id, b.name, a.code, "사용", b.made]);
  assert.equal(s.call({ op: "list", code: a.code }).error, "auth");

  // 같은 ID 두 줄(코드는 다름) — 두 사람이 한 사람으로 보이지 않게 둘 다 거부(설계 표 7)
  const d = boot(["김사감", "이사감"]);
  setStaff(d, 1, { id: "S01" });
  assert.equal(list(d, 0).error, "auth");
  assert.equal(list(d, 1).error, "auth");

  const t = boot(["김사감"]);
  const x = t.staff[0];
  for (const row of [["X01", x.name], ["", x.name], [x.id, ""], [x.id, "가".repeat(41)]]) {
    t.sheet("사감").put(2, [row[0], row[1], x.code, "사용", x.made]);
    assert.equal(t.call({ op: "list", code: x.code }).error, "auth", JSON.stringify(row));
  }
});

test("인증: 모양이 틀린 코드 줄은 건너뜀(그 줄 코드로는 못 들어옴)", () => {
  const s = boot(["김사감"]);
  s.sheet("사감").put(3, ["S09", "가짜", "AAAA-AAAA-AAA1", "사용", ""]);
  assert.equal(s.call({ op: "list", code: "AAAAAAAAAAA1" }).error, "auth");
});

// ── 요청 모양 ───────────────────────────────────────────────

test("요청 모양: JSON 아님·배열·너무 큼·비어 있음·모르는 요청은 bad, me 없음", () => {
  const s = boot();
  const code = s.staff[0].code;
  for (const raw of ["{", "[]", "null", "\"x\"", JSON.stringify({ proto: 4, op: "list", code, pad: "x".repeat(20001) })]) {
    const r = s.call(raw);
    assert.equal(r.error, "bad", raw.slice(0, 20));
    assert.equal(r.me, undefined);
  }
  const noPost = JSON.parse(s.web(() => s.ctx.doPost({})).getContent());
  assert.equal(noPost.error, "bad");
  assert.equal(noPost.proto, 4);
  for (const op of [undefined, "delete", "LIST", "constructor", "addTo"]) {
    const r = s.call({ op, code });
    assert.equal(r.error, "bad", String(op));
    assert.equal(r.me, undefined);
  }
});

test("서버 오류: 시트가 없으면 server만 돌려주고 기록에 남김", () => {
  const s = boot();
  s.ss.sheets.delete("인계");
  const r = list(s, 0);
  assert.deepEqual(r, { ok: false, error: "server" });
  assert.match(s.errors.at(-1), /doPost 실패/);
});

test("doGet: 안내 글만", () => {
  const s = makeServer();
  assert.match(s.web(() => s.ctx.doGet()).getContent(), /업무 공유 서버/);
});

// ── 올리기 ──────────────────────────────────────────────────

test("post: 작성자는 서버가 정함, 처음 값이 시트에, 응답에 목록과 같은 항목, 같은 사람이 같은 글을 다시 보내면 그대로", () => {
  const s = boot(SIX);
  const r = post(s, 0, { sid: "S99", name: "가짜", by: "가짜", scope: "사감", urgent: true, need: true });
  assert.equal(r.ok, true);
  assert.deepEqual(r.me, ME(s, 0));
  const row = s.sheet("인계").rowsOf(16)[0];
  assert.deepEqual(row.slice(0, 1).concat(row.slice(2, 15)), ["abc123def", "2026-11-25", "09:30", "태하관", "S01", "김사감", "인계 내용", "정상", "", "3", "사감", "S02,S03", "예", "예"]);
  assert.equal(row[1], stamp(NOW));
  assert.equal(row[15], s.ctx.postCell_("abc123def", "S01", "사감", "S02,S03", "예", "예"));
  assert.match(row[15], /^[0-9a-f]{16}\.[0-9a-f]{16}$/);
  const want = {
    id: "abc123def", at: stamp(NOW), date: "2026-11-25", time: "09:30", place: "태하관", sid: "S01", name: "김사감", body: "인계 내용",
    v: 3, bad: false, scope: "사감", urgent: true, need: true,
    to: [{ id: "S02", name: "이사감", on: true }, { id: "S03", name: "박사감", on: true }], adds: [], acks: [], dones: [], close: null, rev: 0
  };
  assert.deepEqual(r.item, want);
  assert.deepEqual(list(s, 1).items, [want]);
  // 응답을 잃은 재전송 — 같은 처음 값이면 ok(재계산은 하지 않음: 그 사이 명단이 바뀌어도)
  setStaff(s, 2, { st: "중지" });
  const again = post(s, 0, { scope: "사감", urgent: true, need: true, to: ["S02", "S03"] });
  assert.equal(again.ok, true);
  assert.deepEqual(again.item.to.map(x => [x.id, x.on]), [["S02", true], ["S03", false]], "지금 상태는 표시만");
  assert.equal(s.sheet("인계").rowsOf(16).length, 1);
  assert.equal(s.lock.held, s.lock.released);
});

test("post: 같은 번호에 처음 값(본문·근무지·범위·받는 사람·긴급·조치 필요) 하나라도 다르면 거절", () => {
  const s = boot(SIX);
  assert.equal(post(s, 0, { scope: "직접", to: ["S02"] }).ok, true);
  const BAD = { ok: false, error: "bad", message: "같은 번호로 다른 내용의 글이 이미 있습니다 — 다시 써 주세요" };
  for (const over of [{ body: "다른 내용" }, { place: "서현관" }, { scope: "직접", to: ["S03"] }, { scope: "직접", to: ["S02", "S03"] }, { scope: "사감" }, { urgent: true }, { need: true }]) {
    assert.deepEqual(post(s, 0, { scope: "직접", to: ["S02"], ...over }), BAD, JSON.stringify(over));
  }
  assert.equal(s.sheet("인계").rowsOf(16).length, 1);
});

test("post: 다른 사람이 같은 번호를 쓰면 숨은 글이든 아니든 같은 '다시 써 주세요'", () => {
  const s = boot(SIX);
  post(s, 0, { id: "shown001" });
  post(s, 0, { id: "hidden01", scope: "직접", to: ["S02"] });
  const a = post(s, 2, { id: "shown001" }), b = post(s, 2, { id: "hidden01" });
  assert.deepEqual(a, { ok: false, error: "bad", message: "글 번호가 겹칩니다 — 다시 써 주세요" });
  assert.deepEqual(b, a);
  assert.equal(s.sheet("인계").rowsOf(16).length, 2);
});

test("post: 이미 받은 글은 날짜가 지난 뒤 다시 보내도 ok, 새 글은 날짜 범위 검사", () => {
  const s = boot();
  assert.equal(post(s, 0, { id: "late14d", date: "2026-11-11" }).ok, true);
  s.clock.now += DAY;
  assert.equal(post(s, 0, { id: "late14d", date: "2026-11-11" }).ok, true);
  assert.equal(post(s, 1, { id: "late14d", date: "2026-11-11" }).error, "bad", "다른 사람은 여전히 겹침");
  const r = post(s, 0, { id: "late15d", date: "2026-11-11" });
  assert.equal(r.error, "bad");
  assert.match(r.message, /14일/);
  assert.equal(s.sheet("인계").rowsOf(16).length, 1);
});

test("post: 입력 검사(받는 사람 모양 포함)", () => {
  const s = boot(SIX);
  const bads = [
    ["id 짧음", { id: "ab1" }], ["id 기호", { id: "abc-1234" }], ["id 41자", { id: "a".repeat(41) }], ["id 숫자형", { id: 12345678 }],
    ["15일 전", { date: "2026-11-10" }], ["모레", { date: "2026-11-27" }], ["없는 날", { date: "2026-02-30" }], ["날짜 모양", { date: "2026/11/25" }],
    ["시각 9:30", { time: "9:30" }], ["24:00", { time: "24:00" }], ["초 포함", { time: "09:30:00" }], ["시각 없음", { time: undefined }],
    ["근무지 31자", { place: "가".repeat(31) }], ["근무지 숫자", { place: 3 }],
    ["내용 빔", { body: "" }], ["내용 공백", { body: "  \n " }], ["내용 2001자", { body: "가".repeat(2001) }], ["내용 숫자", { body: 5 }],
    ["범위 없음", { scope: undefined, to: ["S02"] }], ["범위 모름", { scope: "모두", to: ["S02"] }], ["범위 태하관", { scope: "태하관", to: ["S02"] }],
    ["받는 사람 글자", { scope: "직접", to: "S02" }], ["받는 사람 없음", { scope: "직접", to: undefined }], ["받는 사람 모양", { scope: "직접", to: ["X02"] }],
    ["받는 사람 겹침", { scope: "직접", to: ["S02", "S02"] }], ["받는 사람 숫자", { scope: "직접", to: [2] }], ["직접 21명", { scope: "직접", to: Array.from({ length: 21 }, (_, i) => "S" + (i + 10)) }],
    ["긴급 글자", { urgent: "예" }], ["조치 필요 없음", { need: undefined }], ["조치 필요 숫자", { need: 1 }]
  ];
  for (const [label, over] of bads) {
    const r = post(s, 0, over);
    assert.equal(r.error, "bad", label);
    assert.equal(typeof r.message, "string");
  }
  for (const d of [null, [], "x"]) assert.equal(req(s, 0, "post", d).error, "bad");
  assert.equal(s.sheet("인계").rowsOf(16).length, 0);
  const goods = [{ id: "a14d", date: "2026-11-11" }, { id: "a1tm", date: "2026-11-26" }, { id: "a2359", time: "23:59" }, { id: "a2000", body: "가".repeat(2000), place: "가".repeat(30) }, { id: "noplace", place: "" },
    { id: "direct01", scope: "직접", to: ["S05", "S02"] }];
  for (const d of goods) assert.equal(post(s, 0, d).ok, true, d.id);
  assert.equal(s.sheet("인계").rowsOf(16).at(-1)[12], "S02,S05", "받는 사람은 번호순으로 저장");
});

test("post: 받는 사람 재계산 — 전체·사감·교사는 지금 '사용'인 그 소속(작성자 뺌), 소속 없음은 전체에만", () => {
  const s = boot(SIX);
  assert.deepEqual(toFor(s, 0, "전체"), ["S02", "S03", "S04", "S05", "S06"]);
  assert.equal(post(s, 0, { id: "all00001" }).item.to.length, 5);
  assert.deepEqual(post(s, 0, { id: "grp00001", scope: "사감" }).item.to.map(x => x.id), ["S02", "S03"]);
  assert.deepEqual(post(s, 0, { id: "grp00002", scope: "교사" }).item.to.map(x => x.id), ["S04", "S05"]);
  assert.deepEqual(post(s, 3, { id: "grp00003", scope: "교사" }).item.to.map(x => x.id), ["S05"], "교사가 보내면 자기 뺌");
  const CHANGED = { ok: false, error: "bad", message: "받는 사람이 바뀌었습니다 — 다시 골라 주세요" };
  for (const [label, over] of [
    ["전체에서 하나 빠짐", { scope: "전체", to: ["S02", "S03", "S04", "S05"] }],
    ["전체에 작성자", { scope: "전체", to: ["S01", "S02", "S03", "S04", "S05", "S06"] }],
    ["사감에 교사", { scope: "사감", to: ["S02", "S03", "S04"] }],
    ["교사에 소속 없음", { scope: "교사", to: ["S04", "S05", "S06"] }],
    ["직접에 작성자", { scope: "직접", to: ["S01", "S02"] }],
    ["직접에 없는 ID", { scope: "직접", to: ["S02", "S99"] }]
  ]) assert.deepEqual(post(s, 0, { id: "chg" + label.length + "x", ...over }), CHANGED, label);
  // 중지된 팀원 — 묶음에서 빠지고, 직접 고를 수 없음
  setStaff(s, 2, { st: "중지" });
  assert.deepEqual(post(s, 0, { id: "stop0001", scope: "사감", to: ["S02", "S03"] }), CHANGED);
  assert.deepEqual(post(s, 0, { id: "stop0002", scope: "직접", to: ["S03"] }), CHANGED);
  assert.deepEqual(post(s, 0, { id: "stop0003", scope: "사감" }).item.to.map(x => x.id), ["S02"]);
  // 받는 사람이 0명이면 거절
  const none = { ok: false, error: "bad", message: "받는 사람이 없습니다 — 다시 골라 주세요" };
  assert.deepEqual(post(s, 1, { id: "none0001", scope: "사감", to: [] }), none, "사감 묶음에 나뿐(S03 중지)");
  assert.deepEqual(post(s, 0, { id: "none0002", scope: "직접", to: [] }), none);
  assert.deepEqual(post(s, 0, { id: "none0003", scope: "교사", to: ["S04", "S05"] }).ok, true);
  const t = boot(["혼자"]);
  assert.deepEqual(post(t, 0, { to: [] }), none, "전체가 나뿐");
});

test("post: 받는 사람 확정은 잠금 안의 명단 — 잠금을 잡는 순간 바뀐 소속·상태를 봄, 작성자가 중지되면 auth", () => {
  const s = boot(SIX);
  const to = toFor(s, 0, "사감");
  s.lock.hook = () => { setStaff(s, 1, { team: "교사" }); s.lock.hook = null; };
  assert.equal(post(s, 0, { scope: "사감", to }).message, "받는 사람이 바뀌었습니다 — 다시 골라 주세요");
  assert.equal(s.sheet("인계").rowsOf(16).length, 0);
  s.lock.hook = () => { setStaff(s, 0, { st: "중지" }); s.lock.hook = null; };
  assert.deepEqual(post(s, 0, { scope: "직접", to: ["S02"] }), { ok: false, error: "auth" });
  assert.equal(s.sheet("인계").rowsOf(16).length, 0);
});

for (const quotePrefix of [false, true]) {
  test(`post·ack: 수식처럼 시작하는 글은 막아서 저장, 목록에는 원래 글(따옴표 ${quotePrefix ? "숨김" : "보임"})`, () => {
    const s = boot(["=김사감", "이사감"], { quotePrefix });
    const texts = ["=1+1", "+1", "-1", "@a", "\tx", "\rx", "'x", "보통 글"];
    texts.forEach((t, i) => assert.equal(post(s, 0, { id: "guard" + i, body: t, place: t.slice(0, 2), need: true }).ok, true, JSON.stringify(t)));
    assert.equal(act(s, 1, "guard0", "=HYPERLINK(1)").ok, true);
    const l = list(s, 1);
    const byId = Object.fromEntries(l.items.map(x => [x.id, x]));
    texts.forEach((t, i) => {
      assert.equal(byId["guard" + i].body, quotePrefix && t === "'x" ? "x" : t, JSON.stringify(t));
      assert.equal(byId["guard" + i].name, "=김사감");
    });
    assert.equal(byId.guard0.dones[0].memo, "=HYPERLINK(1)");
    assert.deepEqual(list(s, 0).me, { id: "S01", name: "=김사감", team: "사감" });
  });
}

test("post: 잠금을 못 잡으면 busy, 쓰기가 실패하면 server — 둘 다 아무것도 안 남고 다시 보내면 됨", () => {
  const s = boot();
  s.lock.ok = false;
  const r = post(s, 0);
  assert.equal(r.error, "busy");
  assert.equal(r.me, undefined);
  s.lock.ok = true;
  assert.equal(s.sheet("인계").rowsOf(16).length, 0);
  s.sheet("인계").failWrites = 1;
  assert.deepEqual(post(s, 0), { ok: false, error: "server" });
  assert.equal(s.sheet("인계").rowsOf(16).length, 0);
  assert.equal(s.lock.held, s.lock.released, "실패해도 잠금 풂");
  assert.equal(post(s, 0).ok, true);
});

test("post: 시트 줄이 모자라면 늘려서 씀", () => {
  const s = boot(["김사감", "이사감"], { maxRows: 3 });
  for (let i = 0; i < 5; i++) assert.equal(post(s, 0, { id: "grow" + i }).ok, true);
  const sh = s.sheet("인계");
  assert.equal(sh.rowsOf(16).length, 5);
  assert.ok(sh.maxRows >= 6);
});

// ── 볼 수 있는 글(서버만 가름) ───────────────────────────────

// 김사감(S01)이 전체·사감·교사·직접(최교사) 글을 하나씩
function fourPosts(s) {
  post(s, 0, { id: "pAll0001", body: "전체 글" });
  post(s, 0, { id: "pSgm0001", body: "사감 비밀", scope: "사감" });
  post(s, 0, { id: "pTch0001", body: "교사 비밀", scope: "교사" });
  post(s, 0, { id: "pDir0001", body: "직접 비밀", scope: "직접", to: ["S04"] });
}

test("볼 수 있는 글: 전체는 모두, 그 밖은 작성자와 받는 사람만", () => {
  const s = boot(SIX);
  fourPosts(s);
  const want = { 0: ["pAll0001", "pSgm0001", "pTch0001", "pDir0001"], 1: ["pAll0001", "pSgm0001"], 2: ["pAll0001", "pSgm0001"],
    3: ["pAll0001", "pTch0001", "pDir0001"], 4: ["pAll0001", "pTch0001"], 5: ["pAll0001"] };
  for (const [who, w] of Object.entries(want)) assert.deepEqual(ids(list(s, Number(who))).sort(), [...w].sort(), s.staff[who].name);
});

test("볼 수 있는 글: 숨은 글은 응답 어디에도 한 글자도 없음(본문·번호·받는 사람·확인·조치 완료·더함·숫자)", () => {
  const s = boot(SIX);
  fourPosts(s);
  post(s, 0, { id: "pNeed001", body: "조치 비밀", scope: "직접", to: ["S02"], need: true });
  req(s, 3, "ack", { id: "pDir0001", kind: "ack" });
  assert.equal(act(s, 1, "pNeed001", "처리 비밀").ok, true);
  req(s, 0, "addto", { id: "pDir0001", req: "addreq0001", ids: ["S05"] });
  const l = list(s, 5);
  const raw = JSON.stringify(l);
  for (const leak of ["pSgm0001", "pTch0001", "pDir0001", "pNeed001", "사감 비밀", "교사 비밀", "직접 비밀", "조치 비밀", "처리 비밀", "addreq0001"]) {
    assert.ok(!raw.includes(leak), "새어 나감: " + leak);
  }
  assert.deepEqual(ids(l), ["pAll0001"]);
  assert.equal(l.openMore, undefined);
});

test("볼 수 있는 글: 올린 뒤 소속·상태가 바뀌거나 새 팀원이 와도 누가 보는지는 그대로(전체는 모두)", () => {
  const s = boot(SIX);
  fourPosts(s);
  setStaff(s, 1, { team: "교사" });
  assert.deepEqual(ids(list(s, 1)).sort(), ["pAll0001", "pSgm0001"], "소속이 바뀌어도 사감 글은 보이고 교사 글은 안 보임");
  setStaff(s, 2, { st: "중지" });
  assert.equal(list(s, 2).error, "auth");
  setStaff(s, 2, { st: "사용" });
  assert.deepEqual(ids(list(s, 2)).sort(), ["pAll0001", "pSgm0001"]);
  s.sheet("사감").put(8, ["", "새사감", "", "", "", "사감"]);
  s.ctx.issueCodes();
  const nu = s.sheet("사감").rowsOf(6)[6];
  const l = s.call({ op: "list", code: nu[2] });
  assert.deepEqual(ids(l), ["pAll0001"], "새 사감은 그전의 사감 글을 못 봄");
});

test("볼 수 있는 글: 판 3 칸이 깨지거나 시트에서 손대면 작성자만(전원 공개로 넘기지 않음), 작성자를 확인할 수 없으면 아무도 못 봄", () => {
  // 작성자 지문(검증 칸 뒤쪽)은 맞음 — 검증된 작성자만 깨진 글로 봄
  const authorOnly = [
    ["범위를 전체로", r => { r[11] = "전체"; }], ["범위 빔", r => { r[11] = ""; }], ["범위 모름", r => { r[11] = "태하관"; }],
    ["받는 사람 바꿈", r => { r[12] = "S02,S06"; }], ["받는 사람 빔", r => { r[12] = ""; }], ["받는 사람 순서", r => { r[12] = "S03,S02"; }], ["받는 사람에 작성자", r => { r[12] = "S01,S02"; }],
    ["긴급 바꿈", r => { r[13] = "예"; }], ["긴급 이상", r => { r[13] = "네"; }], ["조치 필요 바꿈", r => { r[14] = "예"; }],
    ["검증 앞쪽만 바꿈", r => { r[15] = "0000000000000000." + r[15].split(".")[1]; }],
    ["판 빔", r => { r[10] = ""; }], ["판 4", r => { r[10] = "4"; }], ["판 2인데 새 칸 있음", r => { r[10] = "2"; }]
  ];
  // 작성자를 확인할 수 없음(F열·글 번호와 지문이 안 맞음) — 작성자에게도, F열의 사람에게도 본문·글 작업 없음(감사 지적)
  const nobody = [
    ["검증 바꿈", r => { r[15] = "0000000000000000"; }], ["검증 빔", r => { r[15] = ""; }], ["검증 칸 셋", r => { r[15] += ".abc"; }],
    ["작성자 지문만 바꿈", r => { r[15] = r[15].split(".")[0] + ".0000000000000000"; }],
    ["작성자를 받는 사람 아닌 팀원으로(F열)", r => { r[5] = "S06"; r[6] = "한팀원"; }],
    ["다른 옛 글의 판·검증 칸 붙임", r => { r[10] = "2"; r[11] = r[12] = r[13] = r[14] = ""; r[15] = OWN("oldpost9", "S01"); }]
  ];
  for (const [label, mut, seeing] of [...authorOnly.map(c => [...c, 0]), ...nobody.map(c => [...c, -1])]) {
    const s = boot(SIX);
    post(s, 0, { id: "pSgm0001", scope: "사감" });
    const sh = s.sheet("인계"), row = sh.rowsOf(16)[0];
    mut(row);
    sh.put(2, row);
    for (let who = 0; who < 6; who++) {
      const l = list(s, who);
      if (who === seeing) {
        assert.deepEqual(ids(l), ["pSgm0001"], label + " — 작성자는 봄");
        assert.equal(l.items[0].bad, true, label);
        assert.deepEqual([l.items[0].scope, l.items[0].to, l.items[0].urgent, l.items[0].need], ["", [], false, false], label);
      } else assert.deepEqual(ids(l), [], label + " — " + s.staff[who].name);
    }
    if (seeing >= 0) continue;
    // 아무도 작성자가 아님 — 원래 작성자·F열의 사람 모두 삭제·더하기·조치·끝내기가 "없는 글", 시트는 그대로
    const writes = sh.writes + s.sheet("확인").writes;
    for (const who of [0, 5]) {
      assert.equal(req(s, who, "withdraw", { id: "pSgm0001" }).message, "없는 글입니다", label);
      assert.equal(req(s, who, "addto", { id: "pSgm0001", req: "addreq0001", ids: ["S04"] }).message, "없는 글입니다", label);
      assert.equal(act(s, who, "pSgm0001", "끝").message, "없는 글입니다", label);
      assert.equal(req(s, who, "close", { id: "pSgm0001", req: RQ("c"), memo: "끝" }).message, "없는 글입니다", label);
    }
    assert.equal(sh.writes + s.sheet("확인").writes, writes, label);
  }
  // 옛 글(전환 때 표시 — 판 "2", 새 칸 빔, 검증 칸은 작성자 지문)은 작성자만 봄(결정 13)
  const t = boot(SIX);
  t.sheet("인계").put(2, HO({ id: "oldpost1" }));
  for (let who = 0; who < 6; who++) assert.deepEqual(ids(list(t, who)), who === 0 ? ["oldpost1"] : []);
  assert.deepEqual(J(list(t, 0).items[0]), { id: "oldpost1", at: stamp(NOW), date: "2026-11-25", time: "09:00", place: "", sid: "S01", name: "김사감", body: "내용",
    v: 2, bad: false, scope: "", urgent: false, need: false, to: [], adds: [], acks: [], dones: [], close: null, rev: 0 });
  // 옛 글의 F열을 바꾸면 아무도 못 봄
  t.sheet("인계").put(2, HO({ id: "oldpost1", sid: "S02", name: "이사감", check: OWN("oldpost1", "S01") }));
  for (let who = 0; who < 6; who++) assert.deepEqual(ids(list(t, who)), [], "옛 글 F열 바꿈 — " + who);
});

// ── 확인(조치·끝내기는 handover-done.test.mjs) ──────────────────────────────────────────

test("ack 확인: 판 3은 받는 사람만, 작성자 안 됨, 숨은 글은 '없는 글'(없는 번호와 같은 답), 두 번은 한 줄", () => {
  const s = boot(SIX);
  fourPosts(s);
  assert.equal(req(s, 1, "ack", { id: "pSgm0001", kind: "ack" }).ok, true);
  assert.equal(req(s, 1, "ack", { id: "pSgm0001", kind: "ack", memo: "" }).ok, true);
  assert.deepEqual(req(s, 0, "ack", { id: "pSgm0001", kind: "ack" }), { ok: false, error: "bad", message: "내 글은 확인하지 않습니다" });
  const NONE = { ok: false, error: "bad", message: "없는 글입니다" };
  assert.deepEqual(req(s, 3, "ack", { id: "pSgm0001", kind: "ack" }), NONE);
  assert.deepEqual(req(s, 3, "ack", { id: "nothere1", kind: "ack" }), NONE);
  assert.equal(s.sheet("확인").rowsOf(6).length, 1);
  // 전체 글 — 올린 뒤 온 팀원은 보기만(확인 요청 대상이 아님)
  s.sheet("사감").put(8, ["", "새사감", "", "", "", "사감"]);
  s.ctx.issueCodes();
  const nu = s.sheet("사감").rowsOf(6)[6];
  assert.deepEqual(s.call({ op: "ack", code: nu[2], data: { id: "pAll0001", kind: "ack" } }), { ok: false, error: "bad", message: "받는 사람만 확인합니다" });
  const it = list(s, 0).items.find(x => x.id === "pSgm0001");
  assert.deepEqual(it.acks, [{ sid: "S02", name: "이사감", at: stamp(NOW) }]);
  assert.deepEqual([it.dones, it.close], [[], null]);
});

test("ack: 입력 검사·취소된 글(볼 수 있는지 먼저)", () => {
  const s = boot(SIX);
  fourPosts(s);
  for (const d of [{ id: "pSgm0001", kind: "constructor" }, { id: "pSgm0001", kind: "확인" }, { id: "pSgm0001" }, { id: "pSgm0001", kind: "ack", memo: "메모" },
    { id: "pSgm0001", kind: "done", memo: "가".repeat(201) }, { id: "pSgm0001", kind: "done", memo: 3 }, { id: "x", kind: "ack" }, null]) {
    assert.equal(req(s, 1, "ack", d).error, "bad", JSON.stringify(d));
  }
  req(s, 0, "withdraw", { id: "pSgm0001" });
  assert.equal(req(s, 1, "ack", { id: "pSgm0001", kind: "ack" }).ok, true, "볼 수 있던 사람은 그대로 ok");
  assert.equal(req(s, 3, "ack", { id: "pSgm0001", kind: "ack" }).message, "없는 글입니다", "숨은 글은 취소돼도 '없는 글'");
  assert.equal(s.sheet("확인").rowsOf(6).length, 0, "취소된 글에는 쓰지 않음");
});

test("ack 옛 글: 작성자만 보므로 확인할 사람이 없음(다른 팀원은 '없는 글'), 조치·끝내기는 받지 않음, 옛 기록은 붙이지 않음(결정 13)", () => {
  const s = boot(SIX);
  s.sheet("인계").put(2, HO({ id: "oldpost1" }));
  const writes = s.sheet("확인").writes;
  assert.equal(req(s, 5, "ack", { id: "oldpost1", kind: "ack" }).message, "없는 글입니다");
  assert.equal(req(s, 0, "ack", { id: "oldpost1", kind: "ack" }).message, "내 글은 확인하지 않습니다");
  assert.deepEqual(req(s, 0, "close", { id: "oldpost1", req: RQ("c"), memo: "끝" }), { ok: false, error: "bad", message: "이 글은 끝낼 수 없습니다" });
  assert.equal(act(s, 1, "oldpost1", "끝").message, "없는 글입니다");
  assert.equal(req(s, 0, "ack", { id: "oldpost1", kind: "done", memo: "" }).message, "조치는 [조치했어요]로 보냅니다 — 앱을 새로 고쳐 주세요");
  assert.equal(s.sheet("확인").writes, writes);
  // 옛 판의 확인·조치 기록은 작성자 화면에도 붙이지 않음(누가 확인했는지도 받는 사람 정보)
  s.sheet("확인").put(3, ["oldpost1", "S03", "박사감", "조치 완료", stamp(NOW - 2000), "먼저"]);
  s.sheet("확인").put(4, ["oldpost1", "S02", "이사감", "확인", stamp(NOW - 1000), ""]);
  const it = list(s, 0).items[0];
  assert.deepEqual([it.id, it.acks, it.dones, it.close], ["oldpost1", [], [], null]);
});

test("저장 뒤 flush 실패 — 응답은 서버 오류, 잠금은 풀리고, 다시 보내면 같은 한 건(글·조치·끝내기·확인·더하기, 감사 지적 #34)", () => {
  const s = boot(SIX);
  const fails = r => assert.deepEqual(r, { ok: false, error: "server" });
  // 글 — 줄은 이미 들어갔고 앱은 응답을 못 받음 → 같은 번호로 다시 보내면 ok(같은 사람·같은 처음 값), 줄은 한 줄
  s.failFlush = 1;
  fails(post(s, 0, { id: "need0001", scope: "사감", need: true }));
  assert.equal(s.lock.cur, null);
  const p = post(s, 0, { id: "need0001", scope: "사감", need: true });
  assert.equal(p.ok, true);
  assert.equal(p.item.id, "need0001");
  assert.equal(s.sheet("인계").rowsOf(16).filter(r => r[0] === "need0001").length, 1);
  // 조치 — 같은 요청 번호로 다시 보내면 같은 결과(확인 줄과 조치 줄이 한 번에 들어감)
  s.failFlush = 1;
  fails(act(s, 1, "need0001", "끝"));
  const d = act(s, 1, "need0001", "끝");
  assert.deepEqual(d.item.dones, [{ sid: "S02", name: "이사감", at: stamp(NOW), memo: "끝", ph: [] }]);
  // 끝내기
  s.failFlush = 1;
  fails(req(s, 0, "close", { id: "need0001", req: RQ("cl"), memo: "마무리" }));
  assert.deepEqual(req(s, 0, "close", { id: "need0001", req: RQ("cl"), memo: "마무리" }).item.close, { sid: "S01", name: "김사감", at: stamp(NOW), memo: "마무리" });
  // 확인
  s.failFlush = 1;
  fails(req(s, 2, "ack", { id: "need0001", kind: "ack" }));
  assert.equal(req(s, 2, "ack", { id: "need0001", kind: "ack" }).ok, true);
  // 더하기 — 같은 요청 번호로 다시 보내면 ok
  s.failFlush = 1;
  fails(req(s, 0, "addto", { id: "need0001", req: "REQ00000001", ids: ["S04"] }));
  const a = req(s, 0, "addto", { id: "need0001", req: "REQ00000001", ids: ["S04"] });
  assert.equal(a.ok, true);
  assert.ok(a.item.to.some(x => x.id === "S04"));
  const rows = s.sheet("확인").rowsOf(6);
  assert.equal(rows.filter(r => r[3] === "조치 완료").length, 1);
  assert.equal(rows.filter(r => r[3] === "끝냄").length, 1);
  assert.equal(rows.filter(r => r[3] === "확인").length, 2, "조치와 함께 든 확인 + 따로 누른 확인");
  assert.equal(rows.filter(r => r[3] === "더함").length, 1);
  assert.equal(s.lock.held, s.lock.released);
  assert.equal(s.lock.cur, null);
});

test("취소된 글 — 권한이 없는 확인·조치·끝내기·더하기는 취소됐어도 거절, 권한이 있으면 ok(아무것도 쓰지 않음)(삭제와 같은 순서, 제미나이)", () => {
  const s = boot(SIX);
  post(s, 0, { id: "allNeed1", scope: "전체", need: true });
  assert.equal(req(s, 0, "withdraw", { id: "allNeed1" }).ok, true);
  // 올린 뒤 온 팀원 — 전체 글이라 볼 수는 있지만 받는 사람이 아님
  s.sheet("사감").put(8, ["", "새사감", "", "", "", "사감"]);
  s.ctx.issueCodes();
  const late = s.sheet("사감").rowsOf(6)[6][2];
  const as = (op, data) => s.call({ op, code: late, data });
  assert.deepEqual(as("ack", { id: "allNeed1", kind: "ack" }), { ok: false, error: "bad", message: "받는 사람만 확인합니다" });
  assert.deepEqual(as("act", { id: "allNeed1", req: RQ("late"), memo: "끝" }), { ok: false, error: "bad", message: "받는 사람만 조치를 적습니다" });
  assert.deepEqual(as("close", { id: "allNeed1", req: RQ("late"), memo: "끝" }), { ok: false, error: "forbidden", message: "작성자만 끝낼 수 있습니다" });
  assert.deepEqual(req(s, 0, "ack", { id: "allNeed1", kind: "ack" }), { ok: false, error: "bad", message: "내 글은 확인하지 않습니다" });
  assert.deepEqual(req(s, 1, "addto", { id: "allNeed1", req: "REQ00000001", ids: ["S03"] }), { ok: false, error: "forbidden", message: "작성자만 받는 사람을 더할 수 있습니다" });
  // 권한이 있으면 ok, 쓰지 않음
  const okOnly = r => [r.ok, r.error, r.done, r.item];
  assert.deepEqual(okOnly(req(s, 1, "ack", { id: "allNeed1", kind: "ack" })), [true, undefined, undefined, undefined]);
  assert.deepEqual(okOnly(act(s, 1, "allNeed1", "끝")), [true, undefined, undefined, undefined]);
  assert.deepEqual(okOnly(req(s, 0, "close", { id: "allNeed1", req: RQ("c"), memo: "끝" })), [true, undefined, undefined, undefined]);
  assert.deepEqual(okOnly(req(s, 0, "addto", { id: "allNeed1", req: "REQ00000001", ids: ["S03"] })), [true, undefined, undefined, undefined]);
  assert.equal(s.sheet("확인").rowsOf(6).length, 0);
});

// ── 받는 사람 더하기 ────────────────────────────────────────

test("addto: 작성자만 더함 — 확인 탭 한 줄(받는 사람 칸은 처음 값 그대로), 더해진 사람은 보고 확인·조치 가능", () => {
  const s = boot(SIX);
  post(s, 0, { id: "pDir0001", scope: "직접", to: ["S04"], need: true });
  assert.deepEqual(ids(list(s, 5)), []);
  const r = req(s, 0, "addto", { id: "pDir0001", req: "addreq0001", ids: ["S06", "S02"] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.item.to.map(x => x.id), ["S04", "S02", "S06"]);
  assert.deepEqual(r.item.adds, [{ at: stamp(NOW), ids: ["S02", "S06"] }]);
  assert.equal(s.sheet("인계").rowsOf(16)[0][12], "S04", "받는 사람 칸은 그대로");
  const rows = s.sheet("확인").rowsOf(6);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].slice(0, 4), ["pDir0001", "S01", "김사감", "더함"]);
  assert.match(rows[0][5], /^addreq0001\|S02,S06\|[0-9a-f]{16}$/);
  assert.deepEqual(ids(list(s, 5)), ["pDir0001"]);
  assert.deepEqual(list(s, 5).items[0], r.item);
  assert.equal(req(s, 5, "ack", { id: "pDir0001", kind: "ack" }).ok, true);
  assert.equal(act(s, 5, "pDir0001", "끝").ok, true);
  // 같은 요청 번호 재전송은 그대로, 다른 사람이면 거절
  assert.equal(req(s, 0, "addto", { id: "pDir0001", req: "addreq0001", ids: ["S02", "S06"] }).ok, true);
  assert.equal(req(s, 0, "addto", { id: "pDir0001", req: "addreq0001", ids: ["S03"] }).message, "같은 요청 번호로 다른 팀원을 더했습니다 — 다시 골라 주세요");
  assert.equal(s.sheet("확인").rowsOf(6).filter(x => x[3] === "더함").length, 1);
});

test("addto: 권한·거절 — 받는 사람(볼 수 있음)은 forbidden, 숨은 글은 '없는 글', 전체·옛 글·나·중지·이미 받는 사람·20명 넘음", () => {
  const s = boot(SIX);
  fourPosts(s);
  s.sheet("인계").put(6, HO({ id: "oldpost1" }));
  const add = (who, id, list, rq = "req" + Math.random().toString(36).slice(2, 10)) => req(s, who, "addto", { id, req: rq, ids: list });
  assert.deepEqual(add(3, "pDir0001", ["S05"]), { ok: false, error: "forbidden", message: "작성자만 받는 사람을 더할 수 있습니다" });
  assert.equal(add(5, "pDir0001", ["S05"]).message, "없는 글입니다");
  assert.equal(add(0, "pAll0001", ["S06"]).message, "전체 글은 이미 팀원 모두가 봅니다");
  assert.equal(add(0, "oldpost1", ["S06"]).message, "받는 사람을 더할 수 없는 글입니다");
  assert.equal(add(0, "pDir0001", ["S01"]).message, "더할 수 없는 팀원이 있습니다 — 다시 골라 주세요");
  assert.equal(add(0, "pDir0001", ["S99"]).message, "더할 수 없는 팀원이 있습니다 — 다시 골라 주세요");
  setStaff(s, 5, { st: "중지" });
  assert.equal(add(0, "pDir0001", ["S06"]).message, "더할 수 없는 팀원이 있습니다 — 다시 골라 주세요");
  assert.equal(add(0, "pDir0001", ["S04"]).message, "이미 받는 사람인 팀원이 있습니다 — 다시 골라 주세요");
  for (const bad of [{ id: "pDir0001", req: "short", ids: ["S05"] }, { id: "pDir0001", req: "reqabc123", ids: [] }, { id: "pDir0001", req: "reqabc123", ids: ["S05", "S05"] },
    { id: "pDir0001", req: "reqabc123", ids: "S05" }, { id: "x", req: "reqabc123", ids: ["S05"] }, null]) {
    assert.equal(req(s, 0, "addto", bad).error, "bad", JSON.stringify(bad));
  }
  assert.equal(s.sheet("확인").rowsOf(6).length, 0);
  // 더하는 사람은 처음 명단과 따로 모두 20명까지(설계 4 — 직접 20명 + 더함 20명)
  const big = boot(Array.from({ length: 45 }, (_, i) => "팀원" + i));
  const all = toFor(big, 0, "전체");
  post(big, 0, { id: "big00001", scope: "직접", to: all.slice(0, 20) });
  assert.equal(req(big, 0, "addto", { id: "big00001", req: "reqbig0002", ids: all.slice(20, 35) }).ok, true, "처음 20명이어도 더할 수 있음");
  assert.equal(req(big, 0, "addto", { id: "big00001", req: "reqbig0003", ids: all.slice(35, 41) }).message, "더하는 사람은 모두 20명까지입니다");
  const r4 = req(big, 0, "addto", { id: "big00001", req: "reqbig0004", ids: all.slice(35, 40) });
  assert.deepEqual([r4.ok, r4.item.to.length], [true, 40]);
  // 시트에 손으로 넣은(검증 값이 맞는) 21번째 더함 줄은 받지 않음 — 목록·명단이 같은 기준
  const at = stamp(big.clock.now), idsS = all[40], rq = "reqbig0005";
  big.sheet("확인").put(big.sheet("확인").getLastRow() + 1, ["big00001", "S01", "팀원0", "더함", at, rq + "|" + idsS + "|" + big.ctx.addCheck_("big00001", "S01", rq, idsS), "", ""]);
  assert.equal(req(big, 0, "list", {}).items.find(x => x.id === "big00001").to.length, 40);
  // 묶음 50명 + 더함 20명 = 70명까지(설계 4) — 70번째 더한 사람도 목록에서 그 글을 봄
  const grp = boot(Array.from({ length: 75 }, (_, i) => (i < 51 ? "사감" + i : ["교사" + i, "교사"])));
  const g = toFor(grp, 0, "사감"), t = toFor(grp, 0, "교사");
  assert.equal(g.length, 50);
  assert.equal(post(grp, 0, { id: "grp00001", scope: "사감", to: g }).ok, true);
  assert.equal(req(grp, 0, "addto", { id: "grp00001", req: "reqgrp0001", ids: t.slice(0, 20) }).ok, true);
  assert.equal(req(grp, 0, "addto", { id: "grp00001", req: "reqgrp0002", ids: t.slice(20, 21) }).message, "더하는 사람은 모두 20명까지입니다");
  assert.equal(req(grp, 0, "list", {}).items.find(x => x.id === "grp00001").to.length, 70);
  assert.ok(req(grp, 69, "list", {}).items.some(x => x.id === "grp00001"));
});

test("addto: 시트에서 손댄 더함 줄·다른 사람 이름의 더함 줄은 무시, 취소된 글은 ok만, 쓰기 실패는 반쪽 없음", () => {
  const s = boot(SIX);
  post(s, 0, { id: "pDir0001", scope: "직접", to: ["S04"] });
  req(s, 0, "addto", { id: "pDir0001", req: "addreq0001", ids: ["S06"] });
  const ak = s.sheet("확인"), row = ak.rowsOf(6)[0];
  ak.put(2, [...row.slice(0, 5), row[5].replace("S06", "S05")]);
  assert.deepEqual(ids(list(s, 4)), [], "검증이 맞지 않는 더함 줄로는 못 봄");
  assert.deepEqual(ids(list(s, 5)), []);
  // 검증 값은 작성자 기준으로 맞지만 사감 ID 칸만 다른 사람 — 그래도 무시
  ak.put(3, ["pDir0001", "S04", "최교사", "더함", stamp(NOW), "addreq0002|S05|" + s.ctx.addCheck_("pDir0001", "S01", "addreq0002", "S05")]);
  assert.deepEqual(ids(list(s, 4)), [], "작성자가 아닌 사람 이름의 더함 줄은 무시");
  s.sheet("확인").failWrites = 1;
  assert.deepEqual(req(s, 0, "addto", { id: "pDir0001", req: "addreq0003", ids: ["S02"] }), { ok: false, error: "server" });
  assert.deepEqual(ids(list(s, 1)), [], "쓰기 실패면 아무도 더해지지 않음");
  req(s, 0, "withdraw", { id: "pDir0001" });
  const n = ak.rowsOf(6).length;
  assert.equal(req(s, 0, "addto", { id: "pDir0001", req: "addreq0004", ids: ["S02"] }).ok, true);
  assert.equal(ak.rowsOf(6).length, n, "취소된 글에는 쓰지 않음");
});

// ── 삭제(공유 취소) ─────────────────────────────────────────

test("withdraw: 작성자만, 숨은 글은 '없는 글', 두 번 해도 같음, 목록에서 빠짐", () => {
  const s = boot(SIX);
  fourPosts(s);
  const f = req(s, 1, "withdraw", { id: "pSgm0001" });
  assert.equal(f.error, "forbidden");
  assert.match(f.message, /작성자만/);
  assert.deepEqual(req(s, 3, "withdraw", { id: "pSgm0001" }), { ok: false, error: "bad", message: "없는 글입니다" }, "숨은 글은 존재를 드러내지 않음");
  assert.match(req(s, 0, "withdraw", { id: "nothere1" }).message, /없는 글/);
  assert.equal(req(s, 0, "withdraw", { id: "bad-id" }).error, "bad");
  assert.equal(req(s, 0, "withdraw", { id: "pSgm0001" }).ok, true);
  assert.deepEqual(s.sheet("인계").rowsOf(16)[1].slice(8, 10), ["취소", stamp(NOW)]);
  s.clock.now = NOW + 60000;
  assert.equal(req(s, 0, "withdraw", { id: "pSgm0001" }).ok, true);
  assert.deepEqual(s.sheet("인계").rowsOf(16)[1].slice(8, 10), ["취소", stamp(NOW)], "두 번째는 시각을 바꾸지 않음");
  assert.deepEqual(ids(list(s, 1)), ["pAll0001"]);
  assert.deepEqual(post(s, 0, { id: "pSgm0001", scope: "사감", body: "사감 비밀" }), { ok: true, gone: true, me: ME(s, 0) }, "같은 번호 다시 보내기는 ok·gone만(되살리지 않음, 앱은 화면에 만들어 넣지 않음)");
  assert.deepEqual(ids(list(s, 1)), ["pAll0001"]);
});

// ── 목록 ────────────────────────────────────────────────────

test("list: 14일 안·최신순·첫 줄 우선·이상한 줄 건너뜀", () => {
  const s = boot();
  const sh = s.sheet("인계");
  const rows = [
    HO({ id: "old15day", at: stamp(NOW - 15 * DAY) }),
    HO({ id: "in13days", at: stamp(NOW - 13 * DAY) }),
    HO({ id: "newest01", at: stamp(NOW - 1000) }),
    HO({ id: "dupfirst", at: stamp(NOW - 2 * DAY), body: "처음" }),
    HO({ id: "dupfirst", at: stamp(NOW - DAY), body: "나중" }),
    HO({ id: "wdfirst1", st: "취소" }),
    HO({ id: "wdfirst1", body: "되살림 시도" }),
    HO({ id: "badat001", at: "2026-11-25 12:00" }),
    HO({ id: "bad-id01" }),
    HO({ id: "stweird1", st: "보류" }),
    HO({ id: "constructor", at: stamp(NOW - 3 * DAY) }),
    HO({ id: "toString", at: stamp(NOW - 4 * DAY) })
  ];
  rows.forEach((r, i) => sh.put(i + 2, r));
  const l = list(s, 0);
  assert.deepEqual(ids(l), ["newest01", "dupfirst", "constructor", "toString", "in13days"]);
  assert.equal(l.items[1].body, "처음");
});

test("list: 확인 줄 — 목록에 있는 글만, 종류·ID 이상한 줄과 겹친 줄은 뺌, 조치는 받는 사람마다 따로 첫 한 건", () => {
  const s = boot();
  s.sheet("인계").put(2, HO3(s, { id: "constructor", at: stamp(NOW - 1000), scope: "직접", to: "S02", need: "예" }));
  const ak = s.sheet("확인");
  [["constructor", "S02", "이사감", "확인", stamp(NOW), ""],
    ["constructor", "S02", "이사감", "확인", stamp(NOW), ""],
    ["constructor", "S02", "이사감", "조치 완료", stamp(NOW), "끝"],
    ["constructor", "S02", "이사감", "constructor", stamp(NOW), ""],
    ["constructor", "X2", "이사감", "확인", stamp(NOW), ""],
    ["toString", "S02", "이사감", "확인", stamp(NOW), ""],
    ["__proto__", "S02", "이사감", "확인", stamp(NOW), ""]].forEach((r, i) => ak.put(i + 2, r));
  const it = list(s, 0).items[0];
  assert.deepEqual(it.acks, [{ sid: "S02", name: "이사감", at: stamp(NOW) }]);
  assert.deepEqual(it.dones, [{ sid: "S02", name: "이사감", at: stamp(NOW), memo: "끝", ph: [] }]);
});

test("list: 최근 글은 합계 400개까지, 최신 것", () => {
  const s = boot();
  const sh = s.sheet("인계");
  for (let i = 0; i < 405; i++) sh.put(i + 2, HO({ id: "bulk" + String(i).padStart(4, "0"), at: stamp(NOW - i * 60000) }));
  const items = list(s, 0).items;
  assert.equal(items.length, 400);
  assert.equal(items[0].id, "bulk0000");
  assert.equal(items[399].id, "bulk0399");
});

test("list: 볼 수 있는 미조치는 나이와 상관없이 먼저(150개까지 — 넘으면 openMore), 나머지를 최근 글로 채움, 조치 완료되면 14일 기준", () => {
  const s = boot(SIX);
  const sh = s.sheet("인계");
  let r = 2;
  for (let i = 0; i < 152; i++) sh.put(r++, HO3(s, { id: "open" + String(i).padStart(4, "0"), at: stamp(NOW - 30 * DAY - i * 60000), scope: "직접", to: "S02", need: "예" }));
  sh.put(r++, HO3(s, { id: "hidopen1", at: stamp(NOW - 30 * DAY), scope: "직접", to: "S03", need: "예" }));
  sh.put(r++, HO3(s, { id: "donepost", at: stamp(NOW - 30 * DAY), scope: "직접", to: "S02", need: "예" }));
  s.sheet("확인").put(2, ["donepost", "S02", "이사감", "조치 완료", stamp(NOW), ""]);
  for (let i = 0; i < 300; i++) sh.put(r++, HO3(s, { id: "rcnt" + String(i).padStart(4, "0"), at: stamp(NOW - i * 60000), scope: "직접", to: "S02" }));
  const l = list(s, 1);
  assert.equal(l.items.length, 400);
  assert.equal(l.openMore, true);
  assert.equal(l.items.filter(x => x.id.startsWith("open")).length, 150);
  assert.equal(l.items.filter(x => x.id.startsWith("rcnt")).length, 250);
  assert.ok(!ids(l).includes("donepost"), "조치 완료된 오래된 글은 빠짐");
  assert.ok(ids(l).includes("open0000") && !ids(l).includes("open0151"), "미조치도 최신 것부터");
  // 숨은 미조치는 숫자에도 없음 — 박사감에게는 hidopen1 하나뿐
  const p = list(s, 2);
  assert.equal(p.openMore, undefined);
  assert.deepEqual(p.items.filter(x => x.v === 3).map(x => x.id), ["hidopen1"]);
});

test("list: 팀원(지금 '사용'만, 이름·소속)·자주 쓰는 문장을 함께, 응답 직전에 팀원 다시 확인", () => {
  const s = boot(SIX);
  setStaff(s, 4, { st: "중지" });
  const l = list(s, 0);
  assert.deepEqual(l.team, [{ id: "S01", name: "김사감", team: "사감" }, { id: "S02", name: "이사감", team: "사감" }, { id: "S03", name: "박사감", team: "사감" },
    { id: "S04", name: "최교사", team: "교사" }, { id: "S06", name: "한팀원", team: "" }]);
  assert.deepEqual(l.phrases, [{ cat: "순찰", text: "순찰 이상 없음" }, { cat: "시설", text: "시설팀 접수 필요" }, { cat: "일반", text: "확인 부탁드립니다" }]);
  // 목록을 만드는 도중(문장 탭을 읽는 순간) 중지되면 글을 주지 않음
  post(s, 0, { id: "pAll0001" });
  s.ss.onGet = n => { if (n === "문장") { setStaff(s, 1, { st: "중지" }); s.ss.onGet = null; } };
  assert.deepEqual(list(s, 1), { ok: false, error: "auth" });
});

test("문장 탭: 글자 칸만, 분류 10자·문장 100자·분류 8개·문장 40개까지, 빈 줄·겹침·수식 건너뜀, 탭이 없으면 빈 목록", () => {
  const s = boot();
  const ph = s.sheet("문장");
  ph.deleteRows(2, 3);
  // =로 시작하는 칸은 한 번 읽기로 수식과 가를 수 없어 건너뜀(수식 결과를 내보내지 않음 — 감사 지적)
  const rows = [["순찰", "이상 없음"], ["", "분류 빔"], ["순찰", ""], ["가".repeat(11), "분류 11자"], ["일반", "가".repeat(101)], ["일반", "가".repeat(100)], ["순찰", "이상 없음"], ["  일반 ", " 앞뒤 공백 "], ["일반", "=1+1처럼 보이는 글"]];
  for (let c = 0; c < 9; c++) rows.push(["분류" + c, "문장" + c]);
  rows.forEach((r, i) => ph.put(i + 2, r));
  ph.put(rows.length + 2, ["수식", "이상 없음 수식"]);
  ph.putFormula(rows.length + 2, 2, "=A2", "이상 없음 수식");
  const got = list(s, 0).phrases;
  assert.deepEqual(got.slice(0, 4), [{ cat: "순찰", text: "이상 없음" }, { cat: "일반", text: "가".repeat(100) }, { cat: "일반", text: "앞뒤 공백" }, { cat: "분류0", text: "문장0" }]);
  assert.deepEqual([...new Set(got.map(x => x.cat))], ["순찰", "일반", "분류0", "분류1", "분류2", "분류3", "분류4", "분류5"], "분류는 8개까지");
  assert.ok(!got.some(x => x.cat === "수식"));
  // 40개까지
  const t = boot();
  t.sheet("문장").deleteRows(2, 3);
  for (let i = 0; i < 45; i++) t.sheet("문장").put(i + 2, ["일반", "문장" + i]);
  assert.equal(list(t, 0).phrases.length, 40);
  t.ss.sheets.delete("문장");
  const l = list(t, 0);
  assert.equal(l.ok, true);
  assert.deepEqual(l.phrases, []);
});

// ── 보관 정리 ───────────────────────────────────────────────

function fillCleanup(s, oldN, newN, interleave = false) {
  const sh = s.sheet("인계"), ak = s.sheet("확인");
  const out = [];
  for (let i = 0; i < oldN + newN; i++) {
    const old = interleave ? i % 2 === 0 && i / 2 < oldN : i < oldN;
    const id = (old ? "old" : "new") + String(i).padStart(4, "0");
    out.push(id);
    sh.put(i + 2, HO({ id, at: stamp(old ? NOW - 400 * DAY : NOW - DAY) }));
    ak.put(i + 2, [id, "S02", "이사감", "확인", stamp(old ? NOW - 400 * DAY : NOW - DAY), ""]);
  }
  return out;
}

test("cleanupOld: 1년 지난 인계와 그 확인만 지움, 날짜 이상한 줄·남는 인계의 확인·부모 없는 확인은 둠", () => {
  const s = boot();
  fillCleanup(s, 3, 30, true);
  s.sheet("인계").put(35, HO({ id: "weirdat1", at: "모름" }));
  s.sheet("인계").put(36, HO({ id: "feb30at1", at: "2025-02-30T09:00:00+09:00" }));
  s.sheet("인계").put(37, HO({ id: "hour25at", at: "2025-01-10T25:00:00+09:00" }));
  s.sheet("확인").put(35, ["new0010", "S02", "이사감", "확인", stamp(NOW - 400 * DAY), ""]);
  s.sheet("확인").put(36, ["weirdat1", "S02", "이사감", "확인", stamp(NOW - 400 * DAY), ""]);
  s.sheet("확인").put(37, ["feb30at1", "S02", "이사감", "조치 완료", stamp(NOW - 400 * DAY), "메모"]);
  s.sheet("확인").put(38, ["nopar001", "S02", "이사감", "확인", stamp(NOW - 400 * DAY), ""]);
  s.sheet("확인").put(39, ["nopar002", "S02", "이사감", "확인", "모름", ""]);
  s.trigger("cleanupOld");
  const hs = s.sheet("인계").rowsOf(10).map(r => r[0]);
  assert.equal(hs.filter(x => x.startsWith("old")).length, 0);
  assert.equal(hs.length, 33);
  for (const id of ["weirdat1", "feb30at1", "hour25at"]) assert.ok(hs.includes(id), id + " — 받은 시각이 올바른 날짜가 아니면 둠");
  const as = s.sheet("확인").rowsOf(6);
  assert.equal(as.filter(r => r[0].startsWith("old")).length, 0);
  assert.equal(as.length, 35, "새 인계 30 + 남는 인계의 오래된 확인 3 + 부모 없는 확인 2");
  for (const id of ["new0010", "weirdat1", "feb30at1", "nopar001", "nopar002"]) assert.ok(as.some(r => r[0] === id && (id !== "new0010" || r[4] === stamp(NOW - 400 * DAY))), id);
  assert.match(s.logs.at(-1), /인계 3줄, 확인 3줄/);
  assert.equal(s.lock.held, s.lock.released);
});

test("cleanupOld·cleanupOldConfirm: 판 3의 정상 미조치 글은 1년이 지나도 그 확인·더함 줄과 함께 남김", () => {
  for (const fn of ["cleanupOld", "cleanupOldConfirm"]) {
    const s = boot(SIX);
    fillCleanup(s, 1, 40);
    const sh = s.sheet("인계"), ak = s.sheet("확인");
    sh.put(43, HO3(s, { id: "openold1", at: stamp(NOW - 400 * DAY), scope: "직접", to: "S02", need: "예" }));
    sh.put(44, HO3(s, { id: "doneold1", at: stamp(NOW - 400 * DAY), scope: "직접", to: "S02", need: "예" }));
    sh.put(45, HO3(s, { id: "wdopen01", at: stamp(NOW - 400 * DAY), scope: "직접", to: "S02", need: "예", st: "취소" }));
    ak.put(43, ["openold1", "S02", "이사감", "확인", stamp(NOW - 400 * DAY), ""]);
    ak.put(44, ["openold1", "S01", "김사감", "더함", stamp(NOW - 400 * DAY), "reqabc123|S03|x"]);
    ak.put(45, ["doneold1", "S02", "이사감", "조치 완료", stamp(NOW - 400 * DAY), ""]);
    // 판정할 수 없는 옛 글 — 조치 필요 칸이 지워짐(검증 깨짐)·판 칸이 바뀜·같은 번호 두 줄·상태 칸 이상은 남김(제미나이 지적)
    const old = stamp(NOW - 400 * DAY), brk = HO3(s, { id: "brkneed1", at: old, to: "S02", need: "예" }), bv = HO3(s, { id: "brkver01", at: old, to: "S02", need: "" });
    brk[14] = "";
    bv[10] = "5";
    sh.put(46, brk);
    sh.put(47, bv);
    sh.put(48, HO3(s, { id: "dupold01", at: old, to: "S02", need: "" }));
    sh.put(49, HO3(s, { id: "dupold01", at: old, to: "S02", need: "", st: "취소" }));
    sh.put(50, HO3(s, { id: "oddst001", at: old, to: "S02", need: "", st: "보류" }));
    ak.put(46, ["dupold01", "S02", "이사감", "확인", old, ""]);
    if (fn === "cleanupOld") s.trigger(fn); else s.ctx[fn]();
    const hs = sh.rowsOf(16).map(r => r[0]);
    assert.deepEqual(["brkneed1", "brkver01", "dupold01", "oddst001"].map(id => hs.filter(x => x === id).length), [1, 1, 2, 1], fn);
    assert.equal(ak.rowsOf(6).filter(r => r[0] === "dupold01").length, 1, fn);
    assert.ok(hs.includes("openold1"), fn);
    assert.ok(!hs.includes("doneold1") && !hs.includes("wdopen01") && !hs.includes("old0000"), fn);
    assert.deepEqual(ak.rowsOf(6).filter(r => r[0] === "openold1").map(r => r[3]), ["확인", "더함"], fn);
    assert.equal(ak.rowsOf(6).filter(r => r[0] === "doneold1").length, 0, fn);
  }
});

test("cleanupOld: 한꺼번에 많이 지우면 멈추고, cleanupOldConfirm은 지움", () => {
  const s = boot();
  fillCleanup(s, 25, 5);
  assert.throws(() => s.trigger("cleanupOld"), /cleanupOldConfirm/);
  assert.equal(s.sheet("인계").rowsOf(10).length, 30, "멈추면 하나도 안 지움");
  assert.equal(s.sheet("확인").rowsOf(6).length, 30);
  assert.equal(s.lock.held, s.lock.released);
  s.ctx.cleanupOldConfirm();
  assert.equal(s.sheet("인계").rowsOf(10).length, 5);
  assert.equal(s.sheet("확인").rowsOf(6).length, 5);
});

test("cleanupOld: 줄 수와 상관없이 10%를 넘으면 멈춤, 딱 10%는 지움", () => {
  const few = boot();
  fillCleanup(few, 20, 1);
  assert.throws(() => few.trigger("cleanupOld"), /cleanupOldConfirm/);
  assert.equal(few.sheet("인계").rowsOf(10).length, 21);
  const over = boot();
  fillCleanup(over, 2, 17);
  assert.throws(() => over.trigger("cleanupOld"), /너무 많습니다\(2\/19줄\)/);
  const edge = boot();
  fillCleanup(edge, 1, 9);
  edge.trigger("cleanupOld");
  assert.equal(edge.sheet("인계").rowsOf(10).length, 9);
  assert.equal(edge.sheet("확인").rowsOf(6).length, 9);
});

test("cleanupOldConfirm: 시트가 꽉 차 있고 전부 지울 때도 줄 처리가 맞음", () => {
  const s = boot(["김사감"], { maxRows: 6 });
  const sh = s.sheet("인계");
  for (let i = 0; i < 5; i++) sh.put(i + 2, HO({ id: "full000" + i, at: stamp(NOW - 400 * DAY) }));
  assert.equal(sh.maxRows, sh.getLastRow());
  assert.throws(() => s.trigger("cleanupOld"), /cleanupOldConfirm/);
  s.ctx.cleanupOldConfirm();
  assert.equal(sh.rowsOf(10).length, 0);
  assert.deepEqual(sh.cells[0].slice(0, 1), ["id"]);
});

test("cleanupOld: 잠금을 못 잡으면 멈춤", () => {
  const s = boot();
  fillCleanup(s, 2, 2);
  s.lock.ok = false;
  assert.throws(() => s.trigger("cleanupOld"), /다른 작업 중/);
  assert.equal(s.sheet("인계").rowsOf(10).length, 4);
});

test("installCleanupTrigger: 여러 번 해도 정리 트리거는 하나, 다른 트리거는 그대로", () => {
  const s = makeServer();
  s.triggers.push({ fn: "other", getHandlerFunction: () => "other" });
  s.ctx.installCleanupTrigger();
  s.ctx.installCleanupTrigger();
  const mine = s.triggers.filter(t => t.fn === "cleanupOld");
  assert.equal(mine.length, 1);
  assert.equal(mine[0].days, 1);
  assert.equal(mine[0].hour, 3);
  assert.equal(s.triggers.filter(t => t.fn === "other").length, 1);
});

// ── 감사실장 최종 검토 뒤 결함 되살리기에서 놓친 것(12-04) ──

test("판 3 글의 판·범위 칸을 옛 글 모양으로 바꿔도(검증 칸은 그대로 — 점이 있음) 옛 글이 아니라 깨진 글로 작성자만(감사 지적 #2)", () => {
  const s = boot(SIX);
  const r = HO3(s, { id: "pasted01", scope: "직접", to: "S02" });
  r[10] = "2"; r[11] = ""; r[12] = ""; r[13] = ""; r[14] = "";
  s.sheet("인계").put(2, r);
  const it = list(s, 0).items.find(x => x.id === "pasted01");
  assert.deepEqual([it.v, it.bad], [3, true]);
  assert.deepEqual(ids(list(s, 1)), []);
});

test("같은 글 번호가 여러 줄 — 작성자에게만 깨진 글로, 받는 사람에게는 안 보이고 기록도 붙지 않음(감사 지적 #3)", () => {
  const s = boot(SIX);
  const r = HO3(s, { id: "dupl0001", scope: "직접", to: "S02" });
  s.sheet("인계").put(2, r);
  s.sheet("인계").put(3, r.slice());
  s.sheet("확인").put(2, ["dupl0001", "S02", "이사감", "확인", stamp(NOW + 1000), ""]);
  const it = list(s, 0).items.find(x => x.id === "dupl0001");
  assert.deepEqual([it.bad, it.acks, it.dones, it.close], [true, [], [], null]);
  assert.deepEqual(ids(list(s, 1)), [], "받는 사람에게도 안 보임");
});

test("cleanupOld: 검증되지 않은 조치 완료(받는 사람이 아닌 사람·글보다 이른 시각)나 같은 번호 여러 줄은 완료로 세지 않아 1년이 지나도 남김(감사 지적 #5)", () => {
  for (const fn of ["cleanupOld", "cleanupOldConfirm"]) {
    const s = boot(SIX);
    fillCleanup(s, 1, 40);
    const sh = s.sheet("인계"), ak = s.sheet("확인"), old = stamp(NOW - 400 * DAY);
    sh.put(43, HO3(s, { id: "fakedon1", at: old, scope: "직접", to: "S02", need: "예" }));
    sh.put(44, HO3(s, { id: "earlydn1", at: old, scope: "직접", to: "S02", need: "예" }));
    const d = HO3(s, { id: "dupopen1", at: old, scope: "직접", to: "S02", need: "예" });
    sh.put(45, d);
    sh.put(46, d.slice());
    ak.put(43, ["fakedon1", "S04", "최교사", "조치 완료", old, ""]);
    ak.put(44, ["earlydn1", "S02", "이사감", "조치 완료", stamp(NOW - 401 * DAY), ""]);
    ak.put(45, ["dupopen1", "S02", "이사감", "조치 완료", old, ""]);
    if (fn === "cleanupOld") s.trigger(fn); else s.ctx[fn]();
    const hs = sh.rowsOf(16).map(r => r[0]);
    for (const id of ["fakedon1", "earlydn1"]) assert.ok(hs.includes(id), fn + " " + id);
    assert.equal(hs.filter(x => x === "dupopen1").length, 2, fn + " 같은 번호 두 줄 모두 남음");
    assert.ok(!hs.includes("old0000"), fn);
  }
});

test("setupSheets: 옛 판 시트의 새로 쓸 칸(옛 머리줄 오른쪽)에 값이 있으면 아무것도 고치지 않고 멈춤(감사 지적 #19)", () => {
  const s = makeServer();
  for (const [n, head] of [["사감", ["사감 ID", "이름", "코드", "상태", "만든 시각"]], ["인계", ["id", "받은 시각", "날짜", "시각", "근무지", "작성자 ID", "작성자 이름", "내용", "상태", "취소 시각"]],
    ["확인", ["인계 id", "사감 ID", "이름", "종류", "시각", "메모"]]]) {
    s.ss.insertSheet(n).put(1, head);
  }
  s.sheet("인계").put(2, [...HO({ id: "oldpost1" }).slice(0, 10), "운영 메모"]);
  assert.match(thrownMessage(() => s.ctx.setupSheets()), /새로 쓸 칸/);
  assert.equal(s.sheet("인계").cells[0][10] ?? "", "", "머리줄 그대로");
  assert.equal(s.sheet("인계").cells[1][10], "운영 메모");
  assert.equal(s.sheet("사감").cells[0][5] ?? "", "", "다른 탭도 그대로");
});

test("조치 기록 — 받는 사람마다 맞는 줄 중 가장 이른 한 건(글보다 이른 시각·이름 없음·받는 사람 아닌 사람은 무시, 시트 순서와 상관없이), 작성자의 옛 조치 완료는 끝냄(감사 지적 #21·#22)", () => {
  const s = boot(SIX);
  post(s, 0, { id: "need0001", scope: "직접", to: ["S02", "S03"], need: true });
  const ak = s.sheet("확인");
  ak.put(2, ["need0001", "S02", "이사감", "조치 완료", stamp(NOW - DAY), "글보다 이른"]);
  ak.put(3, ["need0001", "S03", "", "조치 완료", stamp(NOW + 1000), "이름 없음"]);
  ak.put(4, ["need0001", "S04", "최교사", "조치 완료", stamp(NOW + 1000), "받는 사람 아님"]);
  const it = () => list(s, 0).items.find(x => x.id === "need0001");
  assert.deepEqual([it().dones, it().close, it().acks], [[], null, []]);
  ak.put(5, ["need0001", "S03", "박사감", "조치 완료", stamp(NOW + 7200000), "나중"]);
  ak.put(6, ["need0001", "S02", "이사감", "조치 완료", stamp(NOW + 3600000), "먼저"]);
  ak.put(7, ["need0001", "S02", "이사감", "조치 완료", stamp(NOW + 9000000), "같은 사람 더 늦은 줄"]);
  assert.deepEqual(it().dones, [
    { sid: "S02", name: "이사감", at: stamp(NOW + 3600000), memo: "먼저", ph: [] },
    { sid: "S03", name: "박사감", at: stamp(NOW + 7200000), memo: "나중", ph: [] }]);
  // 옛 판 조치에 확인 줄이 없으면 조치 시각을 확인으로
  assert.deepEqual(it().acks, [{ sid: "S02", name: "이사감", at: stamp(NOW + 3600000) }, { sid: "S03", name: "박사감", at: stamp(NOW + 7200000) }]);
  assert.equal(it().close, null);
  // 작성자의 옛 "조치 완료"·"끝냄"은 끝냄(가장 이른 한 건) — 작성자는 조치 목록에 들지 않음
  ak.put(8, ["need0001", "S01", "김사감", "끝냄", stamp(NOW + 2000), "나중 끝냄"]);
  ak.put(9, ["need0001", "S01", "김사감", "조치 완료", stamp(NOW + 1000), "옛 판 작성자 완료"]);
  assert.deepEqual(it().close, { sid: "S01", name: "김사감", at: stamp(NOW + 1000), memo: "옛 판 작성자 완료" });
  assert.equal(it().dones.length, 2);
});

test("점검 모드 — 요청을 처리하는 사이 켜면 목록은 본문을 내보내지 않고, 잠금을 기다리던 쓰기는 쓰지 않음(감사 지적 #23)", () => {
  const s = boot(SIX);
  post(s, 0, { id: "post0001", scope: "전체" });
  const M = { ok: false, error: "maint", message: "점검 중입니다 — 잠시 뒤 다시 됩니다" };
  s.sheet("인계").afterRead = () => { s.sheet("인계").afterRead = null; s.ctx.maintenanceOn(); };
  assert.deepEqual(list(s, 1), M);
  s.ctx.maintenanceOff();
  s.lock.hook = () => { s.lock.hook = null; s.ctx.maintenanceOn(); };
  assert.deepEqual(post(s, 0, { id: "post0002", scope: "전체" }), M);
  assert.equal(s.sheet("인계").rowsOf(16).some(r => r[0] === "post0002"), false, "쓰지 않음");
  s.ctx.maintenanceOff();
  assert.equal(post(s, 0, { id: "post0002", scope: "전체" }).ok, true);
});
