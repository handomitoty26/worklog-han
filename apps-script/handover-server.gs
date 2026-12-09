// 관리일지 업무 공유 서버(글·확인·공용 파일) — 운영자 구글 계정 시트에 붙여 쓰는 Apps Script 웹 앱

// 규칙(설계서 review-purpose.md): 인증은 허용 목록(모양 맞는 12자 코드 + 상태 정확히 "사용" + 사감 ID가 표에서 하나),
// 이름·권한은 서버만 정함, 같은 요청을 두 번 받아도 결과가 같음, 모든 칸은 텍스트 서식(@) + 앞글자 막기.
// 업무 보드(proto 4 — 판 3 글 그대로, 조치는 받는 사람마다·작성자는 끝냄·조치 사진): 누가 어느 글을 보는지는 서버만 가른다 — 볼 수 없는 글은 응답에 한 글자도 싣지 않고, 판·범위·받는 사람·검증 칸이
// 어긋나면 작성자만 본다(전원 공개로 넘기지 않음). 받는 사람은 올릴 때 확정한 처음 값 그대로, 더하기는 `확인` 탭 "더함" 한 줄로만.
// 공용 파일: 드라이브는 이 앱이 만든 파일만(drive.file), 장부는 드라이브 폴더 자체, 앱에서는 지우지 않음,
// 서버가 밖으로 부르는 주소는 드라이브 내용 받기 하나뿐.

var HO = {
  PROTO: 4,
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
  FREE_MIN: 1073741824,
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
  RECENT_MS: 600000,
  RECENT_MAX: 200,
  CLEAN_MAX: 150,
  HOUR_BYTES: 314572800,
  PUT_TTL: 21600,
  FOLDER_NAME: "사감실 공용 파일",
  FOLDER_MIME: "application/vnd.google-apps.folder",
  // 조치 사진(판 4) — 한 장 1.5MB·한 조치 3장, 공용 폴더와 따로인 사진 폴더, 시트 준비 표시
  PHOTO_MAX: 1572864,
  PHOTO_COUNT: 3,
  PHOTO_FOLDER_NAME: "업무 공유 조치 사진",
  BOARD: "4",
  SHEETS: {
    "사감": ["사감 ID", "이름", "코드", "상태", "만든 시각", "소속"],
    "인계": ["id", "받은 시각", "날짜", "시각", "근무지", "작성자 ID", "작성자 이름", "내용", "상태", "취소 시각", "판", "범위", "받는 사람", "긴급", "조치 필요", "검증"],
    "확인": ["인계 id", "사감 ID", "이름", "종류", "시각", "메모", "사진", "요청"],
    "분류": ["분류 이름"],
    "문장": ["분류", "문장"]
  },
  // 옛 판 머리줄 길이 — 앞부분이 지금 머리줄과 같고 그 뒤가 비면 setupSheets가 새 칸 이름을 붙임
  OLD_HEAD: { "사감": 5, "인계": 10, "확인": 6 }
};
var FID_RE = /^[A-Za-z0-9_-]{10,100}$/;
var PUT_ID_RE = /^[A-Za-z0-9]{20}$/;
var REQ_RE = /^[A-Za-z0-9]{8,40}$/;
var SHA_RE = /^[0-9a-f]{64}$/;
var B64_RE = /^[A-Za-z0-9+\/]*={0,2}$/;
var PAGE_RE = /^[!-~]{1,2000}$/; // 드라이브 다음 쪽 표시는 ~!!~·+·/·= 같은 글자를 씀 — 빈칸·제어 문자 없는 인쇄 가능 글자만
var CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/;
var HID_RE = /^[A-Za-z0-9]{4,40}$/;
var SID_RE = /^S\d{2,4}$/;
var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
var TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
var STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/;
var DAY_MS = 864e5;

// ── 웹 앱 입구 ──────────────────────────────────────────────

// 본문 = 첫 줄 머리 JSON(proto·op·code·data) + (file_put만) 줄바꿈 + base64 내용.
// 인증 전에는 머리만 파싱한다(큰 본문을 인증 없이 다루지 않음).
function doPost(e) {
  try {
    // 점검 모드(되돌리기 — 설계 결정 10): 스크립트 속성 하나로 모든 요청을 멈춤, 시트는 그대로. 받을 때·쓰기 잠금을 잡은 뒤·응답 직전에 봄
    // (점검을 켜기 전에 시작한 요청도 본문을 내보내거나 쓰지 않게 — 감사 지적)
    if (maintOn_()) return out_(maint_());
    var raw = e && e.postData && typeof e.postData.contents === "string" ? e.postData.contents : null;
    var pr = parseReq_(raw);
    if (!pr) return out_(bad_("요청 형식이 맞지 않습니다"));
    var req = pr.head;
    if (req.proto !== HO.PROTO) return out_(bad_("앱을 새로 고쳐 주세요(옛 판에서 온 요청입니다)"));
    var code = normCode_(req.code);
    if (!CODE_RE.test(code)) return out_({ ok: false, error: "auth" });
    var me = findStaff_(code);
    if (!me) return out_({ ok: false, error: "auth" });
    var op = req.op, r;
    // 본문(줄바꿈 뒤)은 공용 파일 올리기(꼭)와 사진이 있는 조치(있을 때만)만 — 그 밖은 머리 한 줄 2만 자까지
    if (op === "file_put" ? pr.rest === null : op === "act" ? (pr.rest === null && raw.length > HO.REQ_MAX) : (pr.rest !== null || raw.length > HO.REQ_MAX)) return out_(bad_("요청 형식이 맞지 않습니다"));
    // 글 쓰기(올리기·확인·더하기·삭제)는 앱이 그 항목을 만든 팀원 ID(who)를 함께 보냄 — 시트에서 코드 주인이 바뀌었으면 쓰지 않음(앱은 항목을
    // 보낼 목록에 둔 채 목록을 다시 받아 주인을 가림 — 감사 지적)
    if ((op === "post" || op === "ack" || op === "act" || op === "close" || op === "addto" || op === "withdraw") && req.who !== me.id) {
      return out_({ ok: false, error: "who", message: "개인 코드의 주인이 바뀌었습니다 — 목록을 다시 받습니다" });
    }
    if (op === "list") r = list_(me, code);
    else if (op === "post") r = post_(me, code, req.data);
    else if (op === "ack") r = ack_(me, code, req.data);
    else if (op === "addto") r = addto_(me, code, req.data);
    else if (op === "withdraw") r = withdraw_(me, code, req.data);
    else if (op === "files") r = files_(me, code, req.data);
    else if (op === "file_put") r = filePut_(me, code, req.data, pr.rest);
    else if (op === "file_get") r = fileGet_(me, code, req.data);
    else if (op === "act") r = act_(me, code, req.data, pr.rest);
    else if (op === "close") r = close_(me, code, req.data);
    else if (op === "photo_get") r = photoGet_(me, code, req.data);
    else r = bad_("알 수 없는 요청입니다");
    if (maintOn_()) return out_(maint_());
    if (r.ok) r.me = me;
    return out_(r);
  } catch (err) {
    console.error("doPost 실패: " + (err && err.message ? err.message : String(err)));
    return out_({ ok: false, error: "server" });
  }
}

function doGet() {
  return ContentService.createTextOutput("관리일지 업무 공유 서버입니다. 관리일지 앱에서만 씁니다.");
}

// ── 요청 처리 ───────────────────────────────────────────────

// 목록 — 볼 수 있는 글만 먼저 거른 뒤, 미조치(나이 상관없이 최대 150 — 넘으면 openMore)를 먼저 넣고 최근 14일 글로 채움(합계 400, 설계 표 18).
// 함께 팀원(지금 "사용")과 자주 쓰는 문장. 응답 직전에 팀원을 다시 확인(읽는 사이 "중지"된 팀원에게 글을 주지 않음 — 설계 표 6)
function list_(me, code) {
  var from = nowMs_() - HO.LIST_DAYS * DAY_MS, staff = staffTable_(), sm = staffMap_(staff);
  var ix = index_(rows_(sheet_("확인"), 8)), ho = rows_(sheet_("인계"), 16), dup = dupIds_(ho);
  var seen = Object.create(null), open = [], recent = [];
  for (var i = 0; i < ho.length; i++) {
    var h = hoOf_(ho[i]);
    if (!HID_RE.test(h.id) || seen[h.id]) continue;
    seen[h.id] = true;
    if (h.st !== "정상") continue;
    var at = stampMs_(h.at);
    if (isNaN(at)) continue;
    // 같은 번호가 여러 줄 — 첫 줄만, 검증된 작성자에게만 깨진 글(작성자만)로, 기록은 붙이지 않음
    var x = dup[h.id] ? empty_() : ix[h.id] || empty_(), acc = access_(h, x, me.id);
    if (!acc || (dup[h.id] && !acc.mine)) continue;
    if (dup[h.id]) acc = { v: 3, bad: true, owner: acc.owner, mine: true, to: [], all: [], adds: [] };
    var rc = recs_(h, acc, x), e = { h: h, acc: acc, rc: rc };
    if (isOpen_(h, acc, rc)) open.push(e);
    else if (at >= from) recent.push(e);
  }
  open.sort(byAt_);
  recent.sort(byAt_);
  var more = open.length > HO.OPEN_MAX;
  open = open.slice(0, HO.OPEN_MAX);
  var pick = open.concat(recent.slice(0, HO.LIST_TOTAL - open.length)).sort(byAt_);
  var r = {
    ok: true,
    items: pick.map(function (e) { return item_(e.h, e.acc, e.rc, sm, me.id); }),
    team: staff.filter(function (s) { return s.on; }).map(function (s) { return { id: s.id, name: s.name, team: s.team }; }),
    phrases: phrases_()
  };
  if (more) r.openMore = true;
  if (!sameStaff_(code, me)) return { ok: false, error: "auth" };
  return r;
}

// 올리기 — 같은 번호가 있으면 같은 사람·같은 처음 값일 때만 ok(응답을 잃은 재전송). 새 글이면 잠금 안에서 지금 명단으로 받는 사람을 다시
// 계산해 앱이 보여 준 목록과 같을 때만 적음(그 읽기가 확정 시점 — 설계 표 11). 다르면 "받는 사람이 바뀌었습니다"(앱은 원문을 못 보낸 글로)
function post_(me, code, d) {
  if (!isObj_(d)) return bad_("글 형식이 맞지 않습니다");
  var id = d.id, date = d.date, time = d.time, place = d.place, body = d.body, scope = d.scope;
  if (typeof id !== "string" || !HID_RE.test(id)) return bad_("글 번호 형식이 맞지 않습니다");
  if (!realDate_(date)) return bad_("날짜는 14일 전부터 내일까지만 됩니다");
  if (typeof time !== "string" || !TIME_RE.test(time)) return bad_("시각 형식이 맞지 않습니다");
  if (typeof place !== "string" || place.length > HO.PLACE_MAX) return bad_("근무지는 30자까지입니다");
  if (typeof body !== "string" || !body.trim() || body.length > HO.BODY_MAX) return bad_("내용은 1~2000자입니다");
  if (typeof scope !== "string" || HO.SCOPES.indexOf(scope) < 0) return bad_("받는 사람을 고르세요");
  var to = idList_(d.to, scope === "직접" ? HO.TO_MAX : HO.GROUP_MAX);
  if (!to) return bad_("받는 사람 형식이 맞지 않습니다");
  if (typeof d.urgent !== "boolean" || typeof d.need !== "boolean") return bad_("긴급·조치 필요 형식이 맞지 않습니다");
  var toS = to.join(","), ur = d.urgent ? "예" : "", nd = d.need ? "예" : "";
  return locked_(function () {
    if (!sameStaff_(code, me)) return { ok: false, error: "auth" };
    var sh = sheet_("인계"), f = findHo_(sh, id);
    if (f) {
      var h = f.dup ? null : hoOf_(f.r);
      // 다른 작성자의 글과 겹치면 숨은 글이든 아니든 같은 답(설계 표 5) — 시트에서 같은 번호가 여러 줄이어도 같음
      if (!h || ownerOf_(h) !== me.id) return bad_("글 번호가 겹칩니다 — 다시 써 주세요");
      if (h.body !== body || h.place !== place.trim() || h.ver !== "3" || h.scope !== scope || h.toRaw !== toS || h.urgent !== ur || h.need !== nd) {
        return bad_("같은 번호로 다른 내용의 글이 이미 있습니다 — 다시 써 주세요");
      }
      // 이미 받은 글(응답을 잃은 재전송) — 지금 보이면 그 글, 취소·숨김이면 gone(앱은 보낼 목록에서 빼고 화면에 만들어 넣지 않음 — 감사 지적)
      var it = h.st === "정상" ? itemFor_(h, me) : null;
      return it ? { ok: true, item: it } : { ok: true, gone: true };
    }
    // 날짜 범위·받는 사람 재계산은 새 글에만 — 이미 받은 글을 응답만 잃고 다음 날 다시 보내도 ok
    if (!dateOk_(date)) return bad_("날짜는 14일 전부터 내일까지만 됩니다");
    if (!to.length) return bad_("받는 사람이 없습니다 — 다시 골라 주세요");
    var staff = staffTable_(), want = scope === "직접" ? null : groupOf_(staff, scope, me.id);
    if (want && !want.length) return bad_("받는 사람이 없습니다 — 다시 골라 주세요");
    var same = want ? want.join(",") === toS : to.every(function (x) { return x !== me.id && activeIn_(staff, x); });
    if (!same) return bad_("받는 사람이 바뀌었습니다 — 다시 골라 주세요");
    var row = [id, stamp_(nowMs_()), date, time, place.trim(), me.id, me.name, body, "정상", "", "3", scope, toS, ur, nd, postCell_(id, me.id, scope, toS, ur, nd)];
    append_(sh, [row]);
    return { ok: true, item: itemFor_(hoOf_(row.map(guard_)), me, staff) };
  });
}

// 확인·조치 완료 — 행을 찾은 즉시 볼 수 있는지부터(숨은 글·없는 글은 같은 답), 그다음 취소·권한·중복(설계 표 3·4)
function ack_(me, code, d) {
  if (!isObj_(d)) return bad_("확인 형식이 맞지 않습니다");
  var hid = d.id;
  if (typeof hid !== "string" || !HID_RE.test(hid)) return bad_("글 번호 형식이 맞지 않습니다");
  // 판 4 — 조치는 [조치했어요](act)·[끝내기](close)로만(옛 앱의 조치는 판 번호에서 먼저 막힘)
  if (d.kind !== "ack") return bad_("조치는 [조치했어요]로 보냅니다 — 앱을 새로 고쳐 주세요");
  if (d.memo !== undefined && (typeof d.memo !== "string" || d.memo.trim())) return bad_("확인에는 메모를 쓰지 않습니다");
  return locked_(function () {
    if (!sameStaff_(code, me)) return { ok: false, error: "auth" };
    var f = findHo_(sheet_("인계"), hid), sh = sheet_("확인");
    var h = f && !f.dup ? hoOf_(f.r) : null, x = h ? index_(rows_(sh, 8))[hid] || empty_() : null, acc = h ? access_(h, x, me.id) : null;
    if (!acc) return bad_("없는 글입니다");
    // 순서: 볼 수 있는지 → 권한 → 취소된 글(ok·gone, 쓰지 않음) → 중복 — 판 3 받는 사람만(옛 글은 작성자만 보므로 확인할 사람이 없음 — 결정 13)
    if (acc.mine) return bad_("내 글은 확인하지 않습니다");
    if (!(acc.v === 3 && !acc.bad && acc.all.indexOf(me.id) >= 0)) return bad_("받는 사람만 확인합니다");
    if (h.st !== "정상") return { ok: true, gone: true };
    if (recs_(h, acc, x).ackBy[me.id]) return { ok: true };
    append_(sh, [[hid, me.id, me.name, labelOf_("ack"), stamp_(nowMs_()), ""]]);
    return { ok: true };
  });
}

// ── 조치·끝내기(판 4 — 받는 사람마다 한 건, 작성자는 끝냄, 연결될 때 바로 — 결정 5·12·13) ─────────

// 새 조치·끝내기 내용 — 문자열, 앞뒤 빈칸을 뺀 1~200자(옛 빈 메모 읽기와 따로 — 규칙 v)
function memoOf_(v) {
  if (typeof v !== "string") return null;
  var m = v.trim();
  return m && m.length <= HO.MEMO_MAX ? m : null;
}

// 조치 사진 — 머리의 장마다 크기·지문 + 본문(장마다 base64를 "."로 이음). 파일을 만들기 전에 모두 검사(장수·크기·합계·길이·실제 바이트·지문·JPEG 머리)
function photosOf_(meta, rest) {
  if (meta === undefined || (Array.isArray(meta) && !meta.length)) return rest === null ? { ok: true, list: [] } : bad_("사진 형식이 맞지 않습니다");
  if (!Array.isArray(meta) || meta.length > HO.PHOTO_COUNT) return bad_("사진은 3장까지입니다");
  if (typeof rest !== "string") return bad_("사진 형식이 맞지 않습니다");
  var parts = rest.split("."), list = [], total = 0;
  if (parts.length !== meta.length) return bad_("사진 형식이 맞지 않습니다");
  for (var i = 0; i < meta.length; i++) {
    var m = meta[i];
    if (!isObj_(m) || typeof m.size !== "number" || Math.floor(m.size) !== m.size || m.size < 3 || m.size > HO.PHOTO_MAX) return bad_("사진은 한 장 1.5MB까지입니다");
    if (typeof m.sha !== "string" || !SHA_RE.test(m.sha)) return bad_("사진 지문 형식이 맞지 않습니다");
    if (parts[i].length !== 4 * Math.ceil(m.size / 3) || !B64_RE.test(parts[i])) return bad_("사진 내용이 맞지 않습니다 — 다시 골라 주세요");
    var bytes;
    try { bytes = Utilities.base64Decode(parts[i]); } catch (e) { bytes = null; }
    if (!bytes || bytes.length !== m.size || hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)) !== m.sha) return bad_("사진 내용이 맞지 않습니다 — 다시 골라 주세요");
    if ((bytes[0] & 255) !== 255 || (bytes[1] & 255) !== 216 || (bytes[2] & 255) !== 255) return bad_("사진(JPEG)만 붙일 수 있습니다");
    total += m.size;
    list.push({ size: m.size, sha: m.sha, bytes: bytes });
  }
  return total <= HO.PHOTO_MAX * HO.PHOTO_COUNT ? { ok: true, list: list } : bad_("사진이 너무 큽니다");
}

// 요청 기록 값 — 요청 번호 + 입력 지문(종류·글·정리한 내용·사진 지문 순서). 같은 요청 번호에 같은 입력일 때만 재전송으로 봄(규칙 w)
function actRid_(rq, kind, hid, memo, list) {
  return rq + "." + check_([kind, hid, memo, list.map(function (p) { return p.sha; }).join(",")]);
}

// 조치·끝내기 공통 검사(잠금 안, 확정 직전에도 다시) — 순서: 사감 → 볼 수 있는지 → 역할 → 조치 필요 → 취소된 글(ok·gone) → 같은 사람 기록
// (같은 요청이면 성공·다르면 conflict — 끝남 거절보다 먼저) → 끝남. 통과하면 go와 읽은 것
function writeState_(me, code, hid, kind, rid) {
  if (!sameStaff_(code, me)) return { res: { ok: false, error: "auth" } };
  var f = findHo_(sheet_("인계"), hid), sh = sheet_("확인");
  var h = f && !f.dup ? hoOf_(f.r) : null, x = h ? index_(rows_(sh, 8))[hid] || empty_() : null, acc = h ? access_(h, x, me.id) : null;
  if (!acc) return { res: bad_("없는 글입니다") };
  var v3 = acc.v === 3 && !acc.bad;
  if (kind === "act") {
    if (acc.mine) return { res: bad_("작성자는 [끝내기]를 씁니다") };
    if (!v3 || acc.all.indexOf(me.id) < 0) return { res: bad_("받는 사람만 조치를 적습니다") };
  } else {
    if (!acc.mine) return { res: { ok: false, error: "forbidden", message: "작성자만 끝낼 수 있습니다" } };
    if (!v3) return { res: bad_("이 글은 끝낼 수 없습니다") };
  }
  if (h.need !== "예") return { res: bad_("조치 필요 글이 아닙니다") };
  var rc = recs_(h, acc, x), sm = staffMap_(staffTable_());
  var item = function () { return item_(h, acc, rc, sm, me.id); };
  var had = kind === "act" ? rc.doneBy[me.id] : rc.close;
  // 취소된 글 — 쓰지 않음(gone). 앞서 확정된 같은 요청의 재전송이면 saved로 알림(응답을 잃은 뒤 글이 취소돼도 앱이 적은 내용을 정리 — 감사 지적)
  if (h.st !== "정상") return { res: had && had.rid === rid ? { ok: true, gone: true, saved: true } : { ok: true, gone: true } };
  if (had) return { res: had.rid === rid ? { ok: true, item: item() } : { ok: false, error: "conflict", message: kind === "act" ? "이미 조치가 기록돼 있습니다" : "이미 끝낸 글입니다", item: item() } };
  if (rc.close) return { res: { ok: false, error: "closed", message: "작성자가 끝낸 글입니다", item: item() } };
  if (kind === "close" && rc.closed) return { res: { ok: false, error: "closed", message: "받는 사람이 모두 조치해 이미 끝난 글입니다", item: item() } };
  // 지금 쓸 줄이 채택될 수 있을 때만(글 시각이 올바르고 지금보다 앞, 이름 길이 — recs_와 같은 기준, 감사 지적)
  var t0 = stampMs_(h.at);
  if (isNaN(t0) || t0 > nowMs_() || !me.name || me.name.length > HO.NAME_MAX) return { res: bad_("글 기록이 맞지 않아 적지 못했습니다 — 운영자에게 알려 주세요") };
  return { go: true, h: h, x: x, rc: rc, sh: sh, sm: sm };
}

// 확정 — 사진이 모두 사진 폴더 안에 살아 있고 신원(글·사람·요청·자리·지문)이 맞을 때만, 한 번의 범위 쓰기로 [확인(내 확인이 없을 때만), 조치] 또는 [끝냄]
function commit_(me, st, kind, memo, ids, rid, rq, list) {
  var pf = ids.length ? photoFolder_() : null;
  for (var i = 0; i < ids.length; i++) {
    var f = livePhoto_(pf, ids[i]), ap = f ? f.appProperties : null;
    if (!ap || ap.hid !== st.h.id || ap.by !== me.id || ap.req !== rq || ap.n !== String(i) || ap.sha !== list[i].sha || Number(f.size) !== list[i].size) return bad_("올린 사진을 확인하지 못했습니다 — 사진을 다시 골라 주세요");
  }
  var at = stamp_(nowMs_()), rows = [];
  if (kind === "act") {
    if (!st.rc.ackBy[me.id]) rows.push([st.h.id, me.id, me.name, labelOf_("ack"), at, "", "", ""]);
    rows.push([st.h.id, me.id, me.name, labelOf_("done"), at, memo, ids.join(","), rid]);
  } else rows.push([st.h.id, me.id, me.name, labelOf_("close"), at, memo, "", rid]);
  append_(st.sh, rows);
  var x = index_(rows_(st.sh, 8))[st.h.id] || empty_(), acc = access_(st.h, x, me.id), rc = recs_(st.h, acc, x);
  // 쓴 줄이 실제로 채택됐을 때만 성공(같은 요청 번호·지문의 기록이 그 사람의 조치·끝냄으로 읽힘 — 감사 지적)
  var mine = kind === "act" ? rc.doneBy[me.id] : rc.close;
  if (!mine || mine.rid !== rid) return bad_("적은 기록을 확인하지 못했습니다 — 운영자에게 알려 주세요");
  return { ok: true, item: item_(st.h, acc, rc, st.sm, me.id) };
}

// 조치(받는 사람) — ① 잠금: 기록·끝남 먼저, (글, 사람) 예약·파일 작업 자리(공간 예약) ② 잠금 밖: 사진 만들기 ③ 잠금: 모두 다시 검사하고 확정.
// 사진이 없으면 ①의 같은 잠금에서 바로 확정. 다른 요청의 예약이 살아 있으면 busy(같은 사람이 두 기기·두 탭에서 동시에 — 규칙 w)
function act_(me, code, d, rest) {
  if (!isObj_(d)) return bad_("조치 형식이 맞지 않습니다");
  var hid = d.id, rq = d.req, memo = memoOf_(d.memo);
  if (typeof hid !== "string" || !HID_RE.test(hid)) return bad_("글 번호 형식이 맞지 않습니다");
  if (typeof rq !== "string" || !PUT_ID_RE.test(rq)) return bad_("요청 번호 형식이 맞지 않습니다");
  if (memo === null) return bad_("조치 내용을 1~200자로 적어 주세요");
  var ph = photosOf_(d.photos, rest);
  if (!ph.ok) return ph;
  var rid = actRid_(rq, "조치", hid, memo, ph.list), cache = CacheService.getScriptCache(), rk = "act:" + hid + ":" + me.id;
  var bytes = ph.list.reduce(function (a, p) { return a + p.size; }, 0), slot = null, mark = Utilities.getUuid(), st = { made: 0 };
  var g = locked_(function () {
    var st = writeState_(me, code, hid, "act", rid);
    if (!st.go) return st.res;
    var cur = cache.get(rk);
    if (cur && slotUntil_(String(cur).split("|")[1]) > nowMs_()) return busy_("앞선 보내기가 아직 끝나지 않았습니다 — 잠시 뒤 다시 누르세요");
    if (!ph.list.length) return commit_(me, st, "act", memo, [], rid, rq, []);
    var s = takeSlot_(cache, me, bytes);
    if (!s.ok) return s;
    slot = s.slot;
    cache.put(rk, mark + "|" + (nowMs_() + HO.SLOT_MS), HO.SLOT_MS / 1000);
    return { ok: true, wait: true };
  });
  if (!g.wait) return g;
  var r = null;
  try {
    var made = putPhotos_(me, hid, rq, ph.list, slot, st);
    r = !made.ok ? made : locked_(function () {
      var st = writeState_(me, code, hid, "act", rid);
      if (!st.go) return st.res;
      // 확정 직전 예약이 아직 이 요청 것인지 — 캐시가 예약을 일찍 비워 다른 기기의 같은 조치가 겹쳤으면 쓰지 않음(결정 17, 감사 지적)
      var cur = cache.get(rk);
      if (!cur || String(cur).split("|")[0] !== mark) return busy_("다른 보내기와 겹쳤습니다 — 잠시 뒤 다시 누르세요");
      return commit_(me, st, "act", memo, made.ids, rid, rq, ph.list);
    });
  } finally {
    locked_(function () { var cur = cache.get(rk); if (cur && String(cur).split("|")[0] === mark) cache.remove(rk); freeSlot_(cache, me, slot, st.made); return { ok: true }; }, true);
  }
  return r;
}

// 끝내기(검증된 작성자) — 내용 필수·사진 없음, 한 잠금에서 검사와 확정
function close_(me, code, d) {
  if (!isObj_(d)) return bad_("끝내기 형식이 맞지 않습니다");
  var hid = d.id, rq = d.req, memo = memoOf_(d.memo);
  if (typeof hid !== "string" || !HID_RE.test(hid)) return bad_("글 번호 형식이 맞지 않습니다");
  if (typeof rq !== "string" || !PUT_ID_RE.test(rq)) return bad_("요청 번호 형식이 맞지 않습니다");
  if (memo === null) return bad_("끝내는 내용을 1~200자로 적어 주세요");
  if (d.photos !== undefined) return bad_("끝내기에는 사진을 붙이지 않습니다");
  var rid = actRid_(rq, "끝냄", hid, memo, []);
  return locked_(function () {
    var st = writeState_(me, code, hid, "close", rid);
    return st.go ? commit_(me, st, "close", memo, [], rid, rq, []) : st.res;
  });
}

// 사진 만들기(잠금 밖) — 장마다 신원 {k, hid, by, req, n, sha}. 같은 요청 번호로 이미 만든 장(같은 자리·지문, 사진 폴더 안·휴지통 아님, 실제 내용의
// 지문까지 같음)은 다시 쓰고 없는 장만 새로. 찾기는 ① 요청 번호 검색을 끝까지(다 못 읽으면 만들지 않음) ② 장마다 미리 받아 둔 파일 번호(캐시 6시간 —
// 검색이 새 파일을 늦게 보여 주거나 만들기 응답을 잃어도 같은 번호로 다시 만들어 겹치지 않음, 드라이브는 이미 있는 번호의 만들기를 거절). 같은 자리에
// 다른 사진·다른 글·다른 사람이면 거절, 앞서 만든 장이 지워졌거나 옮겨졌거나 내용이 바뀌었으면 거절(되살리지 않음). 감사 지적 — 캐시가 번호를 일찍
// 비우고 검색도 늦으면 겹칠 수 있음(결정 17 한계)
function putPhotos_(me, hid, rq, list, slot, st) {
  var pf = photoFolder_();
  if (!pf) return bad_("사진 폴더가 준비되지 않았습니다 — 운영자에게 알려 주세요");
  var fs = [], tok = "", pages = 0;
  do {
    var opt = { q: appQ_() + " and " + propQ_("k", "act") + " and " + propQ_("req", rq), pageSize: 50, fields: "nextPageToken,files(id,size,parents,trashed,appProperties)" };
    if (tok) opt.pageToken = tok;
    var res = Drive.Files.list(opt);
    fs = fs.concat(res.files || []);
    tok = res.nextPageToken || "";
  } while (tok && ++pages < 20);
  if (tok) return busy_("앞서 올린 사진을 다 확인하지 못했습니다 — 잠시 뒤 다시 누르세요");
  var cache = CacheService.getScriptCache(), pk = "phid:" + rq;
  var plan = String(cache.get(pk) || "").split(",").filter(function (x) { return FID_RE.test(x); });
  if (plan.length !== list.length) plan = [];
  var other = bad_("같은 요청 번호로 다른 사진을 보냈습니다 — 사진을 다시 골라 주세요");
  var gone = bad_("앞서 올린 사진을 운영자가 지웠거나 옮겼거나 바꿨습니다 — 사진을 다시 골라 주세요");
  function mine(f, n) { var ap = f.appProperties; return !!ap && ap.k === "act" && ap.req === rq && ap.n === String(n) && ap.hid === hid && ap.by === me.id && ap.sha === list[n].sha; }
  function alive(f, n) { return !f.trashed && (f.parents || []).indexOf(pf) >= 0 && Number(f.size) === list[n].size && sameBytes_(f.id, list[n]); }
  var ids = [], need = [];
  for (var n = 0; n < list.length; n++) {
    var same = fs.filter(function (f) { return f.appProperties && f.appProperties.n === String(n); });
    if (plan.length && !same.some(function (f) { return f.id === plan[n]; })) {
      var pfile = photoMeta_(plan[n]);
      if (pfile) same.push(pfile);
    }
    if (same.some(function (f) { return !mine(f, n); })) return other;
    if (!same.length) { need.push(n); continue; }
    // 살아 있는 장이 여럿이면(검색·번호 두 길로 같은 장을 만든 옛 시도) 번호가 앞선 것 하나
    var live = same.filter(function (f) { return !f.trashed && (f.parents || []).indexOf(pf) >= 0; }).sort(function (x, y) { return x.id < y.id ? -1 : x.id > y.id ? 1 : 0; })[0];
    if (!live || !alive(live, n)) return gone;
    ids[n] = String(live.id);
  }
  if (need.length) {
    var sp = space_(need.reduce(function (t, k) { return t + list[k].size; }, 0), slot);
    if (!sp.ok) return sp;
    if (!plan.length) {
      plan = ((Drive.Files.generateIds({ count: list.length, space: "drive", type: "files" }) || {}).ids || []).map(String);
      if (plan.length !== list.length || !plan.every(function (x) { return FID_RE.test(x); })) throw new Error("드라이브 파일 번호를 받지 못했습니다");
      cache.put(pk, plan.join(","), 21600);
    }
    for (var j = 0; j < need.length; j++) {
      var k = need[j];
      st.made += list[k].size;
      try {
        Drive.Files.create({
          id: plan[k], name: hid + "-" + me.id + "-" + (k + 1) + ".jpg", parents: [pf],
          appProperties: { k: "act", hid: hid, by: me.id, req: rq, n: String(k), sha: list[k].sha },
          description: "조치 사진 " + me.name + "(" + me.id + ") · 글 " + hid + " · " + stamp_(nowMs_()).slice(0, 16).replace("T", " ")
        }, Utilities.newBlob(list[k].bytes, "image/jpeg", "photo.jpg"), { fields: "id" });
      } catch (e) {
        // 같은 번호로 앞서 만든 장이 있으면(드라이브가 거절) 그 장이 이 사진일 때만 씀, 없으면 원래 오류
        var ex = photoMeta_(plan[k]);
        if (!ex) throw e;
        if (!mine(ex, k)) return other;
        if (ex.trashed || (ex.parents || []).indexOf(pf) < 0 || !alive(ex, k)) return gone;
      }
      ids[k] = plan[k];
    }
  }
  return { ok: true, ids: ids };
}

// 파일 정보(없으면 null) — 사진 만들기의 미리 받은 번호 확인용
function photoMeta_(id) {
  try { return Drive.Files.get(id, { fields: "id,size,parents,trashed,appProperties" }); } catch (e) { if (notFound_(e)) return null; throw e; }
}

// 드라이브의 실제 내용이 그 사진(크기·지문)인지
function sameBytes_(id, p) {
  var m = driveMedia_(id);
  return !!m && m.length === p.size && hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, m)) === p.sha;
}

// 사진 열람 — 정상 글, 검증된 작성자 또는 받는 사람(처음 + 맞는 더함 — "전체" 글을 뒤에 들어온 팀원은 아님), 채택된 조치의 사진 칸에 있고
// 드라이브 파일의 폴더·종류·글이 맞으며 그 파일을 만든 사람의 채택된 조치에 들어 있을 때만(규칙 u — 시트에서 남의 조치 줄에 같은 번호를 넣어도
// 만든 사람의 줄로만 봄). 어느 것이든 아니면 같은 "사진이 없습니다"(글이 있는지 드러내지 않음)
function photoCheck_(me, hid, fid, pf) {
  var none = bad_("사진이 없습니다");
  var f = findHo_(sheet_("인계"), hid);
  if (!f || f.dup) return none;
  var h = hoOf_(f.r);
  if (h.st !== "정상") return none;
  var x = index_(rows_(sheet_("확인"), 8))[hid] || empty_(), s = shape_(h, x);
  if (s.v !== 3 || s.bad || !(s.owner === me.id || s.all.indexOf(me.id) >= 0)) return none;
  var ds = recs_(h, s, x).dones.filter(function (e) { return e.ph.indexOf(fid) >= 0; });
  if (!ds.length) return none;
  var file = livePhoto_(pf, fid);
  if (!file || file.appProperties.hid !== hid || !ds.some(function (e) { return e.sid === file.appProperties.by; })) return none;
  return { ok: true, size: Number(file.size), sha: String(file.appProperties.sha || "") };
}

// 사진 받기 — 시간 칸은 시작할 때 정함, 열람 확인 → 드라이브 읽기(읽은 바이트의 지문이 만든 때 적은 지문과 같을 때만 — 같은 파일 번호에 운영자가
// 새 버전을 올렸으면 보내지 않음, 감사 지적) → 마지막 잠금 하나에서 자리 풀기·사감·열람·파일 재확인·받은 양 기록·응답 만들기(이 잠금을 나온 뒤에는
// 다른 잠금을 기다리지 않고 바로 응답 — 재확인과 응답 사이에 글 취소가 끼지 않게, 감사 지적. 결정 15). 자리는 공용 파일 받기와 함께
function photoGet_(me, code, d) {
  if (!isObj_(d) || typeof d.id !== "string" || !HID_RE.test(d.id) || typeof d.fid !== "string" || !FID_RE.test(d.fid)) return bad_("사진 번호 형식이 맞지 않습니다");
  var pf = photoFolder_();
  if (!pf) return bad_("사진이 없습니다");
  var cache = CacheService.getScriptCache(), hk = hourKey_(me), slot = null, freed = false;
  var g = locked_(function () {
    if (gotHour_(cache, hk) >= HO.HOUR_BYTES) return busy_("한 시간에 받을 수 있는 양(300MB)을 다 썼습니다 — 다음 정시 뒤에 받으세요");
    var s = takeSlot_(cache, me, 0);
    if (!s.ok) return s;
    slot = s.slot;
    return { ok: true };
  });
  if (!g.ok) return g;
  var r = null;
  try {
    var c = photoCheck_(me, d.id, d.fid, pf);
    if (!c.ok) r = c;
    else {
      var m = driveMedia_(d.fid);
      if (!m) r = bad_("사진이 없습니다");
      else {
        if (m.length !== c.size) throw new Error("드라이브 읽기 크기가 다릅니다");
        var same = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, m)) === c.sha;
        r = locked_(function () {
          freeSlot_(cache, me, slot);
          freed = true;
          if (!same) return bad_("사진이 없습니다");
          if (!sameStaff_(code, me)) return { ok: false, error: "auth" };
          var c2 = photoCheck_(me, d.id, d.fid, pf);
          if (!c2.ok) return c2;
          if (c2.size !== m.length || c2.sha !== c.sha) return bad_("사진이 없습니다");
          if (!billGet_(cache, hk, m.length)) return busy_("한 시간에 받을 수 있는 양(300MB)을 넘습니다 — 다음 정시 뒤에 받으세요");
          return { ok: true, size: m.length, b64: Utilities.base64Encode(m) };
        });
      }
    }
  } finally {
    if (!freed) locked_(function () { freeSlot_(cache, me, slot); return { ok: true }; }, true);
  }
  return r;
}

// 받는 사람 더하기 — 작성자만, 판 3·정상·범위 "전체"가 아닌 글. `확인` 탭에 "더함" 한 줄만 씀(받는 사람 칸은 처음 값 그대로 — 한 번 쓰기라 반쪽이 없음,
// 설계 표 12·13). 같은 요청 번호를 다시 받으면 ok(응답을 잃은 재전송)
function addto_(me, code, d) {
  if (!isObj_(d)) return bad_("요청 형식이 맞지 않습니다");
  var hid = d.id, rq = d.req;
  if (typeof hid !== "string" || !HID_RE.test(hid)) return bad_("글 번호 형식이 맞지 않습니다");
  if (typeof rq !== "string" || !REQ_RE.test(rq)) return bad_("요청 번호 형식이 맞지 않습니다");
  var ids = idList_(d.ids, HO.TO_MAX);
  if (!ids || !ids.length) return bad_("더할 팀원을 고르세요");
  var idsS = ids.join(",");
  return locked_(function () {
    if (!sameStaff_(code, me)) return { ok: false, error: "auth" };
    var f = findHo_(sheet_("인계"), hid), sh = sheet_("확인");
    var h = f && !f.dup ? hoOf_(f.r) : null, x = h ? index_(rows_(sh, 8))[hid] || empty_() : null, acc = h ? access_(h, x, me.id) : null;
    if (!acc) return bad_("없는 글입니다");
    // 볼 수 있는지 → 작성자 → 취소된 글(ok·gone, 쓰지 않음 — 앱은 "더했습니다"라고 하지 않음) — 삭제와 같은 순서
    if (!acc.mine) return { ok: false, error: "forbidden", message: "작성자만 받는 사람을 더할 수 있습니다" };
    if (h.st !== "정상") return { ok: true, gone: true };
    var staff = staffTable_(), sm = staffMap_(staff);
    for (var i = 0; i < acc.adds.length; i++) {
      if (acc.adds[i].req !== rq) continue;
      return acc.adds[i].ids.join(",") === idsS ? { ok: true, item: item_(h, acc, recs_(h, acc, x), sm, me.id) } : bad_("같은 요청 번호로 다른 팀원을 더했습니다 — 다시 골라 주세요");
    }
    if (acc.v !== 3 || acc.bad) return bad_("받는 사람을 더할 수 없는 글입니다");
    if (h.scope === "전체") return bad_("전체 글은 이미 팀원 모두가 봅니다");
    if (ids.some(function (y) { return y === me.id || !sm[y] || !sm[y].on; })) return bad_("더할 수 없는 팀원이 있습니다 — 다시 골라 주세요");
    if (ids.some(function (y) { return acc.all.indexOf(y) >= 0; })) return bad_("이미 받는 사람인 팀원이 있습니다 — 다시 골라 주세요");
    if (acc.all.length - acc.to.length + ids.length > HO.TO_MAX) return bad_("더하는 사람은 모두 20명까지입니다");
    var at = stamp_(nowMs_()), check = addCheck_(hid, me.id, rq, idsS);
    append_(sh, [[hid, me.id, me.name, "더함", at, rq + "|" + idsS + "|" + check]]);
    x.adds.push({ by: me.id, at: at, req: rq, ids: idsS, check: check });
    var acc2 = access_(h, x, me.id);
    return { ok: true, item: item_(h, acc2, recs_(h, acc2, x), sm, me.id) };
  });
}

// 삭제(공유 취소) — 볼 수 있는지부터(숨은 글은 "없는 글"), 그다음 작성자만
function withdraw_(me, code, d) {
  if (!isObj_(d)) return bad_("취소 형식이 맞지 않습니다");
  var hid = d.id;
  if (typeof hid !== "string" || !HID_RE.test(hid)) return bad_("글 번호 형식이 맞지 않습니다");
  return locked_(function () {
    if (!sameStaff_(code, me)) return { ok: false, error: "auth" };
    var sh = sheet_("인계"), f = findHo_(sh, hid), h = f && !f.dup ? hoOf_(f.r) : null;
    var acc = h ? access_(h, index_(rows_(sheet_("확인"), 8))[hid] || empty_(), me.id) : null;
    if (!acc) return bad_("없는 글입니다");
    if (!acc.mine) return { ok: false, error: "forbidden", message: "작성자만 취소할 수 있습니다" };
    if (h.st === "취소") return { ok: true };
    var rg = sh.getRange(f.row, 9, 1, 2);
    rg.setNumberFormat("@");
    rg.setValues([["취소", stamp_(nowMs_())]]);
    return { ok: true };
  });
}

// ── 볼 수 있는 글(서버만 가름 — 규칙 n·o) ────────────────────

// 인계 탭 한 줄(16칸) → 글
function hoOf_(r) {
  function t(i) { return String(r[i] == null ? "" : r[i]).trim(); }
  return {
    id: t(0), at: t(1), date: t(2), time: t(3), place: unguard_(r[4]), sid: t(5), name: unguard_(r[6]), body: unguard_(r[7]), st: t(8),
    ver: t(10), scope: t(11), toRaw: t(12), urgent: t(13), need: t(14), check: t(15)
  };
}

// 판 3 글의 처음 받는 사람 — 범위·받는 사람·긴급·조치 필요·검증 칸이 모두 맞을 때만, 아니면 null(작성자만 — 설계 표 1·2, 결정 9)
function recipientsOf_(h) {
  if (h.ver !== "3" || HO.SCOPES.indexOf(h.scope) < 0 || (h.urgent !== "" && h.urgent !== "예") || (h.need !== "" && h.need !== "예")) return null;
  var to = idList_(h.toRaw.split(","), h.scope === "직접" ? HO.TO_MAX : HO.GROUP_MAX);
  if (!to || !to.length || to.join(",") !== h.toRaw || to.indexOf(h.sid) >= 0) return null;
  return h.check === postCell_(h.id, h.sid, h.scope, h.toRaw, h.urgent, h.need) ? to : null;
}

// 작성자 — 검증 칸 끝의 작성자 지문이 이 줄의 글 번호·F열과 맞을 때만(판 3 "글 검증.작성자 지문", 옛 글은 전환 때 setupSheets가 적은
// "작성자 지문" 하나). 시트에서 F열을 바꾸거나 다른 줄의 칸을 붙이거나 검증 칸을 지우면 아무도 작성자가 아님 — 본문·글 작업 모두 막힘(감사 지적)
function ownerOf_(h) {
  var p = h.check.split(".");
  return p.length <= 2 && p[p.length - 1] === ownCheck_(h.id, h.sid) ? h.sid : "";
}

// 보는 사람과 상관없는 글 모양 — 작성자를 확인할 수 없으면 아무도 못 봄. 판 "2"(전환 때 표시한 옛 글 — 새 칸이 비고 검증 칸은 작성자 지문만)는
// 작성자만(결정 13), 판 3은 작성자·처음 받는 사람·맞는 더함 줄의 팀원, 모르는 판·깨진 판 3은 작성자만(bad). 지금 "사용" 상태는 보지 않음(설계 표 9)
function shape_(h, x) {
  var owner = ownerOf_(h);
  if (!owner) return { v: 3, bad: true, owner: "", to: [], all: [], adds: [] };
  if (h.ver === "2" && !h.scope && !h.toRaw && !h.urgent && !h.need && h.check.indexOf(".") < 0) return { v: 2, owner: owner, to: [], all: [], adds: [] };
  var to = recipientsOf_(h);
  if (!to) return { v: 3, bad: true, owner: owner, to: [], all: [], adds: [] };
  var all = to.slice(), adds = [], seen = Object.create(null), t0 = stampMs_(h.at);
  if (h.scope !== "전체") {
    x.adds.forEach(function (a) {
      if (a.by !== owner || seen[a.req] || !REQ_RE.test(a.req) || a.check !== addCheck_(h.id, h.sid, a.req, a.ids)) return;
      // 더함 시각이 올바르고 글보다 뒤인 줄만(시각이 깨진 줄은 받는 사람을 늘리지 않음 — 목록·조치·사진·정리가 같은 명단, 감사 지적)
      var t = stampMs_(a.at);
      if (isNaN(t) || isNaN(t0) || t < t0) return;
      var ids = idList_(a.ids.split(","), HO.TO_MAX);
      if (!ids || !ids.length || ids.join(",") !== a.ids) return;
      // 더한 사람은 처음 명단과 따로 20명까지(설계 4) — 넘게 하는 줄은 통째로 받지 않음(더하기 요청과 같은 기준)
      var fresh = ids.filter(function (y) { return y !== owner && all.indexOf(y) < 0; });
      if (all.length - to.length + fresh.length > HO.TO_MAX) return;
      seen[a.req] = true;
      fresh.forEach(function (y) { all.push(y); });
      adds.push({ req: a.req, at: a.at, ids: ids });
    });
  }
  return { v: 3, owner: owner, to: to, all: all, adds: adds };
}

// 이 팀원이 이 글을 볼 수 있는지 — 볼 수 없으면 null, 볼 수 있으면 모양 + mine(검증된 작성자인지)
function access_(h, x, meId) {
  var s = shape_(h, x), mine = !!s.owner && s.owner === meId;
  if (!(mine || (s.v === 3 && !s.bad && (h.scope === "전체" || s.all.indexOf(meId) >= 0)))) return null;
  s.mine = mine;
  return s;
}

// 확인·조치 완료 기록 — 권한이 있던 사람(확인은 받는 사람, 조치 완료는 작성자도)·맞는 시각(글보다 뒤)·이름·메모 길이인 줄만.
// 확인은 사람마다 가장 이른 한 줄, 조치 완료는 가장 이른 한 건(같은 시각이면 시트에서 앞 줄 — 감사 지적). 옛 글·깨진 글은 기록을 붙이지 않음
function recs_(h, s, x) {
  // rev — 이 글의 확인 탭 기록 수(줄은 더해지기만 함 — 앱이 늦게 온 쓰기 응답으로 더 최신 항목을 덮지 않게, 감사 지적)
  var out = { acks: [], ackBy: Object.create(null), dones: [], doneBy: Object.create(null), close: null, closed: false, rev: x.acks.length + x.dones.length + x.closes.length + x.adds.length };
  if (s.v !== 3 || s.bad) return out;
  var t0 = stampMs_(h.at);
  if (isNaN(t0)) return out;
  function good(r) { var t = stampMs_(r.at); return !isNaN(t) && t >= t0 && !!r.name && r.name.length <= HO.NAME_MAX ? t : NaN; }
  function early(a, b) { return a.t - b.t || a.i - b.i; }
  function pick(rs, ok) { return rs.map(function (r) { return { r: r, t: good(r), i: r.i }; }).filter(function (e) { return !isNaN(e.t) && ok(e.r); }).sort(early); }
  function rcpt(r) { return r.sid !== s.owner && s.all.indexOf(r.sid) >= 0; }
  pick(x.dones, function (r) { return rcpt(r) && r.memo.length <= HO.MEMO_MAX; }).forEach(function (e) {
    if (out.doneBy[e.r.sid]) return;
    var d = { sid: e.r.sid, name: e.r.name, at: e.r.at, memo: e.r.memo, ph: phIds_(e.r.ph), rid: e.r.rid };
    out.doneBy[e.r.sid] = d;
    out.dones.push(d);
  });
  // 옛 판 받는 사람 조치에 확인 줄이 없으면 조치 시각을 확인으로(작성자에겐 붙이지 않음)
  var acks = pick(x.acks, rcpt);
  out.dones.forEach(function (d) {
    if (!acks.some(function (e) { return e.r.sid === d.sid; })) acks.push({ r: { sid: d.sid, name: d.name, at: d.at }, t: stampMs_(d.at), i: -1 });
  });
  acks.sort(early).forEach(function (e) { if (!out.ackBy[e.r.sid]) { out.ackBy[e.r.sid] = true; out.acks.push({ sid: e.r.sid, name: e.r.name, at: e.r.at }); } });
  // 끝냄 — 검증된 작성자의 "끝냄" 또는 옛 판 "조치 완료" 중 가장 이른 한 건
  var cl = pick(x.dones.concat(x.closes), function (r) { return !!s.owner && r.sid === s.owner && r.memo.length <= HO.MEMO_MAX; });
  if (cl.length) out.close = { sid: cl[0].r.sid, name: cl[0].r.name, at: cl[0].r.at, memo: cl[0].r.memo, rid: cl[0].r.rid };
  out.closed = !!out.close || (s.all.length > 0 && s.all.every(function (y) { return !!out.doneBy[y]; }));
  return out;
}

// 조치 줄의 사진 칸 — 파일 번호를 쉼표로, 3장까지·겹침 없음. 하나라도 모양이 틀리면 사진 없음(그 칸 전체를 믿지 않음)
function phIds_(v) {
  var s = String(v || "").trim();
  if (!s) return [];
  var a = s.split(",");
  if (a.length > HO.PHOTO_COUNT || a.some(function (y, i) { return !FID_RE.test(y) || a.indexOf(y) !== i; })) return [];
  return a;
}

// 미조치 — 판 3 정상 모양·조치 필요·끝나지 않음(끝남은 기록만으로 — 결정 12). 깨진 글은 미조치로 보지 않지만 정리도 하지 않음(cleanup_)
function isOpen_(h, s, rc) { return s.v === 3 && !s.bad && h.need === "예" && !rc.closed; }

function byAt_(a, b) { return a.h.at < b.h.at ? 1 : a.h.at > b.h.at ? -1 : 0; }

// 목록 항목 — 받는 사람은 이름과 지금 "사용"인지(표시용), 확인·조치 완료는 recs_가 고른 것
function item_(h, acc, rc, sm, meId) {
  var v3 = acc.v === 3 && !acc.bad, see = !!acc.mine || acc.all.indexOf(meId) >= 0;
  return {
    id: h.id, at: h.at, date: h.date, time: h.time, place: h.place, sid: h.sid, name: h.name, body: h.body,
    v: acc.v, bad: !!acc.bad, scope: v3 ? h.scope : "", urgent: v3 && h.urgent === "예", need: v3 && h.need === "예",
    to: acc.all.map(function (y) { var s = sm[y]; return { id: y, name: s ? s.name : "", on: !!(s && s.on) }; }),
    adds: acc.adds.map(function (a) { return { at: a.at, ids: a.ids }; }),
    acks: rc.acks.slice(),
    // 조치 사진 번호는 사진을 볼 수 있는 사람(작성자·받는 사람)에게만 — 그 밖엔 빈 목록(규칙 u)
    dones: rc.dones.map(function (d) { return { sid: d.sid, name: d.name, at: d.at, memo: d.memo, ph: see ? d.ph.slice() : [] }; }),
    close: rc.close ? { sid: rc.close.sid, name: rc.close.name, at: rc.close.at, memo: rc.close.memo } : null, rev: rc.rev
  };
}

// 글 하나의 목록 항목(올리기 응답) — 확인 탭을 다시 읽어 목록과 같은 모양으로
function itemFor_(h, me, staff) {
  var x = index_(rows_(sheet_("확인"), 8))[h.id] || empty_(), acc = access_(h, x, me.id);
  return acc ? item_(h, acc, recs_(h, acc, x), staffMap_(staff || staffTable_()), me.id) : null;
}

// 확인 탭 → 글마다 확인·조치 완료 후보(시트 줄 순서 i)·더함 줄 — 고르기·검사는 recs_·shape_가
function index_(rs) {
  var m = Object.create(null);
  for (var i = 0; i < rs.length; i++) {
    var a = rs[i], hid = String(a[0]).trim(), sid = String(a[1]).trim(), kind = String(a[3]).trim(), at = String(a[4]).trim();
    if (!HID_RE.test(hid) || !SID_RE.test(sid)) continue;
    var x = m[hid] || (m[hid] = empty_());
    if (kind === "확인") x.acks.push({ sid: sid, name: unguard_(a[2]).trim(), at: at, i: i });
    else if (kind === "조치 완료" || kind === "끝냄") {
      (kind === "끝냄" ? x.closes : x.dones).push({ sid: sid, name: unguard_(a[2]).trim(), at: at, memo: unguard_(a[5]).trim(), ph: String(a[6] == null ? "" : a[6]).trim(), rid: String(a[7] == null ? "" : a[7]).trim(), i: i });
    } else if (kind === "더함") {
      var p = String(a[5]).trim().split("|");
      if (p.length === 3) x.adds.push({ by: sid, at: at, req: p[0], ids: p[1], check: p[2] });
    }
  }
  return m;
}

function empty_() { return { acks: [], dones: [], closes: [], adds: [] }; }

// 인계 탭에서 같은 글 번호가 여러 줄이면 그 번호들(시트에서 A열을 복사한 경우 — 기록을 어느 글에도 붙이지 않음, 감사 지적)
function dupIds_(ho) {
  var n = Object.create(null), d = Object.create(null);
  ho.forEach(function (r) { var id = String(r[0]).trim(); if (id) { n[id] = (n[id] || 0) + 1; if (n[id] > 1) d[id] = true; } });
  return d;
}

// 사감 탭 — ID가 표에서 하나뿐이고 이름이 맞는 줄만(같은 ID 두 줄은 둘 다 뺌 — 설계 표 7)
function staffTable_() {
  var rs = rows_(sheet_("사감"), 6), n = idCount_(rs), out = [];
  for (var i = 0; i < rs.length; i++) {
    var r = rs[i], id = String(r[0]).trim(), name = unguard_(r[1]).trim();
    if (!SID_RE.test(id) || n[id] !== 1 || !name || name.length > HO.NAME_MAX) continue;
    out.push({ id: id, name: name, on: String(r[3]).trim() === "사용", team: teamOf_(r[5]) });
  }
  return out;
}

function idCount_(rs) {
  var n = Object.create(null);
  rs.forEach(function (r) { var id = String(r[0]).trim(); if (id) n[id] = (n[id] || 0) + 1; });
  return n;
}

function teamOf_(v) { var t = unguard_(v).trim(); return HO.TEAMS.indexOf(t) >= 0 ? t : ""; }

function staffMap_(staff) {
  var m = Object.create(null);
  staff.forEach(function (s) { m[s.id] = s; });
  return m;
}

// 묶음(전체·사감·교사)의 받는 사람 — 지금 "사용"인 팀원, 작성자 뺌, 번호순
function groupOf_(staff, scope, meId) {
  return sidSort_(staff.filter(function (s) { return s.on && s.id !== meId && (scope === "전체" || s.team === scope); }).map(function (s) { return s.id; }));
}

function activeIn_(staff, id) { return staff.some(function (s) { return s.id === id && s.on; }); }

// 사감 ID 목록 — 배열·모양·겹침 없음·개수(0~max)를 확인한 뒤 번호순, 아니면 null
function idList_(a, max) {
  if (!Array.isArray(a) || a.length > max) return null;
  var seen = Object.create(null);
  for (var i = 0; i < a.length; i++) {
    if (typeof a[i] !== "string" || !SID_RE.test(a[i]) || seen[a[i]]) return null;
    seen[a[i]] = true;
  }
  return sidSort_(a);
}

function sidSort_(a) { return a.slice().sort(function (p, q) { return Number(p.slice(1)) - Number(q.slice(1)) || (p < q ? -1 : p > q ? 1 : 0); }); }

// 검증 값 — 서버만 씀. 시트에서 손댄 글·더함 줄은 맞지 않게 되어 작성자만 봄(설계 결정 9)
function check_(parts) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, parts.join("\u001f"), Utilities.Charset.UTF_8)).slice(0, 16); }

function postCheck_(id, sid, scope, toS, ur, nd) { return check_(["글", id, sid, "3", scope, toS, ur, nd]); }

// 작성자 지문 — 검증 칸 뒤쪽("글 검증.작성자 지문"). 범위·받는 사람만 바뀌면 앞쪽만 어긋나 작성자는 계속 봄(결정 9), F열이 바뀌면 뒤쪽도 어긋남
function ownCheck_(id, sid) { return check_(["작성자", id, sid]); }

function postCell_(id, sid, scope, toS, ur, nd) { return postCheck_(id, sid, scope, toS, ur, nd) + "." + ownCheck_(id, sid); }

function addCheck_(hid, sid, rq, idsS) { return check_(["더함", hid, sid, rq, idsS]); }

// 운영자가 고치는 탭(문장·분류 — 팀원 모두에게 내보냄)의 둘째 줄부터 ncol칸 — 한 번 읽기(고급 Sheets 서비스, 수식 칸은 수식 글 그대로 옴)로
// 글자 칸은 글자, 수식·글자 아닌 칸은 null, 빈 칸은 "". 표시값과 수식 여부를 따로 읽으면 그 사이 칸이 바뀌어 수식 결과가 나갈 수 있음(감사 지적)
function literalRows_(name, ncol) {
  var res = Sheets.Spreadsheets.Values.get(sheetId_(), "'" + name + "'!A2:" + String.fromCharCode(64 + ncol), { valueRenderOption: "FORMULA" });
  return (res && Array.isArray(res.values) ? res.values : []).map(function (r) {
    var out = [];
    for (var j = 0; j < ncol; j++) {
      var v = Array.isArray(r) ? r[j] : undefined;
      out.push(v === undefined || v === "" ? "" : typeof v === "string" && v.charAt(0) !== "=" ? unguard_(v) : null);
    }
    return out;
  });
}

// 자주 쓰는 문장 — 운영자만 시트에서 고침(앱에 고치는 길 없음). 글자 칸만(수식 칸은 건너뜀), 분류 10자·문장 100자·분류 8개·문장 40개까지,
// 탭을 못 읽으면 빈 목록(설계 표 40)
function phrases_() {
  try {
    var rs = literalRows_("문장", 2);
    var out = [], cats = Object.create(null), nc = 0, seen = Object.create(null);
    for (var i = 0; i < rs.length && out.length < HO.PH_COUNT; i++) {
      if (rs[i][0] === null || rs[i][1] === null) continue;
      var c = rs[i][0].trim(), t = rs[i][1].trim();
      if (!c || !t || c.length > HO.PH_CAT_MAX || t.length > HO.PH_MAX || seen[c + "\u0001" + t]) continue;
      if (!cats[c]) {
        if (nc >= HO.PH_CATS) continue;
        cats[c] = true;
        nc++;
      }
      seen[c + "\u0001" + t] = true;
      out.push({ cat: c, text: t });
    }
    return out;
  } catch (e) {
    console.error("문장 탭을 읽지 못했습니다");
    return [];
  }
}

// ── 공용 파일(장부는 드라이브 폴더 자체) ────────────────────

// 목록 — 분류를 주면 그 분류만, 최신 HO.PAGE개씩. 첫 쪽에는 시트 목록에 없는 옛 분류도 알려 줌(50개까지, 넘으면 oldMore)
// 드라이브 조회가 끝난 뒤 응답 직전에 사감을 다시 확인(조회하는 사이 "중지"된 사감에게 파일 이름을 주지 않음)
function files_(me, code, d) {
  if (d === undefined) d = {};
  if (!isObj_(d)) return bad_("요청 형식이 맞지 않습니다");
  var cat = d.cat === undefined ? "" : d.cat, page = d.page === undefined ? "" : d.page;
  if (typeof cat !== "string" || cat.length > HO.CAT_NAME_MAX) return bad_("분류 형식이 맞지 않습니다");
  if (typeof page !== "string" || (page !== "" && !PAGE_RE.test(page))) return bad_("쪽 표시가 맞지 않습니다");
  var fid = folder_();
  if (!fid) return noFolder_();
  var opt = { q: fileQ_(fid, true) + " and " + pubQ_() + (cat ? " and " + propQ_("cat", cat) : ""), orderBy: "createdTime desc", pageSize: HO.PAGE,
    fields: "nextPageToken,files(id,name,size,createdTime,appProperties)" };
  if (page) opt.pageToken = page;
  var res = Drive.Files.list(opt), names = staffNames_(), items = [];
  (res.files || []).forEach(function (f) {
    var ap = f.appProperties || {};
    if (!ap.hoId) return;
    items.push(fileItem_(f, ap.bn || names[ap.by] || String(ap.by || "")));
  });
  var cats = cats_(), r = { ok: true, cats: cats, items: items, next: res.nextPageToken ? String(res.nextPageToken) : "" };
  if (!page) {
    var oc = oldCats_(fid, cats);
    r.oldCats = oc.cats;
    if (oc.more) r.oldMore = true;
  }
  if (!sameStaff_(code, me)) return { ok: false, error: "auth" };
  return r;
}

// 올리기 — ① 짧은 잠금: 같은 번호 기록을 먼저(끝난 재시도는 분류·공간 검사 없이 같은 결과), 자리 잡기
// ② 잠금 밖: 앞선 실행이 만든 파일 찾기 → 없을 때만 새 시도 검사·만들기 ③ 끝내기 직전 사감 재확인 ④ 기록·자리 풀기
function filePut_(me, code, d, rest) {
  if (!isObj_(d)) return bad_("파일 형식이 맞지 않습니다");
  var id = d.id, cat = d.cat, size = d.size, sha = d.sha, nm = fileName_(d.name);
  if (typeof id !== "string" || !PUT_ID_RE.test(id)) return bad_("올리기 번호 형식이 맞지 않습니다");
  if (typeof cat !== "string" || !cat || cat.length > HO.CAT_NAME_MAX) return bad_("분류를 고르세요");
  if (!nm.ok) return bad_(nm.msg);
  if (typeof size !== "number" || Math.floor(size) !== size || size < 1 || size > HO.FILE_MAX) return bad_("파일은 10MB까지입니다");
  if (typeof sha !== "string" || !SHA_RE.test(sha)) return bad_("파일 지문 형식이 맞지 않습니다");
  if (typeof rest !== "string" || rest.length !== 4 * Math.ceil(size / 3) || !B64_RE.test(rest)) return bad_("파일 내용이 맞지 않습니다 — 다시 고르세요");
  var fid = folder_();
  if (!fid) return noFolder_();
  var nh = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, nm.name, Utilities.Charset.UTF_8)).slice(0, 16);
  var key = "fput:" + id, cache = CacheService.getScriptCache(), slot = null, rec = null, st = { made: 0 };
  var g = locked_(function () {
    rec = cache.get(key);
    if (rec && rec.indexOf("busy:") === 0) {
      var parts = rec.split(":");
      if (parts[2] !== me.id) return bad_("올리기 번호가 겹칩니다 — 새로 올리세요");
      if (nowMs_() - Number(parts[1]) < HO.SLOT_MS) return busy_("앞선 올리기가 아직 끝나지 않았습니다 — 잠시 뒤 다시 누르세요");
    }
    var s = takeSlot_(cache, me, size);
    if (!s.ok) return s;
    slot = s.slot;
    if (!rec || rec.indexOf("done:") !== 0) cache.put(key, "busy:" + nowMs_() + ":" + me.id, HO.PUT_TTL);
    return { ok: true };
  });
  if (!g.ok) return g;
  var r = null;
  try {
    r = putWork_(me, code, fid, id, cat, nm.name, nh, size, sha, rest, rec, slot, st);
  } finally {
    var fin = r;
    locked_(function () {
      if (fin && fin.ok) cache.put(key, "done:" + fin.file.id, HO.PUT_TTL);
      else if (!(rec && rec.indexOf("done:") === 0)) cache.remove(key);
      freeSlot_(cache, me, slot, st.made);
      return { ok: true };
    }, true);
  }
  return r;
}

function putWork_(me, code, fid, id, cat, name, nh, size, sha, rest, rec, slot, st) {
  // 내용 먼저 — 재시도도 실제 바이트의 크기·지문이 머리와 같아야 함(머리만 같은 다른 내용을 끝난 올리기로 보지 않음)
  var bytes;
  try { bytes = Utilities.base64Decode(rest); } catch (e) { bytes = null; }
  if (!bytes || bytes.length !== size || hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)) !== sha) return bad_("파일 내용이 맞지 않습니다 — 다시 고르세요");
  var hit = null;
  if (rec && rec.indexOf("done:") === 0 && FID_RE.test(rec.slice(5))) {
    var f = liveFile_(fid, rec.slice(5));
    if (f && f.appProperties.hoId === id) hit = { file: f, live: true };
  }
  if (!hit) hit = findPut_(fid, id);
  if (hit) {
    var ap = hit.file.appProperties;
    if (ap.by !== me.id || ap.cat !== cat || ap.sha !== sha || ap.nh !== nh) return bad_("같은 올리기 번호로 다른 파일을 보냈습니다 — 새로 올리세요");
    // 이미 끝난 올리기를 운영자가 휴지통·폴더 밖으로 옮겼으면 다시 만들지 않음(지운 것을 되살리지 않게)
    if (!hit.live) return bad_("이미 올린 파일을 운영자가 지웠거나 옮겼습니다 — 다시 올리려면 파일을 새로 고르세요");
    // 앞선 시도가 만들기만 하고 공개 전에 끊겼으면(결과 모름·공개 실패) 사감을 다시 확인하고 공개
    if (ap.pub !== "1") {
      if (!sameStaff_(code, me)) return { ok: false, error: "auth" };
      publish_(hit.file.id);
    }
    return { ok: true, file: fileItem_(hit.file, ap.bn || me.name) };
  }
  // 여기부터 새 시도만 — 분류·공간 검사
  if (cats_().indexOf(cat) < 0) return bad_("없는 분류입니다 — 목록을 새로 받으세요");
  var sp = space_(size, slot);
  if (!sp.ok) return sp;
  st.made = size;
  var made = Drive.Files.create({
    name: name, parents: [fid],
    appProperties: { hoId: id, cat: cat, by: me.id, sha: sha, nh: nh, bn: me.name },
    description: "올린 사람 " + me.name + "(" + me.id + ") · " + stamp_(nowMs_()).slice(0, 16).replace("T", " ") + " · 분류 " + cat
  }, Utilities.newBlob(bytes, "application/octet-stream", name), { fields: "id,name,size,createdTime,appProperties" }); // fields를 안 주면 v3는 id·name·mimeType만 돌려줌
  // 끝내기 직전 — 그 사이 "중지"된 사감의 올리기는 방금 만든 파일을 휴지통으로 옮기고 거절(공개 전이라 휴지통이 실패해도 아무도 못 봄)
  if (!sameStaff_(code, me)) {
    try { Drive.Files.update({ trashed: true }, made.id); } catch (e) { console.error("중지된 사감 파일 휴지통 실패"); }
    return { ok: false, error: "auth" };
  }
  publish_(made.id);
  return { ok: true, file: fileItem_(made, me.name) };
}

// 받기 — 사용 한도·자리 → 파일 확인 → 드라이브 내용 읽기 → 싣기 직전 사감·파일 재확인
function fileGet_(me, code, d) {
  if (!isObj_(d) || typeof d.id !== "string" || !FID_RE.test(d.id)) return bad_("파일 번호 형식이 맞지 않습니다");
  var fid = folder_();
  if (!fid) return noFolder_();
  var cache = CacheService.getScriptCache(), hk = hourKey_(me), slot = null, freed = false;
  var g = locked_(function () {
    if (gotHour_(cache, hk) >= HO.HOUR_BYTES) return busy_("한 시간에 받을 수 있는 양(300MB)을 다 썼습니다 — 다음 정시 뒤에 받으세요");
    var s = takeSlot_(cache, me, 0);
    if (!s.ok) return s;
    slot = s.slot;
    return { ok: true };
  });
  if (!g.ok) return g;
  var r = null;
  try {
    var w = getWork_(me, fid, d.id, cache, hk);
    if (!w.ok) r = w;
    else {
      var n = w.bytes.length;
      // 마지막 잠금 하나에서(사진 받기와 같음) — 자리 풀기, 읽기 동안 "중지"됐거나 휴지통에 들어갔으면 싣지 않음, 시작할 때 정한 시간 칸에 실제 바이트를 더해
      // 넘거나 기록하지 못하면 싣지 않음(다시 누를 수 있는 busy — 결정 15), 응답 만들기
      r = locked_(function () {
        freeSlot_(cache, me, slot);
        freed = true;
        if (!sameStaff_(code, me)) return { ok: false, error: "auth" };
        if (!pubFile_(fid, d.id)) return bad_("파일이 없습니다 — 목록을 새로 받으세요");
        if (!billGet_(cache, hk, n)) return busy_("한 시간에 받을 수 있는 양(300MB)을 넘습니다 — 다음 정시 뒤에 받으세요");
        return { ok: true, name: w.name, size: n, b64: Utilities.base64Encode(w.bytes) };
      });
    }
  } finally {
    if (!freed) locked_(function () { freeSlot_(cache, me, slot); return { ok: true }; }, true);
  }
  return r;
}

// 받기 작업 — 파일 확인·시간당 양 확인·드라이브 내용 읽기(바이트를 돌려줌 — 재확인·응답은 fileGet_이 마지막에)
function getWork_(me, fid, id, cache, hk) {
  var f = pubFile_(fid, id);
  if (!f) return bad_("파일이 없습니다 — 목록을 새로 받으세요");
  var size = Number(f.size);
  if (gotHour_(cache, hk) + size > HO.HOUR_BYTES) return busy_("한 시간에 받을 수 있는 양(300MB)을 넘습니다 — 다음 정시 뒤에 받으세요");
  var nm = fileName_(f.name);
  if (!nm.ok) return bad_("받을 수 없는 파일 이름입니다 — 운영자에게 알려 주세요");
  // 드라이브 내용 읽기는 driveMedia_ 하나로(서버가 밖으로 부르는 유일한 주소 — 조치 사진과 같이 씀)
  var bytes = driveMedia_(id);
  if (!bytes) return bad_("파일이 없습니다 — 목록을 새로 받으세요");
  if (bytes.length !== size) throw new Error("드라이브 읽기 크기가 다릅니다");
  return { ok: true, name: nm.name, bytes: bytes };
}

// 파일 이름 규칙(순서 고정 — handover.js fileName과 같은 모양): 제어 문자·/ \ 빼기 → 앞뒤 공백 → 마지막 점 뒤가 확장자 →
// 허용 확인(대소문자 무시) → 본이름을 (100 − 확장자 − 1)자로(확장자 보존) → 본이름이 비면 거절
function fileName_(raw) {
  if (typeof raw !== "string" || raw.length > 1000) return { ok: false, msg: "파일 이름이 맞지 않습니다" };
  var s = raw.replace(/[\u0000-\u001f\u007f\/\\]/g, "").trim(), dot = s.lastIndexOf(".");
  var ext = dot > 0 ? s.slice(dot + 1) : "";
  if (!ext || HO.EXTS.indexOf(ext.toLowerCase()) < 0) return { ok: false, msg: "허용하는 형식이 아닙니다(한글·PDF·워드·엑셀·파워포인트·글·사진만)" };
  var base = Array.from(s.slice(0, dot)).slice(0, HO.FILE_NAME_MAX - Array.from(ext).length - 1).join("").trim();
  if (!base) return { ok: false, msg: "파일 이름이 비었습니다" };
  return { ok: true, name: base + "." + ext };
}

// 목록·올린 결과 한 줄 — 이름은 E 규칙으로 정리(운영자가 드라이브에서 바꾼 이름도), 허용 형식이 아니면 보이기만 하고 받기는 거절
function fileItem_(f, byName) {
  var ap = f.appProperties || {}, at = Date.parse(f.createdTime), nm = fileName_(f.name);
  var name = nm.ok ? nm.name : Array.from(String(f.name).replace(/[\u0000-\u001f\u007f]/g, "")).slice(0, HO.FILE_NAME_MAX).join("");
  return { id: String(f.id), name: name, cat: String(ap.cat || ""), size: Number(f.size) || 0, sid: String(ap.by || ""), by: String(byName || ""), at: isNaN(at) ? "" : stamp_(at) };
}

// 공용 폴더 ID — setupSheets가 이 스크립트 ID와 함께 적은 것만(복사본은 원본 폴더를 쓰지 않음), 휴지통이면 없음
function folder_() { return folderProp_("fileFolder"); }

// 조치 사진 폴더 — setupSheets가 이 스크립트 ID와 함께 적은 것만, 휴지통이면 없음(공용 폴더와 같은 방식)
function photoFolder_() { return folderProp_("photoFolder"); }

function folderProp_(key) {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty(key);
  if (!id || !FID_RE.test(id) || p.getProperty(key + "Script") !== ScriptApp.getScriptId()) return null;
  var m;
  try { m = Drive.Files.get(id, { fields: "id,mimeType,trashed" }); } catch (e) { if (notFound_(e)) return null; throw e; }
  return m && !m.trashed && m.mimeType === HO.FOLDER_MIME ? id : null;
}

// 사진 폴더 안 조치 사진 하나 — 폴더 자체·폴더 형식·종류(k=act)가 아님·공용 파일 표시(pub·hoId)·휴지통·크기 밖이면 없음
function livePhoto_(pf, id) {
  if (!pf || id === pf || typeof id !== "string" || !FID_RE.test(id)) return null;
  var f;
  try { f = Drive.Files.get(id, { fields: "id,size,mimeType,parents,trashed,appProperties" }); } catch (e) { if (notFound_(e)) return null; throw e; }
  var size = Number(f && f.size), ap = f && f.appProperties;
  if (!f || f.trashed || f.mimeType === HO.FOLDER_MIME || (f.parents || []).indexOf(pf) < 0 || !ap || ap.k !== "act" || ap.pub || ap.hoId) return null;
  return size > 0 && size <= HO.PHOTO_MAX ? f : null;
}

// 드라이브 파일 내용 — 서버가 밖으로 부르는 유일한 주소(ID는 모양 검사 뒤 한 경로 칸에, 리디렉션은 따라가지 않음). 없으면 null
function driveMedia_(id) {
  var res = UrlFetchApp.fetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id) + "?alt=media", {
    method: "get", headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, followRedirects: false, muteHttpExceptions: true
  });
  var rc = res.getResponseCode();
  if (rc === 404) return null;
  if (rc !== 200) throw new Error("드라이브 읽기 응답 " + rc);
  return res.getContent();
}

function noFolder_() { return bad_("공용 파일 폴더가 준비되지 않았습니다 — 운영자에게 알려 주세요"); }

// 폴더 안 이 앱 파일 하나 — 폴더 자체·폴더 형식·요청 번호 없음·휴지통·크기 밖이면 없음
function liveFile_(fid, id) {
  if (id === fid) return null;
  var f;
  try { f = Drive.Files.get(id, { fields: "id,name,size,mimeType,parents,trashed,createdTime,appProperties" }); } catch (e) { if (notFound_(e)) return null; throw e; }
  var size = Number(f && f.size);
  if (!f || f.trashed || f.mimeType === HO.FOLDER_MIME || (f.parents || []).indexOf(fid) < 0 || !f.appProperties || !f.appProperties.hoId) return null;
  return size > 0 && size <= HO.FILE_MAX ? f : null;
}

// 같은 올리기 번호로 만든 파일 — 폴더 밖·휴지통까지 찾음(drive.file이라 이 앱이 만든 파일만 보임). 폴더 안 살아 있는 것이 먼저
function findPut_(fid, id) {
  var fs = Drive.Files.list({ q: appQ_() + " and " + propQ_("hoId", id), pageSize: 10, fields: "files(id,name,size,createdTime,appProperties,trashed,parents)" }).files || [];
  var hit = null;
  for (var i = 0; i < fs.length; i++) {
    var f = fs[i];
    if (!f.appProperties || f.appProperties.hoId !== id) continue;
    if (!f.trashed && (f.parents || []).indexOf(fid) >= 0) return { file: f, live: true };
    if (!hit) hit = { file: f, live: false };
  }
  return hit;
}

// 2GB(이 앱이 만든 파일 크기 합 — 휴지통·옛 공용 폴더 것까지) + 계정 남은 공간 1GB
function space_(size, slot) {
  // 예약·방금 만든 바이트를 드라이브 목록보다 먼저 읽음 — 다른 올리기가 그 사이 만들고 자리를 풀어도 목록이나 최근 기록 어느 한쪽에는 들어감(결정 17, 감사 지적)
  var cache = CacheService.getScriptCache(), more = size + reserved_(cache, slot) + recent_(cache);
  var total = 0, tok = "", pages = 0;
  do {
    var opt = { q: appQ_(), pageSize: 1000, fields: "nextPageToken,files(size)" };
    if (tok) opt.pageToken = tok;
    var res = Drive.Files.list(opt);
    (res.files || []).forEach(function (f) { total += Number(f.size) || 0; });
    tok = res.nextPageToken || "";
  } while (tok && ++pages < 50);
  // 진행 중인 다른 올리기의 예약(파일 작업 자리에 적은 새 바이트)을 더함 — 공용 파일·조치 사진이 동시에 들어와도 한도를 넘지 않게(결정 15)
  var full = bad_("공간이 찼습니다 — 운영자에게 알려 주세요");
  if (tok || total + more > HO.TOTAL_MAX) return full;
  var q = (Drive.About.get({ fields: "storageQuota" }) || {}).storageQuota || {};
  if (q.limit !== undefined && q.limit !== null && !(Number(q.limit) - Number(q.usage) - more >= HO.FREE_MIN)) return full;
  return { ok: true };
}

// 살아 있는 다른 자리의 예약 바이트 합(내 자리는 뺌)
function reserved_(cache, slot) {
  var sum = 0, now = nowMs_();
  for (var i = 0; i < HO.SLOTS; i++) {
    if (slot && slot.i === i) continue;
    var v = cache.get("fslot:" + i);
    if (slotUntil_(v) > now) sum += Number(String(v).split(":")[2]) || 0;
  }
  return sum;
}

// 옛 분류 — HO.OLD_CATS개까지, 더 있거나 끝까지 못 읽었으면 more(앱이 "전체에서 찾으세요"를 보임)
function oldCats_(fid, cats) {
  var have = Object.create(null), out = [], tok = "", pages = 0, more = false;
  cats.forEach(function (c) { have[c] = true; });
  do {
    var opt = { q: fileQ_(fid, true) + " and " + pubQ_(), pageSize: 1000, fields: "nextPageToken,files(appProperties)" };
    if (tok) opt.pageToken = tok;
    var res = Drive.Files.list(opt);
    (res.files || []).forEach(function (f) {
      var ap = f.appProperties || {}, c = ap.hoId ? String(ap.cat || "") : "";
      if (!c || have[c]) return;
      have[c] = true;
      if (out.length < HO.OLD_CATS) out.push(c); else more = true;
    });
    tok = res.nextPageToken || "";
  } while (tok && ++pages < 50);
  return { cats: out, more: more || !!tok };
}

// 공용 파일 분류 — 문장 탭과 같이 글자 칸만(수식 칸은 건너뜀)
function cats_() {
  var rs = literalRows_("분류", 1), out = [], seen = Object.create(null);
  for (var i = 0; i < rs.length && out.length < HO.CAT_COUNT; i++) {
    if (rs[i][0] === null) continue;
    var c = rs[i][0].trim();
    if (!c || c.length > HO.CAT_NAME_MAX || seen[c]) continue;
    seen[c] = true;
    out.push(c);
  }
  return out;
}

function staffNames_() {
  var m = Object.create(null);
  rows_(sheet_("사감"), 2).forEach(function (r) { var id = String(r[0]).trim(); if (SID_RE.test(id)) m[id] = unguard_(r[1]).trim(); });
  return m;
}

// 파일 작업 자리 — 사감마다 하나, 전체 HO.SLOTS개. 값은 "풀려야 할 시각:작업 표식"(6분 지나면 빈자리 — 실행이 죽어도 영영 막히지 않음).
// 풀 때는 표식이 내 것일 때만 — 6분이 지나 다른 작업이 잡은 자리를 늦게 끝난 작업이 풀지 않게
function slotUntil_(v) { return Number(String(v || "").split(":")[0]) || 0; }

function takeSlot_(cache, me, bytes) {
  var now = nowMs_();
  if (slotUntil_(cache.get("fsid:" + me.id)) > now) return busy_("다른 파일을 올리거나 받는 중입니다 — 끝난 뒤 다시 누르세요");
  for (var i = 0; i < HO.SLOTS; i++) {
    if (slotUntil_(cache.get("fslot:" + i)) > now) continue;
    var v = String(now + HO.SLOT_MS) + ":" + Utilities.getUuid() + ":" + (Number(bytes) || 0);
    cache.put("fslot:" + i, v, HO.SLOT_MS / 1000);
    cache.put("fsid:" + me.id, v, HO.SLOT_MS / 1000);
    return { ok: true, slot: { i: i, v: v } };
  }
  return busy_("지금 파일을 주고받는 사람이 많습니다 — 잠시 뒤 다시 누르세요");
}

// made — 이 작업이 드라이브에 만들기를 시도한 바이트. 10분 더 셈(드라이브 목록이 새 파일을 늦게 보여 주는 동안 두 합계에서 빠지지 않게 — 결정 17)
function freeSlot_(cache, me, slot, made) {
  if (!slot) return;
  if (cache.get("fslot:" + slot.i) === slot.v) cache.remove("fslot:" + slot.i);
  if (cache.get("fsid:" + me.id) === slot.v) cache.remove("fsid:" + me.id);
  var b = Number(made) || 0;
  if (b > 0) {
    var now = nowMs_(), list = recentList_(cache, now);
    list.push([now + HO.RECENT_MS, b]);
    cache.put("frecent", JSON.stringify(list.slice(-HO.RECENT_MAX)), HO.RECENT_MS / 1000 + 60);
  }
}

// 최근에 끝난 올리기의 바이트(만료 전 것만)
function recentList_(cache, now) {
  var v = cache.get("frecent"), a;
  try { a = v ? JSON.parse(v) : []; } catch (e) { a = []; }
  return Array.isArray(a) ? a.filter(function (e) { return Array.isArray(e) && Number(e[0]) > now && Number(e[1]) > 0; }) : [];
}
function recent_(cache) { return recentList_(cache, nowMs_()).reduce(function (t, e) { return t + Number(e[1]); }, 0); }

// 받은 양 기록(잠금 안) — 시작할 때 정한 시간 칸에 실제 바이트를 더함, 넘으면 기록하지 않고 false(응답에 싣지 않음 — 결정 15)
function billGet_(cache, hk, n) {
  var cur = gotHour_(cache, hk);
  if (cur + n > HO.HOUR_BYTES) return false;
  cache.put(hk, String(cur + n), 7200);
  cache.put(hk + ":m", String(cur + n), 7200);
  return true;
}

// 이 시간 칸에 받은 양 — 본 키와 거울 키 중 큰 값(캐시가 키 하나를 일찍 비워도 0으로 돌아가지 않게 — 둘 다 비면 남는 한계, 결정 17)
function gotHour_(cache, hk) { return Math.max(Number(cache.get(hk)) || 0, Number(cache.get(hk + ":m")) || 0); }

// 받은 양은 정시 기준 한 시간 단위
function hourKey_(me) { return "fbytes:" + me.id + ":" + Math.floor(nowMs_() / 3600000); }

function sameStaff_(code, me) { var x = findStaff_(code); return !!x && x.id === me.id; }

// 이 앱이 만든 파일 전부(폴더 빼고, 어느 폴더든·휴지통 포함 — drive.file이라 다른 드라이브 파일은 보이지 않음)
function appQ_() { return "mimeType != '" + HO.FOLDER_MIME + "'"; }

function fileQ_(fid, liveOnly) { return "'" + qEsc_(fid) + "' in parents and mimeType != '" + HO.FOLDER_MIME + "'" + (liveOnly ? " and trashed = false" : ""); }

// 공개 표시(결정 12) — 올린 파일은 사감을 다시 확인한 뒤에만 pub=1, 목록·받기·옛 분류는 pub=1만
function pubQ_() { return propQ_("pub", "1"); }
function publish_(id) { Drive.Files.update({ appProperties: { pub: "1" } }, id); }
function pubFile_(fid, id) { var f = liveFile_(fid, id); return f && f.appProperties.pub === "1" ? f : null; }
function propQ_(k, v) { return "appProperties has { key='" + k + "' and value='" + qEsc_(v) + "' }"; }

function qEsc_(s) { return String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'"); }

function notFound_(e) { return /not ?found|404/i.test(String(e && e.message ? e.message : e)); }

function hex_(bytes) { return bytes.map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, "0"); }).join(""); }

function busy_(msg) { return { ok: false, error: "busy", message: msg }; }

// ── 운영자가 편집기에서 실행하는 함수 ───────────────────────

// 쓰기 잠금 안에서 — 옛 판 서버가 처리 중인 글 쓰기가 옛 판 표시(markOld_)와 섞이지 않게(그 요청이 끝난 뒤 읽음 — 감사 지적)
function setupSheets() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error("다른 작업 중입니다 — 잠시 뒤 다시 실행하세요");
  try {
    setup_();
  } finally {
    lock.releaseLock();
  }
}

function setup_() {
  var ss = SpreadsheetApp.getActive();
  // 모든 탭의 머리줄을 먼저 검사 — 하나라도 다르면 아무것도 고치지 않고 멈춤(설계 표 39). 옛 판(앞부분이 같고 뒤가 빔)은 새 칸 이름을 붙임
  var plan = Object.keys(HO.SHEETS).map(function (name) {
    var head = HO.SHEETS[name], sh = ss.getSheetByName(name), how = sh ? headState_(sh, name, head) : "new";
    if (!how) throw new Error("'" + name + "' 시트 첫 줄이 정해진 머리줄과 다릅니다 — 새 시트에서 다시 하세요");
    if (how === "dirty") throw new Error("'" + name + "' 시트의 새로 쓸 칸(옛 머리줄 오른쪽)에 이미 값이 있습니다 — 그 칸을 확인해 옮기거나 지운 뒤 다시 하세요");
    return { name: name, head: head, sh: sh, how: how };
  });
  ss.setSpreadsheetTimeZone("Asia/Seoul");
  plan.forEach(function (p) {
    var sh = p.sh || ss.insertSheet(p.name), head = p.head;
    if (sh.getMaxColumns() < head.length) sh.insertColumnsAfter(sh.getMaxColumns(), head.length - sh.getMaxColumns());
    ensureRows_(sh, 2);
    sh.getRange(1, 1, sh.getMaxRows(), head.length).setNumberFormat("@");
    // 옛 판 인계 글에 판 "2"를 먼저 적고 머리줄은 그 뒤에 — 중간에 멈추면 다음 실행이 다시 옛 판으로 보고 이어 함(설계 표 1)
    if (p.how === "old" && p.name === "인계") markOld_(sh);
    if (p.how !== "same") sh.getRange(1, 1, 1, head.length).setValues([head]);
    sh.setFrozenRows(1);
    // 분류·문장은 탭을 새로 만들 때만 처음 값(운영자가 지운 것을 다시 채우지 않음)
    if (p.how === "new" && p.name === "분류") append_(sh, HO.CATS_FIRST.map(function (c) { return [c]; }));
    if (p.how === "new" && p.name === "문장") append_(sh, HO.PH_FIRST);
  });
  statusRule_(ss);
  // 공용 폴더 — 이 스크립트가 만든 폴더가 살아 있으면 그대로, 아니면(처음·복사본·휴지통) 새로
  var fid = folder_() || String(Drive.Files.create({ name: HO.FOLDER_NAME, mimeType: HO.FOLDER_MIME }).id);
  // 조치 사진 폴더(판 4) — 공용 폴더와 따로, 같은 방식(이 스크립트가 만든 폴더가 살아 있으면 그대로). 드라이브 공유는 운영자만
  var pid = photoFolder_() || String(Drive.Files.create({ name: HO.PHOTO_FOLDER_NAME, mimeType: HO.FOLDER_MIME }).id);
  // 쓴 것을 시트에 반영한 뒤 다시 읽어 확인 — 모든 탭 머리줄이 정한 값이고 두 폴더가 살아 있는 폴더일 때만 준비 표시(감사 지적)
  SpreadsheetApp.flush();
  Object.keys(HO.SHEETS).forEach(function (name) {
    var head = HO.SHEETS[name], sh = ss.getSheetByName(name);
    var got = sh ? sh.getRange(1, 1, 1, head.length).getDisplayValues()[0] : [];
    if (got.join("\u001f") !== head.join("\u001f")) throw new Error("'" + name + "' 시트 머리줄을 확인하지 못했습니다 — 다시 실행하세요");
  });
  [fid, pid].forEach(function (id) {
    var m = Drive.Files.get(id, { fields: "id,mimeType,trashed" });
    if (!m || m.trashed || m.mimeType !== HO.FOLDER_MIME) throw new Error("폴더를 확인하지 못했습니다 — 다시 실행하세요");
  });
  // 웹 앱·트리거가 열 시트·폴더는 모든 준비가 끝난 뒤에만 적는다(중간에 멈추면 기존 연결 그대로, 다른 속성은 지우지 않음)
  // board "4" — 판 4 시트(확인 탭 8칸)·사진 폴더 준비를 마쳤다는 표시. 이것이 없으면 웹 앱은 모든 요청을 점검 중으로 멈춤(새 코드를 배포한 뒤 이 함수 전까지)
  PropertiesService.getScriptProperties().setProperties({ sheetId: ss.getId(), sheetScript: ScriptApp.getScriptId(), fileFolder: fid, fileFolderScript: ScriptApp.getScriptId(), photoFolder: pid, photoFolderScript: ScriptApp.getScriptId(), board: HO.BOARD });
  Logger.log("시트·공용 파일 폴더 준비를 마쳤습니다");
}

// 머리줄 상태 — "same"(그대로)·"blank"(비었음)·"old"(옛 판: 앞부분이 같고 뒤가 빔)·"dirty"(옛 판인데 새로 쓸 칸에 값), 그 밖은 ""(멈춤)
function headState_(sh, name, head) {
  var cur = sh.getRange(1, 1, 1, Math.min(head.length, sh.getMaxColumns())).getDisplayValues()[0].map(function (v) { return String(v).trim(); });
  while (cur.length < head.length) cur.push("");
  if (cur.join("") === "") return "blank";
  if (cur.join("\u0001") === head.join("\u0001")) return "same";
  var k = HO.OLD_HEAD[name];
  if (!(k && cur.slice(0, k).join("\u0001") === head.slice(0, k).join("\u0001") && cur.slice(k).join("") === "")) return "";
  // 옛 판의 새로 쓸 칸(k+1열부터)이 비었는지 — 운영 메모 등 값이 있으면 멈춤. 인계 탭 판 칸(K열)의 "2"만은 앞선 실행이 판 표시를 적고
  // 머리줄 전에 멈춘 중간 상태라 허용(감사 지적)
  var last = sh.getLastRow(), w = Math.min(head.length, sh.getMaxColumns());
  if (last < 2 || w <= k) return "old";
  var rs = sh.getRange(2, 1, last - 1, w).getDisplayValues();
  for (var i = 0; i < rs.length; i++) {
    var r = rs[i].map(function (v) { return String(v).trim(); });
    for (var j = k; j < r.length; j++) if (r[j] && !(name === "인계" && midOld_(r, j))) return "dirty";
  }
  return "old";
}

// 앞선 setupSheets가 옛 글 표시(markOld_)를 적고 머리줄 전에 멈춘 중간 상태의 칸 — 판 칸 "2", 검증 칸은 그 줄의 작성자 지문(판이 "2"일 때만)
function midOld_(r, j) {
  return r[10] === "2" && (j === 10 || (j === 15 && r[15] === ownCheck_(r[0], r[5])));
}

// 옛 판 인계 글(번호가 있는 줄)에 판 "2"와 작성자 지문 — 옛 글은 작성자만 봄(결정 13). 지문은 전환 때 이 줄의 번호·F열로 적는 기록이라, 뒤에
// 시트에서 F열을 바꾸거나 다른 줄의 판·검증 칸을 붙이면 아무도 못 봄(감사 지적). 이 표시가 없는 줄은 옛 글로 보지 않음(작성자도 못 봄)
function markOld_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return;
  var cur = sh.getRange(2, 1, last - 1, 16).getDisplayValues(), rg = sh.getRange(2, 11, last - 1, 6);
  rg.setNumberFormat("@");
  rg.setValues(cur.map(function (r) {
    var id = String(r[0]).trim();
    return id ? ["2", "", "", "", "", ownCheck_(id, String(r[5]).trim())] : r.slice(10, 16).map(guard_);
  }));
}

function issueCodes() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error("다른 작업 중입니다 — 잠시 뒤 다시 실행하세요");
  try {
    var sh = sheet_("사감"), last = sh.getLastRow();
    if (last < 2) { Logger.log("사감 표가 비어 있습니다 — 2번째 줄부터 이름을 적으세요"); return; }
    var rg = sh.getRange(2, 1, last - 1, 5), vals = rg.getDisplayValues();
    var names = Object.create(null), ids = Object.create(null), codes = Object.create(null), rows = [];
    for (var i = 0; i < vals.length; i++) {
      var r = vals[i].map(function (v) { return unguard_(v).trim(); });
      rows.push(r);
      if (r.join("") === "") continue;
      var line = (i + 2) + "번째 줄: ";
      if (!r[1]) throw new Error(line + "이름이 비었습니다");
      if (r[1].length > HO.NAME_MAX) throw new Error(line + "이름은 40자까지입니다");
      if (names[r[1]]) throw new Error(line + "이름이 다른 줄과 겹칩니다 — 구분되게 적으세요");
      names[r[1]] = true;
      if (r[0]) {
        if (!SID_RE.test(r[0]) || ids[r[0]]) throw new Error(line + "사감 ID가 이상하거나 겹칩니다");
        ids[r[0]] = true;
      }
      if (r[2]) {
        var c = normCode_(r[2]);
        if (!CODE_RE.test(c) || codes[c]) throw new Error(line + "코드가 이상하거나 겹칩니다 — 그 줄 코드 칸을 비우고 다시 실행하세요");
        codes[c] = true;
      }
      if (r[3] && r[3] !== "사용" && r[3] !== "중지") throw new Error(line + "상태는 '사용' 또는 '중지'만 됩니다");
    }
    var next = maxStaffNo_(ids), now = stamp_(nowMs_()), made = 0;
    for (var k = 0; k < rows.length; k++) {
      var w = rows[k];
      if (w.join("") === "") continue;
      if (!w[0]) { next++; w[0] = "S" + (next < 10 ? "0" + next : String(next)); }
      if (!w[2]) {
        var nc = newCode_(codes);
        codes[nc] = true;
        w[2] = fmtCode_(nc);
        made++;
      }
      if (!w[3]) w[3] = "사용";
      if (!w[4]) w[4] = now;
    }
    rg.setNumberFormat("@");
    rg.setValues(rows.map(function (row) { return row.map(guard_); }));
    statusRule_();
    PropertiesService.getScriptProperties().setProperty("maxStaffNo", String(next));
    SpreadsheetApp.flush();
    Logger.log("새 코드 " + made + "개를 만들었습니다 — 코드는 시트에서 보고 각 사감에게 직접 전하세요");
  } finally {
    lock.releaseLock();
  }
}

function cleanupOld() { cleanup_(false); }

function cleanupOldConfirm() { cleanup_(true); }

function installCleanupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "cleanupOld") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("cleanupOld").timeBased().everyDays(1).atHour(3).create();
  Logger.log("매일 새벽 3시 정리를 설치했습니다");
}

// 점검 모드 — 되돌리기는 옛 버전이 아니라 이것으로(옛 서버는 판 3 비공개 글을 모두에게 보임 — 설계 결정 10).
// 판 3 시트 준비(setupSheets의 board "3") 전에도 점검 중 — 새 코드를 배포하면 옛 판 서버는 새 요청을 받지 않고, 처리 중이던 요청이 끝난 뒤
// setupSheets가 옛 글을 표시함(옛 글 표시 뒤에 옛 판 글이 들어오지 않게 — 감사 지적, README 전환 순서)
function maintOn_() {
  var p = PropertiesService.getScriptProperties();
  return p.getProperty("maintenance") === "1" || p.getProperty("board") !== HO.BOARD;
}

function maint_() { return { ok: false, error: "maint", message: "점검 중입니다 — 잠시 뒤 다시 됩니다" }; }

function maintenanceOn() {
  PropertiesService.getScriptProperties().setProperty("maintenance", "1");
  Logger.log("점검 모드를 켰습니다 — 모든 앱 요청이 '점검 중'으로 멈춥니다. 시트는 그대로입니다");
}

function maintenanceOff() {
  PropertiesService.getScriptProperties().deleteProperty("maintenance");
  Logger.log("점검 모드를 껐습니다");
}

// ── 보관 정리(1년) ──────────────────────────────────────────

function cleanup_(force) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error("다른 작업 중입니다 — 다음 정리 때 다시 합니다");
  try {
    sheetId_();
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty("board") !== HO.BOARD) throw new Error("판 4 시트 준비 전입니다 — 편집기에서 setupSheets를 실행하세요");
    // 점검 중에는 시트·사진을 지우지 않음(끝남 오판을 고치는 동안 지우지 않게 — 감사 지적)
    if (props.getProperty("maintenance") === "1") { Logger.log("점검 모드라 정리를 건너뜁니다 — maintenanceOff 뒤 다음 정리 때 합니다"); return; }
    // 지난 정리가 인계 줄을 지운 뒤 확인 줄을 다 못 지웠으면 이어서 — 인계 탭에 없는 그 글들의 확인 줄만(감사 지적)
    resumeClean_(props);
    var cut = nowMs_() - HO.KEEP_DAYS * DAY_MS;
    var hs = sheet_("인계"), hr = rows_(hs, 16), as = sheet_("확인"), ar = rows_(as, 8);
    var ix = index_(ar), dup = dupIds_(hr), gone = Object.create(null), keep = Object.create(null), delH = [], delA = [];
    for (var i = 0; i < hr.length; i++) {
      var h = hoOf_(hr[i]), at = stampMs_(h.at);
      // 1년 지나 지우는 것은 검증된 글만 — 판 2 옛 글, 또는 판 3 검증 글 중 취소·조치 필요 아님·끝남(목록과 같은 recs_). 판정할 수 없는 글
      // (같은 번호 여러 줄·깨진 글(판 칸이 바뀌었거나 칸이 손상돼 검증이 깨짐 — shape_의 bad)·상태 칸이 정상/취소가 아님)은 미조치로 보고 남김(설계 표 17, 감사·제미나이 지적)
      var s = dup[h.id] || !hoValid_(h) ? null : shape_(h, ix[h.id] || empty_());
      var done = !!s && (h.st === "정상" || h.st === "취소") &&
        (s.v === 2 || (!s.bad && (h.st === "취소" || h.need !== "예" || recs_(h, s, ix[h.id] || empty_()).closed)));
      // 한 번에 HO.CLEAN_MAX개 글까지(나머지는 다음 밤 — 이어 지울 목록이 속성 한 칸에 들어가게)
      if (!isNaN(at) && at < cut && done && delH.length < HO.CLEAN_MAX) { delH.push(i + 2); gone[h.id] = true; } else keep[h.id] = true;
    }
    // 확인·더함 기록은 지우기로 정한 인계의 것만(부모가 남거나 없는 기록은 둠)
    for (var j = 0; j < ar.length; j++) {
      var hid = String(ar[j][0]).trim();
      if (gone[hid] && !keep[hid]) delA.push(j + 2);
    }
    capCheck_("인계", delH.length, hr.length, force);
    capCheck_("확인", delA.length, ar.length, force);
    // 지울 글 번호를 먼저 적어 두고 인계 → 확인 순서로 — 중간에 멈추면 다음 정리가 확인 줄을 이어 지움(인계 줄이 남은 글은 다시 판정)
    var ids = Object.keys(gone).filter(function (k) { return !keep[k]; });
    if (ids.length) props.setProperty("cleanPend", JSON.stringify(ids));
    deleteRuns_(hs, delH);
    deleteRuns_(as, delA);
    SpreadsheetApp.flush();
    props.deleteProperty("cleanPend");
    Logger.log("정리: 인계 " + delH.length + "줄, 확인 " + delA.length + "줄을 지웠습니다");
    photoSweep_(force);
  } finally {
    lock.releaseLock();
  }
}

// 이어 지우기 — 적어 둔 글 번호 중 인계 탭에 없는 글의 확인 줄만 지우고 목록을 비움
function resumeClean_(props) {
  var v = props.getProperty("cleanPend");
  if (!v) return;
  var ids;
  try { ids = JSON.parse(v); } catch (e) { ids = null; }
  if (!Array.isArray(ids)) { props.deleteProperty("cleanPend"); return; }
  var have = Object.create(null), want = Object.create(null), del = [];
  rows_(sheet_("인계"), 1).forEach(function (r) { var id = String(r[0]).trim(); if (id) have[id] = true; });
  ids.forEach(function (id) { if (typeof id === "string" && HID_RE.test(id) && !have[id]) want[id] = true; });
  var as = sheet_("확인");
  rows_(as, 1).forEach(function (r, j) { if (want[String(r[0]).trim()]) del.push(j + 2); });
  deleteRuns_(as, del);
  SpreadsheetApp.flush();
  props.deleteProperty("cleanPend");
  if (del.length) Logger.log("정리 이어 하기: 확인 " + del.length + "줄을 지웠습니다");
}

// 글 줄의 필수 칸이 앱이 받는 모양인지(앱 cleanItem과 같은 기준) — 아니면 정리가 판정하지 않고 남김(규칙 x, 감사 지적)
function hoValid_(h) {
  return HID_RE.test(h.id) && !isNaN(stampMs_(h.at)) && realDate_(h.date) && TIME_RE.test(h.time) && SID_RE.test(h.sid) &&
    h.place.length <= HO.PLACE_MAX && h.name.length <= HO.NAME_MAX && h.body.length <= HO.BODY_MAX;
}

function capCheck_(name, del, total, force) {
  if (!force && del > total * 0.1) {
    throw new Error("'" + name + "' 시트에서 지울 줄이 너무 많습니다(" + del + "/" + total + "줄) — 시트를 확인한 뒤 cleanupOldConfirm을 실행하세요");
  }
}

// 사진 정리 — 시트를 지운 뒤, 사진 폴더(종류 act)를 끝까지 읽고 인계 탭을 다시 읽어 어느 줄에도 글 번호가 없는 사진만 휴지통으로(결정 14, 규칙 aa).
// 끝까지 못 읽으면 다음 밤으로(기록 없이 다시 시작). 휴지통으로 옮기기 직전에 폴더·종류를 다시 확인. 사진도 따로 10%까지(넘으면 멈춤 — 강제 실행은 그대로)
function photoSweep_(force) {
  var pf = photoFolder_();
  if (!pf) return;
  var files = [], tok = "", pages = 0;
  do {
    var opt = { q: fileQ_(pf, true) + " and " + propQ_("k", "act"), pageSize: 1000, fields: "nextPageToken,files(id,appProperties)" };
    if (tok) opt.pageToken = tok;
    var res = Drive.Files.list(opt);
    files = files.concat(res.files || []);
    tok = res.nextPageToken || "";
  } while (tok && ++pages < 50);
  if (tok) { Logger.log("사진 목록을 끝까지 읽지 못해 사진 정리를 다음으로 미룹니다"); return; }
  var have = Object.create(null);
  rows_(sheet_("인계"), 1).forEach(function (r) { var id = String(r[0]).trim(); if (id) have[id] = true; });
  var del = files.filter(function (f) { var ap = f.appProperties || {}; return ap.k === "act" && HID_RE.test(String(ap.hid || "")) && !have[ap.hid]; });
  if (!force && del.length > files.length * 0.1) {
    throw new Error("사진 폴더에서 지울 사진이 너무 많습니다(" + del.length + "/" + files.length + "장) — 드라이브를 확인한 뒤 cleanupOldConfirm을 실행하세요");
  }
  var n = 0, hs = sheet_("인계");
  del.forEach(function (f) {
    var live = livePhoto_(pf, f.id);
    if (!live || have[live.appProperties.hid]) return;
    // 옮기기 직전 인계 탭을 다시 읽음 — 그사이 운영자가 되살린 줄의 사진은 두고(편집기 되살리기는 잠금 밖이라 아주 짧은 틈은 남음 — 결정 17 한계)
    var hid = live.appProperties.hid;
    if (rows_(hs, 1).some(function (r) { return String(r[0]).trim() === hid; })) return;
    Drive.Files.update({ trashed: true }, f.id);
    n++;
  });
  if (n) Logger.log("사진 정리: " + n + "장을 휴지통으로 옮겼습니다");
}

function deleteRuns_(sh, rows) {
  if (!rows.length) return;
  if (sh.getMaxRows() <= sh.getLastRow()) sh.insertRowsAfter(sh.getMaxRows(), 1);
  rows.sort(function (a, b) { return b - a; });
  var i = 0;
  while (i < rows.length) {
    var end = rows[i], start = end;
    while (i + 1 < rows.length && rows[i + 1] === start - 1) { i++; start = rows[i]; }
    sh.deleteRows(start, end - start + 1);
    i++;
  }
}

// ── 도우미 ──────────────────────────────────────────────────

function nowMs_() { return Date.now(); }

function stamp_(ms) { return Utilities.formatDate(new Date(ms), "Asia/Seoul", "yyyy-MM-dd'T'HH:mm:ss'+09:00'"); }

function day_(ms) { return Utilities.formatDate(new Date(ms), "Asia/Seoul", "yyyy-MM-dd"); }

function stampMs_(s) {
  s = String(s == null ? "" : s).trim();
  if (!STAMP_RE.test(s)) return NaN;
  // 2월 30일·25시처럼 없는 날짜는 Date.parse가 다음 날로 넘기므로, 되돌린 글자가 원문과 같을 때만
  var ms = Date.parse(s);
  return !isNaN(ms) && new Date(ms + 9 * 3600000).toISOString().slice(0, 19) + "+09:00" === s ? ms : NaN;
}

function guard_(v) {
  var s = v == null ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function unguard_(v) {
  var s = v == null ? "" : String(v);
  return /^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s;
}

function normCode_(s) { return typeof s === "string" ? s.replace(/[\s-]/g, "").toUpperCase() : ""; }

function isObj_(o) { return o !== null && typeof o === "object" && !Array.isArray(o); }

function realDate_(s) {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  var ms = Date.parse(s + "T00:00:00Z");
  return !isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}

function dateOk_(s) {
  if (!realDate_(s)) return false;
  var today = Date.parse(day_(nowMs_()) + "T00:00:00Z"), diff = Math.round((Date.parse(s + "T00:00:00Z") - today) / DAY_MS);
  return diff >= -14 && diff <= 1;
}

function kindOf_(label) { return label === "확인" ? "ack" : label === "조치 완료" ? "done" : label === "끝냄" ? "close" : ""; }

function labelOf_(kind) { return kind === "ack" ? "확인" : kind === "done" ? "조치 완료" : kind === "close" ? "끝냄" : ""; }

// 머리(첫 줄)만 파싱 — 머리는 2만 자까지, 줄바꿈 뒤(file_put 내용)는 인증 뒤에만 다룸
function parseReq_(raw) {
  if (typeof raw !== "string" || raw.length > HO.PUT_MAX) return null;
  var nl = raw.indexOf("\n"), head = nl < 0 ? raw : raw.slice(0, nl);
  if (head.length > HO.REQ_MAX) return null;
  try {
    var o = JSON.parse(head);
    return isObj_(o) ? { head: o, rest: nl < 0 ? null : raw.slice(nl + 1) } : null;
  } catch (e) {
    return null;
  }
}

// 모든 응답에 판 번호 — 앱은 proto 4가 없는 응답(옛 서버)으로는 캐시·보낼 목록을 바꾸지 않음(설계 표 36)
function out_(o) { o.proto = HO.PROTO; return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function bad_(msg) { return { ok: false, error: "bad", message: msg }; }

// 웹 앱·트리거에서는 getActive를 쓸 수 없다고 보고 쓰지 않는다 — setupSheets가 적어 둔 시트를 ID로 연다
function sheetId_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty("sheetId");
  if (!id || p.getProperty("sheetScript") !== ScriptApp.getScriptId()) throw new Error("시트 연결이 없습니다 — 편집기에서 setupSheets를 실행하세요");
  return id;
}

function ss_() {
  var id = sheetId_();
  try {
    return SpreadsheetApp.openById(id);
  } catch (e) {
    throw new Error("시트를 열지 못했습니다 — 편집기에서 setupSheets를 다시 실행하세요");
  }
}

function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw new Error("시트가 없습니다: " + name);
  return sh;
}

function rows_(sh, ncol) {
  var last = sh.getLastRow();
  return last < 2 ? [] : sh.getRange(2, 1, last - 1, ncol).getDisplayValues();
}

// 코드가 표에서 한 줄에만 있고, 그 줄의 사감 ID도 표에서 하나뿐일 때만(설계 표 7)
function findStaff_(code) {
  var rs = rows_(sheet_("사감"), 6), hit = null, n = 0, ids = idCount_(rs);
  for (var i = 0; i < rs.length; i++) {
    var c = normCode_(unguard_(rs[i][2]));
    if (!CODE_RE.test(c)) continue;
    if (c === code) { n++; hit = rs[i]; }
  }
  if (n !== 1) return null;
  var id = String(hit[0]).trim(), name = unguard_(hit[1]).trim(), st = String(hit[3]).trim();
  if (!SID_RE.test(id) || ids[id] !== 1 || !name || name.length > HO.NAME_MAX || st !== "사용") return null;
  return { id: id, name: name, team: teamOf_(hit[5]) };
}

// 글 번호의 줄 — 없으면 null, 시트에서 같은 번호가 여러 줄이면 { dup: true }(어느 줄도 고치거나 기록을 붙이지 않음)
function findHo_(sh, hid) {
  var rs = rows_(sh, 16), hit = null;
  for (var i = 0; i < rs.length; i++) {
    if (String(rs[i][0]).trim() !== hid) continue;
    if (hit) return { dup: true };
    hit = { row: i + 2, r: rs[i] };
  }
  return hit;
}

function ensureRows_(sh, last) {
  var max = sh.getMaxRows();
  if (last > max) sh.insertRowsAfter(max, Math.max(50, last - max));
}

function append_(sh, rows) {
  var start = sh.getLastRow() + 1;
  ensureRows_(sh, start + rows.length - 1);
  var rg = sh.getRange(start, 1, rows.length, rows[0].length);
  rg.setNumberFormat("@");
  rg.setValues(rows.map(function (r) { return r.map(guard_); }));
}

// release — 자리·기록 풀기(점검 중에도 함 — 점검은 새 쓰기만 막음)
function locked_(fn, release) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: "busy", message: "서버가 바쁩니다 — 잠시 뒤 다시 보냅니다" };
  try {
    if (!release && maintOn_()) return maint_();
    var r = fn();
    SpreadsheetApp.flush();
    return r;
  } finally {
    lock.releaseLock();
  }
}

function statusRule_(ss) {
  var sh = ss ? ss.getSheetByName("사감") : sheet_("사감");
  ensureRows_(sh, 2);
  var rule = SpreadsheetApp.newDataValidation().requireValueInList(["사용", "중지"], true).setAllowInvalid(false).build();
  sh.getRange(2, 4, sh.getMaxRows() - 1, 1).setDataValidation(rule);
  // 소속(사감·교사) — 비우면 "소속 없음"(팀원 판 셋째 줄, 소속 묶음 보내기에서 빠짐)
  var team = SpreadsheetApp.newDataValidation().requireValueInList(HO.TEAMS, true).setAllowInvalid(false).build();
  sh.getRange(2, 6, sh.getMaxRows() - 1, 1).setDataValidation(team);
}

function maxStaffNo_(ids) {
  var m = Number(PropertiesService.getScriptProperties().getProperty("maxStaffNo")) || 0;
  function see(s) {
    s = String(s).trim();
    if (SID_RE.test(s)) m = Math.max(m, Number(s.slice(1)));
  }
  Object.keys(ids).forEach(see);
  // 작성자·받는 사람 칸·더함 줄의 ID까지 — 지운 사감의 번호를 새 사람에게 다시 주지 않음(설계 표 8)
  rows_(sheet_("인계"), 16).forEach(function (r) { see(r[5]); String(r[12]).split(",").forEach(see); });
  rows_(sheet_("확인"), 6).forEach(function (r) {
    see(r[1]);
    if (String(r[3]).trim() === "더함") String(String(r[5]).split("|")[1] || "").split(",").forEach(see);
  });
  return m;
}

function newCode_(taken) {
  for (var t = 0; t < 20; t++) {
    var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + ":" + t + ":" + nowMs_());
    var s = "";
    for (var i = 0; i < 12; i++) s += HO.CODE_CHARS.charAt(bytes[i] & 31);
    if (!taken[s]) return s;
  }
  throw new Error("코드를 만들지 못했습니다 — 다시 실행하세요");
}

function fmtCode_(s) { return s.slice(0, 4) + "-" + s.slice(4, 8) + "-" + s.slice(8, 12); }
