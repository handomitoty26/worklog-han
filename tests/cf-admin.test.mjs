// 업무 공유 관리 도구(admin.mjs·admin-lib.mjs) 시험 — 시트 CSV 읽기·바꾸기, 옛 보드 확인, 코드는 화면에 안 찍고 설정 폴더 codes 파일에만, 명령 전체를 가짜 서버로
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsv, readTab, staffRows, phraseRows, catList, oldLive, oldMaxNo, hideCodes, codeFileName, codeFileText, serverOk, remoteOk, localOk, syncedPath, jobOk, toCmd, tailEvents, tailRun } from "../cf-server/admin-lib.mjs";
import { runJob } from "../cf-server/run-job.mjs";
import { boot, post, makeBoard, ADMIN } from "./cf-fake.mjs";

const TOOL = fileURLToPath(new URL("../cf-server/admin.mjs", import.meta.url));
const CODE_RE = /[A-Z2-9]{4}-?[A-Z2-9]{4}-?[A-Z2-9]{4}/;

test("CSV — 따옴표 칸의 쉼표·줄바꿈·따옴표 두 개, CRLF, 끝 줄바꿈 없음, 닫히지 않은 따옴표는 null", () => {
  assert.deepEqual(parseCsv('"a","b,c"\r\n"x ""y""","줄\n바꿈"\n1,'), [["a", "b,c"], ['x "y"', "줄\n바꿈"], ["1", ""]]);
  assert.deepEqual(parseCsv("a,b\n"), [["a", "b"]]);
  assert.deepEqual(parseCsv(""), []);
  assert.equal(parseCsv('"열림'), null);
  assert.equal(parseCsv(null), null);
});

test("시트 탭 — 머리줄이 다르면(다른 gid·로그인 화면) 오류(값은 넣지 않음), 맞으면 칸 수에 맞춘 본문", () => {
  const ok = readTab("사감", '"사감 ID","이름","코드","상태","만든 시각","소속"\n"S01","김","AAAA-BBBB-CCCC","사용","2026-12-01"\n');
  assert.deepEqual(ok.rows, [["S01", "김", "AAAA-BBBB-CCCC", "사용", "2026-12-01", ""]]);
  const wrong = readTab("사감", '"분류","문장"\n"비밀값처럼","AAAA-BBBB-CCCC"\n');
  assert.match(wrong.error, /머리줄이 '사감 ID, 이름, 코드, 상태, 만든 시각, 소속'가 아닙니다/);
  assert.ok(!wrong.error.includes("AAAA"));
  assert.match(readTab("문장", "<html>로그인</html>").error, /머리줄|CSV/);
  assert.match(readTab("분류", '"열림').error, /CSV 모양이 아닙니다/);
});

test("명단 줄은 시트 줄 번호와 값 그대로(벗기기는 서버), 문장·분류는 앞글자 막기 작은따옴표를 벗김", () => {
  assert.deepEqual(staffRows([["S01", "'-김", "c", "사용", "m", "교사"], ["", "", "", "", "", ""]]),
    [{ line: 2, id: "S01", name: "'-김", code: "c", st: "사용", made: "m", team: "교사" }, { line: 3, id: "", name: "", code: "", st: "", made: "", team: "" }]);
  assert.deepEqual(phraseRows([["'=분류", "'+문장"], ["보통", "'그대로"]]), [["=분류", "+문장"], ["보통", "'그대로"]]);
  assert.deepEqual(catList([["'@양식"], ["공문"]]), ["@양식", "공문"]);
});

test("옛 보드 — 인계·확인 탭 머리줄 검사, 살아 있는 글(정상)·조치 필요 수, 다음 번호는 스크립트 속성·사감·작성자·받는 사람·확인·더함 ID 중 최대", () => {
  const H = (name, rows) => [readTab(name, [HEADS_LINE[name], ...rows].join("\n")).rows, readTab(name, [HEADS_LINE[name], ...rows].join("\n")).error];
  const HEADS_LINE = {
    "인계": '"id","받은 시각","날짜","시각","근무지","작성자 ID","작성자 이름","내용","상태","취소 시각","판","범위","받는 사람","긴급","조치 필요","검증"',
    "확인": '"인계 id","사감 ID","이름","종류","시각","메모","사진","요청"'
  };
  const [hand, e1] = H("인계", ['"h1","","","","","S03","","","정상","","","직접","S04,S21","","예",""', '"h2","","","","","S02","","","취소","","","직접","S40","","예",""', '"h3","","","","","S01","","","정상","","","전체","","","",""']);
  const [acks, e2] = H("확인", ['"h1","S05","","조치","","","",""', '"h1","S03","","더함","","r1|S33,S07","",""', '"h1","S50","","메모","","x|S60","",""']);
  assert.deepEqual([e1, e2], [undefined, undefined]);
  assert.deepEqual(oldLive(hand), { live: 2, need: 1 });
  assert.equal(oldMaxNo(0, [["S12"], ["'S09"], ["X99"]], hand, acks), 50);
  assert.equal(oldMaxNo(77, [["S12"]], hand, acks), 77);
  assert.equal(oldMaxNo(0, [], [], [["h", "S02", "", "더함", "", "r|S88", "", ""]]), 88);
  assert.equal(oldMaxNo(0, [], [["h9", "", "", "", "", "S01", "", "", "정상", "", "", "직접", "S02,S71", "", "", ""]], []), 71);
  assert.equal(oldMaxNo(0, [["S64"], ["S03"]], [], []), 64);
  assert.match(readTab("확인", '"인계 id","사감 ID"\n').error, /머리줄/);
});

test("동기화 폴더(OneDrive) 판정 — 경로 이름과 OneDrive 환경 변수 둘 다", () => {
  assert.equal(syncedPath("C:\\Users\\a\\OneDrive\\바탕 화면\\x", {}), true);
  assert.equal(syncedPath("C:/Users/a/OneDrive - 학교/x", {}), true);
  assert.equal(syncedPath("D:\\Sync\\share", { OneDrive: "D:\\Sync\\" }), true);
  assert.equal(syncedPath("D:\\Sync", { OneDriveCommercial: "d:\\sync" }), true);
  assert.equal(syncedPath("D:\\SyncOther\\x", { OneDrive: "D:\\Sync" }), false);
  assert.equal(syncedPath("C:\\Users\\a\\.worklog-share", { OneDrive: "C:\\Users\\a\\OneDrive" }), false);
  assert.equal(syncedPath("C:\\Users\\a\\OneDriveBackup\\x", {}), false);
});

test("ego lite 작업 성공 — 종료 코드 0이고 줄 첫머리 RESULT done·clear일 때만", () => {
  assert.equal(jobOk(0, "진행\nRESULT done — 명단 3명\n"), true);
  assert.equal(jobOk(0, "RESULT clear — 0건"), true);
  assert.equal(jobOk(0, "RESULT partly — 문장 실패"), false);
  assert.equal(jobOk(0, "RESULT old-live — 2건"), false);
  assert.equal(jobOk(1, "RESULT done"), false);
  assert.equal(jobOk(0, "앞 RESULT done"), false);
  assert.equal(jobOk(0, "RESULT doneX"), false);
  assert.equal(jobOk(0, ""), false);
  assert.equal(jobOk(0, undefined), false);
  // ego-browser는 결과를 표준 오류로 냄 — admin.mjs가 합쳐 넘기는 모양(앞이 빈 표준 출력)
  assert.equal(jobOk(0, "\nRESULT done — 명단 10명\r\n[5 \"업무 공유 명단 옮기기 1\" closed]\r\n"), true);
  assert.equal(jobOk(0, "RESULT clear — 0건\r\n"), true);
  // RESULT 줄이 둘이면(어느 쪽이 마지막인지 합친 순서로는 모름) 성공으로 보지 않음 — 모양이 틀린 RESULT 줄도 개수에 넣음
  assert.equal(jobOk(0, "RESULT done — 1\nRESULT import-failed — 2"), false);
  assert.equal(jobOk(0, "RESULT done — 1\nRESULT done — 2"), false);
  assert.equal(jobOk(0, "RESULT done — 1\nRESULT "), false);
  assert.equal(jobOk(0, "RESULT done — 1\nRESULT  partly"), false);
  assert.equal(jobOk(0, "RESULT done — 1\nRESULT"), false);
  assert.equal(jobOk(0, "RESULT done"), true);
  assert.equal(jobOk(0, "RESULT  done"), false);
});

test("wrangler tail json 기록 읽기 — 실제 줄바꿈의 '{'·'}' 줄로 나눔, 읽지 못한 틀은 bad, 끝나지 않은 틀은 다 읽은 뒤에만 bad", () => {
  const ev = (method, cpu, msg = "a}\nb") => JSON.stringify({ wallTime: 3, cpuTime: cpu, outcome: "ok", logs: [{ message: [msg, "{"] }], event: { request: { url: "https://x/", method }, response: { status: 200 } } }, null, 2);
  const m = r => r.events.map(e => e.event.request.method + e.cpuTime);
  const full = ev("GET", 0) + "\n" + ev("POST", 4) + "\n" + ev("POST", 12) + "\n";
  assert.deepEqual(m(tailEvents(full)), ["GET0", "POST4", "POST12"]);
  assert.equal(tailEvents(full).bad, 0);
  assert.deepEqual(m(tailEvents(full.replace(/\n/g, "\r\n"))), ["GET0", "POST4", "POST12"]);
  // 문자열 안 U+2028·U+2029(JSON.stringify가 그대로 둠)로 둘러싸인 "}" — 줄 경계로 보지 않음
  const ls = ev("POST", 5, "a } b");
  assert.ok(ls.includes(" } "));
  assert.deepEqual(m(tailEvents(ls + "\n" + ev("POST", 6) + "\n")), ["POST5", "POST6"]);
  assert.equal(tailEvents(ls + "\n").bad, 0);
  // 틀 밖의 '{' 든 경고 줄은 무시, 뒤 기록은 살림
  assert.deepEqual(tailEvents("경고 {세부 정보}\n" + ev("POST", 4) + "\n"), { events: [JSON.parse(ev("POST", 4))], bad: 0 });
  // 끊긴 틀 다음에 새 틀이 시작되면 끊긴 것은 bad, 새 것은 읽음
  assert.deepEqual(m(tailEvents("{\n  \"x\": [\n" + ev("POST", 4) + "\n")), ["POST4"]);
  assert.equal(tailEvents("{\n  \"x\": [\n" + ev("POST", 4) + "\n").bad, 1);
  // 틀 모양인데 JSON이 아니면 bad
  assert.deepEqual(tailEvents("{\n  나쁜 기록\n}\n"), { events: [], bad: 1 });
  // 아직 다 오지 않은 마지막 틀 — "}"를 붙이면 JSON이 되는 조각도 읽지 않음, 다 읽은 뒤(final)면 bad
  const third = ev("POST", 7), cut = third.slice(0, third.lastIndexOf("}"));
  assert.deepEqual(tailEvents(ev("POST", 4) + "\n" + cut), { events: [JSON.parse(ev("POST", 4))], bad: 0 });
  assert.deepEqual(tailEvents(ev("POST", 4) + "\n" + cut, true), { events: [JSON.parse(ev("POST", 4))], bad: 1 });
  assert.deepEqual(tailEvents(ev("POST", 4) + "\n" + third.slice(0, third.indexOf('"event"')), true).bad, 1);
  assert.deepEqual(tailEvents(ev("POST", 4)), { events: [JSON.parse(ev("POST", 4))], bad: 0 });
  // 빈 것
  assert.deepEqual(tailEvents(""), { events: [], bad: 0 });
  assert.deepEqual(tailEvents(undefined, true), { events: [], bad: 0 });
  assert.deepEqual(tailEvents("경고 문장\n}\n"), { events: [], bad: 0 });
});

test("tail 기록에서 이번 점검만 — 바깥은 같은 배포·같은 run 표식, 안쪽(Board)은 이번 바깥 POST와 같은 접속 주소·시간 안, 따로 셈", () => {
  const B = "https://worklog-share.abc.workers.dev", RUN = "r1";
  const W = (method, run, cpu, { ip = "1.2.3.4", origin = B, path = "/" } = {}) => ({ executionModel: "stateless", cpuTime: cpu, eventTimestamp: 1000,
    event: { request: { url: `${origin}${path}${run ? "?run=" + run : ""}`, method, headers: { "cf-connecting-ip": ip } } } });
  const D = (cpu, { ip = "1.2.3.4", ts = 1100, method = "POST" } = {}) => ({ executionModel: "durableObject", cpuTime: cpu, eventTimestamp: ts,
    event: { request: { url: "https://board/", method, headers: { "x-share-ip": ip } } } });
  const evs = [
    W("GET", RUN, 0), W("POST", RUN, 1), W("POST", RUN, 3, { path: "/admin" }),
    W("POST", "r2", 50, { ip: "9.9.9.9" }), W("POST", RUN, 60, { origin: "https://worklog-share.other.workers.dev" }), W("POST", null, 70), W("GET", "r2", 0),
    D(4), D(20, { ip: "9.9.9.9" }), D(6, { ts: 5000 }), D(7, { method: "GET" }),
    { executionModel: "durableObject", cpuTime: 9, eventTimestamp: 1100, event: { scheduledTime: 1 } }, { cpuTime: 2 }, null,
    // Board 기록이 배포 주소·표식을 달고 와도 바깥 요청으로 세지 않음(안쪽은 x-share-ip가 없으면 안쪽으로도 안 셈)
    { ...W("POST", RUN, 80), executionModel: "durableObject" }
  ];
  assert.deepEqual(tailRun(evs, { base: B, run: RUN, from: 0, to: 2000 }), { probes: 1, posts: 2, worker: [1, 3], boardN: 1, board: [4] });
  // 다른 실행·다른 배포의 GET만 있으면 연결 확인이 안 됨
  assert.equal(tailRun([W("GET", "r2", 0), W("GET", RUN, 0, { origin: "https://worklog-share.other.workers.dev" })], { base: B, run: RUN, from: 0, to: 2000 }).probes, 0);
  // 이번 바깥 POST가 없으면 안쪽도 셈하지 않음(접속 주소를 모름)
  assert.deepEqual(tailRun([W("GET", RUN, 0), D(4)], { base: B, run: RUN, from: 0, to: 2000 }), { probes: 1, posts: 0, worker: [], boardN: 0, board: [] });
  // 계산 시간 칸이 없거나 숫자가 아니면 기록 수에만
  const noCpu = W("POST", RUN, undefined), strCpu = W("POST", RUN, "5");
  assert.deepEqual(tailRun([noCpu, strCpu, D(undefined)], { base: B, run: RUN, from: 0, to: 2000 }), { probes: 0, posts: 2, worker: [], boardN: 1, board: [] });
});

test("ego 작업 띄우기 — 두 출력을 상한 없이 그대로 흘리고 RESULT 줄은 둘 다에서 모음, 종료 코드·띄우기 실패", async () => {
  const sink = () => { const s = { n: 0, text: "", write(c) { s.n += c.length; if (s.text.length < 1000) s.text += c; return true; } }; return s; };
  const job = async (code, o = sink(), e = sink()) => ({ ...(await runJob(process.execPath, ["-e", code], o, e)), o, e });
  // 표준 출력 1.5MB(spawnSync 기본 상한 1MiB 넘음)와 표준 오류의 RESULT
  let r = await job("process.stdout.write('a'.repeat(1500000)); process.stderr.write('진행\\nRESULT done — 명단 1명\\r\\n')");
  assert.equal(r.status, 0);
  assert.deepEqual(r.results, ["RESULT done — 명단 1명"]);
  assert.equal(r.o.n, 1500000);
  assert.ok(r.e.text.includes("RESULT done — 명단 1명"));
  assert.equal(jobOk(r.status, r.results.join("\n")), true);
  // 종료 코드가 0이 아니면 실패
  r = await job("process.stderr.write('RESULT done — 1\\n'); process.exitCode = 3");
  assert.equal(r.status, 3);
  assert.equal(jobOk(r.status, r.results.join("\n")), false);
  // 줄바꿈 없이 끝난 RESULT 줄, 두 출력에 하나씩이면 둘
  r = await job("process.stdout.write('RESULT clear — 0건')");
  assert.deepEqual(r.results, ["RESULT clear — 0건"]);
  r = await job("process.stdout.write('RESULT done — 1\\n'); process.stderr.write('RESULT old-live — 2\\n')");
  assert.equal(r.results.length, 2);
  assert.equal(jobOk(r.status, r.results.join("\n")), false);
  // 줄바꿈 없는 긴 출력 뒤의 RESULT 줄, RESULT로 시작하는 아주 긴 줄
  r = await job("process.stderr.write('x'.repeat(200000) + '\\nRESULT done — 2\\n')");
  assert.deepEqual(r.results, ["RESULT done — 2"]);
  r = await job("process.stderr.write('RESULT done ' + 'y'.repeat(200000))");
  assert.equal(r.results.length, 1);
  assert.ok(r.results[0].startsWith("RESULT done"));
  assert.equal(r.e.n, 200012);
  // 띄우지 못함
  r = await runJob(join(tmpdir(), "없는-실행-파일-" + process.pid), [], sink(), sink());
  assert.equal(r.status, null);
});

test("코드 감추기·새 코드 파일·서버 주소·명령줄", () => {
  assert.deepEqual(hideCodes({ ok: true, code: "X", staff: [{ id: "S01", code: "Y" }], n: [1] }), { ok: true, staff: [{ id: "S01" }], n: [1] });
  const at = Date.UTC(2026, 11, 11, 3, 4, 5);
  assert.equal(codeFileName(at), "업무공유-새코드-20261211-120405.txt");
  assert.match(codeFileText([{ id: "S12", name: "새사감", code: "AAAA-BBBB-CCCC" }], at), /^업무 공유 개인 코드 — 2026-12-11 12:04 만듦\r\n\r\nS12 새사감: AAAA-BBBB-CCCC\r\n/);
  assert.equal(serverOk("https://worklog-share.abc-1.workers.dev"), true);
  for (const u of ["https://worklog-share.abc.workers.dev/", "http://worklog-share.abc.workers.dev", "https://evil.example", "http://127.0.0.1", "https://script.google.com/macros/s/x/exec"]) assert.equal(serverOk(u), false, u);
  assert.deepEqual([remoteOk("https://worklog-share.abc-1.workers.dev"), remoteOk("http://127.0.0.1:8799"), localOk("http://127.0.0.1:8799"), localOk("https://worklog-share.a.workers.dev")], [true, false, true, false]);
  assert.deepEqual(toCmd(["add", "김", "교사"]), { cmd: "add", name: "김", team: "교사" });
  assert.deepEqual(toCmd(["maint", "off"]), { cmd: "maint", on: false });
  assert.deepEqual(toCmd(["file-del", "f1", "e1"]), { cmd: "file_del", id: "f1", etag: "e1" });
  assert.deepEqual(toCmd(["cleanup", "--force"]), { cmd: "cleanup", force: true });
  assert.match(toCmd(["maint", "켜기"]).error, /maint on/);
  assert.match(toCmd(["phrases", "x.json"], () => [["분류"]]).error, /phrases 파일은/);
  assert.match(toCmd(["cats", "x.json"], () => ["양식", 3]).error, /cats 파일은/);
  assert.match(toCmd(["모름"]).error, /모르는 명령/);
});

// 가짜 서버 — 관리 입구만 Board 핵심으로 넘김
async function serve(s) {
  const srv = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const r = await s.core.admin(new Request("https://board/admin", { method: "POST", headers: { authorization: req.headers.authorization || "" }, body: Buffer.concat(chunks) }));
    res.writeHead(r.status, { "content-type": "application/json" });
    res.end(await r.text());
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  return { srv, url: "http://127.0.0.1:" + srv.address().port };
}
function tool(env, ...args) {
  return new Promise(res => execFile(process.execPath, [TOOL, ...args], { env: { ...process.env, ...env }, encoding: "utf8", timeout: 60000 }, (e, out, err) => res({ code: e ? e.code : 0, out: out + err })));
}

test("init — 설정 폴더·관리 열쇠(64자, 찍지 않음)를 만들고 다시 해도 열쇠는 그대로, 틀린 주소는 거절", async () => {
  const home = mkdtempSync(join(tmpdir(), "share-home-"));
  const bad = await tool({ WORKLOG_SHARE_HOME: home }, "init", "https://script.google.com/macros/s/x/exec");
  assert.equal(bad.code, 2);
  assert.equal(existsSync(join(home, "admin.key")), false);
  const a = await tool({ WORKLOG_SHARE_HOME: home }, "init", "http://127.0.0.1:8799");
  const key = readFileSync(join(home, "admin.key"), "utf8");
  assert.equal(a.code, 0);
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.ok(!a.out.includes(key));
  writeFileSync(join(home, "config.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(home, "config.json"), "utf8")), sheetId: "시트" }));
  const b = await tool({ WORKLOG_SHARE_HOME: home }, "init", "http://127.0.0.1:8800/");
  assert.match(b.out, /있던 것 그대로/);
  assert.equal(readFileSync(join(home, "admin.key"), "utf8"), key);
  assert.deepEqual(JSON.parse(readFileSync(join(home, "config.json"), "utf8")), { server: "http://127.0.0.1:8800", sheetId: "시트" });
  // 설정 없이 다른 명령 — 안내만
  const none = await tool({ WORKLOG_SHARE_HOME: mkdtempSync(join(tmpdir(), "share-none-")) }, "status");
  assert.equal(none.code, 2);
  assert.match(none.out, /먼저 node cf-server\/admin.mjs init/);
});

test("관리 명령 — 새 코드는 화면에 찍지 않고 설정 폴더 codes 파일에만(겹치지 않는 이름), 그 코드로 들어가짐, 코드 다시 만들면 옛 코드 무효, 나머지 명령", async () => {
  const s = await boot(["김사감", "이사감"]);
  const { srv, url } = await serve(s);
  try {
    const home = mkdtempSync(join(tmpdir(), "share-home-")), desk = join(home, "codes");
    writeFileSync(join(home, "config.json"), JSON.stringify({ server: url }));
    writeFileSync(join(home, "admin.key"), ADMIN);
    const env = { WORKLOG_SHARE_HOME: home, WORKLOG_SHARE_NO_OPEN: "1", OneDrive: "", OneDriveConsumer: "", OneDriveCommercial: "" };
    const outs = [];
    const run = async (...a) => { const r = await tool(env, ...a); outs.push(r.out); return r; };
    const codeIn = f => (readFileSync(join(desk, f), "utf8").match(CODE_RE) || [])[0];
    // 추가 — 파일 하나, 그 코드로 들어가짐
    const add = await run("add", "새사감", "교사");
    assert.equal(add.code, 0, add.out);
    assert.match(add.out, /"id": "S03"/);
    let files = readdirSync(desk);
    assert.equal(files.length, 1);
    const c1 = codeIn(files[0]);
    assert.match(readFileSync(join(desk, files[0]), "utf8"), /S03 새사감: /);
    assert.equal((await s.call(c1, "list")).me.name, "새사감");
    // 코드 다시 만들기 — 같은 초에도 새 파일, 옛 코드 무효
    const re = await run("recode", "S03");
    assert.equal(re.code, 0, re.out);
    files = readdirSync(desk);
    assert.equal(files.length, 2);
    const codes = files.map(codeIn);
    assert.equal(new Set(codes).size, 2);
    const fresh = codes.find(c => c !== c1);
    assert.equal((await s.call(c1, "list")).error, "auth");
    assert.equal((await s.call(fresh, "list")).me.id, "S03");
    // 소속·중지·다시 사용·상태
    assert.equal((await run("team", "S03", "사감")).code, 0);
    assert.equal((await run("stop", "S03")).code, 0);
    assert.equal((await s.call(fresh, "list")).error, "auth");
    assert.equal((await run("start", "S03")).code, 0);
    const st = await run("status");
    assert.match(st.out, /"staff": \[/);
    assert.match(st.out, /"name": "새사감"/);
    // 점검 켜기·끄기
    assert.equal((await run("maint", "on")).code, 0);
    assert.equal((await s.call(0, "list")).error, "maint");
    assert.equal((await run("maint", "off")).code, 0);
    assert.equal((await run("maint", "켜기")).code, 2);
    // 문장·분류 — 파일로
    const pf = join(home, "ph.json"), cf = join(home, "cats.json");
    writeFileSync(pf, JSON.stringify([["점호", "점호 끝"], ["점호", "인원 이상 없음"]]));
    writeFileSync(cf, JSON.stringify(["양식", "공문"]));
    assert.match((await run("phrases", pf)).out, /"count": 2/);
    assert.match((await run("cats", cf)).out, /"count": 2/);
    assert.match((await run("phrases", join(home, "없음.json"))).out, /파일을 읽지 못했습니다/);
    // 내보내기 — 파일로, 이미 있으면 덮지 않음
    await post(s, 0, { body: "내보낼 글" });
    const ex = join(home, "export.json");
    assert.match((await run("export", ex)).out, /"글": 1/);
    assert.equal(JSON.parse(readFileSync(ex, "utf8")).posts[0].body, "내보낼 글");
    assert.equal((await run("export", ex)).code, 2);
    // 서버가 거절 — 메시지만, 종료 코드 1
    const nf = await run("file-del", "nofile", "etag");
    assert.equal(nf.code, 1);
    assert.match(nf.out, /없는 파일입니다/);
    // 틀린 열쇠 — admin 오류
    writeFileSync(join(home, "admin.key"), "wrong-admin-key-0123456789abcdef0123456789");
    const wk = await run("status");
    assert.equal(wk.code, 1);
    assert.match(wk.out, /"error": "admin"/);
    // 어느 출력에도 코드·관리 열쇠가 없음
    for (const o of outs) { assert.doesNotMatch(o, CODE_RE, o); assert.ok(!o.includes(ADMIN)); }
  } finally {
    srv.close();
  }
});

test("코드 비밀은 서버 명단이 비었다고 확인될 때만 넣음(상태 조회 실패·명단 있음은 거절, --rotate만 예외), 가져오기는 배포 주소·옛 번호·파일 수가 있어야, 동기화 폴더는 거절", async () => {
  const s = makeBoard();
  const { srv, url } = await serve(s);
  try {
    const home = mkdtempSync(join(tmpdir(), "share-home-")), mark = join(home, "wrangler-called.txt"), fake = join(home, "fake-wrangler.mjs");
    // 가짜 wrangler — 받은 비밀 값의 길이만 적음(값은 적지 않음)
    writeFileSync(fake, `import { writeFileSync } from "node:fs"; let n = 0; process.stdin.on("data", c => { n += c.length; }); process.stdin.on("end", () => writeFileSync(${JSON.stringify(mark)}, process.argv[4] + ":" + n));`);
    writeFileSync(join(home, "config.json"), JSON.stringify({ server: url, wrangler: fake, sheetId: "시트", gids: { "사감": "1", "문장": "2", "분류": "3", "인계": "4", "확인": "5" } }));
    writeFileSync(join(home, "admin.key"), ADMIN);
    const env = { WORKLOG_SHARE_HOME: home, WORKLOG_SHARE_NO_OPEN: "1", OneDrive: "", OneDriveConsumer: "", OneDriveCommercial: "" };
    // 열쇠가 틀려 상태 조회 실패 — 넣지 않음
    writeFileSync(join(home, "admin.key"), "wrong-admin-key-0123456789abcdef0123456789");
    const f1 = await tool(env, "secret", "code");
    assert.deepEqual([f1.code, existsSync(mark)], [2, false]);
    assert.match(f1.out, /명단을 확인하지 못했습니다/);
    writeFileSync(join(home, "admin.key"), ADMIN);
    // 명단 비었음 — 넣음(64자 값)
    const ok = await tool(env, "secret", "code");
    assert.equal(ok.code, 0, ok.out);
    assert.equal(readFileSync(mark, "utf8"), "CODE_SECRET:64");
    // 명단 있음 — 거절, --rotate만
    await s.admin({ cmd: "add", name: "김사감" });
    const f2 = await tool(env, "secret", "code");
    assert.equal(f2.code, 2);
    assert.match(f2.out, /명단이 1명 있습니다/);
    assert.equal((await tool(env, "secret", "code", "--rotate")).code, 0);
    // 가져오기 — 숫자 두 개가 없으면, 시험 서버 주소면 거절(ego lite를 부르기 전)
    assert.match((await tool(env, "import", "--old-max", "12")).out, /import --old-max <N> --drive-files <N>/);
    assert.match((await tool(env, "oldcheck")).out, /oldcheck --drive-files <N>/);
    for (const bad of ["abc", "12345", "-1", "1.5"]) assert.match((await tool(env, "import", "--old-max", bad, "--drive-files", "0")).out, /import --old-max <N> --drive-files <N>/, bad);
    assert.match((await tool(env, "oldcheck", "--drive-files", "x")).out, /oldcheck --drive-files <N>/);
    const loc = await tool(env, "import", "--old-max", "12", "--drive-files", "0");
    assert.equal(loc.code, 2);
    assert.match(loc.out, /배포한 Worker 주소/);
    // 설정 폴더가 OneDrive 안 — 어떤 명령도 하지 않음
    const od = await tool({ ...env, OneDrive: home }, "status");
    assert.equal(od.code, 2);
    assert.match(od.out, /동기화 폴더/);
    assert.equal((await tool({ ...env, OneDrive: home }, "init", url)).code, 2);
  } finally {
    srv.close();
  }
});
