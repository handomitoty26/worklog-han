// 업무 공유 관리 도구의 순수 함수 — 옛 시트 CSV 읽기, 명단·문장·분류 바꾸기, 옛 보드 확인(살아 있는 글·다음 번호), 코드 감추기, 새 코드 파일, 서버 주소 검사(시험 대상)
import { unguard, SID_RE } from "./src/rules.mjs";

// 옛 시트 탭의 머리줄(옛 서버 HO.SHEETS와 같음) — 다르면 다른 탭(gid)을 읽은 것
export const HEADS = {
  "사감": ["사감 ID", "이름", "코드", "상태", "만든 시각", "소속"], "문장": ["분류", "문장"], "분류": ["분류 이름"],
  "인계": ["id", "받은 시각", "날짜", "시각", "근무지", "작성자 ID", "작성자 이름", "내용", "상태", "취소 시각", "판", "범위", "받는 사람", "긴급", "조치 필요", "검증"],
  "확인": ["인계 id", "사감 ID", "이름", "종류", "시각", "메모", "사진", "요청"]
};

// CSV(RFC 4180) — 따옴표 칸 안의 쉼표·줄바꿈, 따옴표 두 개는 하나, 줄 끝 LF·CRLF. 따옴표가 닫히지 않으면 null
export function parseCsv(text) {
  if (typeof text !== "string") return null;
  const rows = [];
  let row = [], f = "", q = false, open = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c !== '"') f += c;
      else if (text[i + 1] === '"') { f += '"'; i++; }
      else q = false;
      continue;
    }
    if (c === '"') { q = true; open = true; }
    else if (c === ",") { row.push(f); f = ""; open = true; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(f); rows.push(row); row = []; f = ""; open = false;
    } else { f += c; open = true; }
  }
  if (q) return null;
  if (open) { row.push(f); rows.push(row); }
  return rows;
}

// 탭 하나 — 머리줄이 맞는지 보고 본문 줄을 칸 수에 맞춤(모자라면 빈칸). 값은 돌려주지만 오류 글에는 넣지 않음
export function readTab(name, text) {
  const head = HEADS[name];
  const rows = parseCsv(text);
  if (!head || !rows || !rows.length) return { error: "CSV 모양이 아닙니다 — 로그인·시트 ID·gid를 확인하세요" };
  const got = rows[0].slice(0, head.length).map(x => x.trim());
  if (got.length !== head.length || got.some((x, i) => x !== head[i])) return { error: `머리줄이 '${head.join(", ")}'가 아닙니다 — gid를 확인하세요` };
  return { rows: rows.slice(1).map(r => head.map((_, i) => (typeof r[i] === "string" ? r[i] : ""))) };
}

// 명단 줄 → 관리 입구 import 줄(시트 줄 번호 = 본문 순번 + 2). 값은 그대로 — 앞글자 막기 벗기기·검사는 서버가(aImport)
export function staffRows(rows) {
  return rows.map((r, i) => ({ line: i + 2, id: r[0], name: r[1], code: r[2], st: r[3], made: r[4], team: r[5] }));
}

// 문장·분류 — 옛 서버처럼 앞글자 막기 작은따옴표를 벗겨서 보냄(길이·개수 거르기는 서버가 지금 규칙대로)
export function phraseRows(rows) { return rows.map(r => [unguard(r[0]), unguard(r[1])]); }
export function catList(rows) { return rows.map(r => unguard(r[0])); }

// 옛 보드(인계·확인 탭, readTab 본문) — 살아 있는 글(상태 정상) 수와 그중 조치 필요 수. 내용은 보지 않음(감사 지적 3)
export function oldLive(hand) {
  const live = hand.filter(r => unguard(r[8]).trim() === "정상");
  return { live: live.length, need: live.filter(r => unguard(r[14]).trim() === "예").length };
}

// 다음 사감 번호 — 옛 서버 maxStaffNo_와 같이 스크립트 속성(옛 발급 최댓값)·사감 탭·작성자·받는 사람·확인 기록·더함 줄의 ID 중 가장 큰 번호(감사 지적 10)
export function oldMaxNo(oldMax, staff, hand, acks) {
  let m = oldMax;
  const see = v => { const x = unguard(v).trim(); if (SID_RE.test(x)) m = Math.max(m, Number(x.slice(1))); };
  staff.forEach(r => see(r[0]));
  hand.forEach(r => { see(r[5]); unguard(r[12]).split(",").forEach(see); });
  acks.forEach(r => { see(r[1]); if (unguard(r[3]).trim() === "더함") String(unguard(r[5]).split("|")[1] || "").split(",").forEach(see); });
  return m;
}

// 화면에 찍기 전 — 어느 깊이든 code 칸을 뺌(새 코드는 바탕화면 파일에만)
export function hideCodes(x) {
  if (Array.isArray(x)) return x.map(hideCodes);
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).filter(([k]) => k !== "code").map(([k, v]) => [k, hideCodes(v)]));
  return x;
}

const kst = ms => new Date(ms + 9 * 3600e3).toISOString();
// 새 코드 파일 이름(한국 시각, 겹치지 않게 초까지)과 내용
export function codeFileName(now) { const s = kst(now); return `업무공유-새코드-${s.slice(0, 10).replace(/-/g, "")}-${s.slice(11, 19).replace(/:/g, "")}.txt`; }
export function codeFileText(items, now) {
  return [
    "업무 공유 개인 코드 — " + kst(now).slice(0, 16).replace("T", " ") + " 만듦",
    "",
    ...items.map(x => `${x.id} ${x.name}: ${x.code}`),
    "",
    "본인에게만 전달한 뒤 이 파일을 지우세요(휴지통도 비우기). 잃어버리면 코드를 다시 만듭니다 — 옛 코드는 무효입니다.",
    ""
  ].join("\r\n");
}

// 서버 주소 — 배포한 Worker 주소이거나 이 PC의 시험 서버. 실제 명단 가져오기·원격 점검은 배포한 Worker 주소만(감사 지적 6·7)
export function remoteOk(u) { return typeof u === "string" && /^https:\/\/worklog-share\.[a-z0-9-]+\.workers\.dev$/.test(u); }
export function localOk(u) { return typeof u === "string" && /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.test(u); }
// ego lite 안 스크립트의 성공 — 종료 코드 0이고 줄 첫머리가 RESULT인 줄이 정확히 하나, 그것이 "RESULT done"·"RESULT clear"(뒤는 빈칸 또는 끝)
// (ego-browser 종료 코드는 스크립트 결과가 아님). ego-browser는 스크립트 출력을 표준 오류로 내보내므로(12-17 실측) 두 출력의 RESULT 줄을 함께 받는다 —
// 합친 순서는 믿지 않고, 모양이 틀린 RESULT 줄(잘림·빈칸 둘)도 개수에 넣어 하나일 때만 믿는다
export function jobOk(status, out) {
  const res = String(out || "").match(/^RESULT.*$/gm) || [];
  return status === 0 && res.length === 1 && /^RESULT (done|clear)(\s|$)/.test(res[0]);
}
export function serverOk(u) { return remoteOk(u) || localOk(u); }

// wrangler tail --format json 기록 — 들여쓴 JSON 객체가 줄바꿈으로 이어진 것(4.173.1 실측). 실제 줄바꿈(LF, 앞의 CR은 뗌)으로만 줄을 나눈다
// (정규식 m은 문자열 안 U+2028·U+2029도 줄 경계로 봄). 줄 전체가 "{"이면 객체 시작, "}"이면 끝 — 문자열 안 줄바꿈은 \n으로 이스케이프되고
// 안쪽 괄호는 들여 쓰므로 그런 줄은 최상위뿐이다. 틀 밖의 줄(경고 등)은 무시하고, 읽지 못한 틀은 bad로 센다.
// final(tail을 닫고 다 읽은 뒤)이면 끝나지 않은 마지막 틀도 bad, 아니면 아직 오는 중이라 셈하지 않는다
export function tailEvents(text, final = false) {
  const events = [];
  let bad = 0, buf = null;
  for (const line of String(text || "").split("\n")) {
    const l = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (l === "{") { if (buf) bad++; buf = [l]; continue; }
    if (!buf) continue;
    buf.push(l);
    if (l === "}") {
      try { events.push(JSON.parse(buf.join("\n"))); } catch { bad++; }
      buf = null;
    }
  }
  if (buf && final) bad++;
  return { events, bad };
}
// 이번 점검 실행의 기록만 — 바깥 요청(Worker)은 주소의 실행 표식(run)이 같은 것, 안쪽(Board, Durable Object)은 표식이 넘어가지 않으므로
// 이번 실행의 바깥 POST와 같은 접속 주소(앞문이 넘기는 x-share-ip = 바깥 cf-connecting-ip)이고 시각이 [from, to] 안인 POST.
// 한 바깥 요청이 Board를 부르면 기록이 둘이라(12-17 실측) 따로 센다. GET(연결 확인)은 probes로만
export function tailRun(events, { base, run, from, to }) {
  const origin = new URL(base).origin;
  const req = e => (e && e.event && e.event.request && typeof e.event.request.url === "string" ? e.event.request : null);
  const head = (e, k) => { const h = req(e).headers; return h && typeof h[k] === "string" ? h[k] : ""; };
  const mine = e => { try { const u = new URL(req(e).url); return u.origin === origin && u.searchParams.get("run") === run; } catch { return false; } };
  const outer = events.filter(e => req(e) && e.executionModel !== "durableObject" && mine(e));
  const posts = outer.filter(e => req(e).method === "POST");
  const ips = new Set(posts.map(e => head(e, "cf-connecting-ip")).filter(Boolean));
  const inner = events.filter(e => req(e) && e.executionModel === "durableObject" && req(e).method === "POST" && ips.has(head(e, "x-share-ip"))
    && Number.isFinite(e.eventTimestamp) && e.eventTimestamp >= from && e.eventTimestamp <= to);
  const cpu = list => list.filter(e => Number.isFinite(e.cpuTime)).map(e => e.cpuTime);
  return { probes: outer.filter(e => req(e).method === "GET").length, posts: posts.length, worker: cpu(posts), boardN: inner.length, board: cpu(inner) };
}

// 동기화 폴더(OneDrive) 안인지 — 새 코드 파일은 동기화되지 않는 설정 폴더에만(감사 지적 9)
export function syncedPath(p, env) {
  const low = String(p).replace(/\//g, "\\").toLowerCase();
  if (/\\onedrive( - [^\\]*)?(\\|$)/.test(low)) return true;
  return ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"].some(k => {
    const r = env && env[k] ? String(env[k]).replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase() : "";
    return r !== "" && (low === r || low.startsWith(r + "\\"));
  });
}

// 명령줄 → 관리 입구 명령(파일을 읽는 명령은 readJson으로). 틀리면 { error }
export function toCmd(args, readJson) {
  const [cmd, a, b] = args;
  const one = name => (a ? { cmd: name, id: a } : { error: `${cmd} 뒤에 사감 ID를 적으세요` });
  switch (cmd) {
    case "add": return a ? { cmd: "add", name: a, team: b || "" } : { error: "add 뒤에 이름을 적으세요" };
    case "stop": return one("stop");
    case "start": return one("start");
    case "recode": return one("recode");
    case "team": return a ? { cmd: "team", id: a, team: b || "" } : { error: "team 뒤에 사감 ID를 적으세요" };
    case "phrases": {
      const v = a ? readJson(a) : undefined;
      return Array.isArray(v) && v.every(r => Array.isArray(r) && r.length === 2) ? { cmd: "phrases", rows: v } : { error: 'phrases 파일은 [["분류", "문장"], ...] 모양이어야 합니다' };
    }
    case "cats": {
      const v = a ? readJson(a) : undefined;
      return Array.isArray(v) && v.every(x => typeof x === "string") ? { cmd: "cats", list: v } : { error: 'cats 파일은 ["분류", ...] 모양이어야 합니다' };
    }
    case "files": return { cmd: "files" };
    case "file-del": return a && b ? { cmd: "file_del", id: a, etag: b } : { error: "file-del 뒤에 파일 ID와 etag를 적으세요(files로 확인)" };
    case "maint": return a === "on" || a === "off" ? { cmd: "maint", on: a === "on" } : { error: "maint on 또는 maint off" };
    case "status": return { cmd: "status" };
    case "cleanup": return { cmd: "cleanup", force: a === "--force" };
    case "sweep": return { cmd: "sweep" };
    case "export": return a ? { cmd: "export" } : { error: "export 뒤에 저장할 파일 경로를 적으세요" };
    default: return { error: "모르는 명령입니다" };
  }
}
