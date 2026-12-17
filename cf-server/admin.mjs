// 업무 공유 새 서버 관리 도구 — 관리 입구(/admin)로 명단·문장·분류·파일·점검·정리를 다룸(코드·열쇠는 화면에 찍지 않고, 새 코드는 설정 폴더의 codes 파일 하나에만 — 설계 9)
// 설정은 저장소 밖 폴더(기본 %USERPROFILE%\.worklog-share, WORKLOG_SHARE_HOME으로 바꿈)의 config.json과 admin.key에만 둔다.
//   설정 폴더는 OneDrive 같은 동기화 폴더면 쓰지 않는다(감사 지적 9).
//   config.json: { "server": "https://worklog-share.<계정>.workers.dev", "sheetId": "<옛 시트 ID>", "gids": { "사감": "…", "문장": "…", "분류": "…", "인계": "…", "확인": "…" },
//                  "wrangler": "<wrangler.js 절대 경로>", "rosaRoot": "<ROSA 저장소 — 있으면 ego lite 공용 잠금을 씀>" }
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { toCmd, hideCodes, codeFileName, codeFileText, serverOk, remoteOk, syncedPath, jobOk } from "./admin-lib.mjs";
import { runJob } from "./run-job.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const HOME = process.env.WORKLOG_SHARE_HOME || join(homedir(), ".worklog-share");
const CFG = join(HOME, "config.json"), KEY = join(HOME, "admin.key");
const USAGE = `쓰기: node cf-server/admin.mjs <명령>
  init <서버 주소>                  설정 폴더와 관리 열쇠 파일을 만듦(열쇠는 찍지 않음, 이미 있으면 그대로)
  secret admin | secret code [--rotate]   Worker 비밀 값을 wrangler에 표준 입력으로 넣음(코드 해시 비밀은 어디에도 저장하지 않음)
                                   secret code는 서버 명단이 비어 있다고 확인될 때만(--rotate는 모든 코드를 다시 만들 때)
  import --old-max <N> --drive-files <N>
                                   옛 시트의 사감·문장·분류·인계·확인 탭을 ego lite로 읽어 바로 옮김(배포한 서버만, 처음 한 번 — 같은 명단이면 문장·분류만 이어 함)
                                   N: 옛 Apps Script 스크립트 속성 maxStaffNo, 옛 드라이브 '사감실 공용 파일' 폴더의 파일 수(로사가 셈)
                                   옛 보드에 살아 있는 글이 있거나 파일 수가 0이 아니면 옮기지 않음
  oldcheck --drive-files <N>        옛 보드 마지막 확인(옛 서버 점검 뒤) — 살아 있는 글·파일이 모두 0일 때만 성공
  add <이름> [사감|교사]             새 팀원 — 새 코드는 설정 폴더 codes의 파일에만
  stop <ID> | start <ID>            중지·다시 사용
  team <ID> [사감|교사]              소속 바꾸기(빼면 소속 없음)
  recode <ID>                      코드 다시 만들기 — 설정 폴더 codes의 파일에만(옛 코드는 무효)
  phrases <JSON 파일>               자주 쓰는 문장 — [["분류", "문장"], ...]
  cats <JSON 파일>                  공용 파일 분류 — ["분류", ...]
  files                            공용 파일 목록(ID·etag)
  file-del <ID> <etag>             파일 지우기
  maint on | maint off             점검 켜기·끄기
  status                           명단·글 수·공간·하루 사용량·정리 결과
  cleanup [--force]                정리 지금 돌리기
  sweep                            지우기 대기열 비우기
  export <저장 파일.json>            글 내보내기(JSON, 이미 있는 파일은 덮지 않음)`;

const say = x => console.log(typeof x === "string" ? x : JSON.stringify(hideCodes(x), null, 1));
const readCfg = () => { try { return JSON.parse(readFileSync(CFG, "utf8")); } catch { return null; } };
const readKey = () => { try { return readFileSync(KEY, "utf8").trim(); } catch { return ""; } };

async function admin(cfg, key, cmd) {
  let res;
  try {
    res = await fetch(cfg.server + "/admin", { method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: JSON.stringify(cmd), redirect: "error", signal: AbortSignal.timeout(120000) });
  } catch { return { ok: false, error: "net", message: "서버에 닿지 못했습니다" }; }
  try { return JSON.parse(await res.text()); } catch { return { ok: false, error: "server", message: `응답을 읽지 못했습니다(HTTP ${res.status})` }; }
}

// 새 코드 — 설정 폴더 codes의 파일 하나에만 쓰고(덮지 않음) 메모장으로 엶. 화면에는 ID·이름·파일 이름만.
// 바탕화면은 OneDrive로 동기화될 수 있어 쓰지 않는다(감사 지적 9)
function codeFile(items) {
  const now = Date.now(), dir = join(HOME, "codes"), base = codeFileName(now);
  mkdirSync(dir, { recursive: true });
  let file = "";
  for (let n = 1; n <= 20 && !file; n++) {
    const f = join(dir, n === 1 ? base : base.replace(/\.txt$/, `-${n}.txt`));
    try { writeFileSync(f, codeFileText(items, now), { encoding: "utf8", flag: "wx" }); file = f; } catch (e) { if (e.code !== "EEXIST") throw e; }
  }
  if (!file) throw Object.assign(new Error("새 코드 파일"), { code: "EEXIST" });
  if (!process.env.WORKLOG_SHARE_NO_OPEN) spawn("notepad.exe", [file], { detached: true, stdio: "ignore", windowsHide: false }).unref();
  return file;
}

async function run(args) {
  const [cmd] = args;
  const synced = syncedPath(HOME, process.env);
  if (!cmd || cmd === "help") { console.log(USAGE); return 0; }
  if (cmd === "init") {
    const server = (args[1] || "").replace(/\/$/, "");
    if (!serverOk(server)) { console.log("서버 주소가 맞지 않습니다 — https://worklog-share.○○○.workers.dev 또는 http://127.0.0.1:<포트>"); return 2; }
    if (synced) { console.log(`설정 폴더가 동기화 폴더(OneDrive) 안입니다 — WORKLOG_SHARE_HOME을 동기화되지 않는 곳으로(${HOME})`); return 2; }
    mkdirSync(HOME, { recursive: true });
    const made = !existsSync(KEY);
    if (made) writeFileSync(KEY, randomBytes(32).toString("hex"), { encoding: "utf8", flag: "wx" });
    writeFileSync(CFG, JSON.stringify({ ...(readCfg() || {}), server }, null, 1), "utf8");
    console.log(`설정: ${CFG}\n관리 열쇠: ${made ? "새로 만듦" : "있던 것 그대로"}(${KEY} — 찍지 않음)`);
    return 0;
  }
  if (synced) { console.log(`설정 폴더가 동기화 폴더(OneDrive) 안입니다 — WORKLOG_SHARE_HOME을 동기화되지 않는 곳으로(${HOME})`); return 2; }
  const cfg = readCfg(), key = readKey();
  if (!cfg || !serverOk(cfg.server) || key.length < 32) { console.log(`설정이 없습니다 — 먼저 node cf-server/admin.mjs init <서버 주소>(${HOME})`); return 2; }

  if (cmd === "secret") {
    const which = args[1];
    if (which !== "admin" && which !== "code") { console.log("secret admin 또는 secret code"); return 2; }
    if (!cfg.wrangler || !existsSync(cfg.wrangler)) { console.log("config.json의 wrangler(wrangler.js 절대 경로)가 필요합니다"); return 2; }
    if (which === "code" && args[2] !== "--rotate") {
      // 명단이 있으면 코드 해시 비밀을 바꾸는 순간 모든 코드가 무효 — 명단이 비어 있다고 확인될 때만, 아니면 일부러(--rotate)만(감사 지적 8)
      const st = await admin(cfg, key, { cmd: "status" });
      if (!st.ok || !Array.isArray(st.staff)) { console.log(`명단을 확인하지 못했습니다(${st.message || st.error}) — 처음 설치면 배포·secret admin 뒤 다시, 코드를 모두 다시 만들 때만 secret code --rotate`); return 2; }
      if (st.staff.length) { console.log(`명단이 ${st.staff.length}명 있습니다 — 코드 해시 비밀을 바꾸면 모든 코드를 다시 만들어야 합니다. 정말 바꾸려면 secret code --rotate`); return 2; }
    }
    const name = which === "admin" ? "ADMIN_KEY" : "CODE_SECRET", value = which === "admin" ? key : randomBytes(32).toString("hex");
    const r = spawnSync(process.execPath, [cfg.wrangler, "secret", "put", name, "--config", join(HERE, "wrangler.jsonc")], { input: value, stdio: ["pipe", "inherit", "inherit"], windowsHide: true });
    console.log(r.status === 0 ? `${name}를 넣었습니다(값은 찍지 않음)` : `${name}를 넣지 못했습니다(wrangler 종료 ${r.status})`);
    return r.status === 0 ? 0 : 1;
  }
  if (cmd === "import" || cmd === "oldcheck") {
    const flag = name => { const i = args.indexOf(name); const v = i > 0 ? args[i + 1] : undefined; return /^\d{1,4}$/.test(v || "") ? Number(v) : null; };
    const job = { mode: cmd === "import" ? "import" : "check", oldMax: flag("--old-max"), driveFiles: flag("--drive-files") };
    if (job.driveFiles === null || (cmd === "import" && job.oldMax === null)) { console.log(cmd === "import" ? "import --old-max <N> --drive-files <N>(옛 스크립트 속성 maxStaffNo·옛 드라이브 공용 파일 수)" : "oldcheck --drive-files <N>(옛 드라이브 공용 파일 수)"); return 2; }
    if (cmd === "import" && !remoteOk(cfg.server)) { console.log("명단은 배포한 Worker 주소(https://worklog-share.○○○.workers.dev)로만 옮깁니다 — 시험 서버로는 옮기지 않음"); return 2; }
    // ego lite 안에서 도는 스크립트 — 인수에는 파일 경로와 숫자만(코드·열쇠 없음). 성공은 RESULT 줄로 가림(ego-browser 종료 코드는 스크립트 결과가 아님)
    const home = HOME.replace(/\\/g, "/"), mod = pathToFileURL(resolve(HERE, "import-sheet.mjs")).href;
    if (/['"]/.test(home + mod)) { console.log("설정 폴더 경로에 따옴표가 있어 실행하지 않습니다"); return 2; }
    // ego-browser는 스크립트 출력을 표준 오류로 내보낸다(12-17 실측) — 두 출력을 그대로 흘려 보내고 RESULT 줄은 둘 다에서 받음(run-job.mjs)
    const r = await runJob("ego-browser", ["nodejs", "-e", `globalThis.SHARE_HOME='${home}';globalThis.SHARE_JOB=${JSON.stringify(job)};await import('${mod}')`]);
    return jobOk(r.status, r.results.join("\n")) ? 0 : 1;
  }

  let rd = null;
  const c = toCmd(args, p => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { rd = p; return undefined; } });
  if (c.error) { console.log(rd ? `파일을 읽지 못했습니다: ${rd}` : c.error); return 2; }
  if (cmd === "export" && existsSync(args[1])) { console.log("이미 있는 파일입니다 — 다른 이름을 적으세요"); return 2; }
  const r = await admin(cfg, key, c);
  if (!r.ok) { say({ ok: false, error: r.error, message: r.message, problems: r.problems }); return 1; }
  if (cmd === "add" || cmd === "recode") {
    const file = codeFile([{ id: r.id, name: r.name, code: r.code }]);
    say({ ok: true, id: r.id, name: r.name, 새코드파일: file });
    console.log("새 코드는 위 파일(메모장)에만 있습니다 — 본인에게 전달한 뒤 파일을 지우세요(설정 폴더 codes 안, 동기화되지 않는 곳).");
    return 0;
  }
  if (cmd === "export") {
    writeFileSync(args[1], JSON.stringify(r, null, 1), { encoding: "utf8", flag: "wx" });
    say({ ok: true, 파일: args[1], 글: r.posts.length, 명단: r.staff.length, 파일수: r.files.length });
    return 0;
  }
  say(r);
  return 0;
}

try { process.exitCode = await run(process.argv.slice(2)); } catch (e) { console.log("실패: " + (e && e.code ? e.code : "알 수 없는 오류")); process.exitCode = 1; }
