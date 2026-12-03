// 관리일지 업무 공유 서버(글·확인·공용 파일) — 운영자 구글 계정 시트에 붙여 쓰는 Apps Script 웹 앱

// 규칙(설계서 review-purpose.md): 인증은 허용 목록(모양 맞는 12자 코드 + 상태 정확히 "사용"),
// 이름·권한은 서버만 정함, 같은 요청을 두 번 받아도 결과가 같음, 모든 칸은 텍스트 서식(@) + 앞글자 막기.
// 공용 파일: 드라이브는 이 앱이 만든 파일만(drive.file), 장부는 드라이브 폴더 자체, 앱에서는 지우지 않음,
// 서버가 밖으로 부르는 주소는 드라이브 내용 받기 하나뿐.

var HO = {
  PROTO: 2,
  CODE_CHARS: "ABCDEFGHJKLMNPQRSTUVWXYZ23456789",
  BODY_MAX: 2000,
  PLACE_MAX: 30,
  MEMO_MAX: 200,
  NAME_MAX: 40,
  LIST_DAYS: 14,
  LIST_MAX: 300,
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
  EXTS: ["hwp", "hwpx", "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "jpg", "jpeg", "png", "gif"],
  PAGE: 100,
  OLD_CATS: 50,
  SLOTS: 4,
  SLOT_MS: 360000,
  HOUR_BYTES: 314572800,
  PUT_TTL: 21600,
  FOLDER_NAME: "사감실 공용 파일",
  FOLDER_MIME: "application/vnd.google-apps.folder",
  SHEETS: {
    "사감": ["사감 ID", "이름", "코드", "상태", "만든 시각"],
    "인계": ["id", "받은 시각", "날짜", "시각", "근무지", "작성자 ID", "작성자 이름", "내용", "상태", "취소 시각"],
    "확인": ["인계 id", "사감 ID", "이름", "종류", "시각", "메모"],
    "분류": ["분류 이름"]
  }
};
var FID_RE = /^[A-Za-z0-9_-]{10,100}$/;
var PUT_ID_RE = /^[A-Za-z0-9]{20}$/;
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
    if (op === "file_put" ? pr.rest === null : (pr.rest !== null || raw.length > HO.REQ_MAX)) return out_(bad_("요청 형식이 맞지 않습니다"));
    if (op === "list") r = list_();
    else if (op === "post") r = post_(me, req.data);
    else if (op === "ack") r = ack_(me, req.data);
    else if (op === "withdraw") r = withdraw_(me, req.data);
    else if (op === "files") r = files_(me, code, req.data);
    else if (op === "file_put") r = filePut_(me, code, req.data, pr.rest);
    else if (op === "file_get") r = fileGet_(me, code, req.data);
    else r = bad_("알 수 없는 요청입니다");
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

function list_() {
  var from = nowMs_() - HO.LIST_DAYS * DAY_MS;
  var ho = rows_(sheet_("인계"), 10), seen = Object.create(null), items = [];
  for (var i = 0; i < ho.length; i++) {
    var r = ho[i], id = String(r[0]).trim();
    if (!HID_RE.test(id) || seen[id]) continue;
    seen[id] = true;
    if (String(r[8]).trim() !== "정상") continue;
    var at = stampMs_(r[1]);
    if (!(at >= from)) continue;
    items.push({
      id: id, at: String(r[1]).trim(), date: String(r[2]).trim(), time: String(r[3]).trim(),
      place: unguard_(r[4]), sid: String(r[5]).trim(), name: unguard_(r[6]), body: unguard_(r[7]), acks: []
    });
  }
  items.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  items = items.slice(0, HO.LIST_MAX);
  var byId = Object.create(null);
  items.forEach(function (it) { byId[it.id] = it; });
  var ak = rows_(sheet_("확인"), 6), dup = Object.create(null);
  for (var j = 0; j < ak.length; j++) {
    var a = ak[j], hid = String(a[0]).trim(), it2 = byId[hid];
    if (!it2) continue;
    var kind = kindOf_(String(a[3]).trim()), sid = String(a[1]).trim();
    if (!kind || !SID_RE.test(sid)) continue;
    var key = hid + "|" + sid + "|" + kind;
    if (dup[key]) continue;
    dup[key] = true;
    it2.acks.push({ sid: sid, name: unguard_(a[2]), kind: kind, at: String(a[4]).trim(), memo: unguard_(a[5]) });
  }
  return { ok: true, items: items };
}

function post_(me, d) {
  if (!isObj_(d)) return bad_("글 형식이 맞지 않습니다");
  var id = d.id, date = d.date, time = d.time, place = d.place, body = d.body;
  if (typeof id !== "string" || !HID_RE.test(id)) return bad_("글 번호 형식이 맞지 않습니다");
  if (!realDate_(date)) return bad_("날짜는 14일 전부터 내일까지만 됩니다");
  if (typeof time !== "string" || !TIME_RE.test(time)) return bad_("시각 형식이 맞지 않습니다");
  if (typeof place !== "string" || place.length > HO.PLACE_MAX) return bad_("근무지는 30자까지입니다");
  if (typeof body !== "string" || !body.trim() || body.length > HO.BODY_MAX) return bad_("내용은 1~2000자입니다");
  return locked_(function () {
    var sh = sheet_("인계"), f = findHo_(sh, id);
    // 같은 번호는 같은 사람·같은 내용(근무지·본문)일 때만 이미 받은 글 — 다른 내용이면 받지 않음(앱이 원문을 못 보낸 글로 남김)
    if (f) {
      if (String(f.r[5]).trim() !== me.id) return bad_("글 번호가 겹칩니다");
      return unguard_(f.r[7]) === body && unguard_(f.r[4]) === place.trim() ? { ok: true } : bad_("같은 번호로 다른 내용의 글이 이미 있습니다 — 다시 써 주세요");
    }
    // 날짜 범위는 새 글에만 — 이미 받은 글을 응답만 잃고 다음 날 다시 보내도 ok
    if (!dateOk_(date)) return bad_("날짜는 14일 전부터 내일까지만 됩니다");
    append_(sh, [[id, stamp_(nowMs_()), date, time, place.trim(), me.id, me.name, body, "정상", ""]]);
    return { ok: true };
  });
}

function ack_(me, d) {
  if (!isObj_(d)) return bad_("확인 형식이 맞지 않습니다");
  var hid = d.id, kind = d.kind, memo = d.memo === undefined ? "" : d.memo;
  if (typeof hid !== "string" || !HID_RE.test(hid)) return bad_("글 번호 형식이 맞지 않습니다");
  var label = labelOf_(kind);
  if (!label) return bad_("확인 종류가 맞지 않습니다");
  if (typeof memo !== "string" || memo.length > HO.MEMO_MAX) return bad_("메모는 200자까지입니다");
  if (kind === "ack" && memo.trim()) return bad_("확인에는 메모를 쓰지 않습니다");
  return locked_(function () {
    var f = findHo_(sheet_("인계"), hid);
    if (!f) return bad_("없는 글입니다");
    if (String(f.r[8]).trim() !== "정상") return { ok: true };
    var sh = sheet_("확인"), rs = rows_(sh, 6);
    for (var i = 0; i < rs.length; i++) {
      if (String(rs[i][0]).trim() === hid && String(rs[i][1]).trim() === me.id && String(rs[i][3]).trim() === label) return { ok: true };
    }
    append_(sh, [[hid, me.id, me.name, label, stamp_(nowMs_()), memo.trim()]]);
    return { ok: true };
  });
}

function withdraw_(me, d) {
  if (!isObj_(d)) return bad_("취소 형식이 맞지 않습니다");
  var hid = d.id;
  if (typeof hid !== "string" || !HID_RE.test(hid)) return bad_("글 번호 형식이 맞지 않습니다");
  return locked_(function () {
    var sh = sheet_("인계"), f = findHo_(sh, hid);
    if (!f) return bad_("없는 글입니다");
    if (String(f.r[5]).trim() !== me.id) return { ok: false, error: "forbidden", message: "작성자만 취소할 수 있습니다" };
    if (String(f.r[8]).trim() === "취소") return { ok: true };
    var rg = sh.getRange(f.row, 9, 1, 2);
    rg.setNumberFormat("@");
    rg.setValues([["취소", stamp_(nowMs_())]]);
    return { ok: true };
  });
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
  var key = "fput:" + id, cache = CacheService.getScriptCache(), slot = null, rec = null;
  var g = locked_(function () {
    rec = cache.get(key);
    if (rec && rec.indexOf("busy:") === 0) {
      var parts = rec.split(":");
      if (parts[2] !== me.id) return bad_("올리기 번호가 겹칩니다 — 새로 올리세요");
      if (nowMs_() - Number(parts[1]) < HO.SLOT_MS) return busy_("앞선 올리기가 아직 끝나지 않았습니다 — 잠시 뒤 다시 누르세요");
    }
    var s = takeSlot_(cache, me);
    if (!s.ok) return s;
    slot = s.slot;
    if (!rec || rec.indexOf("done:") !== 0) cache.put(key, "busy:" + nowMs_() + ":" + me.id, HO.PUT_TTL);
    return { ok: true };
  });
  if (!g.ok) return g;
  var r = null;
  try {
    r = putWork_(me, code, fid, id, cat, nm.name, nh, size, sha, rest, rec);
  } finally {
    var fin = r;
    locked_(function () {
      if (fin && fin.ok) cache.put(key, "done:" + fin.file.id, HO.PUT_TTL);
      else if (!(rec && rec.indexOf("done:") === 0)) cache.remove(key);
      freeSlot_(cache, me, slot);
      return { ok: true };
    });
  }
  return r;
}

function putWork_(me, code, fid, id, cat, name, nh, size, sha, rest, rec) {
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
  var sp = space_(size);
  if (!sp.ok) return sp;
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
  var cache = CacheService.getScriptCache(), slot = null;
  var g = locked_(function () {
    if ((Number(cache.get(hourKey_(me))) || 0) >= HO.HOUR_BYTES) return busy_("한 시간에 받을 수 있는 양(300MB)을 다 썼습니다 — 다음 정시 뒤에 받으세요");
    var s = takeSlot_(cache, me);
    if (!s.ok) return s;
    slot = s.slot;
    return { ok: true };
  });
  if (!g.ok) return g;
  var r = null, freed = false;
  try {
    var w = getWork_(me, fid, d.id, cache);
    if (!w.ok) r = w;
    else {
      var b64 = Utilities.base64Encode(w.bytes), n = w.bytes.length;
      // 받은 양 기록·자리 풀기 — 기록하지 못하면 내용을 싣지 않음(다시 누를 수 있는 busy)
      var acc = locked_(function () { freeSlot_(cache, me, slot, n); return { ok: true }; });
      freed = acc.ok;
      if (!acc.ok) r = acc;
      // 응답을 만들기 직전 — 읽기·인코딩·잠금 대기 동안 "중지"됐거나 휴지통에 들어갔으면 싣지 않음
      else if (!sameStaff_(code, me)) r = { ok: false, error: "auth" };
      else if (!pubFile_(fid, d.id)) r = bad_("파일이 없습니다 — 목록을 새로 받으세요");
      else r = { ok: true, name: w.name, size: n, b64: b64 };
    }
  } finally {
    if (!freed) locked_(function () { freeSlot_(cache, me, slot, 0); return { ok: true }; });
  }
  return r;
}

// 받기 작업 — 파일 확인·시간당 양 확인·드라이브 내용 읽기(바이트를 돌려줌 — 재확인·응답은 fileGet_이 마지막에)
function getWork_(me, fid, id, cache) {
  var f = pubFile_(fid, id);
  if (!f) return bad_("파일이 없습니다 — 목록을 새로 받으세요");
  var size = Number(f.size);
  if ((Number(cache.get(hourKey_(me))) || 0) + size > HO.HOUR_BYTES) return busy_("한 시간에 받을 수 있는 양(300MB)을 넘습니다 — 다음 정시 뒤에 받으세요");
  var nm = fileName_(f.name);
  if (!nm.ok) return bad_("받을 수 없는 파일 이름입니다 — 운영자에게 알려 주세요");
  // 서버가 밖으로 부르는 유일한 주소 — ID는 모양 검사 뒤 한 경로 칸에, 리디렉션은 따라가지 않음
  var res = UrlFetchApp.fetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id) + "?alt=media", {
    method: "get", headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, followRedirects: false, muteHttpExceptions: true
  });
  var rc = res.getResponseCode();
  if (rc === 404) return bad_("파일이 없습니다 — 목록을 새로 받으세요");
  if (rc !== 200) throw new Error("드라이브 읽기 응답 " + rc);
  var bytes = res.getContent();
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
function folder_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty("fileFolder");
  if (!id || !FID_RE.test(id) || p.getProperty("fileFolderScript") !== ScriptApp.getScriptId()) return null;
  var m;
  try { m = Drive.Files.get(id, { fields: "id,mimeType,trashed" }); } catch (e) { if (notFound_(e)) return null; throw e; }
  return m && !m.trashed && m.mimeType === HO.FOLDER_MIME ? id : null;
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
function space_(size) {
  var total = 0, tok = "", pages = 0;
  do {
    var opt = { q: appQ_(), pageSize: 1000, fields: "nextPageToken,files(size)" };
    if (tok) opt.pageToken = tok;
    var res = Drive.Files.list(opt);
    (res.files || []).forEach(function (f) { total += Number(f.size) || 0; });
    tok = res.nextPageToken || "";
  } while (tok && ++pages < 50);
  var full = bad_("공간이 찼습니다 — 운영자에게 알려 주세요");
  if (tok || total + size > HO.TOTAL_MAX) return full;
  var q = (Drive.About.get({ fields: "storageQuota" }) || {}).storageQuota || {};
  if (q.limit !== undefined && q.limit !== null && !(Number(q.limit) - Number(q.usage) - size >= HO.FREE_MIN)) return full;
  return { ok: true };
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

function cats_() {
  var rs = rows_(sheet_("분류"), 1), out = [], seen = Object.create(null);
  for (var i = 0; i < rs.length && out.length < HO.CAT_COUNT; i++) {
    var c = unguard_(rs[i][0]).trim();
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

function takeSlot_(cache, me) {
  var now = nowMs_();
  if (slotUntil_(cache.get("fsid:" + me.id)) > now) return busy_("다른 파일을 올리거나 받는 중입니다 — 끝난 뒤 다시 누르세요");
  for (var i = 0; i < HO.SLOTS; i++) {
    if (slotUntil_(cache.get("fslot:" + i)) > now) continue;
    var v = String(now + HO.SLOT_MS) + ":" + Utilities.getUuid();
    cache.put("fslot:" + i, v, HO.SLOT_MS / 1000);
    cache.put("fsid:" + me.id, v, HO.SLOT_MS / 1000);
    return { ok: true, slot: { i: i, v: v } };
  }
  return busy_("지금 파일을 주고받는 사람이 많습니다 — 잠시 뒤 다시 누르세요");
}

function freeSlot_(cache, me, slot, bytes) {
  if (slot) {
    if (cache.get("fslot:" + slot.i) === slot.v) cache.remove("fslot:" + slot.i);
    if (cache.get("fsid:" + me.id) === slot.v) cache.remove("fsid:" + me.id);
  }
  if (bytes > 0) {
    var k = hourKey_(me);
    cache.put(k, String((Number(cache.get(k)) || 0) + bytes), 7200);
  }
}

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

function setupSheets() {
  var ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone("Asia/Seoul");
  Object.keys(HO.SHEETS).forEach(function (name) {
    var head = HO.SHEETS[name], sh = ss.getSheetByName(name), fresh = !sh;
    if (!sh) sh = ss.insertSheet(name);
    ensureRows_(sh, 2);
    sh.getRange(1, 1, sh.getMaxRows(), head.length).setNumberFormat("@");
    var hr = sh.getRange(1, 1, 1, head.length), cur = hr.getDisplayValues()[0];
    if (cur.join("") === "") hr.setValues([head]);
    else if (cur.join("\u0001") !== head.join("\u0001")) throw new Error("'" + name + "' 시트 첫 줄이 정해진 머리줄과 다릅니다 — 새 시트에서 다시 하세요");
    sh.setFrozenRows(1);
    // 분류는 새로 만들 때만 처음 값(운영자가 지운 분류를 다시 채우지 않음)
    if (fresh && name === "분류") append_(sh, HO.CATS_FIRST.map(function (c) { return [c]; }));
  });
  statusRule_(ss);
  // 공용 폴더 — 이 스크립트가 만든 폴더가 살아 있으면 그대로, 아니면(처음·복사본·휴지통) 새로
  var fid = folder_() || String(Drive.Files.create({ name: HO.FOLDER_NAME, mimeType: HO.FOLDER_MIME }).id);
  // 웹 앱·트리거가 열 시트·폴더는 모든 준비가 끝난 뒤에만 적는다(중간에 멈추면 기존 연결 그대로, 다른 속성은 지우지 않음)
  PropertiesService.getScriptProperties().setProperties({ sheetId: ss.getId(), sheetScript: ScriptApp.getScriptId(), fileFolder: fid, fileFolderScript: ScriptApp.getScriptId() });
  Logger.log("시트·공용 파일 폴더 준비를 마쳤습니다");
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

// ── 보관 정리(1년) ──────────────────────────────────────────

function cleanup_(force) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error("다른 작업 중입니다 — 다음 정리 때 다시 합니다");
  try {
    var cut = nowMs_() - HO.KEEP_DAYS * DAY_MS;
    var hs = sheet_("인계"), hr = rows_(hs, 10), gone = Object.create(null), delH = [];
    for (var i = 0; i < hr.length; i++) {
      var at = stampMs_(hr[i][1]);
      if (!isNaN(at) && at < cut) { delH.push(i + 2); gone[String(hr[i][0]).trim()] = true; }
    }
    // 확인 기록은 지우기로 정한 인계의 것만(부모가 남거나 없는 확인은 둠)
    var as = sheet_("확인"), ar = rows_(as, 6), delA = [];
    for (var j = 0; j < ar.length; j++) {
      if (gone[String(ar[j][0]).trim()]) delA.push(j + 2);
    }
    capCheck_("인계", delH.length, hr.length, force);
    capCheck_("확인", delA.length, ar.length, force);
    deleteRuns_(hs, delH);
    deleteRuns_(as, delA);
    SpreadsheetApp.flush();
    Logger.log("정리: 인계 " + delH.length + "줄, 확인 " + delA.length + "줄을 지웠습니다");
  } finally {
    lock.releaseLock();
  }
}

function capCheck_(name, del, total, force) {
  if (!force && del > total * 0.1) {
    throw new Error("'" + name + "' 시트에서 지울 줄이 너무 많습니다(" + del + "/" + total + "줄) — 시트를 확인한 뒤 cleanupOldConfirm을 실행하세요");
  }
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

function kindOf_(label) { return label === "확인" ? "ack" : label === "조치 완료" ? "done" : ""; }

function labelOf_(kind) { return kind === "ack" ? "확인" : kind === "done" ? "조치 완료" : ""; }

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

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function bad_(msg) { return { ok: false, error: "bad", message: msg }; }

// 웹 앱·트리거에서는 getActive를 쓸 수 없다고 보고 쓰지 않는다 — setupSheets가 적어 둔 시트를 ID로 연다
function ss_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty("sheetId");
  if (!id || p.getProperty("sheetScript") !== ScriptApp.getScriptId()) throw new Error("시트 연결이 없습니다 — 편집기에서 setupSheets를 실행하세요");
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

function findStaff_(code) {
  var rs = rows_(sheet_("사감"), 5), hit = null, n = 0;
  for (var i = 0; i < rs.length; i++) {
    var c = normCode_(unguard_(rs[i][2]));
    if (!CODE_RE.test(c)) continue;
    if (c === code) { n++; hit = rs[i]; }
  }
  if (n !== 1) return null;
  var id = String(hit[0]).trim(), name = unguard_(hit[1]).trim(), st = String(hit[3]).trim();
  if (!SID_RE.test(id) || !name || name.length > HO.NAME_MAX || st !== "사용") return null;
  return { id: id, name: name };
}

function findHo_(sh, hid) {
  var rs = rows_(sh, 10);
  for (var i = 0; i < rs.length; i++) if (String(rs[i][0]).trim() === hid) return { row: i + 2, r: rs[i] };
  return null;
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

function locked_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: "busy", message: "서버가 바쁩니다 — 잠시 뒤 다시 보냅니다" };
  try {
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
}

function maxStaffNo_(ids) {
  var m = Number(PropertiesService.getScriptProperties().getProperty("maxStaffNo")) || 0;
  function see(s) {
    s = String(s).trim();
    if (SID_RE.test(s)) m = Math.max(m, Number(s.slice(1)));
  }
  Object.keys(ids).forEach(see);
  rows_(sheet_("인계"), 10).forEach(function (r) { see(r[5]); });
  rows_(sheet_("확인"), 6).forEach(function (r) { see(r[1]); });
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
