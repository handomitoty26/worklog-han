// 옛 시트의 사감·문장·분류·인계·확인 탭을 ego lite(사용자의 구글 로그인)로 읽어 메모리에서 바로 새 서버 관리 입구로 보냄 — 코드 원문은 화면·파일·인수에 남기지 않음(설계 9)
// 실행: node cf-server/admin.mjs import|oldcheck(이 파일은 ego-browser nodejs 안에서 불러옴). 결과는 RESULT 줄 하나와 개수만 찍는다.
//   globalThis.SHARE_JOB = { mode: "import"|"check", oldMax: 옛 스크립트 속성 maxStaffNo, driveFiles: 로사가 센 옛 드라이브 공용 파일 수 }
//   옛 보드에 살아 있는 글이 있거나 드라이브 공용 파일이 0이 아니면 옮기지 않는다(감사 지적 3). 이미 옮긴 같은 명단이면 문장·분류만 이어 한다(지적 23).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readTab, staffRows, phraseRows, catList, oldLive, oldMaxNo, remoteOk } from "./admin-lib.mjs";

const HOME = globalThis.SHARE_HOME || join(homedir(), ".worklog-share");
const JOB = globalThis.SHARE_JOB || {};
const result = (code, detail) => console.log(`RESULT ${code}${detail ? " — " + detail : ""}`);
const TABS = { import: ["사감", "문장", "분류", "인계", "확인"], check: ["인계", "확인"] };
const count = n => Number.isInteger(n) && n >= 0 && n <= 9999;

async function main() {
  const tabsWanted = TABS[JOB.mode];
  if (!tabsWanted || !count(JOB.driveFiles) || (JOB.mode === "import" && !count(JOB.oldMax))) return result("usage", "작업 값(모드·옛 번호·드라이브 파일 수)이 맞지 않습니다");
  let cfg, key;
  try { cfg = JSON.parse(readFileSync(join(HOME, "config.json"), "utf8")); key = readFileSync(join(HOME, "admin.key"), "utf8").trim(); }
  catch { return result("setup-needed", "설정·열쇠 파일을 읽지 못했습니다 — admin.mjs init 먼저"); }
  if (!cfg.sheetId || !cfg.gids || tabsWanted.some(t => !cfg.gids[t])) return result("setup-needed", `config.json에 sheetId·gids(${tabsWanted.join("·")})가 필요합니다`);
  if (JOB.mode === "import" && !remoteOk(cfg.server)) return result("setup-needed", "명단은 배포한 Worker 주소(https://worklog-share.○○○.workers.dev)로만 옮깁니다");
  // 음악·이미지 담당과 같은 브라우저를 겹쳐 쓰지 않게(ROSA 공용 잠금 — 설정에 rosaRoot가 있을 때)
  let lock = null;
  if (cfg.rosaRoot) {
    const E = await import(pathToFileURL(join(cfg.rosaRoot, "scripts", "ego-lock.mjs")).href);
    lock = E.acquireEgoLock(cfg.rosaRoot, "업무 공유 명단 옮기기");
    if (!lock.ok) return result(lock.code, lock.detail);
  }
  const task = await taskSpace("업무 공유 명단 옮기기 " + Date.now());
  try {
    const page = (await task.pages())[0];
    await page.goto(`https://docs.google.com/spreadsheets/d/${encodeURIComponent(cfg.sheetId)}/edit`, { timeout: 60000 });
    if (!(await page.url()).startsWith("https://docs.google.com/spreadsheets/")) return result("login-needed", "ego lite에서 시트 계정으로 로그인한 뒤 다시");
    // 탭을 화면에 보이는 값 그대로 CSV로 — 이 페이지의 로그인으로 같은 출처에서 읽고, 값은 이 Node 메모리에만
    const csv = async gid => {
      const r = await page.fetch(`/spreadsheets/d/${encodeURIComponent(cfg.sheetId)}/gviz/tq?tqx=out:csv&headers=1&gid=${encodeURIComponent(gid)}`, { timeout: 30000 });
      return r && r.ok && typeof r.body === "string" ? r.body : null;
    };
    const tabs = {};
    for (const name of tabsWanted) {
      const text = await csv(cfg.gids[name]);
      if (text === null) return result("sheet-failed", `${name} 탭을 읽지 못했습니다`);
      const t = readTab(name, text);
      if (t.error) return result("sheet-mismatch", `${name} 탭 — ${t.error}`);
      tabs[name] = t.rows;
    }
    // 옛 보드 — 살아 있는 글·드라이브 공용 파일이 있으면 멈춤(실제 업무를 버리지 않음, 사용자가 정함)
    const old = oldLive(tabs["인계"]);
    const oldLine = `옛 보드 살아 있는 글 ${old.live}건(조치 필요 ${old.need}건)·드라이브 공용 파일 ${JOB.driveFiles}개`;
    if (old.live || JOB.driveFiles) return result("old-live", oldLine + " — 0이 아니라 멈춥니다(사용자가 정할 일)");
    if (JOB.mode === "check") return result("clear", oldLine);

    const send = async o => {
      let res;
      try { res = await fetch(cfg.server + "/admin", { method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" }, body: JSON.stringify(o), redirect: "error", signal: AbortSignal.timeout(120000) }); }
      catch { return { ok: false, error: "net", message: "서버에 닿지 못했습니다" }; }
      try { return JSON.parse(await res.text()); } catch { return { ok: false, error: "server", message: `응답을 읽지 못했습니다(HTTP ${res.status})` }; }
    };
    const next = oldMaxNo(JOB.oldMax, tabs["사감"], tabs["인계"], tabs["확인"]);
    const imp = await send({ cmd: "import", rows: staffRows(tabs["사감"]), next });
    if (!imp.ok) {
      result("import-failed", imp.message || imp.error);
      for (const p of Array.isArray(imp.problems) ? imp.problems : []) console.log("  " + p);
      return;
    }
    const ph = await send({ cmd: "phrases", rows: phraseRows(tabs["문장"]) });
    const ct = await send({ cmd: "cats", list: catList(tabs["분류"]) });
    result(ph.ok && ct.ok ? "done" : "partly",
      `명단 ${imp.count}명(사용 ${imp.on}명, 다음 번호 S${imp.next + 1}${imp.already ? ", 이미 옮김" : ""})·문장 ${ph.ok ? ph.count + "개" : "실패"}·분류 ${ct.ok ? ct.count + "개" : "실패"}·${oldLine}`);
  } finally {
    await task.finish({ keep: [] }).catch(() => {});
    if (lock) lock.release();
  }
}

await main();
