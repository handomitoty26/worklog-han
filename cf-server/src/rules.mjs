// 업무 공유 새 서버의 규칙 함수(저장소와 무관) — 지금 Apps Script 서버(handover-server.gs)의 입력 검사·볼 수 있는 글·응답 항목을 그대로 옮김

export const HO = {
  PROTO: 5,
  CODE_CHARS: "ABCDEFGHJKLMNPQRSTUVWXYZ23456789",
  BODY_MAX: 2000,
  PLACE_MAX: 30,
  MEMO_MAX: 200,
  NAME_MAX: 40,
  LIST_DAYS: 14,
  OPEN_MAX: 150,
  LIST_TOTAL: 400,
  TO_MAX: 20,
  GROUP_MAX: 50,
  KEEP_DAYS: 365,
  REQ_MAX: 20000,
  PUT_MAX: 14000000,
  FILE_MAX: 10485760,
  FILE_NAME_MAX: 100,
  TOTAL_MAX: 2147483648,
  CAT_COUNT: 20,
  CAT_NAME_MAX: 20,
  CATS_FIRST: ["양식", "명단", "규정", "공문", "기타"],
  PH_CAT_MAX: 10,
  PH_MAX: 100,
  PH_CATS: 8,
  PH_COUNT: 40,
  PH_FIRST: [["순찰", "순찰 이상 없음"], ["시설", "시설팀 접수 필요"], ["일반", "확인 부탁드립니다"]],
  SCOPES: ["전체", "사감", "교사", "직접"],
  TEAMS: ["사감", "교사"],
  EXTS: ["hwp", "hwpx", "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "jpg", "jpeg", "png", "gif"],
  PAGE: 100,
  OLD_CATS: 50,
  SLOTS: 4,
  SLOT_MS: 360000,
  CLEAN_MAX: 150,
  HOUR_BYTES: 314572800,
  PHOTO_MAX: 1572864,
  PHOTO_COUNT: 3,
  // 새 서버의 무료 한도 지킴(규칙 ll) — 사람마다 하루(한국 날짜), 전체 행 수는 아래 ROWS(Cloudflare 날 — 결정 13)
  DAY_LIST: 500,
  DAY_WRITE: 200,
  DAY_PHOTO_ACT: 50,
  DAY_FILE_PUT: 20,
  // 틀린 코드 — 접속 주소마다 미끄러지는 10분에 20번(규칙 nn)
  FAIL_WINDOW_MS: 600000,
  FAIL_MAX: 20,
  REQ_KEEP_DAYS: 30,
  // 접속 주소 기록 최대 수(넘으면 살아 있는 차단은 남기고, 새 주소는 함께 쓰는 한 칸으로 셈 — 감사 지적)
  IP_MAX: 10000,
  ADMIN_FAIL_MAX: 10,
  // 명단 최대 줄 수(목록이 명단을 읽는 행 수 상한 — 감사 지적), 사감 번호 상한(S9999)
  STAFF_MAX: 200,
  // 사용 중인 정식 팀원 — 작성자 + 전체 글 받는 사람(GROUP_MAX 50)까지(명단 200줄은 중지·시험 계정 포함)
  ACTIVE_MAX: 51,
  SID_MAX: 9999,
  // 시험 계정(관리 add test) — 2시간 뒤 자동 만료, 받는 사람 묶음·팀원 목록·전체 글에서 빠짐(감사 지적)
  TEST_MS: 7200000,
  // SQLite 저장 크기 — 1GB에 닿으면 새 쓰기를 busy로(감사 지적)
  DB_MAX: 1073741824,
  // R2 무료 작업(달마다, Cloudflare 달 = UTC) — 쓰기(A) 100만·읽기(B) 1000만 중 90%까지만(감사 지적)
  R2_A_MONTH: 900000,
  R2_B_MONTH: 9000000,
  // 새벽 정리 — 후보를 열림 색인으로 200개씩
  CLEAN_BATCH: 200,
  // 새 팀원의 전체 글 목록 색인 채우기 — 미조치 1000·최근 14일 400까지
  ADD_OPEN: 1000,
  // 저장소 판(표 모양이 바뀌면 올림)
  SCHEMA: 2,
  // 하루 전체 행 한도(Cloudflare 날 = UTC, 결정 13) — [읽기, 쓰기]. 사용자 요청·새벽 정리·관리 명령 순으로 여유를 남김(무료 500만·10만)
  ROWS: { user: [4000000, 80000], clean: [4500000, 90000], admin: [4800000, 95000] },
  // 요청 하나의 최악 행 수 [읽기, 쓰기] — 들어올 때 이만큼 남았는지 봄(감사 지적). 실제 DO는 색인 줄도 쓰기로 세므로 넉넉히(시험이 가짜 저장소 측정값의 3배 안인지 봄)
  COST: {
    list: [3000, 10], files: [600, 10], post: [2000, 1500], ack: [2000, 1500], act: [2000, 1500], close: [2000, 1500], addto: [2000, 1500], withdraw: [2000, 1500],
    file_put: [600, 60], file_get: [600, 30], photo_get: [600, 30]
  },
  // 관리 명령·새벽 정리 한 번의 행 수 상한(같은 관문)
  ADMIN_COST: [20000, 5000],
  CLEAN_COST: [20000, 8000]
};

export const FID_RE = /^[A-Za-z0-9_-]{10,100}$/;
export const PUT_ID_RE = /^[A-Za-z0-9]{20}$/;
export const REQ_RE = /^[A-Za-z0-9]{8,40}$/;
export const SHA_RE = /^[0-9a-f]{64}$/;
export const PAGE_RE = /^[!-~]{1,2000}$/;
export const CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/;
export const HID_RE = /^[A-Za-z0-9]{4,40}$/;
export const SID_RE = /^S\d{2,4}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/;
export const DAY_MS = 864e5;
const KST = 9 * 3600000;

export function isObj(o) { return o !== null && typeof o === "object" && !Array.isArray(o); }

export function stamp(ms) { return new Date(ms + KST).toISOString().slice(0, 19) + "+09:00"; }

export function day(ms) { return new Date(ms + KST).toISOString().slice(0, 10); }

// 없는 날짜(2월 30일·25시)는 되돌린 글자가 원문과 다르므로 NaN
export function stampMs(s) {
  s = String(s == null ? "" : s).trim();
  if (!STAMP_RE.test(s)) return NaN;
  const ms = Date.parse(s);
  return !isNaN(ms) && stamp(ms) === s ? ms : NaN;
}

export function realDate(s) {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const ms = Date.parse(s + "T00:00:00Z");
  return !isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}

// 14일 전부터 내일까지(한국 날짜 기준)
export function dateOk(s, now) {
  if (!realDate(s)) return false;
  const today = Date.parse(day(now) + "T00:00:00Z"), diff = Math.round((Date.parse(s + "T00:00:00Z") - today) / DAY_MS);
  return diff >= -14 && diff <= 1;
}

// 다음 새벽 3시(한국)
export function next3am(now) {
  const d = day(now), at = Date.parse(d + "T03:00:00+09:00");
  return at > now ? at : at + DAY_MS;
}

// 옛 시트의 앞글자 막기(guard_ — '=·+·-·@·탭·CR 앞에 작은따옴표)를 벗김 — 지금 서버 unguard_와 같음(명단·문장·분류를 옮길 때)
export function unguard(v) { const s = v == null ? "" : String(v); return /^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s; }

export function normCode(s) { return typeof s === "string" ? s.replace(/[\s-]/g, "").toUpperCase() : ""; }

export function sidSort(a) { return a.slice().sort((p, q) => Number(p.slice(1)) - Number(q.slice(1)) || (p < q ? -1 : p > q ? 1 : 0)); }

// 사감 ID 목록 — 배열·모양·겹침 없음·개수(0~max)를 확인한 뒤 번호순, 아니면 null
export function idList(a, max) {
  if (!Array.isArray(a) || a.length > max) return null;
  const seen = new Set();
  for (const x of a) {
    if (typeof x !== "string" || !SID_RE.test(x) || seen.has(x)) return null;
    seen.add(x);
  }
  return sidSort(a);
}

// 새 조치·끝내기 내용 — 앞뒤 빈칸을 뺀 1~200자(규칙 v)
export function memoOf(v) {
  if (typeof v !== "string") return null;
  const m = v.trim();
  return m && m.length <= HO.MEMO_MAX ? m : null;
}

// 파일 이름 규칙(앱 fileName과 같은 순서): 제어 문자·빗금 빼기 → 앞뒤 공백 → 마지막 점 뒤가 확장자 → 허용 확인 → 본이름을 확장자 보존해 100자로
export function fileName(raw) {
  if (typeof raw !== "string" || raw.length > 1000) return { ok: false, msg: "파일 이름이 맞지 않습니다" };
  const s = raw.replace(/[\u0000-\u001f\u007f/\\]/g, "").trim(), dot = s.lastIndexOf(".");
  const ext = dot > 0 ? s.slice(dot + 1) : "";
  if (!ext || !HO.EXTS.includes(ext.toLowerCase())) return { ok: false, msg: "허용하는 형식이 아닙니다(한글·PDF·워드·엑셀·파워포인트·글·사진만)" };
  const base = Array.from(s.slice(0, dot)).slice(0, HO.FILE_NAME_MAX - Array.from(ext).length - 1).join("").trim();
  if (!base) return { ok: false, msg: "파일 이름이 비었습니다" };
  return { ok: true, name: base + "." + ext };
}

// 정리 전 글 자체의 필수 칸 — 번호·시각(올린 시각 숫자와 같은 초)·날짜·시각·상태(취소면 취소 시각)
export function postOk(p) {
  const t = stampMs(p.at);
  if (!HID_RE.test(p.id) || isNaN(t) || !(p.atMs >= t && p.atMs < t + 1000) || !realDate(p.date) || typeof p.time !== "string" || !TIME_RE.test(p.time)) return false;
  return p.st === "정상" || (p.st === "취소" && !isNaN(stampMs(p.stAt)));
}

export function teamOf(v) { const t = String(v == null ? "" : v).trim(); return HO.TEAMS.includes(t) ? t : ""; }

export function staffMap(staff) {
  const m = Object.create(null);
  staff.forEach(s => { m[s.id] = s; });
  return m;
}

// 묶음(전체·사감·교사)의 받는 사람 — 지금 "사용"인 정식 팀원(시험 계정 뺌), 작성자 뺌, 번호순
export function groupOf(staff, scope, meId) {
  return sidSort(staff.filter(s => s.on && !s.test && s.id !== meId && (scope === "전체" || s.team === scope)).map(s => s.id));
}

export function activeIn(staff, id) { return staff.some(s => s.id === id && s.on); }

function parseList(v) {
  try {
    const a = JSON.parse(v);
    return Array.isArray(a) ? a : null;
  } catch { return null; }
}

// 글 줄 → 글(저장된 JSON 칸을 풀어 둠). 칸이 깨졌으면 bad 표시(작성자만 봄 — 규칙 o)
export function postOf(r) {
  const adds = parseList(r.adds), acks = parseList(r.acks), dones = parseList(r.dones);
  let close = null, closeOk = true;
  if (r.close) { try { close = JSON.parse(r.close); closeOk = isObj(close); } catch { closeOk = false; } }
  const to = String(r.to_ids || "") ? String(r.to_ids).split(",") : [];
  return {
    id: r.id, at: r.at, atMs: Number(r.at_ms), date: r.date, time: r.time, place: r.place, sid: r.sid, name: r.name, body: r.body, st: r.st, stAt: r.st_at || "",
    scope: r.scope, to, urgent: r.urgent ? "예" : "", need: r.need ? "예" : "", rev: Number(r.rev) || 0,
    adds: adds || [], acks: acks || [], dones: dones || [], close: closeOk ? close : null,
    broken: !adds || !acks || !dones || !closeOk
  };
}

// 보는 사람과 상관없는 글 모양 — 받는 사람·더함이 깨졌으면 작성자만(bad)
export function shapeOf(p) {
  const owner = SID_RE.test(p.sid) ? p.sid : "";
  if (!owner) return { v: 3, bad: true, owner: "", to: [], all: [], adds: [] };
  const to = idList(p.to, p.scope === "직접" ? HO.TO_MAX : HO.GROUP_MAX);
  if (p.broken || !HO.SCOPES.includes(p.scope) || !to || !to.length || to.join(",") !== p.to.join(",") || to.includes(owner)) {
    return { v: 3, bad: true, owner, to: [], all: [], adds: [] };
  }
  const all = to.slice(), adds = [];
  if (p.scope !== "전체") {
    // 더함 줄은 옛 서버 shape_와 같은 조건만 — 요청 번호 모양·처음 한 번, 올바르고 글보다 뒤인 시각, 번호순 겹침 없는 팀원, 더한 사람 모두 20명까지(감사 지적)
    const t0 = stampMs(p.at), seen = new Set();
    for (const a of p.adds) {
      if (!isObj(a) || typeof a.req !== "string" || !REQ_RE.test(a.req) || seen.has(a.req) || typeof a.at !== "string") continue;
      const t = stampMs(a.at);
      if (isNaN(t) || isNaN(t0) || t < t0) continue;
      const ids = idList(a.ids, HO.TO_MAX);
      if (!ids || !ids.length || ids.join(",") !== a.ids.join(",")) continue;
      const fresh = ids.filter(y => y !== owner && !all.includes(y));
      if (all.length - to.length + fresh.length > HO.TO_MAX) continue;
      seen.add(a.req);
      fresh.forEach(y => all.push(y));
      adds.push({ req: a.req, at: a.at, ids });
    }
  }
  return { v: 3, bad: false, owner, to, all, adds };
}

// 이 팀원이 이 글을 볼 수 있는지 — 볼 수 없으면 null(규칙 n). 시험 계정은 남의 전체 글을 보지 않음(받는 사람 명단에 있을 때만)
export function access(p, meId, test) {
  const s = shapeOf(p), mine = !!s.owner && s.owner === meId;
  if (!(mine || (!s.bad && ((p.scope === "전체" && !test) || s.all.includes(meId))))) return null;
  s.mine = mine;
  return s;
}

// 조치 기록의 사진 칸 — 3장까지·파일 번호 모양·겹침 없음, 하나라도 틀리면 사진 없음(옛 서버 phIds_)
function phIds(v) {
  return Array.isArray(v) && v.length <= HO.PHOTO_COUNT && v.every((y, i) => typeof y === "string" && FID_RE.test(y) && v.indexOf(y) === i) ? v.slice() : [];
}

// 확인·조치·끝냄 기록 — 옛 서버 recs_의 채택 조건 그대로(감사 지적): 글 시각이 올바르고, 기록 시각이 올바르며 글보다 뒤, 이름 1~40자,
// 확인·조치는 받는 사람(작성자 아님)만·조치 내용 200자까지, 사람마다 가장 이른 한 건(같은 시각이면 앞 줄), 조치에 확인이 없으면 조치 시각을 확인으로,
// 끝냄은 검증된 작성자의 가장 이른 한 건. 끝남은 기록만으로(규칙 x) — 목록·사진·정리가 모두 이 판정을 씀
export function recs(p, s) {
  const out = { acks: [], ackBy: Object.create(null), dones: [], doneBy: Object.create(null), close: null, closed: false, rev: p.rev };
  if (s.bad) return out;
  const t0 = stampMs(p.at);
  if (isNaN(t0)) return out;
  const good = r => {
    if (!isObj(r) || typeof r.sid !== "string" || typeof r.name !== "string" || !r.name || r.name.length > HO.NAME_MAX) return NaN;
    const t = stampMs(r.at);
    return !isNaN(t) && t >= t0 ? t : NaN;
  };
  const early = (a, b) => a.t - b.t || a.i - b.i;
  const pick = (rs, ok) => rs.map((r, i) => ({ r, t: good(r), i })).filter(e => !isNaN(e.t) && ok(e.r)).sort(early);
  const rcpt = r => r.sid !== s.owner && s.all.includes(r.sid);
  const memoOk = r => typeof r.memo === "string" && r.memo.length <= HO.MEMO_MAX;
  for (const e of pick(p.dones, r => rcpt(r) && memoOk(r))) {
    if (out.doneBy[e.r.sid]) continue;
    const d = { sid: e.r.sid, name: e.r.name, at: e.r.at, memo: e.r.memo, ph: phIds(e.r.ph), rid: typeof e.r.rid === "string" ? e.r.rid : "" };
    out.doneBy[d.sid] = d;
    out.dones.push(d);
  }
  const acks = pick(p.acks, rcpt);
  for (const d of out.dones) if (!acks.some(e => e.r.sid === d.sid)) acks.push({ r: { sid: d.sid, name: d.name, at: d.at }, t: stampMs(d.at), i: -1 });
  for (const e of acks.sort(early)) {
    if (out.ackBy[e.r.sid]) continue;
    out.ackBy[e.r.sid] = true;
    out.acks.push({ sid: e.r.sid, name: e.r.name, at: e.r.at });
  }
  const cl = pick(p.dones.concat(p.close ? [p.close] : []), r => r.sid === s.owner && memoOk(r));
  if (cl.length) { const c = cl[0].r; out.close = { sid: c.sid, name: c.name, at: c.at, memo: c.memo, rid: typeof c.rid === "string" ? c.rid : "" }; }
  out.closed = !!out.close || (s.all.length > 0 && s.all.every(y => !!out.doneBy[y]));
  return out;
}

// 기록 수(정리의 10% 분모) — 더함·확인·조치·끝냄 칸에 적힌 줄 수
export function nrecOf(p) { return p.adds.length + p.acks.length + p.dones.length + (p.close ? 1 : 0); }

// 미조치 — 정상·검증된 모양·조치 필요·끝나지 않음
export function isOpen(p, s, rc) { return p.st === "정상" && !s.bad && p.need === "예" && !rc.closed; }

// 목록 항목 — 사진 번호는 사진을 볼 수 있는 사람(작성자·받는 사람)에게만(규칙 u)
export function item(p, acc, rc, sm, meId) {
  const v3 = !acc.bad, see = !!acc.mine || acc.all.includes(meId);
  return {
    id: p.id, at: p.at, date: p.date, time: p.time, place: p.place, sid: p.sid, name: p.name, body: p.body,
    v: 3, bad: !!acc.bad, scope: v3 ? p.scope : "", urgent: v3 && p.urgent === "예", need: v3 && p.need === "예",
    to: acc.all.map(y => { const s = sm[y]; return { id: y, name: s ? s.name : "", on: !!(s && s.on) }; }),
    adds: acc.adds.map(a => ({ at: a.at, ids: a.ids })),
    acks: rc.acks.slice(),
    dones: rc.dones.map(d => ({ sid: d.sid, name: d.name, at: d.at, memo: d.memo, ph: see ? d.ph.slice() : [] })),
    close: rc.close ? { sid: rc.close.sid, name: rc.close.name, at: rc.close.at, memo: rc.close.memo } : null,
    rev: rc.rev
  };
}

export function byAt(a, b) { return a.p.at < b.p.at ? 1 : a.p.at > b.p.at ? -1 : 0; }

// 자주 쓰는 문장 — 분류 10자·문장 100자·분류 8개·문장 40개, 빈칸·겹침 뺌(관리 명령과 응답이 같은 기준)
export function cleanPhrases(rows) {
  const out = [], cats = new Set(), seen = new Set();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (out.length >= HO.PH_COUNT) break;
    if (!Array.isArray(r) || typeof r[0] !== "string" || typeof r[1] !== "string") continue;
    const c = r[0].trim(), t = r[1].trim();
    if (!c || !t || c.length > HO.PH_CAT_MAX || t.length > HO.PH_MAX || seen.has(c + "\u0001" + t)) continue;
    if (!cats.has(c)) {
      if (cats.size >= HO.PH_CATS) continue;
      cats.add(c);
    }
    seen.add(c + "\u0001" + t);
    out.push({ cat: c, text: t });
  }
  return out;
}

// 공용 파일 분류 — 20자·20개, 빈칸·겹침 뺌
export function cleanCats(list) {
  const out = [], seen = new Set();
  for (const v of Array.isArray(list) ? list : []) {
    if (out.length >= HO.CAT_COUNT) break;
    if (typeof v !== "string") continue;
    const c = v.trim();
    if (!c || c.length > HO.CAT_NAME_MAX || seen.has(c)) continue;
    seen.add(c);
    out.push(c);
  }
  return out;
}

export function bad(msg) { return { ok: false, error: "bad", message: msg }; }
export function busy(msg) { return { ok: false, error: "busy", message: msg }; }
export const MAINT = { ok: false, error: "maint", message: "점검 중입니다 — 잠시 뒤 다시 됩니다" };

export function hex(buf) { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join(""); }

// 응답 머리글 X-Share-Meta 값 — JSON을 UTF-8 → base64url(ASCII만, 설계 2번)
export function metaHeader(o) {
  const bytes = new TextEncoder().encode(JSON.stringify(o));
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// 무작위 글자(서버가 만드는 번호·코드) — 32글자 표만(256이 32로 나뉘어 치우침 없음)
export function randomText(n, chars) {
  if (chars.length !== 32) throw new Error("글자표는 32자여야 합니다");
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return Array.from(b, x => chars[x & 31]).join("");
}

// 사진·파일·예약 번호 — 24자(120비트), FID_RE 모양
export function newId() { return randomText(24, "abcdefghijkmnpqrstuvwxyz23456789"); }

export function newCode() { return randomText(12, HO.CODE_CHARS); }
export function fmtCode(s) { return s.slice(0, 4) + "-" + s.slice(4, 8) + "-" + s.slice(8, 12); }
