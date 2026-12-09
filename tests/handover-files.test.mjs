// 업무 공유 서버 v2 시험 — 머리 한 줄 요청·proto, 분류 시트·공용 폴더, 공용 파일 목록·올리기·받기·사용 한도·공간
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { boot, NOW } from "./gas-fake.mjs";

const MB = 1024 * 1024;
const FOLDER = s => s.props.get("fileFolder");
let seq = 0;
const newId = () => ("T" + String(++seq).padStart(5, "0")).padEnd(20, "x");
const sha = b => createHash("sha256").update(b).digest("hex");

// 파일 올리기 요청(머리 + 줄바꿈 + base64)
function put(s, who, o = {}) {
  const bytes = o.bytes ?? Buffer.from("주간 계획 내용 " + (o.id ?? ""), "utf8");
  const data = { id: o.id ?? newId(), cat: o.cat ?? "양식", name: "name" in o ? o.name : "주간 계획.hwp", size: o.size ?? bytes.length, sha: o.sha ?? sha(bytes) };
  const r = s.call({ op: "file_put", code: s.staff[who].code, data }, o.rest ?? bytes.toString("base64"));
  r.req = data;
  return r;
}
const files = (s, who, data) => s.call({ op: "files", code: s.staff[who].code, data });
const get = (s, who, id) => s.call({ op: "file_get", code: s.staff[who].code, data: { id } });
const live = s => [...s.drive.files.values()].filter(f => f.parents.includes(FOLDER(s)) && !f.trashed);
const stop = (s, who) => { const x = s.staff[who]; s.sheet("사감").put(who + 2, [x.id, x.name, x.code, "중지", x.made]); };

// ── 요청 형식·옛 판 ─────────────────────────────────────────

test("proto: 옛 판(proto 없음·1·2·3) 요청은 인증 전에 '새로 고쳐' bad, me 없음", () => {
  const s = boot();
  const code = s.staff[0].code;
  for (const raw of [JSON.stringify({ op: "list", code }), JSON.stringify({ proto: 1, op: "list", code }), JSON.stringify({ proto: "3", op: "post", code, data: {} }), JSON.stringify({ proto: 2, op: "list", code }), JSON.stringify({ proto: 3, op: "ack", code, data: {} })]) {
    const r = s.call(raw);
    assert.equal(r.error, "bad", raw);
    assert.match(r.message, /새로 고쳐/);
    assert.equal(r.me, undefined);
  }
  assert.equal(s.call({ op: "list", code }).ok, true);
});

test("요청 형식: 머리 2만 자 넘음·file_put이 아닌데 내용 있음·file_put인데 내용 없음·전체 1400만 자 넘음은 bad", () => {
  const s = boot();
  const code = s.staff[0].code;
  assert.equal(s.call({ op: "list", code, pad: "x".repeat(20001) }).error, "bad");
  assert.equal(s.call({ op: "list", code }, "QUJD").error, "bad");
  assert.equal(s.call({ op: "files", code }, "").error, "bad");
  assert.equal(s.call({ op: "file_put", code, data: { id: newId() } }).error, "bad");
  const big = JSON.stringify({ proto: 2, op: "file_put", code, data: {} }) + "\n" + "A".repeat(14000001);
  assert.equal(s.call(big).error, "bad");
});

test("인증 먼저: 틀린 코드의 큰 올리기는 내용을 보지 않고 auth, 드라이브 호출 없음", () => {
  const s = boot();
  const before = s.drive.calls.length;
  const r = s.call({ op: "file_put", code: "ABCD-EFGH-JKLM", data: { id: newId() } }, "!!!".repeat(1000000));
  assert.deepEqual(r, { ok: false, error: "auth" });
  assert.equal(s.drive.calls.length, before);
});

test("글 작업은 그대로 — 머리 한 줄로 post·list·ack·withdraw", () => {
  const s = boot();
  const code = s.staff[0].code;
  assert.equal(s.call({ op: "post", code, data: { id: "abc123def", date: "2026-11-25", time: "09:30", place: "태하관", body: "줄1\n줄2 \"따옴표\"", scope: "전체", to: ["S02"], urgent: false, need: false } }).ok, true);
  const l = s.call({ op: "list", code: s.staff[1].code });
  assert.equal(l.items[0].body, "줄1\n줄2 \"따옴표\"");
});

// ── 시트·폴더 준비 ─────────────────────────────────────────

test("setupSheets: 분류 탭과 처음 분류 다섯, 공용 폴더 하나 — 다시 해도 분류·폴더 그대로", () => {
  const s = boot();
  assert.deepEqual(s.sheet("분류").rowsOf(1).map(r => r[0]), ["양식", "명단", "규정", "공문", "기타"]);
  const fid = FOLDER(s);
  assert.match(fid, /^[A-Za-z0-9_-]{10,100}$/);
  assert.equal(s.props.get("fileFolderScript"), s.ids.script);
  const f = s.drive.files.get(fid);
  assert.equal(f.name, "사감실 공용 파일");
  assert.equal(f.mimeType, "application/vnd.google-apps.folder");
  // 운영자가 분류를 지워도 다시 채우지 않음
  s.sheet("분류").put(2, [""]); s.sheet("분류").put(3, ["학생 명단"]);
  s.ctx.setupSheets();
  assert.equal(FOLDER(s), fid);
  assert.deepEqual(s.sheet("분류").rowsOf(1).map(r => r[0]), ["", "학생 명단", "규정", "공문", "기타"]);
  // 공용 폴더 + 조치 사진 폴더(판 4) — 다시 해도 둘
  assert.equal([...s.drive.files.values()].filter(x => x.mimeType === "application/vnd.google-apps.folder").length, 2);
});

test("setupSheets: 복사본(스크립트 ID 다름)·휴지통에 든 폴더면 새 폴더, 그 전까지 파일 요청은 bad", () => {
  const s = boot();
  const fid = FOLDER(s);
  s.ids.script = "copied-script-id";
  assert.equal(s.ctx.folder_(), null);
  s.ctx.setupSheets();
  assert.notEqual(FOLDER(s), fid);
  assert.equal(s.props.get("fileFolderScript"), "copied-script-id");
  assert.equal(files(s, 0).ok, true);
  const t = boot();
  const tf = FOLDER(t);
  t.drive.trash(tf);
  assert.match(files(t, 0).message, /폴더가 준비되지 않았/);
  t.ctx.setupSheets();
  assert.notEqual(FOLDER(t), tf);
});

test("매니페스트: 권한은 정확히 네 개, 고급 Drive v3·Sheets v4(문장·분류를 한 번에 수식 그대로 읽기)", () => {
  const m = JSON.parse(readFileSync(new URL("../apps-script/appsscript.json", import.meta.url), "utf8"));
  assert.deepEqual([...m.oauthScopes].sort(), [
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/script.external_request",
    "https://www.googleapis.com/auth/script.scriptapp",
    "https://www.googleapis.com/auth/spreadsheets"
  ]);
  assert.deepEqual(m.dependencies.enabledAdvancedServices, [
    { userSymbol: "Drive", serviceId: "drive", version: "v3" },
    { userSymbol: "Sheets", serviceId: "sheets", version: "v4" }
  ]);
});

test("서버 코드: DriveApp·다른 주소를 쓰지 않음 — 밖으로 부르는 주소는 드라이브 내용 받기 하나", () => {
  const src = readFileSync(new URL("../apps-script/handover-server.gs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /DriveApp/);
  assert.deepEqual(src.match(/https?:\/\/[^"' ]+/g), ["https://www.googleapis.com/drive/v3/files/"]);
  assert.equal(src.match(/UrlFetchApp\.fetch\(/g).length, 1);
});

// ── 올리기 ─────────────────────────────────────────────────

test("file_put: 드라이브 폴더에 파일 정보(분류·올린 사람·번호·지문)·설명과 함께 만들고, 목록과 받기가 같은 바이트", () => {
  const s = boot();
  const bytes = Buffer.from([0, 1, 2, 250, 255, 128, 127]);
  const r = put(s, 1, { bytes, name: "근무 양식.HWPX", cat: "명단" });
  assert.equal(r.ok, true);
  assert.deepEqual(r.me, { id: "S02", name: "이사감", team: "사감" });
  assert.equal(r.file.name, "근무 양식.HWPX");
  assert.equal(r.file.by, "이사감");
  const [f] = live(s);
  assert.deepEqual(f.appProperties, { hoId: r.req.id, cat: "명단", by: "S02", sha: sha(bytes), nh: f.appProperties.nh, bn: "이사감", pub: "1" });
  assert.match(f.description, /^올린 사람 이사감\(S02\) · 2026-11-25 12:00 · 분류 명단$/);
  const l = files(s, 0);
  assert.equal(l.ok, true);
  assert.deepEqual(l.cats, ["양식", "명단", "규정", "공문", "기타"]);
  assert.deepEqual(l.items, [{ id: f.id, name: "근무 양식.HWPX", cat: "명단", size: 7, sid: "S02", by: "이사감", at: l.items[0].at }]);
  // 올린 결과도 목록과 같은 칸 — 드라이브 v3는 fields를 줘야 크기·만든 시각·분류를 돌려줌(가짜도 안 주면 id·name·mimeType만)
  assert.ok(l.items[0].at);
  assert.deepEqual(r.file, l.items[0]);
  assert.deepEqual(l.oldCats, []);
  const g = get(s, 0, f.id);
  assert.equal(g.ok, true);
  assert.deepEqual(Buffer.from(g.b64, "base64"), bytes);
  assert.equal(g.name, "근무 양식.HWPX");
  assert.equal(g.size, 7);
});

test("file_put: 파일 이름 규칙 — 제어 문자·빗금 빼기, 확장자 보존해 100자로, 허용 형식만", () => {
  const s = boot();
  const ok = (name, want) => { const r = put(s, 0, { name }); assert.equal(r.ok, true, name); assert.equal(r.file.name, want, name); };
  ok(" 회의\u0001/록\\.pdf ", "회의록.pdf");
  ok("a.b.Jpg", "a.b.Jpg");
  ok("가".repeat(150) + ".xlsx", "가".repeat(95) + ".xlsx");
  ok("😀".repeat(120) + ".txt", "😀".repeat(96) + ".txt");
  for (const name of ["실행.exe", "페이지.html", "압축.zip", "확장자없음", ".hwp", "끝점.", "   .pdf", "/\\.pdf", 3, null, "x".repeat(1001) + ".pdf"]) {
    const r = put(s, 0, { name });
    assert.equal(r.error, "bad", String(name));
  }
  assert.equal(live(s).length, 4);
});

test("file_put: 크기·지문·내용·번호·분류 모양이 틀리면 bad, 아무것도 안 만듦", () => {
  const s = boot();
  const b = Buffer.from("hello");
  const cases = [
    { size: 0 }, { size: 10 * MB + 1 }, { size: 4.5 }, { size: "5" }, { sha: "x".repeat(64) }, { sha: sha(Buffer.from("other")) },
    { rest: "aGVsbG8" }, { rest: "aGVs!G8=" }, { id: "short" }, { id: "가".repeat(20) }, { cat: "" }, { cat: "없는분류" }, { cat: "가".repeat(21) }
  ];
  for (const c of cases) assert.equal(put(s, 0, { bytes: b, ...c }).error, "bad", JSON.stringify(c));
  assert.equal(live(s).length, 0);
  assert.equal(s.cache.size, 0);
});

test("file_put: 10MB 경계 — 딱 10MB는 됨", () => {
  const s = boot();
  const r = put(s, 0, { bytes: Buffer.alloc(10 * MB, 7), name: "큰 파일.pdf" });
  assert.equal(r.ok, true);
  assert.equal(r.file.size, 10 * MB);
});

test("file_put 재시도: 같은 번호·같은 내용은 파일 하나, 분류가 사라지고 공간이 차도 같은 결과(새 시도 검사보다 먼저)", () => {
  const s = boot();
  const bytes = Buffer.from("재시도 내용");
  const id = newId();
  const a = put(s, 0, { id, bytes, cat: "공문" });
  assert.equal(a.ok, true);
  s.sheet("분류").put(5, ["바뀐 공문"]);
  s.drive.quota.usage = String(15 * 2 ** 30);
  const b = put(s, 0, { id, bytes, cat: "공문" });
  assert.equal(b.ok, true);
  assert.equal(b.file.id, a.file.id);
  // 캐시가 사라진 6시간 뒤에도 드라이브에서 찾아 같은 결과
  s.cache.clear();
  s.clock.now += 7 * 3600e3;
  assert.equal(put(s, 0, { id, bytes, cat: "공문" }).file.id, a.file.id);
  assert.equal(live(s).length, 1);
});

test("file_put 재시도: 같은 번호로 다른 내용·다른 분류·다른 이름·다른 사람이면 bad", () => {
  const s = boot();
  const id = newId(), bytes = Buffer.from("원래");
  assert.equal(put(s, 0, { id, bytes }).ok, true);
  assert.equal(put(s, 0, { id, bytes: Buffer.from("바뀜") }).error, "bad");
  assert.equal(put(s, 0, { id, bytes, cat: "규정" }).error, "bad");
  assert.equal(put(s, 0, { id, bytes, name: "다른 이름.hwp" }).error, "bad");
  s.cache.clear();
  assert.equal(put(s, 1, { id, bytes }).error, "bad");
  assert.equal(live(s).length, 1);
});

test("file_put: 결과를 모르는 만들기(만든 뒤 실행 끊김) 뒤 재시도는 새로 만들지 않고 그 파일로 끝냄", () => {
  const s = boot();
  const id = newId(), bytes = Buffer.from("결과 모름");
  s.drive.afterCreate = () => { throw new Error("연결 끊김(가짜)"); };
  const a = put(s, 0, { id, bytes });
  assert.equal(a.error, "server");
  assert.equal(live(s).length, 1);
  const b = put(s, 0, { id, bytes });
  assert.equal(b.ok, true);
  assert.equal(live(s).length, 1);
  assert.equal(b.file.id, live(s)[0].id);
});

test("file_put: '올리는 중' 기록(앞선 실행이 죽음)이 6분 안이면 busy, 지나면 드라이브에서 찾아 같은 파일로 끝냄", () => {
  const s = boot();
  const id = newId(), bytes = Buffer.from("끊긴 올리기");
  assert.equal(put(s, 0, { id, bytes }).ok, true);
  // 앞선 실행이 파일을 만든 뒤 기록을 남기지 못하고 죽은 것처럼 — "올리는 중"만 남음
  s.cache.set("fput:" + id, { v: "busy:" + NOW + ":S01", until: NOW + 6 * 3600e3 });
  assert.equal(put(s, 0, { id, bytes }).error, "busy");
  s.clock.now += 6 * 60e3 + 1;
  assert.equal(put(s, 0, { id, bytes }).ok, true);
  assert.equal(live(s).length, 1);
  // 만들기 전에 죽었다면 새로 만듦
  const id2 = newId();
  s.cache.set("fput:" + id2, { v: "busy:" + (s.clock.now - 6 * 60e3 - 1) + ":S01", until: s.clock.now + 3600e3 });
  assert.equal(put(s, 0, { id: id2 }).ok, true);
  assert.equal(live(s).length, 2);
});

test("file_put: 다른 사람의 '올리는 중' 번호는 bad", () => {
  const s = boot();
  const id = newId();
  s.cache.set("fput:" + id, { v: "busy:" + NOW + ":S02", until: NOW + 6 * 3600e3 });
  assert.equal(put(s, 0, { id }).error, "bad");
});

test("file_put: 만드는 사이 '중지'된 사감은 auth, 방금 만든 파일은 휴지통", () => {
  const s = boot();
  s.drive.afterCreate = () => stop(s, 0);
  const r = put(s, 0, {});
  assert.deepEqual({ ok: r.ok, error: r.error }, { ok: false, error: "auth" });
  assert.equal(live(s).length, 0);
  assert.equal([...s.drive.files.values()].filter(f => f.appProperties && f.trashed).length, 1);
});

test("file_put 두 단계 공개(결정 12): 만든 파일은 사감 재확인 뒤에만 공개 — 휴지통·공개가 실패해도 다른 사감 목록·받기에 안 나오고, 재시도가 공개함", () => {
  const s = boot();
  // (1) 만드는 사이 '중지' + 휴지통 이동도 실패 → 파일은 폴더에 남지만 공개 전이라 아무도 못 봄
  s.drive.afterCreate = () => { stop(s, 0); s.drive.failNext.update = "드라이브 오류(가짜)"; };
  const a = put(s, 0, {});
  assert.deepEqual({ ok: a.ok, error: a.error }, { ok: false, error: "auth" });
  const [hid] = live(s);
  assert.equal(hid.appProperties.pub, undefined);
  const lb = files(s, 1);
  assert.deepEqual([lb.ok, lb.items, lb.oldCats], [true, [], []]);
  assert.equal(get(s, 1, hid.id).message, "파일이 없습니다 — 목록을 새로 받으세요");
  // 공개 전 파일의 분류는 옛 분류 단추에도 나오지 않음
  s.drive.addFile({ parents: [FOLDER(s)], size: 10, unpublished: true, appProperties: { hoId: "hidden1", cat: "숨은 분류", by: "S01" } });
  assert.deepEqual(files(s, 1).oldCats, []);

  // (2) 만든 뒤 공개만 실패(실행 오류) → 공개 전이라 안 보임, 같은 시도로 다시 누르면 새로 만들지 않고 공개
  const id = newId(), bytes = Buffer.from("공개 재시도");
  s.drive.afterCreate = () => { s.drive.failNext.update = "드라이브 오류(가짜)"; };
  const b = put(s, 1, { id, bytes });
  assert.equal(b.error, "server");
  const mine = live(s).find(f => f.appProperties.hoId === id);
  assert.equal(mine.appProperties.pub, undefined);
  assert.equal(files(s, 1).items.length, 0);
  const c = put(s, 1, { id, bytes });
  assert.equal(c.ok, true);
  assert.equal(c.file.id, mine.id);
  assert.equal(live(s).filter(f => f.appProperties.hoId === id).length, 1);
  assert.equal(s.drive.files.get(mine.id).appProperties.pub, "1");
  assert.deepEqual(files(s, 1).items.map(i => i.id), [mine.id]);
  assert.equal(get(s, 1, mine.id).ok, true);

  // (3) 공개 전 시도를 다시 누르는 사이 '중지'됐으면 공개하지 않음
  const id2 = newId(), bytes2 = Buffer.from("중지 뒤 재시도");
  s.drive.afterCreate = () => { s.drive.failNext.update = "드라이브 오류(가짜)"; };
  assert.equal(put(s, 1, { id: id2, bytes: bytes2 }).error, "server");
  const f2 = live(s).find(f => f.appProperties.hoId === id2);
  s.drive.onList = () => stop(s, 1);
  assert.equal(put(s, 1, { id: id2, bytes: bytes2 }).error, "auth");
  assert.equal(s.drive.files.get(f2.id).appProperties.pub, undefined);
});

test("file_put 공간: 이 앱 파일 합(휴지통 포함) + 이번 파일이 2GB를 넘거나 계정 남은 공간이 1GB 아래면 bad", () => {
  const s = boot();
  const fid = FOLDER(s);
  s.drive.addFile({ parents: [fid], size: 2 ** 31 - 10 * MB, trashed: true, appProperties: { hoId: "old", cat: "기타", by: "S01" } });
  assert.equal(put(s, 0, { bytes: Buffer.alloc(9 * MB) }).ok, true);
  assert.match(put(s, 0, { bytes: Buffer.alloc(2 * MB) }).message, /공간이 찼습니다/);
  const t = boot();
  t.drive.quota.usage = String(15 * 2 ** 30 - 2 ** 30 - 100);
  assert.match(put(t, 0, { bytes: Buffer.alloc(200) }).message, /공간이 찼습니다/);
  t.drive.quota = { usage: String(99 * 2 ** 30) };
  assert.equal(put(t, 0, { bytes: Buffer.alloc(200) }).ok, true);
});

test("file_put: 따옴표·역빗금이 든 분류도 드라이브 질의가 깨지지 않음", () => {
  const s = boot();
  s.sheet("분류").put(7, ["사감's\\자료"]);
  const r = put(s, 0, { cat: "사감's\\자료" });
  assert.equal(r.ok, true);
  assert.equal(files(s, 1, { cat: "사감's\\자료" }).items.length, 1);
  assert.equal(files(s, 1, { cat: "양식" }).items.length, 0);
});

// ── 목록 ─────────────────────────────────────────────────

test("files: 폴더 안 이 앱 파일만·휴지통 빼고·최신 먼저, 분류 거르기, 옛 분류, 올린 사람은 올릴 때 이름(드라이브 설명과 같음 — 이름 표시가 없는 파일만 지금 이름)", () => {
  const s = boot();
  const fid = FOLDER(s);
  const a = put(s, 0, { cat: "양식", name: "가.hwp" }); s.clock.now += 1000;
  const b = put(s, 1, { cat: "명단", name: "나.pdf" }); s.clock.now += 1000;
  const c = put(s, 0, { cat: "규정", name: "다.pdf" });
  s.drive.addFile({ parents: [fid], name: "표시 없음.pdf", size: 5 });
  s.drive.addFile({ parents: ["다른폴더1234567"], size: 5, appProperties: { hoId: "x", cat: "양식", by: "S01" } });
  s.drive.addFile({ parents: [fid], size: 5, appProperties: { hoId: "y", cat: "옛 분류", by: "S09" } });
  s.drive.addFile({ parents: [fid], size: 5, name: "이름 표시 없음.pdf", appProperties: { hoId: "z", cat: "양식", by: "S01" } });
  s.drive.trash(c.file.id);
  s.sheet("사감").put(2, [s.staff[0].id, "김사감님", s.staff[0].code, "사용", s.staff[0].made]);
  const l = files(s, 1);
  assert.deepEqual(l.items.map(i => i.name), ["이름 표시 없음.pdf", "넣은 파일.pdf", "나.pdf", "가.hwp"]);
  assert.equal(l.items[3].by, "김사감");
  assert.equal(l.items[0].by, "김사감님");
  assert.equal(l.items[1].by, "S09");
  assert.deepEqual(l.oldCats, ["옛 분류"]);
  const m = files(s, 1, { cat: "명단" });
  assert.deepEqual(m.items.map(i => i.id), [b.file.id]);
  assert.deepEqual(m.oldCats, ["옛 분류"]);
  assert.equal(files(s, 1, { cat: "옛 분류" }).items.length, 1);
  assert.deepEqual(files(s, 1, { cat: "양식" }).items.map(i => i.name), ["이름 표시 없음.pdf", "가.hwp"]);
});

test("files: 100개씩, 다음 쪽 표시로 이어 받기, 이상한 분류·쪽 표시는 bad", () => {
  const s = boot();
  const fid = FOLDER(s);
  for (let i = 0; i < 230; i++) s.drive.addFile({ parents: [fid], size: 1, name: `f${i}.pdf`, appProperties: { hoId: "h" + i, cat: "양식", by: "S01" } });
  const p1 = files(s, 0);
  assert.equal(p1.items.length, 100);
  assert.ok(p1.next);
  assert.match(p1.next, /^~!!~.*[+/=]/); // 진짜 드라이브 쪽 표시처럼 ~!!~·+·/·=가 든 표시도 그대로 받아 넘김
  const p2 = files(s, 0, { page: p1.next });
  assert.equal(p2.items.length, 100);
  assert.equal(p2.oldCats, undefined);
  const p3 = files(s, 0, { page: p2.next });
  assert.equal(p3.items.length, 30);
  assert.equal(p3.next, "");
  for (const d of [{ cat: 3 }, { cat: "가".repeat(21) }, { page: "a b" }, { page: "a\u0000b" }, { page: "가나" }, { page: "x".repeat(2001) }, { page: 5 }, "x", [1]]) assert.equal(files(s, 0, d).error, "bad", JSON.stringify(d));
});

test("files: 분류 탭의 빈칸·중복·20자 넘는 이름은 빼고 20개까지", () => {
  const s = boot();
  const sh = s.sheet("분류");
  ["양식", "", "가".repeat(21), " 명단 "].forEach((v, i) => sh.put(7 + i, [v]));
  for (let i = 0; i < 25; i++) sh.put(20 + i, ["분류" + i]);
  const cats = files(s, 0).cats;
  assert.equal(cats.length, 20);
  assert.deepEqual(cats.slice(0, 6), ["양식", "명단", "규정", "공문", "기타", "분류0"]);
});

// ── 받기 ─────────────────────────────────────────────────

test("file_get: 휴지통·다른 폴더·폴더 자체·번호 없는 파일·없는 파일·모양 틀린 ID는 bad", () => {
  const s = boot();
  const fid = FOLDER(s);
  const a = put(s, 0, {});
  s.drive.trash(a.file.id);
  const other = s.drive.addFile({ parents: ["다른폴더1234567"], bytes: [1, 2], appProperties: { hoId: "x" } });
  const noTag = s.drive.addFile({ parents: [fid], bytes: [1, 2] });
  for (const id of [a.file.id, other, fid, noTag, "drvNOTEXIST000", "../../etc", "a".repeat(9), "a/b".padEnd(12, "c"), 5]) {
    const r = get(s, 0, id);
    assert.equal(r.error, "bad", String(id));
  }
  assert.equal(s.fetches.length, 0);
});

test("file_get: 운영자가 허용 안 된 이름으로 바꾸면 bad, 드라이브 읽기 404는 bad·그 밖의 응답은 server", () => {
  const s = boot();
  const a = put(s, 0, {});
  s.drive.rename(a.file.id, "바뀜.exe");
  assert.equal(get(s, 0, a.file.id).error, "bad");
  assert.equal(files(s, 0).items[0].name, "바뀜.exe");
  s.drive.rename(a.file.id, " 앞뒤\u0007 공백 .pdf ");
  assert.equal(files(s, 0).items[0].name, "앞뒤 공백.pdf");
  assert.equal(get(s, 0, a.file.id).name, "앞뒤 공백.pdf");
  s.drive.rename(a.file.id, "바뀜.hwp");
  assert.equal(get(s, 0, a.file.id).name, "바뀜.hwp");
  s.drive.fetchCode = 404;
  assert.equal(get(s, 0, a.file.id).error, "bad");
  s.drive.fetchCode = 500;
  assert.equal(get(s, 0, a.file.id).error, "server");
  s.drive.fetchCode = 302;
  assert.equal(get(s, 0, a.file.id).error, "server");
});

test("file_get: 받는 도중 운영자가 휴지통에 넣거나 사감이 '중지'되면 내용을 싣지 않음", () => {
  const s = boot();
  const a = put(s, 0, {});
  s.drive.onFetch = () => s.drive.trash(a.file.id);
  const r = get(s, 1, a.file.id);
  assert.equal(r.error, "bad");
  assert.equal(r.b64, undefined);
  s.drive.trash(a.file.id, false);
  s.drive.onFetch = () => stop(s, 1);
  const r2 = get(s, 1, a.file.id);
  assert.deepEqual(r2, { ok: false, error: "auth" });
});

// ── 사용 한도 ─────────────────────────────────────────────

test("사용 한도: 사감마다 한 번에 하나, 전체 4자리, 6분 지나면 빈자리, 글 작업은 상관없음", () => {
  const s = boot(["가", "나", "다", "라", "마", "바"]);
  const a = put(s, 0, {});
  // 진행 중 흉내 — 자리를 손으로 채움
  const until = String(NOW + 6 * 60e3);
  s.cache.set("fsid:S01", { v: until, until: NOW + 6 * 60e3 });
  assert.equal(get(s, 0, a.file.id).error, "busy");
  assert.equal(get(s, 1, a.file.id).ok, true);
  for (let i = 0; i < 4; i++) s.cache.set("fslot:" + i, { v: until, until: NOW + 6 * 60e3 });
  assert.equal(get(s, 2, a.file.id).error, "busy");
  assert.equal(put(s, 3, {}).error, "busy");
  assert.equal(s.call({ op: "list", code: s.staff[4].code }).ok, true);
  s.clock.now += 6 * 60e3 + 1;
  assert.equal(get(s, 2, a.file.id).ok, true);
  assert.equal(get(s, 0, a.file.id).ok, true);
  // 끝나면 자리를 돌려줌(살아 있는 자리 기록 없음)
  assert.deepEqual([...s.cache.entries()].filter(([k, x]) => /^fs(lot|id):/.test(k) && x.until > s.clock.now), []);
});

test("사용 한도: 받기는 사감마다 정시 기준 한 시간 300MB — 받은 양을 더하고, 넘으면 busy, 다음 시간이면 다시", () => {
  const s = boot();
  const a = put(s, 0, { bytes: Buffer.from("12345") });
  const hour = Math.floor(s.clock.now / 3600e3), key = "fbytes:S02:" + hour, LIM = 314572800;
  assert.equal(get(s, 1, a.file.id).ok, true);
  assert.equal(s.cache.get(key).v, "5");
  s.cache.set(key, { v: String(LIM - 8), until: s.clock.now + 7200e3 });
  assert.equal(get(s, 1, a.file.id).ok, true);
  assert.equal(s.cache.get(key).v, String(LIM - 3));
  assert.match(get(s, 1, a.file.id).message, /300MB/);
  s.cache.set(key, { v: String(LIM), until: s.clock.now + 7200e3 });
  assert.equal(get(s, 1, a.file.id).error, "busy");
  assert.equal(get(s, 0, a.file.id).ok, true);
  s.clock.now = (hour + 1) * 3600e3;
  assert.equal(get(s, 1, a.file.id).ok, true);
});

test("잠금을 못 잡으면 파일 작업은 busy, 아무것도 안 만듦", () => {
  const s = boot();
  const a = put(s, 0, {});
  s.lock.ok = false;
  assert.equal(put(s, 0, {}).error, "busy");
  assert.equal(get(s, 0, a.file.id).error, "busy");
  assert.equal(live(s).length, 1);
});

// ── 감사실장 final 지적 고침(12-04) ─────────────────────────

test("file_get: 받은 양을 기록하지 못하면(잠금 실패) 내용을 싣지 않고 busy, 자리는 풀어 바로 다시 받을 수 있음", () => {
  const s = boot();
  const a = put(s, 0, {});
  const base = s.lock.tries;
  s.lock.hook = n => n !== base + 2; // 1 = 자리 잡기, 2 = 받은 양 기록(실패), 3 = 자리만 풀기
  const r = get(s, 1, a.file.id);
  assert.equal(r.error, "busy");
  assert.equal(r.b64, undefined);
  s.lock.hook = null;
  assert.equal([...s.cache.keys()].some(k => k.startsWith("fbytes:")), false);
  const r2 = get(s, 1, a.file.id);
  assert.equal(r2.ok, true);
  assert.equal(Buffer.from(r2.b64, "base64").toString("utf8").startsWith("주간 계획"), true);
});

test("file_get: 받은 양을 기록하는 잠금을 기다리는 사이 '중지'·휴지통이 되면 내용을 싣지 않음(응답 직전 재확인)", () => {
  const s = boot();
  const a = put(s, 0, {});
  let base = s.lock.tries;
  s.lock.hook = n => { if (n === base + 2) stop(s, 1); };
  assert.deepEqual(get(s, 1, a.file.id), { ok: false, error: "auth" });
  base = s.lock.tries;
  s.lock.hook = n => { if (n === base + 2) s.drive.trash(a.file.id); };
  const r = get(s, 0, a.file.id);
  assert.equal(r.error, "bad");
  assert.equal(r.b64, undefined);
});

test("files: 드라이브 목록을 읽는 사이 '중지'된 사감에게는 파일 이름을 주지 않음", () => {
  const s = boot();
  put(s, 0, { name: "명단.xlsx", cat: "명단" });
  s.drive.onList = () => stop(s, 1);
  assert.deepEqual(files(s, 1), { ok: false, error: "auth" });
});

test("file_put 재시도: 머리(크기·지문)는 같고 본문만 다르면 끝난 올리기로 보지 않고 bad", () => {
  const s = boot();
  const bytes = Buffer.from("원래 내용 12345", "utf8");
  const a = put(s, 0, { bytes });
  assert.equal(a.ok, true);
  const other = Buffer.from("바뀐 내용 67890", "utf8");
  assert.equal(other.length, bytes.length);
  const r = put(s, 0, { id: a.req.id, bytes, rest: other.toString("base64") });
  assert.equal(r.error, "bad");
  assert.match(r.message, /파일 내용이 맞지 않습니다/);
  assert.equal(s.drive.files.size, 3); // 공용·사진 폴더 + 처음 파일 하나
});

test("file_put 재시도: 끝난 올리기를 운영자가 휴지통·폴더 밖으로 옮긴 뒤 같은 번호로 다시 보내도 새로 만들지 않음", () => {
  for (const how of ["trash", "move"]) {
    const s = boot();
    const bytes = Buffer.from("올린 명단", "utf8");
    const a = put(s, 0, { bytes });
    const f = s.drive.files.get(a.file.id);
    if (how === "trash") s.drive.trash(a.file.id); else f.parents = ["다른폴더1234567"];
    const before = s.drive.files.size;
    const r = put(s, 0, { id: a.req.id, bytes });
    assert.equal(r.error, "bad", how);
    assert.match(r.message, /운영자가 지웠거나 옮겼습니다/, how);
    assert.equal(s.drive.files.size, before, how);
    // 완료 기록(캐시)이 없어도 같음 — 드라이브에서 번호로 찾음
    s.cache.clear();
    assert.match(put(s, 0, { id: a.req.id, bytes }).message, /운영자가 지웠거나 옮겼습니다/, how);
    assert.equal(s.drive.files.size, before, how);
  }
});

test("file_put 공간: 옛 공용 폴더(휴지통에 넣고 새로 만든 경우)에 있는 이 앱 파일도 2GB에 셈", () => {
  const s = boot();
  s.drive.addFile({ parents: ["옛공용폴더123456"], size: 2 ** 31 - MB, appProperties: { hoId: "old2", cat: "기타", by: "S01" } });
  assert.match(put(s, 0, { bytes: Buffer.alloc(2 * MB) }).message, /공간이 찼습니다/);
});

test("files: 옛 분류는 50개까지 보내고 더 있으면 oldMore", () => {
  const s = boot();
  const fid = FOLDER(s);
  for (let i = 0; i < 52; i++) s.drive.addFile({ parents: [fid], size: 1, name: `o${i}.pdf`, appProperties: { hoId: "o" + i, cat: "옛" + i, by: "S01" } });
  const l = files(s, 0);
  assert.equal(l.oldCats.length, 50);
  assert.equal(l.oldMore, true);
  const t = boot();
  t.drive.addFile({ parents: [FOLDER(t)], size: 1, appProperties: { hoId: "o", cat: "옛 하나", by: "S01" } });
  const l2 = files(t, 0);
  assert.deepEqual([l2.oldCats, l2.oldMore], [["옛 하나"], undefined]);
});

test("사용 한도 자리: 6분이 지나 다른 작업이 잡은 자리는 늦게 끝난 작업이 풀지 않음", () => {
  const s = boot();
  const a = put(s, 0, {});
  const sid = s.staff[1].id;
  s.drive.onFetch = () => {
    s.clock.now += 7 * 60 * 1000;
    // 그 사이 같은 사감의 새 작업이 0번 자리를 잡은 것처럼
    s.cache.set("fslot:0", { v: String(s.clock.now + 360000) + ":다른작업", until: s.clock.now + 360000 });
    s.cache.set("fsid:" + sid, { v: String(s.clock.now + 360000) + ":다른작업", until: s.clock.now + 360000 });
  };
  assert.equal(get(s, 1, a.file.id).ok, true);
  assert.match(s.cache.get("fslot:0").v, /:다른작업$/);
  assert.match(s.cache.get("fsid:" + sid).v, /:다른작업$/);
  assert.equal(get(s, 1, a.file.id).error, "busy");
});

test("file_put: 올린 사람 이름(40자 한도 — UTF-8로 많아야 120바이트)이 드라이브 정보 한도(키+값 124바이트) 안에 그대로 들어감", () => {
  for (const name of ["가".repeat(40), "😀".repeat(20)]) {
    const s = boot([name]);
    const r = put(s, 0, {});
    assert.equal(r.ok, true);
    assert.equal(s.drive.files.get(r.file.id).appProperties.bn, name);
    assert.equal(r.file.by, name);
  }
});
