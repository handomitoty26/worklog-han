// 업무 공유 새 서버 점검 — 떠 있는 서버(wrangler dev·배포)에 요청 12종과 바이트 경계를 보내고 걸린 시간·행 수·R2 작업 수를 적음(코드·열쇠는 화면에 찍지 않음)
// 쓰기: node cf-server/check.mjs <서버 주소> [--fresh] [--load] [--tail]
//   내 PC 시험 서버(http://127.0.0.1:<포트>) — 관리 열쇠는 cf-server/.dev.vars의 ADMIN_KEY 줄에서만 읽는다.
//   배포한 서버 — 설정 폴더(%USERPROFILE%\.worklog-share) config.json의 server와 똑같은 주소일 때만, 관리 열쇠는 admin.key(감사 지적 7).
//   --fresh: 빈 시험 서버(내 PC만)에 시험 사감 셋을 가져오기(import)로 만듦. 없으면 관리 입구 add로 2시간짜리 시험 계정을 만든다
//            (시험 계정은 정식 팀원과 서로 보내지도 보지도 않고, 만료 하루 뒤 서버 정리가 지움 — 지적 22).
//   --load: 전환 조건 시험(설계 12) — 받는 사람의 목록이 정확히 400건(부하 글 400건 중 조치 필요 151건 — 미조치가 150을 넘어 넘침 표시,
//           40명이 모두 조치해 끝난 최대 관계 글은 끝난 글 249건과 함께 250건),
//           받는 사람 20 + 더함 20의 확인·조치,
//           사진 1장/3장 조치, 머리글만 받고 끊은 뒤 같은 요청 번호로 재전송, 목록 20번. 목표(목록 1초, 사진 1장 조치 3초, 20번 중 멈춤 0)를 못 맞추면 실패.
//   --tail: 배포한 서버만 — wrangler tail로 요청마다 계산 시간을 받아 10ms 넘은 수를 셈(기록에 그 칸이 없으면 대시보드에서 보라고 적음).
// 요청마다 서버가 답한 행 수(x-share-cost)의 최댓값을 관문 비용(COST)과 대조하고, R2 작업 수는 관리 상태(달마다 장부)의 차이로 적는다(지적 45).
// 정식 팀원의 살아 있는 글이 있는 서버(사용 중)에는 돌지 않는다. 글·파일 번호는 보내기 전에 정리 목록에 적고(응답을 잃어도 정리),
// 끝나면(중간에 실패해도) 작성자가 취소하고 다시 조회해 남은 시험 글이 없는지 보고, 올린 시험 파일을 지우고, 시험 사감을 중지한다.
import { readFileSync, openSync, closeSync, unlinkSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import http from "node:http";
import https from "node:https";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { HO, sidSort } from "./src/rules.mjs";
import { localOk, remoteOk, tailEvents, tailRun } from "./admin-lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const HOME = process.env.WORKLOG_SHARE_HOME || join(homedir(), ".worklog-share");
const [BASE0, ...FLAGS] = process.argv.slice(2);
const FRESH = FLAGS.includes("--fresh"), LOAD = FLAGS.includes("--load"), TAIL = FLAGS.includes("--tail");
const stop = m => { console.log(m); process.exit(2); };
if (!BASE0 || FLAGS.some(f => !["--fresh", "--load", "--tail"].includes(f))) stop("쓰기: node cf-server/check.mjs <서버 주소> [--fresh] [--load] [--tail]");
const BASE = BASE0.replace(/\/$/, "");
let ADMIN = "", CFG = null;
if (localOk(BASE)) {
  if (TAIL) stop("--tail은 배포한 서버만 됩니다");
  try { ADMIN = ((/^ADMIN_KEY=(.+)$/m.exec(readFileSync(join(HERE, ".dev.vars"), "utf8")) || [])[1] || "").trim(); } catch { ADMIN = ""; }
  if (!ADMIN) stop("cf-server/.dev.vars에 ADMIN_KEY 줄이 없습니다");
} else if (remoteOk(BASE)) {
  if (FRESH) stop("--fresh는 내 PC 시험 서버만 됩니다");
  try { CFG = JSON.parse(readFileSync(join(HOME, "config.json"), "utf8")); ADMIN = readFileSync(join(HOME, "admin.key"), "utf8").trim(); } catch { CFG = null; }
  if (!CFG || CFG.server !== BASE || ADMIN.length < 32) stop("배포한 서버는 설정 폴더 config.json의 server와 같은 주소만 됩니다 — 관리 열쇠를 다른 곳에 보내지 않음");
} else stop("서버 주소가 맞지 않습니다 — http://127.0.0.1:<포트> 또는 설정한 https://worklog-share.○○○.workers.dev");

const ORIGIN = "https://handomitoty26.github.io";
const TEST_MIN = 120;
const sha = b => createHash("sha256").update(b).digest("hex");
const code12 = () => Array.from(randomBytes(12), x => HO.CODE_CHARS[x & 31]).join("");
const alnum = n => Array.from(randomBytes(n), x => "abcdefghijkmnpqrstuvwxyz23456789"[x & 31]).join("");
const kst = ms => new Date(ms + 9 * 3600e3).toISOString().slice(0, 19) + "+09:00";
const jpeg = (n, f) => { const b = Buffer.alloc(n, f); b[0] = 255; b[1] = 216; b[2] = 255; return b; };
const pct = (a, q) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

const rows = [];
let fails = 0;
function note(name, ok, ms, memo = "") { rows.push([ok ? "통과" : "실패", name, ms == null ? "" : Math.round(ms) + "ms", memo]); if (!ok) fails++; }
// 이번 실행이 만든 것 — 끝에 정리(글은 [작성자, 번호], 파일은 번호, 사감은 add로 만든 사람). 보내기 전에 적는다
const made = { staff: [], posts: [], files: [] };
// 요청 종류마다 서버가 답한 행 수의 최댓값 [읽기, 쓰기, 요청 수]
const cost = {};
const today = kst(Date.now()).slice(0, 10);
// 이번 실행 표식 — 모든 요청 주소에 ?run=을 붙여 tail 기록에서 이번 실행만 고른다(서버 앞문은 경로만 보므로 동작은 같음)
const RUN = alnum(12);
const at = p => `${BASE}${p}?run=${RUN}`;
// tail 연결을 확인한 뒤 시작한 POST 중 응답(상태 줄)을 받은 수 — 이번 실행의 POST 기록이 이보다 적으면 tail이 빠뜨린 것
let tailOn = false, responded = 0;
const mark = () => { const on = tailOn; return () => { if (on) responded++; }; };

async function admin(cmd) {
  const done = mark();
  const r = await fetch(at("/admin"), { method: "POST", headers: { authorization: "Bearer " + ADMIN, "content-type": "application/json" }, body: JSON.stringify(cmd), redirect: "error", signal: AbortSignal.timeout(60000) });
  done();
  return JSON.parse(await r.text());
}
function track(op, h) {
  const m = /^(\d+),(\d+)$/.exec(h || "");
  if (!m) return;
  const c = cost[op] || (cost[op] = [0, 0, 0]);
  c[0] = Math.max(c[0], Number(m[1]));
  c[1] = Math.max(c[1], Number(m[2]));
  c[2]++;
}
const headOf = (who, op, data, headOver) => Buffer.from(JSON.stringify({ proto: 5, op, code: who.code, ...(["post", "ack", "act", "close", "addto", "withdraw"].includes(op) ? { who: who.id } : {}), data, ...headOver }), "utf8");
// 앱처럼 보냄 — 머리 한 줄(+ 줄바꿈 + 바이트), 받기 성공은 바이트 + 메타. 닿지 못하거나 시간 안에 답이 없으면 j.error "net"
async function send(who, op, data, parts, headOver, wait = 60000) {
  const head = headOf(who, op, data, headOver);
  const body = parts ? Buffer.concat([head, Buffer.from("\n"), ...parts]) : head;
  const t = performance.now(), done = mark();
  try {
    const r = await fetch(at("/"), { method: "POST", headers: { "content-type": "text/plain;charset=utf-8" }, body, redirect: "error", signal: AbortSignal.timeout(wait) });
    done();
    track(op, r.headers.get("x-share-cost"));
    const type = r.headers.get("content-type") || "";
    if (type.startsWith("application/octet-stream")) {
      const bytes = Buffer.from(await r.arrayBuffer()), ms = performance.now() - t;
      return { ms, status: r.status, j: {}, meta: JSON.parse(Buffer.from(r.headers.get("x-share-meta"), "base64url").toString("utf8")), bytes };
    }
    const text = await r.text();
    return { ms: performance.now() - t, status: r.status, j: JSON.parse(text) };
  } catch (e) {
    return { ms: performance.now() - t, status: 0, j: { ok: false, error: "net", message: e && e.name === "TimeoutError" ? "시간 안에 답이 없음" : "닿지 못함" } };
  }
}
// 응답을 잃은 요청 — 머리글(상태 줄)까지만 받고 연결을 끊음(본문은 읽지 않음). 서버는 이미 처리를 끝냈을 수 있다
function sendLost(who, op, data, parts) {
  const body = Buffer.concat([headOf(who, op, data), Buffer.from("\n"), ...parts]);
  const u = new URL(at("/")), mod = u.protocol === "https:" ? https : http;
  const t = performance.now(), done = mark();
  return new Promise(res => {
    const q = mod.request(u, { method: "POST", headers: { "content-type": "text/plain;charset=utf-8", "content-length": String(body.length) } }, r => {
      done();
      res({ ms: performance.now() - t, status: r.statusCode });
      r.destroy();
      q.destroy();
    });
    q.on("error", e => res({ ms: performance.now() - t, status: 0, err: String(e.code || e) }));
    q.end(body);
  });
}
// 날 것의 요청(길이 머리글을 마음대로) — 경계 시험
function raw(headers, chunks) {
  const u = new URL(at("/")), mod = u.protocol === "https:" ? https : http, done = mark();
  return new Promise((res, rej) => {
    const q = mod.request(u, { method: "POST", headers }, r => { done(); let b = ""; r.setEncoding("utf8"); r.on("data", c => { b += c; }); r.on("end", () => res({ status: r.statusCode, b })); });
    q.on("error", rej);
    for (const c of chunks) q.write(c);
    q.end();
  });
}
const isBad = (r, re) => r.status === 200 && r.j && r.j.ok === false && r.j.error === "bad" && (!re || re.test(r.j.message || ""));
const why = r => (r.j.ok ? "" : r.j.message || r.j.error || "");
// 시험 사감 만들기 — 관리 입구 add의 2시간짜리 시험 계정(코드는 메모리에만), 만든 사람은 끝에 중지
async function addStaff(names) {
  const out = [];
  for (const name of names) {
    const r = await admin({ cmd: "add", name, team: "사감", test: TEST_MIN });
    if (!r.ok) throw new Error("시험 사감 만들기 실패: " + (r.message || r.error));
    const x = { id: r.id, name, code: r.code.replace(/-/g, "") };
    out.push(x);
    made.staff.push(x);
  }
  return out;
}
// 글 올리기 — 보내기 전에 정리 목록에 적음(응답을 잃어도 끝에 취소)
async function post(who, data) {
  made.posts.push([who, data.id]);
  return send(who, "post", data);
}
// 파일 올리기 — 서버는 파일 번호를 새로 매긴다(보낸 올리기 번호는 put 칸, 관리 목록에 없음). 성공 응답의 파일 번호를 정리 목록에 적고,
// 응답을 잃은 올리기는 끝에 이번 실행 시험 사감이 올린 파일로 찾는다
async function putFile(who, data, bytes) {
  const r = await send(who, "file_put", data, [bytes]);
  if (r.j.ok && r.j.file && typeof r.j.file.id === "string") made.files.push(r.j.file.id);
  return r;
}

// wrangler tail — 배포한 서버의 요청마다 계산 시간(기록에 칸이 있을 때). 출력 본문은 찍지 않고 숫자만 읽는다.
// 이번 실행 기록만 센다(tailRun — 바깥 Worker는 ?run= 표식, 안쪽 Board는 같은 접속 주소·시간). 같은 PC의 다른 점검과 섞이지 않게 잠금을 둔다
const sleep = ms => new Promise(r => setTimeout(r, ms));
const LOCK = join(HOME, "check.lock");
let tail = null, tailOut = "", tailErr = "", tailFrom = 0, tailDied = false, tailStopping = false, lockHeld = false;
async function tailStart() {
  if (!CFG.wrangler) throw new Error("config.json의 wrangler(wrangler.js 절대 경로)가 필요합니다");
  try { closeSync(openSync(LOCK, "wx")); lockHeld = true; }
  catch (e) { throw new Error(e && e.code === "EEXIST" ? `다른 점검이 도는 중이거나 지난 점검이 잠금을 남겼습니다 — 도는 점검이 없으면 ${LOCK}을 지우고 다시` : "점검 잠금을 만들지 못했습니다"); }
  tailFrom = Date.now();
  tail = spawn(process.execPath, [CFG.wrangler, "tail", "--format", "json", "--config", join(HERE, "wrangler.jsonc")], { windowsHide: true });
  tail.stdout.setEncoding("utf8");
  tail.stderr.setEncoding("utf8");
  tail.stdout.on("data", c => { tailOut += c; });
  tail.stderr.on("data", c => { tailErr = (tailErr + c).slice(-20000); }); // 샘플링 알림을 보려고 끝부분만 둠(찍지 않음)
  tail.once("exit", () => { if (!tailStopping) tailDied = true; });
  // json 형식은 연결돼도 연결 문장을 찍지 않는다(4.173.1 실측) — 이번 실행 표식을 붙인 GET /을 2초마다 보내, 그 기록이 30초 안에 들어오면
  // 이 tail이 설정한 배포를 보고 있는 것으로 본다(다른 계정의 같은 이름 Worker나 다른 사람의 GET으로는 통과하지 않음)
  const end = Date.now() + 30000;
  const seen = () => tailRun(tailEvents(tailOut).events, { base: BASE, run: RUN, from: tailFrom, to: Date.now() }).probes > 0;
  let connected = false;
  while (Date.now() < end) {
    if (seen()) { connected = true; break; }
    await fetch(at("/"), { redirect: "error", signal: AbortSignal.timeout(Math.max(1, Math.min(5000, end - Date.now()))) }).then(r => r.arrayBuffer()).catch(() => {});
    const next = Math.min(end, Date.now() + 2000);
    while (Date.now() < next && !seen()) await sleep(250);
  }
  if (!connected) throw new Error("wrangler tail이 30초 안에 이번 점검의 확인 요청 기록을 받지 못했습니다(연결 안 됨·다른 계정이나 다른 Worker를 보는 중)");
  tailOn = true;
}
async function tailStop() {
  if (!tail) return;
  await sleep(5000);
  tailStopping = true;
  const closed = new Promise(r => tail.once("close", r));
  tail.kill();
  await Promise.race([closed, sleep(10000)]); // 파이프에 남은 기록까지 다 읽고 센다
  if (lockHeld) { try { unlinkSync(LOCK); } catch { /* 지우지 못하면 다음 점검이 알려 줌 */ } lockHeld = false; }
  const { events, bad } = tailEvents(tailOut, true);
  const r = tailRun(events, { base: BASE, run: RUN, from: tailFrom, to: Date.now() });
  const lost = [];
  if (tailDied) lost.push("wrangler tail이 점검 도중 끝남");
  if (/sampl/i.test(tailErr)) lost.push("tail이 기록을 표본만 보낸다고(샘플링) 알림");
  if (bad) lost.push(`기록 ${bad}건을 읽지 못함`);
  if (r.posts < responded) lost.push(`이번 점검 POST ${responded}건 중 기록 ${r.posts}건`);
  if (!r.posts) lost.push("이번 점검 POST 기록이 없음");
  if (!r.boardN) lost.push("안쪽(Board) 기록이 없음");
  if (r.boardN > r.posts) lost.push(`안쪽(Board) 기록 ${r.boardN}건이 이번 POST ${r.posts}건보다 많음 — 같은 접속 주소의 다른 요청이 섞임`);
  const stat = cpu => `${cpu.length}건·가운데 ${pct(cpu, 0.5)}ms·가장 김 ${Math.max(...cpu)}ms·10ms 넘음 ${cpu.filter(x => x > 10).length}건`;
  // tail은 요청이 잦으면(초당 약 10건에서도) 알림 없이 기록을 버린다(12-17 실측) — 판정은 실패로 두고, 들어온 기록의 숫자는 참고로만 적는다
  if (lost.length) {
    const ref = [["바깥", r.worker], ["안쪽", r.board]].filter(([, c]) => c.length).map(([k, c]) => `${k} ${stat(c)}`).join(" / ");
    note("계산 시간(wrangler tail)", false, null, "측정이 온전하지 않음 — " + lost.join("·") + (ref ? ` (참고로 들어온 기록: ${ref} — 판정은 Cloudflare 대시보드 측정값으로)` : ""));
    return;
  }
  // 바깥(Worker, 요청 하나에 하나)과 안쪽(Board, Board를 부른 요청 하나에 하나)을 따로 — 한 요청을 두 표본으로 세지 않음
  for (const [name, cpu, n] of [["바깥 요청(Worker)", r.worker, r.posts], ["안쪽(Board)", r.board, r.boardN]]) {
    if (!cpu.length) { note(`계산 시간 — ${name}`, true, null, `기록 ${n}건에 계산 시간 칸이 없음 — Cloudflare 대시보드 worklog-share 측정값에서 이 시각 무렵을 보세요`); continue; }
    if (cpu.length < n) { note(`계산 시간 — ${name}`, false, null, `기록 ${n}건 중 ${n - cpu.length}건에 계산 시간 칸이 없음`); continue; }
    const over = cpu.filter(x => x > 10).length;
    note(`전환 조건 — 계산 시간 10ms 넘음이 드묾(5% 이하) — ${name}`, over <= cpu.length * 0.05, null, `요청 ${stat(cpu)}`);
  }
}

let r2a = null;
try {
  // ── 준비: 사용 중인 서버가 아닌지, 빈 시험 서버인지 ──
  const st0 = await admin({ cmd: "status" });
  if (!st0.ok) throw new Error("관리 상태를 읽지 못했습니다: " + (st0.message || st0.error));
  if (FRESH && st0.staff.length) throw new Error(`빈 서버가 아닙니다(명단 ${st0.staff.length}명) — --fresh는 빈 시험 서버에만`);
  if (!FRESH && st0.liveReal) throw new Error(`정식 팀원의 살아 있는 글이 ${st0.liveReal}건 있습니다 — 점검은 사용 시작 전에만`);
  r2a = st0.r2;
  if (TAIL) await tailStart();
  let S;
  if (FRESH) {
    S = ["S01", "S02", "S03"].map((id, i) => ({ id, name: "시험" + "가나다"[i], code: code12() }));
    const r = await admin({ cmd: "import", rows: S.map(x => ({ id: x.id, name: x.name, code: x.code, st: "사용", team: "사감", made: kst(Date.now()) })) });
    if (!r.ok) throw new Error("가져오기 실패: " + (r.message || r.error));
    await admin({ cmd: "cats", list: HO.CATS_FIRST });
    await admin({ cmd: "phrases", rows: HO.PH_FIRST });
  } else {
    const tag = alnum(4);
    S = await addStaff(["가", "나", "다"].map(x => "점검" + tag + x));
  }
  await basic(S);
  if (LOAD) await load();
} catch (e) {
  note("점검 중단", false, null, e && e.message ? e.message : "알 수 없음");
} finally {
  await report().catch(e => note("측정 정리", false, null, e && e.message ? e.message : "알 수 없음"));
  await tidy();
  await tailStop().catch(() => {});
}

for (const r of rows) console.log(r.join(" | "));
console.log(fails ? `실패 ${fails}건` : `모두 통과(${rows.length}건)`);
process.exit(fails ? 1 : 0);

// ── 요청 12종과 바이트 경계 ──
async function basic([A, B, C]) {
  // ── 앞문 ──
  {
    const t = performance.now(), r = await fetch(at("/"), { redirect: "error" }), b = await r.text();
    note("GET 안내 글", r.status === 200 && b.includes("업무 공유 서버"), performance.now() - t);
    const o = await fetch(at("/"), { method: "OPTIONS", headers: { origin: ORIGIN, "access-control-request-method": "POST" }, redirect: "error" });
    note("OPTIONS 운영 출처", o.status === 204 && o.headers.get("access-control-allow-origin") === ORIGIN, null);
    const dx = mark(), x = await fetch(at("/"), { method: "POST", headers: { origin: "https://evil.example" }, body: "{}", redirect: "error" });
    dx();
    note("다른 출처 403", x.status === 403, null);
    const dn = mark(), n = await fetch(at("/nope"), { method: "POST", body: "{}", redirect: "error" });
    dn();
    note("다른 경로 404", n.status === 404, null);
  }
  // ── 바이트 경계 ──
  {
    const chunked = await raw({ "content-type": "text/plain", "transfer-encoding": "chunked" }, ["{}"]);
    note("길이 머리글 없는 JSON 요청 → 서버가 읽고 bad", chunked.status === 200 && /"error":"bad"/.test(chunked.b), null);
    const zero = await raw({ "content-type": "text/plain", "content-length": "0" }, []);
    note("길이 0 → bad", zero.status === 200 && /"error":"bad"/.test(zero.b), null);
    // 길이만 적고 본문을 안 보내면 wrangler dev의 본문 비우기가 기다리다 멈춤(개발 실행기만) — 실제처럼 그만큼 보냄
    const big = await raw({ "content-type": "text/plain", "content-length": String(HO.PUT_MAX + 1) }, [Buffer.alloc(HO.PUT_MAX + 1, 97)]).catch(e => ({ status: 0, b: String(e.code || e) }));
    note("길이 한도 초과 → bad(본문 안 읽음)", big.status === 200 && /"error":"bad"/.test(big.b), null, big.status ? "" : big.b);
    const dr = mark(), r = await fetch(at("/"), { method: "POST", headers: { "content-type": "text/plain" }, body: "a".repeat(HO.REQ_MAX + 10), redirect: "error" });
    dr();
    note("머리 줄 한도 초과(줄바꿈 없음) → bad", /"error":"bad"/.test(await r.text()), null);
  }
  // ── 요청 12종 ──
  const lA = await send(A, "list", {});
  note("list", lA.j.ok === true && lA.j.me.id === A.id, lA.ms);
  const hid1 = alnum(12), hid2 = alnum(12), hid3 = alnum(12);
  const postData = (id, body) => ({ id, date: today, time: "10:00", place: "시험", body, scope: "직접", to: [B.id], urgent: false, need: true });
  const p1 = await post(A, postData(hid1, "점검 시험 글 1"));
  note("post", p1.j.ok === true, p1.ms, why(p1));
  const p1b = await send(A, "post", postData(hid1, "점검 시험 글 1"));
  note("post 다시(같은 번호 — 한 건)", p1b.j.ok === true, p1b.ms);
  await post(A, postData(hid2, "점검 시험 글 2"));
  await post(A, postData(hid3, "점검 시험 글 3"));
  const ak = await send(B, "ack", { id: hid1, kind: "ack" });
  note("ack", ak.j.ok === true, ak.ms);
  const ph = [jpeg(300000, 7), jpeg(500000, 9)];
  const rq = alnum(20);
  const act = await send(B, "act", { id: hid1, req: rq, memo: "'- 점검함", photos: ph.map(b => ({ size: b.length, sha: sha(b) })) }, ph);
  const d = act.j.ok && act.j.item ? act.j.item.dones.find(x => x.sid === B.id) : null;
  note("act 사진 2장(800KB)", !!d && d.ph.length === 2 && d.memo === "'- 점검함", act.ms, why(act));
  const act2 = await send(B, "act", { id: hid1, req: rq, memo: "'- 점검함", photos: ph.map(b => ({ size: b.length, sha: sha(b) })) }, ph);
  note("act 다시(같은 요청 번호 — R2에 다시 쓰지 않음)", act2.j.ok === true, act2.ms);
  const wrong = await send(B, "act", { id: hid2, req: alnum(20), memo: "지문 틀림", photos: [{ size: ph[0].length, sha: sha(ph[1]) }] }, [ph[0]]);
  note("act 지문 틀림 → R2가 거절", isBad(wrong, /사진 내용이 맞지 않습니다/), wrong.ms, why(wrong));
  const short = await send(B, "act", { id: hid2, req: alnum(20), memo: "길이 틀림", photos: [{ size: 100, sha: sha(Buffer.alloc(100)) }] }, [jpeg(50, 1)]);
  note("act 본문 길이가 사진 크기와 다름 → bad", isBad(short), short.ms, why(short));
  const notJpeg = Buffer.alloc(1000, 5);
  const nj = await send(B, "act", { id: hid2, req: alnum(20), memo: "JPEG 아님", photos: [{ size: notJpeg.length, sha: sha(notJpeg) }] }, [notJpeg]);
  note("act JPEG 아님 → bad", isBad(nj, /JPEG/), nj.ms, why(nj));
  if (d) {
    const g = await send(A, "photo_get", { id: hid1, fid: d.ph[1] });
    note("photo_get 바이트·지문", !!g.bytes && g.bytes.equals(ph[1]) && g.meta.sha256 === sha(ph[1]) && g.meta.size === ph[1].length, g.ms);
  }
  const cl = await send(A, "close", { id: hid2, req: alnum(20), memo: "=합계 확인" });
  note("close", cl.j.ok === true && cl.j.item && cl.j.item.close.memo === "=합계 확인", cl.ms, why(cl));
  const ad = await send(A, "addto", { id: hid3, req: alnum(20), ids: [C.id] });
  note("addto", ad.j.ok === true, ad.ms, why(ad));
  const wd = await send(A, "withdraw", { id: hid3 });
  note("withdraw", wd.j.ok === true, wd.ms);
  const lB = await send(B, "list", {});
  note("list 받는 사람", lB.j.ok === true && lB.j.items.some(x => x.id === hid1), lB.ms);
  // ── 공용 파일 ──
  const fl = await send(A, "files", { cat: "" });
  note("files", fl.j.ok === true && Array.isArray(fl.j.cats) && fl.j.cats.length > 0, fl.ms);
  const cat = fl.j.cats ? fl.j.cats[0] : "양식";
  const f1 = randomBytes(1000000), f10 = Buffer.alloc(HO.FILE_MAX, 3);
  const bad = await putFile(A, { id: alnum(20).toUpperCase(), cat, name: "지문틀림.pdf", size: f1.length, sha: sha(f10) }, f1);
  note("file_put 지문 틀림 → R2가 거절", isBad(bad, /파일 내용이 맞지 않습니다/), bad.ms, why(bad));
  const put1 = await putFile(A, { id: alnum(20).toUpperCase(), cat, name: "점검 1MB.pdf", size: f1.length, sha: sha(f1) }, f1);
  note("file_put 1MB", put1.j.ok === true, put1.ms, why(put1));
  const put10 = await putFile(A, { id: alnum(20).toUpperCase(), cat, name: "점검 10MB.pdf", size: f10.length, sha: sha(f10) }, f10);
  note("file_put 10MB", put10.j.ok === true, put10.ms, why(put10));
  if (put1.j.ok) {
    const g = await send(B, "file_get", { id: put1.j.file.id });
    note("file_get 1MB 바이트·이름", !!g.bytes && g.bytes.equals(f1) && g.meta.name === "점검 1MB.pdf" && g.meta.sha256 === sha(f1), g.ms);
  }
  if (put10.j.ok) {
    const g = await send(B, "file_get", { id: put10.j.file.id });
    note("file_get 10MB", !!g.bytes && g.bytes.equals(f10), g.ms);
  }
  // ── 인증·관리 ──
  const au = await send({ id: A.id, code: code12() }, "list", {});
  note("틀린 코드 → auth", au.j.ok === false && au.j.error === "auth", au.ms);
  const st = await admin({ cmd: "status" });
  note("관리 status(코드 해시 없음)", st.ok === true && !/hash/i.test(JSON.stringify(st)), null);
}

// ── 전환 조건(설계 12, 감사 지적 44) ──
async function load() {
  // 시험 계정 41명 — 작성자 X0, 받는 사람 X1~X20, 더함 X21~X40. 받는 사람 R = X1, 부하 글 쓰는 사람 다섯 = X21~X25
  // (사람마다 하루 쓰기 200번 안 — 글 80건 + 확인·조치 2번 + 끝에 취소 80건)
  const tag = alnum(4);
  const X = await addStaff(Array.from({ length: 41 }, (_, i) => "부하" + tag + i));
  const A = X[0], R = X[1], W = X.slice(21, 26);
  // 부하 글 400건 — R에게(먼저 쓴 151건은 조치 필요 — 미조치 151건이라 넘침). 최대 관계 글은 그 뒤에 써서 끝난 글 중 가장 새 글이 되게
  const need = [];
  const t0 = performance.now();
  let fail = 0;
  for (let i = 0; i < 400; i++) {
    const w = W[i % W.length], id = alnum(12);
    const r = await post(w, { id, date: today, time: "09:00", place: "부하", body: "부하 시험 글 " + (i + 1), scope: "직접", to: [R.id], urgent: false, need: i < 151 });
    if (!r.j.ok) fail++;
    else if (i < 151) need.push(id);
  }
  note("부하 — 글 400건 올리기", fail === 0, (performance.now() - t0) / 400, fail ? `실패 ${fail}건` : "한 건 평균");
  // 최대 관계 글 — 받는 사람 20 + 더함 20, 40명 모두 확인·조치(R은 사진 1장)
  const many = alnum(12);
  const mp = await post(A, { id: many, date: today, time: "09:30", place: "부하", body: "받는 사람이 많은 글", scope: "직접", to: sidSort(X.slice(1, 21).map(x => x.id)), urgent: true, need: true });
  note("부하 — 받는 사람 20명 글", mp.j.ok === true, mp.ms, why(mp));
  const ad = await send(A, "addto", { id: many, req: alnum(20), ids: sidSort(X.slice(21).map(x => x.id)) });
  note("부하 — 더함 20명", ad.j.ok === true, ad.ms, why(ad));
  let relFail = 0;
  for (const who of X.slice(1)) {
    const k = await send(who, "ack", { id: many, kind: "ack" });
    const ph = who === R ? [jpeg(400000, 3)] : [];
    const a = await send(who, "act", { id: many, req: alnum(20), memo: who.name + " 조치", ...(ph.length ? { photos: ph.map(b => ({ size: b.length, sha: sha(b) })) } : {}) }, ph.length ? ph : undefined);
    if (!k.j.ok || !a.j.ok) relFail++;
  }
  note("부하 — 많은 글에 40명 확인·조치", relFail === 0, null, relFail ? `실패 ${relFail}명` : "");
  // 목록 20번 — R은 정확히 400건(미조치 151건 중 새 150건 + 끝난 글 250건 = 최대 관계 글 + 부하 249건)과 넘침 표시
  const times = [];
  let stalls = 0, slow = 0, odd = 0, oddWhy = "";
  for (let i = 0; i < 20; i++) {
    const r = await send(R, "list", {}, undefined, undefined, 10000);
    if (r.j.error === "net") stalls++;
    else if (!r.j.ok || !Array.isArray(r.j.items) || r.j.items.length !== 400 || r.j.openMore !== true || !r.j.items.some(x => x.id === many)) {
      odd++;
      if (!oddWhy) oddWhy = r.j.ok ? `(${r.j.items.length}건·넘침 ${r.j.openMore === true}·많은 글 ${r.j.items.some(x => x.id === many)})` : `(${r.j.error})`;
    }
    if (r.ms > 1000) slow++;
    times.push(r.ms);
  }
  note("전환 조건 — 목록 20번 1초 안·멈춤 0·정확히 400건·넘침 표시", stalls === 0 && slow === 0 && odd === 0, pct(times, 0.5),
    `가운데 ${Math.round(pct(times, 0.5))}ms·가장 느림 ${Math.round(Math.max(...times))}ms·1초 넘음 ${slow}·멈춤 ${stalls}·목록 이상 ${odd}${oddWhy}`);
  const lr = cost.list ? cost.list[0] : Infinity;
  const wa = await send(A, "list", {}, undefined, undefined, 10000);
  // 목록 한 번의 최대(12-16 사용자 결정 "약 850행") — 색인·글 151쌍(미조치 + 넘침 확인 1) + 250쌍 + 본인 확인 1 = 803, 그 위에 명단 전체와 문구.
  // 고정 숫자 대신 이 서버의 명단·문구 수로 셈해 숨은 읽기가 없는지 본다
  const sst = await admin({ cmd: "status" });
  const cap = 803 + (Array.isArray(sst.staff) ? sst.staff.length : 0) + (wa.j.ok && Array.isArray(wa.j.phrases) ? wa.j.phrases.length : 0);
  note("전환 조건 — 목록 한 번에 읽은 행 803 + 명단 + 문구 이하", sst.ok === true && wa.j.ok === true && lr <= cap, null, `가장 많이 ${lr}행(서버가 답한 x-share-cost)·상한 ${cap}행`);
  note("부하 — 작성자 목록(받는 사람 40명 글 포함)", wa.j.ok === true && wa.j.items.some(x => x.id === many), wa.ms);
  // 사진 1장 조치 다섯 번 — 3초 안
  const one = [];
  for (const id of need.slice(0, 5)) {
    const b = jpeg(400000, 5);
    const r = await send(R, "act", { id, req: alnum(20), memo: "사진 한 장", photos: [{ size: b.length, sha: sha(b) }] }, [b]);
    one.push(r.j.ok ? r.ms : Infinity);
  }
  note("전환 조건 — 사진 1장 조치 3초 안(5번)", one.length === 5 && one.every(ms => ms <= 3000), pct(one, 0.5), `가장 느림 ${Math.round(Math.max(...one))}ms`);
  // 사진 3장 조치 — 머리글만 받고 끊음(응답을 잃음) → 같은 요청 번호로 다시 보내면 한 건(사진 3장)
  const three = [jpeg(450000, 1), jpeg(450000, 2), jpeg(450000, 4)], rq3 = alnum(20);
  const data3 = { id: need[5], req: rq3, memo: "사진 세 장", photos: three.map(b => ({ size: b.length, sha: sha(b) })) };
  const lost = await sendLost(R, "act", data3, three);
  note("부하 — 사진 3장 조치(머리글만 받고 끊음)", lost.status === 200, lost.ms, lost.err || "");
  const a3b = await send(R, "act", data3, three);
  const dn = a3b.j.ok && a3b.j.item ? a3b.j.item.dones.filter(x => x.sid === R.id) : [];
  note("부하 — 끊긴 뒤 같은 요청 번호로 재전송(한 건·사진 3장)", a3b.j.ok === true && dn.length === 1 && dn[0].ph.length === 3, a3b.ms, why(a3b));
}

// ── 측정 — 요청 종류마다 행 수 최댓값과 관문 비용, R2 작업 수(서버 장부 차이) ──
async function report() {
  for (const [op, [r, w, n]] of Object.entries(cost).sort()) {
    const c = HO.COST[op];
    if (!c) continue;
    note("행 수 — " + op, r <= c[0] && w <= c[1], null, `${n}번 중 가장 많이 읽기 ${r}·쓰기 ${w}(관문 ${c[0]}·${c[1]})`);
  }
  const st = await admin({ cmd: "status" });
  if (!st.ok || !r2a) return;
  const same = st.r2.m === r2a.m;
  note("R2 작업(서버 장부)", true, null, same ? `이번 실행 쓰기 ${st.r2.a - r2a.a}번·읽기 ${st.r2.b - r2a.b}번(이번 달 ${st.r2.a}·${st.r2.b}, 한도 ${HO.R2_A_MONTH}·${HO.R2_B_MONTH})` : `달이 바뀜 — 이번 달 ${st.r2.a}·${st.r2.b}`);
  note("하루 행 합계(관리 상태)", true, null, `읽기 ${st.use.read}·쓰기 ${st.use.written}`);
}

// ── 정리 — 중간에 실패해도 함. 글은 작성자가 취소하고 다시 조회, 파일은 관리 입구에서 지움(etag), 시험 사감은 중지 ──
async function tidy() {
  let ok = 0;
  for (const [who, id] of made.posts) {
    const r = await send(who, "withdraw", { id });
    // 보내지 못한 글(서버에 없음)은 정리할 것이 없음
    if (r.j.ok || (r.j.error === "bad" && /없는 글/.test(r.j.message || ""))) ok++;
  }
  if (made.posts.length) note("정리 — 시험 글 취소", ok === made.posts.length, null, `${ok}/${made.posts.length}`);
  const people = [...new Map([...made.posts.map(([w]) => w), ...made.staff].map(x => [x.id, x])).values()];
  if (made.posts.length) {
    const ids = new Set(made.posts.map(([, id]) => id));
    let left = 0, lost = 0;
    for (const who of people) {
      const r = await send(who, "list", {});
      if (!r.j.ok) lost++;
      else left += r.j.items.filter(x => ids.has(x.id)).length;
    }
    note("정리 — 다시 조회해 남은 시험 글 없음", left === 0 && lost === 0, null, `남음 ${left}건·조회 실패 ${lost}명`);
  }
  // 시험 파일 — 성공 응답으로 받은 번호와 이번 실행 시험 사감이 올린 파일 중 공개(pub)된 것을 지우고, 다시 조회해 남은 공개 파일이 없는지 본다.
  // 끝나지 않은 예약(hold)은 서버 정리가 하루 뒤 지움(12-17 배포 점검에서 옛 정리가 올리기 번호로 찾다 못 찾아 "지움"으로 셈 — 2개 남음)
  const testSid = new Set(made.staff.map(x => x.id)), madeFile = new Set(made.files);
  if (testSid.size || madeFile.size) {
    const ours = l => l.files.filter(f => f.st === "pub" && (madeFile.has(f.id) || testSid.has(f.sid)));
    const list = await admin({ cmd: "files" }).catch(() => null);
    if (!list || !list.ok) note("정리 — 시험 파일 지우기", false, null, "관리 입구 파일 목록 조회 실패");
    else {
      const pub = ours(list);
      // 성공 응답의 번호가 관리 목록에 없으면 번호를 잘못 적은 것(옛 결함) — 지운 것으로 세지 않음
      const unknown = [...madeFile].filter(id => !list.files.some(f => f.id === id)).length;
      let done = 0;
      for (const f of pub) { const r = await admin({ cmd: "file_del", id: f.id, etag: f.etag }).catch(() => null); if (r && r.ok) done++; }
      const again = await admin({ cmd: "files" }).catch(() => null);
      const left = again && again.ok ? ours(again).length : -1;
      note("정리 — 시험 파일 지우기", done === pub.length && left === 0 && unknown === 0, null, `지움 ${done}/${pub.length}·남은 공개 ${left < 0 ? "조회 실패" : left + "개"}·목록에 없는 번호 ${unknown}개`);
    }
  }
  if (made.staff.length) {
    let done = 0;
    for (const x of made.staff) { const r = await admin({ cmd: "stop", id: x.id }).catch(() => null); if (r && r.ok) done++; }
    note("정리 — 시험 사감 중지", done === made.staff.length, null, `${done}/${made.staff.length}`);
  }
}
