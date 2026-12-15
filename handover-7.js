// 관리일지 업무 공유 — 켜졌을 때만 서버와 글·확인·공용 파일을 주고받는 추가 모듈(끄면 아무것도 하지 않음)
(function(root){"use strict";

// 저장 키·서버 작업 이름은 옛 이름 그대로(내부 이름 — 화면에 안 보이고, 바꾸면 설치된 태블릿·시트를 옮겨야 함)
// 판 4(조치 내용·사진 — DORM-SHARE-DONE): 받아 둔 목록은 새 열쇠(v3, 옛 v1·v2는 켤 때 지움), 조치·끝내기는 보낼 목록을 쓰지 않고 연결될 때 바로 보냄
// 이 파일(handover-7.js — DORM-SHARE-CF): 새 서버(Cloudflare Worker `worklog-share`)·판 5 — 사진·파일은 바이트로 보내고 받음(받기 성공은 바이트 + X-Share-Meta),
// 새 주소만 받고(이름까지) 리다이렉트는 거절, 주소를 바꾸면 코드를 다시 적음, 저장된 옛 Apps Script 주소는 지우지 않고 "새 서버 주소로 바꿔 주세요"(보내지 않음)
// handover-6.js(DORM-SHARE-BGSEND): 조치·끝내기 [보내기]는 칸을 한 줄로 접고 뒤에서 보냄 — 응답이 없으면 같은 요청 번호로 다시
// 판 3(받는 사람 고르기): 보낼 목록·받아 둔 목록·초안은 새 열쇠 — 켤 때 옛 보낼 목록(v2)·초안(v1)은 옮기고, 옛 받아 둔 목록(v1, 범위 정보 없음)은 지움
// 옛 판(v1) 보낼 목록은 지금처럼 못 보낸 글로 옮김. block = 인증이 막힌 연결 번호(받아 둔 목록을 다시 열지 않음·다른 탭에 알림)
const K={cfg:"handover_cfg_v1",cache:"handover_cache_v3",cache2:"handover_cache_v2",cache1:"handover_cache_v1",outbox:"handover_outbox_v3",outbox2:"handover_outbox_v2",outbox1:"handover_outbox_v1",shared:"handover_shared_v1",
  failed:"handover_failed_v1",failed2:"handover_failed_v2",bad:"handover_outbox_bad_v1",draft:"handover_draft_v2",draft1:"handover_draft_v1",block:"handover_block_v1"};
const LIM={body:2000,place:30,memo:200,photo:1572864,photos:3,dones:100,name:40,cache:400,openMax:150,to:20,team:200,phCat:10,ph:100,phCats:8,phCount:40,outbox:50,outboxWd:100,failed:50,failedPosts:20,listDays:14,unreadDays:7,
  timeout:15000,fileTimeout:180000,actBudget:240000,actTries:8,actBase:25000,actPerMB:15000,actNetGap:5000,actBusyGap:10000,actMinLeft:1000,interval:600000,visibleGap:120000,rerun:3,popupDelay:1500,popTries:40,msg:80,file:10485760,fileName:100,cat:20,cats:20,oldCats:50,page:100,revoke:60000,nameShow:5};
const PROTO=5;
const SCOPES=["전체","사감","교사","직접"];
const TEAMS=["사감","교사"];
const EXTS=["hwp","hwpx","pdf","doc","docx","xls","xlsx","ppt","pptx","txt","csv","jpg","jpeg","png","gif"];
// 새 서버 주소 — Worker 이름(worklog-share)까지 정확히, 계정 이름 자리는 소문자·숫자·줄표(규칙 qq). 옛 Apps Script 주소는 저장된 설정을 읽을 때만 알아봄
const URL_RE=/^https:\/\/worklog-share\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/;
const OLD_URL_RE=/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{10,200}\/exec$/;
const OLD_URL_MSG="새 서버 주소로 바꿔 주세요 — 설정에서 새 주소와 개인 코드를 적으세요";
const SV_RE=/^[0-9a-f]{16}$/;
const HEX64_RE=/^[0-9a-f]{64}$/;
const CODE_RE=/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/;
const HID_RE=/^[A-Za-z0-9]{4,40}$/;
const ID20_RE=/^[A-Za-z0-9]{20}$/;
const FID_RE=/^[A-Za-z0-9_-]{10,100}$/;
const PAGE_RE=/^[!-~]{1,2000}$/;
const SID_RE=/^S\d{2,4}$/;
const DATE_RE=/^\d{4}-\d{2}-\d{2}$/;
const TIME_RE=/^([01]\d|2[0-3]):[0-5]\d$/;
const STAMP_RE=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/;
const DAY_MS=864e5, KST=9*3600e3;
const GUIDE="글은 올릴 때 고른 사람만 봅니다(전체를 고르면 모두). 공용 파일은 팀원 모두가 보고, 운영자는 서버 기록에서 모두 봅니다. 학생 이름·개인정보는 꼭 필요할 때만 쓰세요.";
const PROTO_MSG="앱을 새로 고쳐 주세요 — 서버 판이 바뀌었습니다(보낼 글은 그대로 남아 있습니다)";
const NO_TEAM="새로 받기 뒤에 쓸 수 있습니다";
// 판 4 전에 보낼 목록에 남은 조치 완료 — 보내지 않고 못 보낸 글로(내용은 그대로, 카드의 [조치했어요]·[끝내기]에 채워 줌 — 설계 7)
const DONE_MOVED="조치 방식이 바뀌었습니다 — 카드에서 다시 보내 주세요";
const READ_FAIL="못 보낸 글을 읽지 못했습니다 — 급한 일은 말로 전달하세요";
const NO_LOCKS="이 브라우저에서는 글을 쓸 수 없습니다 — 크롬을 최신으로 업데이트해 주세요";
const NO_LOCKS2="이 브라우저에서는 글 쓰기·확인·삭제를 할 수 없습니다(보기만) — 크롬을 최신으로 업데이트해 주세요";
const WAIT_ME="연결을 확인하는 중입니다 — 잠시 뒤 다시 누르세요";
const FILE_BUSY="다른 파일을 주고받는 중입니다 — 끝난 뒤 다시 누르세요";
const UP_OPEN="파일 올리기를 하는 중입니다 — 올리기를 끝내거나 취소한 뒤 받으세요";
const CSS=[
".tool.t-ho{background:#0f766e;color:#fff;position:relative}",
".ho-badge{display:none;position:absolute;top:-7px;right:-4px;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:#dc2626;color:#fff;font-size:12px;font-weight:800;line-height:20px;text-align:center;box-shadow:0 0 0 2px #fff}",
".ho-badge.show{display:inline-block}",
".ho-card{border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:12px;margin-bottom:10px;background:#fff}",
".ho-card.unread{border:2px solid #0f766e;background:#f0fdfa}",
".ho-card.pend{border-style:dashed}",
".ho-meta{font-size:12px;color:var(--sub,#64748b);margin-bottom:6px}",
".ho-body{white-space:pre-wrap;word-break:break-word;font-size:15px;color:var(--ink,#0f172a)}",
".ho-acks{font-size:12px;color:var(--sub,#64748b);margin-top:6px}",
".ho-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}",
".ho-bar{display:flex;align-items:center;gap:8px;margin-bottom:10px}",
".ho-status{flex:1;font-size:13px;color:var(--sub,#64748b)}",
".ho-box{border-radius:10px;padding:10px 12px;margin-bottom:10px;font-size:13px}",
".ho-box.warn{background:#fef3c7;color:#92400e}",
".ho-box.bad{background:#fee2e2;color:#991b1b}",
".ho-fail{border-top:1px solid rgba(153,27,27,.2);padding-top:8px;margin-top:8px;word-break:break-word}",
".ho-empty{text-align:center;color:var(--sub,#64748b);padding:24px 0;font-size:14px}",
".ho-pop-text{font-size:17px;font-weight:700;text-align:center;padding:8px 0}",
".ho-compose,.ho-up{border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:12px;margin-bottom:12px;background:#f8fafc}",
".ho-compose textarea{display:block;width:100%;min-height:120px;box-sizing:border-box;font-size:15px;font-family:inherit;padding:10px;border-radius:8px;border:1px solid var(--line,#e5e7eb);resize:vertical}",
".ho-compose input,.ho-up select,.ho-up input{display:block;width:100%;box-sizing:border-box;min-height:38px;font-size:14px;font-family:inherit;padding:4px 10px;border-radius:8px;border:1px solid var(--line,#e5e7eb);margin-top:8px;background:#fff}",
".ho-cmsg{font-size:13px;font-weight:700;color:#991b1b;margin-top:6px}",
".ho-cmsg:empty{display:none}",
".ho-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}",
".ho-chip{height:32px;padding:0 12px;border-radius:16px;border:1px solid var(--line,#e5e7eb);background:#fff;font-size:13px;font-weight:700;color:var(--ink,#0f172a)}",
".ho-chip.on{background:#0f766e;border-color:#0f766e;color:#fff}",
".ho-chip.old{border-style:dashed}",
".ho-file{display:flex;align-items:center;gap:10px;border:1px solid var(--line,#e5e7eb);border-radius:10px;padding:10px;margin-bottom:8px;background:#fff}",
".ho-fmain{flex:1;min-width:0}",
".ho-fname{font-size:15px;font-weight:700;word-break:break-all;color:var(--ink,#0f172a)}",
// 전체 화면 업무 보드(관리일지를 덮음, ✕로 닫으면 관리일지 그대로)
".ov.ho-full{align-items:stretch;background:var(--bg,#eef2f7);backdrop-filter:none}",
".ho-board{position:relative;display:flex;flex-direction:column;width:100%;height:100%;background:var(--bg,#eef2f7)}",
".ho-head{display:flex;align-items:center;gap:8px;padding:10px 14px;background:#0f766e;color:#fff;flex:0 0 auto}",
".ho-head h3{margin:0;font-size:19px;font-weight:800;flex:0 0 auto;letter-spacing:-.3px}",
".ho-who{font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:0 1 auto}",
".ho-stat{flex:1 1 auto;font-size:12px;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;opacity:.9}",
".ho-hbtn{height:36px;padding:0 12px;border:none;border-radius:10px;background:rgba(255,255,255,.22);color:#fff;font-weight:800;font-size:14px;flex:0 0 auto}",
".ho-head .x{background:rgba(255,255,255,.22);color:#fff;flex:0 0 auto}",
".ho-band{background:#fee2e2;color:#991b1b;font-weight:800;font-size:14px;padding:8px 14px;flex:0 0 auto}",
".ho-band:empty{display:none}",
".ho-main{position:relative;flex:1 1 auto;overflow-y:auto;padding:0 14px 96px;-webkit-overflow-scrolling:touch}",
".ho-fbar{position:sticky;top:0;z-index:2;display:flex;flex-wrap:nowrap;gap:6px;align-items:center;padding:10px 0 8px;background:var(--bg,#eef2f7)}",
".ho-fbtn{height:38px;padding:0 12px;border-radius:19px;border:1.5px solid var(--line,#e5e7eb);background:#fff;font-size:14px;font-weight:800;color:var(--ink,#0f172a);flex:0 0 auto;white-space:nowrap}",
".ho-fbtn.on{background:#0f766e;border-color:#0f766e;color:#fff}",
".ho-fbtn.sel{background:#ccfbf1;border-color:#0f766e;color:#0f766e;max-width:160px;overflow:hidden;text-overflow:ellipsis}",
".ho-q{flex:1 1 auto;min-width:60px;height:38px;border-radius:19px;border:1.5px solid var(--line,#e5e7eb);padding:0 14px;font-size:14px;box-sizing:border-box;background:#fff}",
".ho-team{background:#fff;border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:6px 10px;margin-bottom:10px}",
".ho-trow{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:4px 0}",
".ho-tl{font-size:12px;font-weight:800;color:var(--sub,#64748b);width:56px;flex:0 0 auto}",
".ho-pc{display:inline-flex;align-items:center;height:36px;max-width:180px;padding:0 12px;border-radius:18px;border:1.5px solid var(--line,#e5e7eb);background:#f8fafc;font-size:14px;font-weight:700;color:var(--ink,#0f172a);white-space:nowrap;overflow:hidden}",
".ho-pc .nm{min-width:0;overflow:hidden;text-overflow:ellipsis}",
"#ho-inbox .btn:disabled,#ho-inbox .ho-pc:disabled,#ho-inbox .ho-fbtn:disabled{opacity:.45;cursor:default}",
".ho-pc.on{background:#0f766e;border-color:#0f766e;color:#fff}",
".ho-pc.me{border-style:dashed}",
".ho-pc.ro{color:var(--sub,#64748b);background:#fff}",
".ho-pc .n{display:inline-block;flex:0 0 auto;min-width:18px;height:18px;margin-left:5px;padding:0 5px;border-radius:9px;background:#dc2626;color:#fff;font-size:11px;font-weight:800;line-height:18px;text-align:center;box-sizing:border-box}",
".ho-card.urg{border-left:6px solid #dc2626}",
".ho-cmain{cursor:pointer}",
".ho-tags{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:4px}",
".ho-tags:empty{display:none}",
".ho-tag{font-size:12px;font-weight:800;padding:2px 8px;border-radius:8px;background:#f1f5f9;color:#334155}",
".ho-tag.urg{background:#dc2626;color:#fff}",
".ho-tag.need{background:#fef3c7;color:#92400e}",
".ho-tag.done{background:#dcfce7;color:#166534}",
".ho-from{font-size:14px;font-weight:800;color:var(--ink,#0f172a);margin-bottom:4px;word-break:break-word}",
".ho-from span{font-weight:600;color:var(--sub,#64748b)}",
".ho-body.clip{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}",
".ho-det{font-size:13px;color:var(--ink,#0f172a);margin-top:8px;padding-top:8px;border-top:1px dashed var(--line,#e5e7eb)}",
".ho-det div{margin-top:3px}",
".ho-fab{position:absolute;right:18px;bottom:18px;z-index:3;height:56px;padding:0 22px;border:none;border-radius:28px;background:#2563eb;color:#fff;font-size:17px;font-weight:800;box-shadow:0 6px 16px rgba(37,99,235,.4)}",
".ho-ctitle{font-size:16px;font-weight:800;margin-bottom:8px}",
".ho-seg{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}",
".ho-sub{font-size:12px;font-weight:800;color:var(--sub,#64748b);margin:6px 0 4px}",
".ho-tg{height:38px;padding:0 14px;border-radius:10px;border:1.5px solid var(--line,#e5e7eb);background:#fff;font-size:14px;font-weight:800;color:var(--ink,#0f172a)}",
".ho-tg.on.urg{background:#dc2626;border-color:#dc2626;color:#fff}",
".ho-tg.on.need{background:#f59e0b;border-color:#f59e0b;color:#fff}",
".ho-opt{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}",
".ho-optx{font-size:12px;color:var(--sub,#64748b);flex:1 1 200px}",
".ho-note{font-size:13px;font-weight:700;color:#0f766e;margin-top:8px}",
".ho-act-memo{display:block;width:100%;box-sizing:border-box;min-height:104px;font-size:16px;line-height:1.5;padding:10px;border:1px solid var(--line,#e5e7eb);border-radius:10px;resize:vertical;font-family:inherit}",
".ho-thumbs{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}",
".ho-thumb{display:flex;flex-direction:column;align-items:center;gap:4px}",
".ho-thumb img{width:84px;height:84px;object-fit:cover;border-radius:8px;border:1px solid var(--line,#e5e7eb)}",
".ho-pick{display:inline-flex;align-items:center;height:38px;font-size:14px;padding:0 14px;margin-top:6px;cursor:pointer}",
".ho-pick.off{opacity:.5;pointer-events:none}",
".ho-done{margin:2px 0 8px 12px;padding:6px 10px;background:#f0fdf4;border-radius:8px;white-space:pre-wrap;word-break:break-word}",
".ho-photo{display:block;max-width:100%;max-height:60vh;margin-top:6px;border-radius:8px}",
".ho-note:empty{display:none}"
].join("\n");

// ── 순수 함수(시험에서 바로 부름) ──
function okMs(n){return Number.isFinite(n)&&n>=0&&n<=8e15;}
function isStr(x){return typeof x==="string";}
function isObj(x){return !!x&&typeof x==="object"&&!Array.isArray(x);}
function parseJson(s){if(!isStr(s))return undefined;try{return JSON.parse(s);}catch(e){return undefined;}}
function cut(s,n){if(!isStr(s))return "";if(s.length<=n)return s;let t=s.slice(0,n);const c=t.charCodeAt(t.length-1);if(c>=0xd800&&c<=0xdbff)t=t.slice(0,-1);return t;}
function normCode(s){return isStr(s)?s.replace(/[\s-]/g,"").toUpperCase():"";}
// 새로 적는 주소 검사(새 서버만)와 저장된 설정을 읽는 검사(옛 주소도 — 설정·켜짐·못 보낸 글 경고를 지우지 않음, 설계 10)를 나눔
function validUrl(u){return isStr(u)&&URL_RE.test(u);}
function oldUrl(u){return isStr(u)&&OLD_URL_RE.test(u);}
function storedUrl(u){return validUrl(u)||oldUrl(u);}
// 적은 주소 정리 — 앞뒤 빈칸, 끝의 빗금 하나, 대문자(주소 이름은 대소문자를 가리지 않음)
function normUrl(s){if(!isStr(s))return "";const t=s.trim().replace(/\/$/,"");return /^https:\/\//i.test(t)?t.toLowerCase():t;}
function validCode(c){return isStr(c)&&CODE_RE.test(c);}
// 연결 번호(cid) — 주소·코드를 바꿀 때마다 새로 만드는 무작위 20자(받아 둔 목록·초안·못 보낸 글을 묶음, 설계 표 24). 없으면 켤 때 만듦.
// sid — 이 연결 번호로 서버가 처음 알려 준 사감 ID(연결 번호 하나 = 한 사람. 다른 ID가 오면 연결 번호를 새로 만듦 — 감사 지적)
// en = 켜기 세대(켤 때마다 1 올림) — 다른 창이 껐다 같은 설정으로 다시 켜도 연결 키가 달라져 앞 세대의 보내기·기다림이 멈춤(BGSEND 감사 지적, 규칙 ff)
function parseCfg(raw){const def={enabled:false,url:"",code:"",place:"",cid:"",sid:"",en:0};const c=parseJson(raw);if(!isObj(c))return def;
  const url=storedUrl(c.url)?c.url:"";const code=validCode(c.code)?c.code:"";const cid=isStr(c.cid)&&ID20_RE.test(c.cid)?c.cid:"";
  return {enabled:c.enabled===true&&!!url&&!!code,url,code,place:cut(isStr(c.place)?c.place:"",LIM.place),cid,sid:cid&&isStr(c.sid)&&SID_RE.test(c.sid)?c.sid:"",en:Number.isInteger(c.en)&&c.en>=0?c.en:0};}
function ready(cfg){return !!cfg&&!!cfg.url&&!!cfg.code;}
function kstStamp(ms){return new Date(ms+KST).toISOString().slice(0,19)+"+09:00";}
function kstDay(ms){return new Date(ms+KST).toISOString().slice(0,10);}
function validDate(s){if(!isStr(s)||!DATE_RE.test(s))return false;const d=new Date(s+"T00:00:00Z");return !isNaN(d.getTime())&&d.toISOString().slice(0,10)===s;}
function dayAdd(s,n){return new Date(Date.parse(s+"T00:00:00Z")+n*DAY_MS).toISOString().slice(0,10);}
function stampMs(s){return isStr(s)&&STAMP_RE.test(s)?Date.parse(s):NaN;}
function meOk(me){return isObj(me)&&isStr(me.id)&&SID_RE.test(me.id)&&isStr(me.name)&&me.name.length>=1&&me.name.length<=LIM.name&&(me.team===undefined||me.team===""||TEAMS.indexOf(me.team)>=0);}
function cleanMe(me){return {id:me.id,name:me.name,team:isStr(me.team)?me.team:""};}
// 사감 ID 번호순(서버 sidSort_와 같은 순서)
function sidSort(a){return a.slice().sort((p,q)=>Number(p.slice(1))-Number(q.slice(1))||(p<q?-1:p>q?1:0));}
// 사진·파일 보내기 본문 — 머리 JSON 한 줄 + 줄바꿈 + 바이트(장마다 그대로 이어 붙임, base64 없음 — 설계 2)
function joinBody(head,parts){const h=new TextEncoder().encode(head+"\n");let n=h.length;for(const p of parts)n+=p.length;
  const out=new Uint8Array(n);out.set(h,0);let o=h.length;for(const p of parts){out.set(p,o);o+=p.length;}return out;}
// 받기 성공의 메타 머리글(X-Share-Meta) — base64url로 바꾼 UTF-8 JSON, 모양이 틀리면 undefined(이상한 응답)
function readMeta(v){if(!isStr(v)||!/^[A-Za-z0-9_-]{2,4000}$/.test(v))return undefined;
  try{const s=atob(v.replace(/-/g,"+").replace(/_/g,"/")+"===".slice((v.length+3)%4)),b=new Uint8Array(s.length);for(let i=0;i<s.length;i++)b[i]=s.charCodeAt(i);
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));}catch(e){return undefined;}}

// 글 쓰기 칸 검사 — 문제 없으면 ""
function postCheck(body,place){
  if(!isStr(body)||!body.trim())return "내용을 적어 주세요";
  if(body.length>LIM.body)return "글은 2000자까지입니다";
  if(!isStr(place)||place.trim().length>LIM.place)return "근무지는 30자까지입니다";
  return "";
}

// 파일 이름 규칙(순서 고정 — 서버 fileName_과 같은 모양): 제어 문자·/ \ 빼기 → 앞뒤 공백 → 마지막 점 뒤가 확장자 →
// 허용 확인(대소문자 무시) → 본이름을 (100 − 확장자 − 1)자로(확장자 보존) → 본이름이 비면 거절
function fileName(raw){
  if(!isStr(raw)||raw.length>1000)return {ok:false,msg:"파일 이름이 맞지 않습니다"};
  const s=raw.replace(/[\u0000-\u001f\u007f\/\\]/g,"").trim(),dot=s.lastIndexOf(".");
  const ext=dot>0?s.slice(dot+1):"";
  if(!ext||EXTS.indexOf(ext.toLowerCase())<0)return {ok:false,msg:"허용하는 형식이 아닙니다(한글·PDF·워드·엑셀·파워포인트·글·사진만)"};
  const base=Array.from(s.slice(0,dot)).slice(0,LIM.fileName-Array.from(ext).length-1).join("").trim();
  if(!base)return {ok:false,msg:"파일 이름이 비었습니다"};
  return {ok:true,name:base+"."+ext};
}
function cleanFile(x){
  if(!isObj(x)||!isStr(x.id)||!FID_RE.test(x.id)||!isStr(x.name)||!x.name||Array.from(x.name).length>LIM.fileName)return null;
  if(!isStr(x.cat)||x.cat.length>LIM.cat||!Number.isInteger(x.size)||x.size<1||x.size>LIM.file)return null;
  if(!isStr(x.by)||x.by.length>LIM.name||!isStr(x.at)||(x.at!==""&&!STAMP_RE.test(x.at)))return null;
  return {id:x.id,name:x.name,cat:x.cat,size:x.size,by:x.by,at:x.at};
}
function cleanCats(a,max){if(!Array.isArray(a))return [];const out=[],seen=new Set();
  for(const c of a.slice(0,200)){if(out.length>=max)break;if(!isStr(c)||!c||c.length>LIM.cat||seen.has(c))continue;seen.add(c);out.push(c);}
  return out;}
function fmtSize(n){return n<1024?n+"B":n<1048576?Math.max(1,Math.round(n/1024))+"KB":(n/1048576).toFixed(1).replace(/\.0$/,"")+"MB";}

// 서버 응답 판정: ok·net·auth·proto(판이 다름 — 보낼 목록은 그대로, "앱을 새로 고쳐 주세요" 띠)·reject(다시 보내도 안 됨)·retry(나중에 다시 — 서버가 바쁘거나 점검 중이면 서버 문구도)
// 판 확인은 다른 모든 판정보다 먼저(옛 서버의 거절 문구를 항목별 영구 거절로 받지 않음 — 설계 표 28·36)
function judge(res,shapeOk){
  // 옛 Apps Script 주소 — 보내지 않았음(새 서버 주소로 바꿀 때까지, 설계 10)
  // (다시 보낼 수 있는 실패와 같이 다룸 — 보낼 글·쓰던 내용은 그대로, 안내는 smsg)
  if(res&&res.kind==="old")return {k:"retry",old:true,msg:OLD_URL_MSG,busy:true,smsg:OLD_URL_MSG};
  if(!res||res.kind!=="resp")return {k:"net"};
  const b=res.body;if(res.status!==200||!isObj(b))return {k:"retry",msg:"서버 응답이 이상합니다"};
  // 판 번호가 다른 정수면 확정(hard) — 없거나 정수가 아니면 일시적인 이상 응답일 수 있음(BGSEND 감사 지적: 확정일 때만 조치 보내기를 끊고 새로 고칠 때까지 막음)
  if(b.proto!==PROTO)return Number.isInteger(b.proto)?{k:"proto",msg:PROTO_MSG,hard:true}:{k:"proto",msg:PROTO_MSG};
  if(b.ok===true){let good=false;try{good=meOk(b.me)&&(!shapeOk||!!shapeOk(b));}catch(e){}
    return good?{k:"ok",body:b,me:cleanMe(b.me)}:{k:"retry",msg:"서버 응답이 이상합니다"};}
  if(b.error==="auth")return {k:"auth"};
  const sm=cut(isStr(b.message)?b.message.trim():"",LIM.msg);
  // 글 쓰기 요청의 쓴 사람(who)이 지금 코드 주인과 다름 — 항목은 그대로 두고 목록을 받아 주인을 가림(감사 지적)
  if(b.error==="who")return {k:"who",msg:sm||"개인 코드의 주인이 바뀌었습니다"};
  if(b.error==="bad"||b.error==="forbidden")return {k:"reject",err:b.error,msg:sm||"서버가 받지 않았습니다"};
  if(b.error==="conflict"||b.error==="closed")return {k:"reject",err:b.error,msg:sm||"이미 기록이 있습니다",item:b.item};
  if(b.error==="busy")return {k:"retry",msg:"서버가 바쁩니다",busy:true,smsg:sm};
  if(b.error==="maint")return {k:"retry",msg:sm||"점검 중입니다",busy:true,maint:true,smsg:sm||"점검 중입니다"};
  return {k:"retry",msg:"서버 오류"};
}

// ── 받은 글(판 4 서버 모양) — 확인은 사감마다 한 건, 조치는 받는 사람마다 한 건(dones — 내용·사진 번호), 작성자의 끝냄은 글마다 한 건(close),
// 받는 사람(to)은 처음 받는 사람 + 더한 사람. 옛 빈 내용(예전 판 조치 완료)은 그대로 받음
function cleanAck(a){
  if(!isObj(a)||!isStr(a.sid)||!SID_RE.test(a.sid)||!isStr(a.at)||!STAMP_RE.test(a.at)||!isStr(a.name)||a.name.length>LIM.name)return null;
  return {sid:a.sid,name:a.name,at:a.at};
}
function cleanClose(d){
  if(!isObj(d)||!isStr(d.sid)||!SID_RE.test(d.sid)||!isStr(d.at)||!STAMP_RE.test(d.at)||!isStr(d.name)||d.name.length>LIM.name)return null;
  if(!isStr(d.memo)||d.memo.length>LIM.memo)return null;
  return {sid:d.sid,name:d.name,at:d.at,memo:d.memo};
}
// 조치 한 건 — 사진 번호는 3장까지·겹침 없음(볼 수 없는 사람에게는 서버가 빈 목록)
function cleanDone(d){const c=cleanClose(d);if(!c)return null;
  if(!Array.isArray(d.ph)||d.ph.length>LIM.photos||!d.ph.every((y,i)=>isStr(y)&&FID_RE.test(y)&&d.ph.indexOf(y)===i))return null;
  return Object.assign(c,{ph:d.ph.slice()});
}
function cleanDones(a){const out=[],seen=new Set();if(!Array.isArray(a))return out;
  for(const d of a.slice(0,LIM.dones)){const c=cleanDone(d);if(!c||seen.has(c.sid))continue;seen.add(c.sid);out.push(c);}
  return out;}
function cleanTo(a){const out=[],seen=new Set();if(!Array.isArray(a))return out;
  for(const t of a.slice(0,100)){if(!isObj(t)||!isStr(t.id)||!SID_RE.test(t.id)||seen.has(t.id)||!isStr(t.name)||t.name.length>LIM.name)continue;seen.add(t.id);out.push({id:t.id,name:t.name,on:t.on===true});}
  return out;}
function cleanAdds(a){const out=[];if(!Array.isArray(a))return out;
  for(const x of a.slice(0,LIM.to)){if(!isObj(x)||!isStr(x.at)||!STAMP_RE.test(x.at)||!Array.isArray(x.ids))continue;const ids=x.ids.filter(y=>isStr(y)&&SID_RE.test(y)).slice(0,LIM.to);if(ids.length)out.push({at:x.at,ids});}
  return out;}
function cleanItem(x){
  if(!isObj(x)||!isStr(x.id)||!HID_RE.test(x.id)||!isStr(x.at)||!STAMP_RE.test(x.at)||!isStr(x.sid)||!SID_RE.test(x.sid)||!isStr(x.body)||x.body.length>LIM.body)return null;
  if(!validDate(x.date)||!isStr(x.time)||!TIME_RE.test(x.time)||!isStr(x.place)||x.place.length>LIM.place||!isStr(x.name)||x.name.length>LIM.name)return null;
  const v=x.v===3?3:x.v===2?2:0;if(!v)return null;
  const bad=v===3&&x.bad===true,v3=v===3&&!bad;
  if(v3&&SCOPES.indexOf(x.scope)<0)return null;
  const acks=[],seen=new Set();
  if(Array.isArray(x.acks))for(const a of x.acks.slice(0,500)){const c=cleanAck(a);if(!c||seen.has(c.sid))continue;seen.add(c.sid);acks.push(c);}
  return {id:x.id,at:x.at,date:x.date,time:x.time,place:x.place,sid:x.sid,name:x.name,body:x.body,v,bad,scope:v3?x.scope:"",urgent:v3&&x.urgent===true,need:v3&&x.need===true,
    to:v3?cleanTo(x.to):[],adds:v3?cleanAdds(x.adds):[],acks,dones:v3?cleanDones(x.dones):[],close:v3?cleanClose(x.close):null,
    rev:Number.isInteger(x.rev)&&x.rev>=0?x.rev:0};
}
// 서버 응답의 글 — 볼 수 있는 범위·미조치 판단에 쓰는 칸이 모두 맞는 모양일 때만(하나라도 빠지면 그 응답은 받지 않고 받아 둔 목록을 그대로 — 감사 지적)
function itemOk(x){
  if(!cleanItem(x)||typeof x.bad!=="boolean"||typeof x.urgent!=="boolean"||typeof x.need!=="boolean"||!isStr(x.scope))return false;
  if(!Array.isArray(x.to)||!Array.isArray(x.adds)||!Array.isArray(x.acks))return false;
  if(cleanTo(x.to).length!==x.to.length||cleanAdds(x.adds).length!==x.adds.length||!x.acks.every(a=>!!cleanAck(a)))return false;
  if(!Array.isArray(x.dones)||x.dones.length>LIM.dones||!x.dones.every(d=>!!cleanDone(d)))return false;
  if(x.rev!==undefined&&!(Number.isInteger(x.rev)&&x.rev>=0))return false;
  return x.close===null||!!cleanClose(x.close);
}
function byAt(a,b){return a.at<b.at?1:a.at>b.at?-1:0;}
// 끝남 — 기록만으로(서버 recs_와 같은 계산): 작성자의 끝냄, 또는 받는 사람(처음 + 더한 사람) 모두의 조치(결정 12)
function closedOf(it){return !!it.close||(it.to.length>0&&it.to.every(t=>it.dones.some(d=>d.sid===t.id)));}
// 보낸 조치가 응답 글에 실제로 들었는지(BGSEND 4번) — 조치면 내 조치·같은 내용·같은 사진 장수, 끝내기면 내 끝냄·같은 내용.
// 내용은 앞뒤 빈칸만 뺀 원문 그대로 비교(새 서버는 시트가 없어 앞글자 막기를 하지 않음 — 작은따옴표를 떼지 않음, 설계 10)
function actLanded(item,op,sid,memo,n){const m=String(memo).trim();if(op==="act"){const d=item.dones.find(x=>x.sid===sid);return !!d&&d.memo===m&&d.ph.length===n;}
  return !!item.close&&item.close.sid===sid&&item.close.memo===m;}
function utf8Len(s){let n=0;for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);if(c<0x80)n++;else if(c<0x800)n+=2;else if(c>=0xd800&&c<0xdc00&&i+1<s.length){n+=4;i++;}else n+=3;}return n;}
// 미조치 — 판 3 정상·조치 필요·끝나지 않음
function isOpen(it){return it.v===3&&!it.bad&&it.need&&!closedOf(it);}
// 남길 글 — 미조치를 나이와 상관없이 먼저(최대 150), 그다음 최근 글로 채움(합계 400), 최신 먼저(서버 목록과 같은 기준 — 설계 표 18·20)
function keepList(items){const s=items.slice().sort(byAt);const open=s.filter(isOpen).slice(0,LIM.openMax);
  const keep=new Set(open.concat(s.filter(it=>!isOpen(it))).slice(0,LIM.cache).map(it=>it.id));return s.filter(it=>keep.has(it.id));}
function cleanList(items){
  if(!Array.isArray(items))return [];
  const out=[],seen=new Set();
  for(const x of items.slice(0,1000)){const c=cleanItem(x);if(!c||seen.has(c.id))continue;seen.add(c.id);out.push(c);}
  return keepList(out);
}
function cleanTeam(a){const out=[],seen=new Set();if(!Array.isArray(a))return out;
  for(const t of a.slice(0,LIM.team)){if(!isObj(t)||!isStr(t.id)||!SID_RE.test(t.id)||seen.has(t.id)||!isStr(t.name)||!t.name||t.name.length>LIM.name)continue;
    seen.add(t.id);out.push({id:t.id,name:t.name,team:TEAMS.indexOf(t.team)>=0?t.team:""});}
  const ids=sidSort(out.map(t=>t.id));return ids.map(id=>out.find(t=>t.id===id));}
// 자주 쓰는 문장 — 분류 10자·문장 100자·분류 8개·문장 40개(서버와 같은 한도, 화면에는 글자로만 — 규칙 s)
function cleanPhrases(a){const out=[],cats=new Set(),seen=new Set();if(!Array.isArray(a))return out;
  for(const p of a.slice(0,200)){if(out.length>=LIM.phCount)break;
    if(!isObj(p)||!isStr(p.cat)||!isStr(p.text))continue;const c=p.cat.trim(),t=p.text.trim();
    if(!c||!t||c.length>LIM.phCat||t.length>LIM.ph||seen.has(c+"\u0001"+t))continue;
    if(!cats.has(c)){if(cats.size>=LIM.phCats)continue;cats.add(c);}
    seen.add(c+"\u0001"+t);out.push({cat:c,text:t});}
  return out;}
// 받는 사람 ID(처음 받는 사람 + 더한 사람)
function rcpts(it){return it.v===3&&!it.bad?it.to.map(t=>t.id):[];}
// 글 쓰기의 받는 사람 — 서버 groupOf_와 같은 계산(전체 = 지금 명단 전원, 사감·교사 = 그 소속, 작성자 뺌 / 직접 = 고른 사람 중 지금 명단에 있는 사람)
function toOf(team,meId,scope,pick){
  if(scope==="직접"){const on=new Set(team.map(t=>t.id));return sidSort((Array.isArray(pick)?pick:[]).filter((id,i,a)=>id!==meId&&on.has(id)&&a.indexOf(id)===i));}
  if(SCOPES.indexOf(scope)<0)return null;
  return sidSort(team.filter(t=>t.id!==meId&&(scope==="전체"||t.team===scope)).map(t=>t.id));
}
// 한글 받침에 맞춘 "와/과"
function wa(s){const c=s.charCodeAt(s.length-1);return c>=0xac00&&c<=0xd7a3&&(c-0xac00)%28?"과":"와";}

// 보낼 항목이 지금 연결 것인지 — 서버 주소 지문과 사감 ID가 둘 다 같을 때만 "mine", 다르면 "other"(못 보낸 글로), 아직 모르면 "wait"
function bindOf(x,cid,sv,me){
  if(!sv||!me)return "wait";
  return x.sv===sv&&x.me===me.id?"mine":"other";
}

// 받아 둔 목록 + 아직 못 보낸 내 항목을 합친 화면용 목록(보내는 중 글에는 보낼 목록 순번 seq)
// 최근 14일 + 미조치(나이 상관없이 — 설계 표 19) + 조치 칸이 열린 글 keep(끝나도 적던 내용이 사라지지 않게 — 제미나이 지적)
function mergeView(cache,box,cid,me,now,sv,keep){
  const from=kstStamp(now-LIM.listDays*DAY_MS);
  const team=cache&&Array.isArray(cache.team)?cache.team:[];
  const nameOf=id=>{const t=team.find(y=>y.id===id);return t?t.name:"";};
  let items=(cache&&Array.isArray(cache.items)?cache.items:[]).filter(it=>it.at>=from||isOpen(it)||(!!keep&&it.id===keep))
    .map(it=>Object.assign({},it,{acks:it.acks.map(a=>Object.assign({},a)),dones:it.dones.map(d=>Object.assign({},d,{ph:d.ph.slice()})),close:it.close?Object.assign({},it.close):null}));
  (Array.isArray(box)?box:[]).forEach((x,i)=>{
    if(bindOf(x,cid,sv,me)!=="mine")return;
    const d=x.data;
    if(x.op==="withdraw"){items=items.filter(it=>it.id!==x.id);return;}
    if(x.op==="post"){if(items.some(it=>it.id===x.id))return;
      items.push({id:x.id,at:kstStamp(x.at),date:d.date,time:d.time,place:d.place.trim(),sid:me?me.id:"",name:me?me.name:"나",body:d.body,v:3,bad:false,scope:d.scope,urgent:d.urgent,need:d.need,
        to:d.to.map(id=>({id,name:nameOf(id),on:true})),adds:[],acks:[],dones:[],close:null,pending:true,seq:i});return;}
    // 판 4 전에 남은 조치 완료(kind done)는 보내지 않고 못 보낸 글로 옮김 — 화면에 보내는 중으로 그리지 않음
    if(x.op==="ack"&&d.kind==="ack"){const it=items.find(i2=>i2.id===x.id);const sid=me?me.id:"",name=me?me.name:"나";if(!it)return;
      if(!it.acks.some(a=>a.sid===sid))it.acks.push({sid,name,at:kstStamp(x.at),pending:true});}
  });
  items.sort(byAt);
  return items;
}
// 나에게 온 확인 안 한 글 — 칩·"나에게"·툴바·켤 때 알림이 모두 이 함수 하나(규칙 r).
// 판 3: 내가 받는 사람이고 내 확인이 없음(조치 완료·날짜와 상관없음). 옛 글: 작성자 말고 모두, 7일 안, 내 확인이 없음(설계 표 33)
function isUnread(it,me,now){
  if(!me||it.pending||it.sid===me.id)return false;
  if(it.acks.some(a=>a.sid===me.id))return false;
  if(it.v===3)return rcpts(it).indexOf(me.id)>=0;
  return stampMs(it.at)>=now-LIM.unreadDays*DAY_MS;
}

// 보낼 목록 한 항목의 모양 검사 — 연결 번호·서버 주소 지문·사감 ID 필수, 글은 20자 번호·범위·받는 사람·긴급·조치 필요, [다시 쓰기] 글은 원문 표시(from)
function validOx(x){
  if(!isObj(x)||!isStr(x.id)||!HID_RE.test(x.id)||!isStr(x.cf)||!ID20_RE.test(x.cf)||!isObj(x.data)||x.data.id!==x.id)return false;
  if(!Number.isInteger(x.tries)||x.tries<0||!okMs(x.at))return false;
  if(!isStr(x.me)||!SID_RE.test(x.me)||!isStr(x.sv)||!SV_RE.test(x.sv))return false;
  if(x.from!==undefined&&!(isObj(x.from)&&isStr(x.from.id)&&HID_RE.test(x.from.id)&&okMs(x.from.at)))return false;
  if(x.firstFail!==undefined&&!okMs(x.firstFail))return false;
  if(x.msg!==undefined&&!isStr(x.msg))return false;
  if(x.att!==undefined&&x.att!==true)return false;
  const d=x.data;
  if(x.op==="post"){if(x.oid!=="p:"+x.id||!ID20_RE.test(x.id)||!isStr(d.body)||!isStr(d.date)||!isStr(d.time)||!isStr(d.place))return false;
    if(SCOPES.indexOf(d.scope)<0||typeof d.urgent!=="boolean"||typeof d.need!=="boolean"||!Array.isArray(d.to)||!d.to.length||d.to.length>50)return false;
    return d.to.every(y=>isStr(y)&&SID_RE.test(y))&&sidSort(d.to).join(",")===d.to.join(",")&&new Set(d.to).size===d.to.length;}
  if(x.op==="ack")return (d.kind==="ack"||d.kind==="done")&&x.oid===`a:${x.id}:${d.kind}`&&(d.memo===undefined||isStr(d.memo));
  if(x.op==="withdraw")return x.oid==="w:"+x.id;
  return false;
}
// 옛 판(v2) 보낼 목록 항목 — 옮기기 전 모양 검사(글에 범위·받는 사람이 없음)
function validOx2(x){
  if(!isObj(x)||!isStr(x.id)||!HID_RE.test(x.id)||!isObj(x.data)||x.data.id!==x.id||!isStr(x.me)||!SID_RE.test(x.me)||!isStr(x.sv)||!SV_RE.test(x.sv))return false;
  if(!Number.isInteger(x.tries)||x.tries<0||!okMs(x.at)||(x.firstFail!==undefined&&!okMs(x.firstFail)))return false;
  const d=x.data;
  if(x.op==="post")return x.oid==="p:"+x.id&&ID20_RE.test(x.id)&&isStr(d.body)&&isStr(d.place);
  if(x.op==="ack")return (d.kind==="ack"||d.kind==="done")&&x.oid===`a:${x.id}:${d.kind}`&&(d.memo===undefined||isStr(d.memo));
  if(x.op==="withdraw")return x.oid==="w:"+x.id;
  return false;
}
// 못 보낸 글 한 항목 — 글은 원문 전체·근무지, 확인·삭제는 종류만(남의 글 본문은 남기지 않음 — 설계 표 26), 연결 번호(cid)로 묶음
function validFail(e){
  if(!isObj(e)||!isStr(e.id)||!HID_RE.test(e.id)||!isStr(e.msg)||!okMs(e.at))return false;
  if(e.cid!==undefined&&!(isStr(e.cid)&&ID20_RE.test(e.cid)))return false;
  if(e.own!==undefined&&e.own!=="sid"&&e.own!=="none")return false;
  if(e.op==="post")return isStr(e.body)&&e.body.length<=LIM.body&&isStr(e.place)&&e.place.length<=LIM.place&&(e.chk===undefined||okMs(e.chk));
  // 조치 완료 기록은 내가 쓴 내용(memo)을 그대로 남김(설계 7)
  if(e.op==="ack")return (e.kind==="ack"||e.kind==="done")&&isStr(e.snip)&&(e.memo===undefined||(isStr(e.memo)&&e.memo.length<=LIM.memo));
  if(e.op==="withdraw")return isStr(e.snip);
  return false;
}

// 브라우저에서 쓰는 환경(시험에서는 가짜 환경을 넣음)
function browserEnv(win){
  const ls=()=>win.localStorage;
  const cr=()=>win.crypto;
  return {
    store:{get:k=>ls().getItem(k),set:(k,v)=>ls().setItem(k,v),remove:k=>ls().removeItem(k)},
    fetch:(u,o)=>win.fetch(u,o), now:()=>Date.now(), mono:()=>{const q=win.performance;return q&&typeof q.now==="function"?q.now():NaN;},
    setTimeout:(f,ms)=>win.setTimeout(f,ms),clearTimeout:t=>win.clearTimeout(t),setInterval:(f,ms)=>win.setInterval(f,ms),clearInterval:t=>win.clearInterval(t),
    AbortController:win.AbortController||null, doc:win.document||null,
    confirm:m=>win.confirm(m),alert:m=>win.alert(m),prompt:(m,d)=>win.prompt(m,d),
    notify:m=>{if(typeof win.toast==="function")win.toast(m);else win.alert(m);},
    locks:win.navigator&&win.navigator.locks&&typeof win.navigator.locks.request==="function"?win.navigator.locks:null,
    listen:f=>{win.addEventListener("storage",f);return ()=>{win.removeEventListener("storage",f);};},
    // 탭 사이 방송(인증이 막힌 연결 알림 — 저장 공간을 쓰지 않음)
    bc:typeof win.BroadcastChannel==="function"?name=>new win.BroadcastChannel(name):null,
    showOv:id=>{if(typeof win.showOv==="function")win.showOv(id);else{const e=win.document.getElementById(id);if(e)e.classList.add("show");}},
    closeOv:id=>{if(typeof win.closeOv==="function")win.closeOv(id);else{const e=win.document.getElementById(id);if(e)e.classList.remove("show");}},
    // 영숫자 난수 20자(글·올리기 번호)
    randomId:()=>{const A="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";let s="";
      while(s.length<20){const r=new Uint8Array(32);cr().getRandomValues(r);for(const v of r){if(v<248&&s.length<20)s+=A[v%62];}}return s;},
    sha256:x=>Promise.resolve().then(()=>cr().subtle.digest("SHA-256",isStr(x)?new win.TextEncoder().encode(x):x))
      .then(h=>Array.from(new Uint8Array(h),v=>v.toString(16).padStart(2,"0")).join("")),
    readFile:f=>Promise.resolve().then(()=>f.arrayBuffer()).then(b=>new Uint8Array(b)),
    // 조치 사진 — 고른 사진을 JPEG로 다시 그려 1.5MB 안으로(긴 변 1600 품질 0.8부터 차례로 줄임), 못 줄이면 null. 원본·결과는 저장하지 않음
    shrinkPhoto:f=>Promise.resolve().then(async()=>{const bmp=await win.createImageBitmap(f);
      try{for(const [px,q] of [[1600,0.8],[1600,0.6],[1200,0.6],[1000,0.5]]){
          const s=Math.min(1,px/Math.max(bmp.width,bmp.height)),w=Math.max(1,Math.round(bmp.width*s)),h=Math.max(1,Math.round(bmp.height*s));
          const c=win.document.createElement("canvas");c.width=w;c.height=h;const g=c.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,w,h);g.drawImage(bmp,0,0,w,h);
          const b=await new Promise(r=>c.toBlob(r,"image/jpeg",q));
          if(b&&b.size<=LIM.photo)return new Uint8Array(await b.arrayBuffer());}
        return null;}finally{try{bmp.close();}catch(e){}}}),
    // 사진 미리보기·보기 — 이 화면에서만 쓰는 임시 주소(닫을 때 지움)
    photoUrl:bytes=>win.URL.createObjectURL(new win.Blob([bytes],{type:"image/jpeg"})),
    dropUrl:u=>{win.URL.revokeObjectURL(u);},
    // 받은 파일은 내려받기로만 — 앱 안에서 열거나 그 주소로 이동하지 않음(규칙 j), 주소는 1분 뒤 해제
    save:(bytes,name)=>{const d=win.document;const u=win.URL.createObjectURL(new win.Blob([bytes],{type:"application/octet-stream"}));
      const a=d.createElement("a");a.href=u;a.download=name;a.rel="noopener";a.style.display="none";d.body.appendChild(a);
      try{a.click();}finally{a.remove();win.setTimeout(()=>{try{win.URL.revokeObjectURL(u);}catch(e){}},LIM.revoke);}return true;}
  };
}

function create(env){
  const S={cfg:null,on:false,gen:0,agen:0,cid:"",runKey:"",box:[],cl:null,sv:"",started:false,timer:null,timers:new Set(),visH:null,tseq:0,stOff:null,inflight:new Set(),syncing:null,syncGen:-1,again:false,
    lastOk:0,lastErr:"",lastFetchAt:0,cache:null,me:null,authBlocked:"",protoBad:false,protoHard:false,cutSeq:0,popKey:"",popTries:0,alerted:false,
    tab:"post",filter:"all",pick:"",q:"",exp:new Set(),add:null,phCat:"",caret:false,draft:null,draftWarn:"",posting:false,tmpCid:null,cmsg:"",F:freshF(),fgen:0,held:null,bc:null,act:null,view:null,wgen:0,dropped:new Set(),whoHold:"",failOpen:new Set()};
  function freshF(){return {cats:[],old:[],oldMore:false,cat:"",items:[],next:"",loaded:false,load:0,msg:"",busy:"",att:null};}

  // ── 저장소: 읽기 실패(undefined)와 없음(null)을 구분, 쓰기는 다시 읽어 확인 ──
  function rd(k){try{const v=env.store.get(k);return v==null?null:v;}catch(e){return undefined;}}
  function wr(k,v){try{env.store.set(k,v);return env.store.get(k)===v;}catch(e){return false;}}
  function rm(k){try{env.store.remove(k);return env.store.get(k)==null;}catch(e){return false;}}
  function readCfg(){return fillCid(parseCfg(rd(K.cfg)));}
  // 연결 번호가 없는 설정(옛 판)은 처음 읽을 때 만들어 저장(옛 받아 둔 목록을 비워서라도) — 저장하지 못하면 이 창에서만 쓰는 번호를 그 주소·코드에
  // 묶어 계속 씀(읽을 때마다 새 번호면 설정이 바뀐 것으로 보고 다시 켜기를 끝없이 되풀이함), 받아 둔 목록은 다음에 다시 받음
  function fillCid(c){if(ready(c)&&!c.cid&&S.tmpCid&&S.tmpCid.k===c.url+"\n"+c.code)c.cid=S.tmpCid.cid;return c;}
  function loadCfg(){const c=readCfg();if(ready(c)&&!c.cid){const id=newId();if(id){c.cid=id;S.tmpCid=wrKeep(K.cfg,JSON.stringify(c))?null:{k:c.url+"\n"+c.code,cid:id};}}S.cfg=c;return c;}
  function say(m){try{env.notify(m);}catch(e){}}
  function ask(m){try{return !!env.confirm(m);}catch(e){return false;}}
  function alertMsg(m){try{env.alert(m);}catch(e){}}
  function alertOnce(m){if(S.alerted)return;S.alerted=true;alertMsg(m);}
  function newId(){let id="";try{id=env.randomId();}catch(e){id="";}return isStr(id)&&ID20_RE.test(id)?id:"";}

  // 받아 둔 목록 — 지금 연결 번호·주소의 것만, 인증이 막힌 연결이면 열지 않고 지움(설계 표 22·24)
  function loadCache(){const c=parseJson(rd(K.cache));if(!isObj(c)||c.cid!==S.cid||c.u!==S.cfg.url||!meOk(c.me))return null;
    if(rd(K.block)===S.cid){rmCaches();return null;}
    return {cid:c.cid,u:c.u,me:cleanMe(c.me),items:cleanList(c.items),team:cleanTeam(c.team),phrases:cleanPhrases(c.phrases),openMore:c.openMore===true,at:okMs(c.at)?c.at:0};}
  // 저장했거나(지금 것) 지웠으면 true — 둘 다 못 하면 옛 목록이 남았을 수 있음
  function saveCache(){if(!S.cache)return false;S.cache.me=S.me;return wr(K.cache,JSON.stringify(S.cache))||rm(K.cache);}
  // 인증 실패 — 받아 둔 목록을 먼저 지워 자리를 만든 뒤 막힌 연결 번호를 적음(다시 켜도 열지 않음·다른 탭도 멈춤 — 설계 표 21·22.
  // 목록이 저장 공간을 채우고 있으면 표시를 먼저 쓰다 실패해 다른 탭이 알림을 못 받음)
  // 막힌 연결 번호는 저장소 표시와 탭 사이 방송(저장 공간을 쓰지 않음) 두 길로 알림 — 둘 다 못 하면 다른 창을 닫아 달라고 알림(감사 지적)
  function wipeCache(cid){S.cache=null;const gone=rmCaches();
    if(cid){const a=wrKeep(K.block,cid),b=tell({t:"block",cid});if(!a&&!b)say("다른 창에 알리지 못했습니다 — 관리일지 창이 여럿이면 모두 닫았다가 다시 열어 주세요");}
    return gone;}
  function tell(m){try{if(S.bc){S.bc.postMessage(m);return true;}if(env.bc){const c=env.bc("handover");c.postMessage(m);c.close();return true;}}catch(e){}return false;}
  // 저장 공간이 모자랄 때 가장 덜 중요한 받아 둔 목록부터 비움(일지·보낼 목록 저장을 위해 — 꺼져 있어도 지우기만 함).
  // 저장소에서만 지우고 화면의 목록·팀 명단은 남김(글 쓰기의 받는 사람 계산이 명단을 씀 — 끊긴 채로도 이어 쓸 수 있게)
  function freeSpace(){return rmCaches();}
  // 받아 둔 목록 — 지금 열쇠(v3)와 옛 열쇠(v1·v2)를 모두 지움(지우는 길마다 이 함수 하나 — 설계 7). 지금 열쇠를 지웠으면 true
  function rmCaches(){rm(K.cache1);rm(K.cache2);return rm(K.cache);}
  function wrKeep(k,v){return wr(k,v)||(freeSpace()&&wr(k,v));}

  // ── 보낼 목록(outbox)·못 보낸 글: 읽고 고치는 일은 모두 탭 사이 잠금(handover-outbox) 안에서 ──
  // 잠금이 없는 브라우저는 하지 않음(보낼 목록·못 보낸 글을 고치지 않는 읽기 전용), 잠금이 고장 나면 하지 않음(이미 돌았으면 그 결과)
  function withBox(fn){const L=env.locks;let ran=false,out;const run=()=>{ran=true;out=fn();return out;};
    if(!L)return Promise.resolve(undefined);
    let p;try{p=L.request("handover-outbox",run);}catch(e){return Promise.resolve(undefined);}
    return Promise.resolve(p).then(()=>out,()=>ran?out:undefined);}
  function peekOutbox(){const a=parseJson(rd(K.outbox));if(!Array.isArray(a))return [];const seen=new Set(),out=[];
    for(const x of a){if(validOx(x)&&!seen.has(x.oid)){seen.add(x.oid);out.push(x);}}return out;}
  function readOutbox(){
    const raw=rd(K.outbox);if(raw===undefined){alertOnce(READ_FAIL);return null;}if(raw===null)return [];
    const arr=parseJson(raw);const good=[],bad=[];
    if(!Array.isArray(arr))bad.push(raw);
    else{const seen=new Set();for(const x of arr){if(validOx(x)&&!seen.has(x.oid)){seen.add(x.oid);good.push(x);}
      else bad.push(rawOf(x));}}
    if(!bad.length){S.box=good;return good;}
    if(!keepBad(bad)||!writeBox(good)){alertOnce(READ_FAIL);return null;}
    say("못 보낸 글 일부가 깨져 따로 보관했습니다 — 급한 일은 말로 전달하세요");
    S.box=good;return good;
  }
  function rawOf(x){let s;try{s=JSON.stringify(x);}catch(e){s=undefined;}return s===undefined?String(x):s;}
  // 깨진 항목은 지우지 않고 따로 보관(원문 그대로)
  function keepBad(strs){const prevRaw=rd(K.bad);if(prevRaw===undefined)return false;
    let prev=prevRaw===null?[]:parseJson(prevRaw);if(!Array.isArray(prev))prev=[{at:0,raw:prevRaw}];
    const now=env.now();return wrKeep(K.bad,JSON.stringify(prev.concat(strs.map(r=>({at:now,raw:r})))));}
  // 옛 판(v1) 보낼 항목 → 못 보낸 글 한 건(원문 전체, 자동으로 보내지 않음 — 결정 11), 모양을 모르면 null
  function oldEntry(x,at,cid){if(!isObj(x)||!isStr(x.id)||!HID_RE.test(x.id)||!isObj(x.data))return null;
    const base={id:x.id,at,oid:"v1:"+(isStr(x.oid)?x.oid:x.op+":"+x.id),sv:"",sid:isStr(x.me)?x.me:"",cid};
    if(x.op==="post"&&isStr(x.data.body))return Object.assign({op:"post",body:cut(x.data.body,LIM.body),place:cut(isStr(x.data.place)?x.data.place:"",LIM.place),
      msg:"예전 판에서 보내지 못한 글입니다 — 받는 사람을 골라 다시 쓰거나 버려 주세요"},base);
    const t={snip:"",msg:"예전 판에서 보내지 못한 것입니다 — 목록에서 다시 누르거나 버려 주세요"};
    if(x.op==="ack"&&(x.data.kind==="ack"||x.data.kind==="done")){const m=memoOf(x);
      return Object.assign({op:"ack",kind:x.data.kind},t,base,m,m.memo?{own:SID_RE.test(base.sid)?"sid":"none"}:{});}
    if(x.op==="withdraw")return Object.assign({op:"withdraw",kind:""},t,base);
    return null;}
  // 옛 열쇠 옮기기(보낼 목록 잠금 안) — 못 보낸 글에 적고 나서 옛 열쇠를 지움, 지우지 못해 다시 옮겨도 같은 항목(oid)은 한 번만
  function migrateV1(cid){const raw=rd(K.outbox1);if(raw===undefined||raw===null)return;
    const f=readFailed2();if(!f)return;
    const a=parseJson(raw),have=new Set(f.filter(isObj).map(e=>e.oid)),now=env.now(),add=[],bad=Array.isArray(a)?[]:[raw];
    const haveE=new Map(f.filter(isObj).map(e=>[e.oid,e]));
    (Array.isArray(a)?a:[]).forEach((x,i)=>{const e=oldEntry(x,now+i,cid);if(!e){bad.push(rawOf(x));return;}
      if(!have.has(e.oid)){have.add(e.oid);haveE.set(e.oid,e);add.push(e);}else if(!sameF(haveE.get(e.oid),e))bad.push(rawOf(x));});
    if(add.length&&!wrKeep(K.failed2,JSON.stringify(f.concat(add))))return;
    if(bad.length&&!keepBad(bad))return;
    rm(K.outbox1);
    if(add.length)say(`예전 판에서 보내지 못한 것 ${add.length}건을 '못 보낸 글'로 옮겼습니다 — 업무 공유에서 확인하세요`);}
  // 옮긴 것이 같은 항목인지 — 번호만이 아니라 쓴 사람(서버 주소 지문·사감 ID)·작업·내용까지(감사 지적)
  function sameF(z,e){return isObj(z)&&z.oid===e.oid&&z.op===e.op&&z.sv===e.sv&&z.sid===e.sid&&
    (e.op==="post"?z.body===e.body&&z.place===e.place:z.kind===e.kind&&(isStr(z.memo)?z.memo:"")===(isStr(e.memo)?e.memo:""));}
  function sameB(y,x){return isObj(y)&&y.oid===x.oid&&y.op===x.op&&y.sv===x.sv&&y.me===x.me&&
    (x.op!=="ack"||(isObj(y.data)&&y.data.kind===x.data.kind&&(isStr(y.data.memo)?y.data.memo:"")===(isStr(x.data.memo)?x.data.memo:"")));}
  // 판 3으로 옮기기(보낼 목록 잠금 안 — 설계 E·표 30·31): 옛 v2 보낼 목록의 글은 받는 사람이 없어 보내지 않고 못 보낸 글로(원래 번호 그대로 —
  // 서버에 닿았을 수 있는 글은 첫 판 3 목록에서 확인), 확인·조치 완료·삭제는 v3로 옮겨 그대로 보냄. 옛 항목은 쓴 사람(서버 주소 지문·사감 ID)을 알므로
  // 못 보낸 글의 연결 번호는 어느 연결과도 같지 않은 새 번호 — 그 사람으로 확인될 때만 보임(전환 때의 연결로 묶지 않음 — 감사 지적).
  // 목적지에 같은 번호가 이미 있으면 쓴 사람·내용까지 같을 때만 옮긴 것으로 봄(같은 글에 다른 사람이 누른 확인이면 이 항목은 못 보낸 글로).
  // 목적지에 쓰고 다시 읽어 쓴 사람·내용까지 확인한 뒤에만 원본에서 지우고, 못 보낸 글·보낼 목록이 가득 차면 그 항목은 원본에 남겨
  // 자리가 나면 다시 옮김(동기화마다·못 보낸 글을 버릴 때 — 결정 14)
  function migrateV2(cid){const raw=rd(K.outbox2);if(raw===undefined||raw===null)return;
    const a=parseJson(raw);
    if(!Array.isArray(a)){if(keepBad([raw]))rm(K.outbox2);return;}
    const f=readFailed2();if(!f)return;const box=readOutbox();if(!box)return;
    const haveF=new Map(f.filter(isObj).map(e=>[e.oid,e])),haveB=new Map(box.map(x=>[x.oid,x])),now=env.now(),toF=[],toB=[],bad=[],left=[];
    const fresh=()=>newId()||"Z".repeat(20);
    let total=f.length,posts=failedPosts(f),n=box.filter(y=>y.op!=="withdraw").length,all=box.length;
    a.forEach((x,i)=>{
      if(!validOx2(x)){bad.push(rawOf(x));return;}
      if(x.op==="post"){const oid="v2:"+x.oid,e0=haveF.get(oid);
        const e={op:"post",id:x.id,body:cut(x.data.body,LIM.body),place:cut(x.data.place,LIM.place),msg:"받는 사람을 골라 다시 써 주세요",at:now+i,oid,sv:x.sv,sid:x.me,cid:fresh()};
        if(e0){if(!sameF(e0,e))left.push(x);return;}
        if(total>=LIM.failed||posts>=LIM.failedPosts){left.push(x);return;}
        if(x.att||x.tries>0||x.firstFail!==undefined)e.chk=x.at;
        toF.push(e);haveF.set(oid,e);total++;posts++;return;}
      const y0=haveB.get(x.oid);
      if(y0){if(sameB(y0,x))return;
        const oid="v2:"+x.oid,e0=haveF.get(oid);
        const e=Object.assign({op:x.op,id:x.id,kind:x.op==="ack"?x.data.kind:"",snip:"",msg:"보내지 못했습니다 — 목록에서 다시 누르거나 버려 주세요",at:now+i,oid,sv:x.sv,sid:x.me,cid:fresh()},memoOf(x));
        if(e0){if(!sameF(e0,e))left.push(x);return;}
        if(total>=LIM.failed){left.push(x);return;}
        toF.push(e);haveF.set(oid,e);total++;return;}
      if(x.op==="withdraw"?all>=LIM.outboxWd:n>=LIM.outbox){left.push(x);return;}
      const y={oid:x.oid,op:x.op,id:x.id,cf:cid,sv:x.sv,me:x.me,data:x.op==="ack"?{id:x.id,kind:x.data.kind,memo:isStr(x.data.memo)?x.data.memo:""}:{id:x.id},at:x.at,tries:x.tries};
      if(x.firstFail!==undefined)y.firstFail=x.firstFail;
      toB.push(y);haveB.set(x.oid,y);all++;if(x.op!=="withdraw")n++;});
    if(toF.length&&!wrKeep(K.failed2,JSON.stringify(f.concat(toF))))return;
    if(toB.length&&!writeBox(box.concat(toB)))return;
    const f2=readFailed2()||[],b2=peekOutbox();
    if(!toF.every(e=>f2.some(z=>sameF(z,e)))||!toB.every(y=>b2.some(z=>sameB(z,y))))return;
    S.box=b2;
    if(bad.length&&!keepBad(bad))return;
    if(left.length){if(left.length<a.length&&!wrKeep(K.outbox2,JSON.stringify(left)))return;}else if(!rm(K.outbox2))return;
    const moved=toF.filter(e=>e.op==="post").length;
    if(moved)say(`예전 판에서 보내지 못한 글 ${moved}건을 '못 보낸 글'로 옮겼습니다 — 받는 사람을 골라 다시 써 주세요`);}
  // 옛 판에서 아직 옮기지 못한 글 수(못 보낸 글이 가득 참 — 하나를 버리면 옮김, 결정 14)
  function leftV2(){const a=parseJson(rd(K.outbox2));return Array.isArray(a)?a.filter(validOx2).length:0;}
  // 옛 초안(v1)은 본문·근무지·번호만 v2로(받는 사람은 비움) — 글 쓰기 잠금 안에서(옛 판 탭이 쓰는 중이면 하지 않음). 옛 초안은 옮긴 뒤 다시 읽어
  // 그사이 바뀌지 않았을 때만 지우고, 이미 v2 초안이 있으면 같은 번호·같은 내용일 때만 옛것을 지움(감사 지적)
  function migrateDraft(cid){const r1=rd(K.draft1);if(r1===undefined||r1===null)return;
    const d1=parseJson(r1);if(!isObj(d1)||!isStr(d1.id)||!ID20_RE.test(d1.id)||!isStr(d1.body))return;
    const body=cut(d1.body,LIM.body),place=cut(isStr(d1.place)?d1.place:"",LIM.place);
    const cur=rd(K.draft);if(cur===undefined)return;
    if(cur!==null){const d2=parseJson(cur);if(isObj(d2)&&d2.id===d1.id&&d2.body===body&&d2.place===place&&rd(K.draft1)===r1)rm(K.draft1);return;}
    const from=isObj(d1.from)&&isStr(d1.from.id)&&HID_RE.test(d1.from.id)&&okMs(d1.from.at)?{id:d1.from.id,at:d1.from.at}:null;
    const d2={id:d1.id,body,place,scope:"",pick:[],urgent:false,need:false,from,cid};
    if(wrKeep(K.draft,JSON.stringify(d2))&&rd(K.draft1)===r1)rm(K.draft1);}
  // 판 바꿈 전에 남은 못 보낸 글은 지금 연결 것으로 보고(결정 12) — 쓴 사람(서버 주소 지문·사감 ID)이 적힌 것은 어느 연결과도 같지 않은 새 번호
  // (그 사람으로 확인될 때만 보임 — 전환 때의 연결로 묶지 않음, 감사 지적). 확인·삭제 기록에 남은 남의 글 앞 40자는 지움(설계 표 26 — 지우지 못해도 화면에는 그리지 않음)
  function stampOld(cid){const f=readFailed2(),who=e=>isStr(e.sv)&&SV_RE.test(e.sv)&&isStr(e.sid)&&SID_RE.test(e.sid);
    if(f&&f.some(e=>isObj(e)&&(e.cid===undefined||(e.op!=="post"&&isStr(e.snip)&&e.snip)))){
      wrKeep(K.failed2,JSON.stringify(f.map(e=>!isObj(e)?e:Object.assign({},e,e.cid===undefined?{cid:who(e)?newId()||"Z".repeat(20):cid}:{},e.op!=="post"&&isStr(e.snip)&&e.snip?{snip:""}:{}))));}
    const a=parseJson(rd(K.failed));
    if(Array.isArray(a)&&a.some(x=>isObj(x)&&x.op!=="post"&&isStr(x.snip)&&x.snip))wrKeep(K.failed,JSON.stringify(a.map(x=>isObj(x)&&x.op!=="post"?Object.assign({},x,{snip:""}):x)));}
  function writeBox(arr){return arr.length?wrKeep(K.outbox,JSON.stringify(arr)):rm(K.outbox);}
  function editNow(fn){const box=readOutbox();if(box===null)return {ok:false,changed:false};let next;
    try{next=fn(box.slice());}catch(e){return {ok:false,changed:false};}
    if(next==null)return {ok:true,changed:false};if(!writeBox(next))return {ok:false,changed:false};S.box=next;return {ok:true,changed:true};}
  function editOutbox(fn){return withBox(()=>editNow(fn)).then(r=>r||{ok:false,changed:false});}
  // 글 쓰기 잠금 안에서 한 번 — 이 창이 쓰는 중이면 바로, 다른 창이 쓰는 중이면 하지 않음(다음 기회에)
  function withCompose(fn){const L=env.locks;if(!L)return Promise.resolve();if(S.cl)return Promise.resolve().then(fn).catch(()=>{});
    try{return Promise.resolve(L.request("handover-compose",{ifAvailable:true},lock=>{if(lock)return fn();})).catch(()=>{});}catch(e){return Promise.resolve();}}
  // 다른 창이 보낼 목록을 바꿨을 때·켤 때·동기화마다 — 잠금 안에서 다시 읽어 화면 사본을 새로. 옮기기는 시작할 때의 켜기 세대·연결 번호가 잠금을 잡은
  // 뒤에도 같을 때만(기다리는 사이 끄거나 코드를 바꾸면 하지 않음 — 감사 지적)
  function loadBox(){const gen=S.gen,cid=S.cid,live=()=>S.on&&S.gen===gen&&S.cid===cid&&!!cid;
    return withBox(()=>{if(!live())return false;migrateV1(cid);migrateV2(cid);stampOld(cid);readOutbox();return true;})
      .then(()=>withCompose(()=>{if(!live())return;migrateDraft(cid);keepHeld();})).then(()=>{refreshUI();});}
  // 넣기 — 넣고 쓴 뒤 같은 잠금 안에서 다시 읽어 들어갔는지 확인. 같은 글인지는 처음 값 전부로(설계 표 32)
  function sameAdd(y,x){const a=y.data,b=x.data;return y.sv===x.sv&&y.me===x.me&&(x.op!=="ack"||a.memo===b.memo)&&
    (x.op!=="post"||(a.body===b.body&&a.place===b.place&&a.scope===b.scope&&a.to.join(",")===b.to.join(",")&&a.urgent===b.urgent&&a.need===b.need));}
  function oxAdd(x){let res="fail";
    return withBox(()=>{const r=editNow(box=>{const y=box.find(z=>z.oid===x.oid);if(y){res=sameAdd(y,x)?"dup":"conflict";return null;}
        if(box.filter(y=>y.op!=="withdraw").length>=LIM.outbox){res="full";return null;}
        box.push(x);res="ok";return box;});
      if(!r.ok)return "fail";
      if(res==="ok"||res==="dup"){const now=peekOutbox();S.box=now;if(!now.some(y=>y.oid===x.oid))return "fail";}
      return res;}).then(v=>v||"fail");}
  // 보내기 시작 표식 — 표식 없이 남은 글은 서버에 간 적이 없으므로 삭제할 때 목록에서 그냥 지움
  function markAtt(oid){let ok=false;return editOutbox(box=>{const y=box.find(z=>z.oid===oid);if(!y)return null;ok=true;if(y.att)return null;y.att=true;return box;})
    .then(r=>r.ok&&ok);}
  function oxRemove(oid){return editOutbox(box=>{const i=box.findIndex(x=>x.oid===oid);if(i<0)return null;box.splice(i,1);return box;});}
  function bump(oid,msg){return editOutbox(box=>{const x=box.find(y=>y.oid===oid);if(!x)return null;x.tries+=1;if(x.firstFail===undefined)x.firstFail=env.now();x.msg=cut(String(msg||""),LIM.msg);return box;});}

  // 못 보낸 글(v2) — 사용자가 버릴 때까지 지우지 않음(규칙 m). 옛 v1(앞 40자)은 보이기·지우기만
  function readFailed(){const raw=rd(K.failed);if(raw===undefined)return null;const a=parseJson(raw);if(!Array.isArray(a))return [];
    return a.filter(x=>isObj(x)&&isStr(x.op)&&isStr(x.id)&&isStr(x.msg)&&isStr(x.snip));}
  function clearFailed(){return rm(K.failed);}
  // 깨진 목록은 null(덮어쓰지 않음), 모양을 모르는 항목은 그대로 남김(보이지만 않음)
  function readFailed2(){const raw=rd(K.failed2);if(raw===undefined)return null;if(raw===null)return [];const a=parseJson(raw);return Array.isArray(a)?a:null;}
  function failedPosts(f){return f.filter(e=>validFail(e)&&e.op==="post").length;}
  // 못 보낸 글 기록 — 글은 원문 전체(긴급·조치 필요도, 받는 사람은 [다시 쓰기]에서 다시 고름), 확인·삭제는 종류만(남의 글 본문을 남기지 않음 — 설계 표 26).
  // 지금 사람 것이면 지금 연결 번호, 다른 서버·다른 사감 것이면 그 항목을 만든 연결 번호(지금 연결과 같거나 모양이 틀리면 어느 연결과도 같지 않은 새 번호 —
  // 그 사람이 아니면 본문이 보이지 않게, 결정 12)
  function failCid(x){if(bindOf(x,S.cid,S.sv,S.me)==="mine")return S.cid;if(isStr(x.cf)&&ID20_RE.test(x.cf)&&x.cf!==S.cid)return x.cf;return newId()||"Z".repeat(20);}
  // 이 기기에 남은 못 보낸 글·초안이 지금 사람 것인지 — 쓴 사람(서버 주소 지문·사감 ID)이 적힌 항목은 그 사람인지로만(지금 사람을 아직 모르면
  // 연결 번호로 — 같은 연결의 사람이 바뀌면 연결 번호가 새로 생김, 감사 지적), 쓴 사람이 없는 옛 기록은 연결 번호로(번호도 없으면 지금 연결 것 — 결정 12).
  // 코드를 바꿨다 그 코드로 돌아오면 연결 번호는 새로 생기지만 같은 사람이라 보임(결정 12 "그 코드로 돌아오면 보임")
  function ownData(o){
    // 옛 판(v1) 조치 내용 — 사감 ID만 아는 것은 그 사람으로 확인될 때만, 쓴 사람을 모르는 것은 아무에게도(버리기만)
    if(o.own==="sid")return !!S.me&&o.sid===S.me.id;
    if(o.own==="none")return false;
    if(isStr(o.sv)&&SV_RE.test(o.sv)&&isStr(o.sid)&&SID_RE.test(o.sid))return S.sv&&S.me?o.sv===S.sv&&o.sid===S.me.id:o.cid===S.cid;
    return o.cid===undefined||o.cid===S.cid;}
  function failEntry(x,msg){const now=env.now(),m=cut(String(msg||""),LIM.msg),to={oid:x.oid,sv:x.sv||"",sid:x.me||"",cid:failCid(x)};
    if(x.op==="post")return Object.assign({op:"post",id:x.id,body:x.data.body,place:x.data.place,urgent:x.data.urgent===true,need:x.data.need===true,msg:m,at:now},to);
    return Object.assign({op:x.op,id:x.id,kind:x.op==="ack"?x.data.kind:"",snip:"",msg:m,at:now},to,memoOf(x));}
  // 조치 완료 항목의 내 내용(앞뒤 빈칸 뺀 200자까지) — 없으면 빈 객체
  function memoOf(x){const d=x&&x.data;return x&&x.op==="ack"&&isObj(d)&&d.kind==="done"&&isStr(d.memo)&&d.memo.trim()?{memo:cut(d.memo.trim(),LIM.memo)}:{};}
  // 보낼 목록 → 못 보낸 글로 옮김(한 잠금 안: 못 보낸 글에 적고 → 보낼 목록에서 지움, 지우기에 실패하면 적은 것을 되돌림)
  function toFailed(x,msg){return withBox(()=>{const f=readFailed2();if(!f)return false;
      const dropBox=()=>editNow(box=>{const i=box.findIndex(y=>y.oid===x.oid);if(i<0)return null;box.splice(i,1);return box;});
      // 앞서 옮기다 끊겼으면(못 보낸 글에는 적혔는데 보낼 목록에 남음) 다시 적지 않고 보낼 목록에서만 지움
      const e1=failEntry(x,msg);
      if(f.some(e=>isObj(e)&&e.at>=x.at&&sameF(e,e1)))return dropBox().ok;
      if(f.length>=LIM.failed||(x.op==="post"&&failedPosts(f)>=LIM.failedPosts))return false;
      f.push(e1);if(!wrKeep(K.failed2,JSON.stringify(f)))return false;
      const r=dropBox();
      if(r.ok)return true;
      f.pop();if(f.length)wr(K.failed2,JSON.stringify(f));else rm(K.failed2);return false;}).then(v=>v===true);}
  function dropFailed(id,at){return withBox(()=>{const f=readFailed2();if(!f)return false;const i=f.findIndex(e=>isObj(e)&&e.id===id&&e.at===at);if(i<0)return true;
      f.splice(i,1);const ok=f.length?wr(K.failed2,JSON.stringify(f)):rm(K.failed2);
      // 자리가 났으면 옛 판에서 남은 글을 이어 옮김(결정 14)
      if(ok&&S.on&&S.cid)migrateV2(S.cid);
      return ok;}).then(v=>v===true);}

  // ── 서버 호출(시간 제한 — 글 15초·파일 180초, 끄면 중단). 본문 = 머리 한 줄(proto·op·code·[who]·data) + (사진 조치·파일 올리기만) 줄바꿈 + 바이트(rest = 바이트 조각 목록).
  // 받기 성공은 바이트 + 머리글 X-Share-Meta(메타 JSON) — body에 메타, bytes에 바이트. 리다이렉트는 따라가지 않음(코드를 엉뚱한 서버로 — 규칙 qq).
  // 옛 Apps Script 주소면 보내지 않음(kind old — 설계 10)
  // who — 글 쓰기(올리기·확인·삭제·더하기)는 그 항목을 만든 사감 ID(서버가 지금 코드 주인과 다르면 쓰지 않음 — 감사 지적)
  // hold — 이 요청 하나만 멈출 함수를 받음(사진 보기를 닫으면 받던 사진 요청을 끊음 — 제미나이 지적)
  function call(snap,op,data,rest,ms,who,hold){return new Promise(resolve=>{let done=false,ctl=null,t=null;
    if(snap.gen!==undefined&&!still(snap)){resolve({kind:"net"});return;}
    if(!validUrl(snap.url)){resolve({kind:"old"});return;}
    const stop=()=>{try{if(ctl)ctl.abort();}catch(e){}fin({kind:"net"});};
    const fin=r=>{if(done)return;done=true;try{env.clearTimeout(t);}catch(e){}S.inflight.delete(stop);resolve(r);};
    try{
      S.inflight.add(stop);if(hold)hold(stop);
      if(env.AbortController)ctl=new env.AbortController();
      t=env.setTimeout(stop,ms||LIM.timeout);
      const head=JSON.stringify(who?{proto:PROTO,op,code:snap.code,who,data}:{proto:PROTO,op,code:snap.code,data});
      const p=env.fetch(snap.url,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},body:rest==null?head:joinBody(head,rest),
        cache:"no-store",credentials:"omit",redirect:"error",signal:ctl?ctl.signal:undefined});
      Promise.resolve(p).then(r=>{const h=r.headers&&typeof r.headers.get==="function"?r.headers:null;
        if(h&&/^application\/octet-stream/i.test(String(h.get("content-type")||"")))
          return r.arrayBuffer().then(b=>({kind:"resp",status:r.status,body:readMeta(h.get("x-share-meta")),bytes:new Uint8Array(b)}));
        return r.text().then(t2=>({kind:"resp",status:r.status,body:parseJson(t2)}));}).then(fin,()=>fin({kind:"net"}));
    }catch(e){fin({kind:"net"});}
  });}

  function snapNow(){return {gen:S.gen,agen:S.agen,cid:S.cid,url:S.cfg.url,code:S.cfg.code,place:S.cfg.place,en:S.cfg.en};}
  function keyOf(c){return c.url+"\n"+c.code+"\n"+c.cid+"\n"+c.en;}
  // 다른 창에서 끄기·지우기·코드 변경을 했으면 여기서 멈춤(설정을 읽지 못할 때는 하던 대로 — 끈 것과 구별)
  function still(snap){if(!S.on||S.gen!==snap.gen||S.agen!==snap.agen)return false;const raw=rd(K.cfg);if(raw===undefined)return true;
    const c=fillCid(parseCfg(raw));if(c.enabled&&c.url===snap.url&&c.code===snap.code&&c.cid===snap.cid&&c.en===snap.en)return true;apply();return false;}
  // 응답의 사감 — 이 연결 번호로 처음 확인한 사감 ID를 설정에 적어 둠(연결 번호 하나 = 한 사람). 앞서 확인한 ID와 다른 ID가 오면(시트에서 코드 주인이
  // 바뀜) 쓰던 글은 앞사람에게 묶어 저장하고 글 쓰기를 내린 뒤 연결 번호를 새로 만들어 다시 켬 — 켜기 세대가 바뀌어 늦게 온 앞사람 응답은 버려지고,
  // 앞사람의 받은 글·초안·못 보낸 글은 새 사람에게 보이지 않음(설계 표 25, 감사 지적). 이 응답을 계속 써도 되면 true
  function learnMe(me){
    const raw=rd(K.cfg),cfg=fillCid(parseCfg(raw)),bound=cfg.cid===S.cid?cfg.sid:"",prev=(S.me&&S.me.id)||bound;
    if(prev&&prev!==me.id){changeOwner(cfg,prev);return false;}
    S.whoHold="";
    if(!bound&&raw&&cfg.cid===S.cid&&ready(cfg)){cfg.sid=me.id;wrKeep(K.cfg,JSON.stringify(cfg));}
    if(S.me&&S.me.id===me.id&&S.me.name===me.name&&S.me.team===me.team)return true;
    const first=!S.me;
    if(first&&S.box.length)S.again=true;
    S.me={id:me.id,name:me.name,team:me.team};
    if(S.cache)saveCache();
    if(first)stampDraft();
    return true;
  }
  // 여는 곳(조치 칸·더하기·사진 보기)만 막으면 됨 — 열려 있던 것은 여기서 모두 닫음(뒤에서 보내던 조치는 지금 시도·기다림을 끊음 — BGSEND 6번)
  function onWho(){cutAct();closeView();clearAct();S.add=null;S.whoHold=S.cid;refreshUI();}
  function held(){return !!S.whoHold&&S.whoHold===S.cid;}
  function changeOwner(cfg,prev){S.whoHold="";
    if(S.draft){const d=S.draft;if(!d.sid&&S.sv){d.sv=S.sv;d.sid=prev;}saveDraft();if(S.draftWarn)S.held=d;S.draft=null;S.draftWarn="";S.cmsg="";dropCompose();}
    S.agen++;abortAll();clearAct();closeView();S.cache=null;rmCaches();S.me=null;S.add=null;S.exp.clear();S.pick="";S.popKey="";
    if(ready(cfg)&&cfg.cid===S.cid){const id=newId();
      if(id){cfg.cid=id;cfg.sid="";if(wrKeep(K.cfg,JSON.stringify(cfg))){apply();return;}}
      // 새 연결 번호를 적지 못함 — 이 연결을 막음(받은 글·글 쓰기 없음, 설정에서 코드를 다시 저장하면 풀림)
      onAuth();S.lastErr="개인 코드의 주인이 바뀌었습니다 — 설정에서 코드를 다시 저장해 주세요";refreshUI();return;}
    apply();}
  // 처음 확인한 사감 — 이 연결에서 그 전에 쓴 초안(쓴 사람 칸이 빔)에 쓴 사람을 적음(코드를 바꿨다 돌아와도 보이게 — 감사 지적)
  function stampDraft(){if(!S.sv||!S.me)return;if(S.draft){saveDraft();return;}const cid=S.cid,sv=S.sv,sid=S.me.id;
    withCompose(()=>{if(S.cid!==cid||S.draft)return;const d=readDraft();if(!d||d.cid!==cid||d.sid)return;d.sv=sv;d.sid=sid;wrKeep(K.draft,JSON.stringify(d));});}
  // 저장하지 못한 채 다른 연결로 넘어간 초안(쓴 사람에게 묶음) — 초안 칸이 비었거나 같은 초안(같은 번호)의 앞 판이면 저장, 그 사람이 돌아오면 글 쓰기에서 이어 씀(감사 지적)
  function keepHeld(){if(!S.held||S.draft)return;const r=rd(K.draft);if(r===undefined)return;
    if(r!==null){const d=parseJson(r);if(!isObj(d)||d.id!==S.held.id)return;}
    if(wrKeep(K.draft,JSON.stringify(S.held)))S.held=null;}
  // 서버 주소 지문(SHA-256 앞 16자) — 보낼 곳 묶기
  function svHash(url){try{return Promise.resolve(env.sha256(url)).then(h=>isStr(h)&&HEX64_RE.test(h)?h.slice(0,16):"",()=>"");}catch(e){return Promise.resolve("");}}

  function teamName(id){const t=S.cache&&S.cache.team.find(y=>y.id===id);return t?t.name:"";}
  // 올린 글 — 서버가 확정해 돌려준 글(받는 사람 이름 포함)만 넣음. 남길 글 기준은 목록과 같음(설계 표 20), 넣어서 미조치가 한도(150)를 넘으면
  // 잘린 미조치가 있다고 표시하고 다음 목록이 확정(감사 지적)
  function cacheAdd(x,item){if(!S.cache||!S.me)return;const it=itemOk(item)?cleanItem(item):null;if(!it||it.id!==x.id||S.cache.items.some(i=>i.id===it.id))return;
    const all=[it].concat(S.cache.items);if(all.filter(isOpen).length>LIM.openMax)S.cache.openMore=true;
    S.cache.items=keepList(all);saveCache();}
  // 확인은 내 기록(조치·끝내기는 서버가 돌려준 글 전체로 — putItem)
  function cacheAck(x){if(!S.cache||!S.me)return;const d=x.data;const it=S.cache.items.find(i=>i.id===d.id);if(!it)return;
    if(it.acks.some(a=>a.sid===S.me.id))return;it.acks.push({sid:S.me.id,name:S.me.name,at:kstStamp(env.now())});
    saveCache();}
  // 바로 쓴 결과(조치·끝내기·더하기) — 서버가 돌려준 글로 바꾸고 쓰기 세대를 올림(그 전에 시작한 목록 응답은 버리고 다시 받음 — 설계 10)
  // 받아 둔 항목보다 변경 순서(rev)가 앞선 응답은 버리고, 없던 글이면 넣음(14일·한도 밖으로 빠졌던 글을 더하기가 다시 연 경우 — 감사 지적),
  // 넣은 뒤 남길 글 기준과 미조치 150건 한도를 목록과 같이(넘으면 잘린 미조치 표시). 이번에 지운 글은 되살리지 않음
  function putItem(item){S.wgen++;if(!S.cache||!S.me||!itemOk(item))return;const it=cleanItem(item);if(S.dropped.has(it.id))return;
    const i=S.cache.items.findIndex(x=>x.id===it.id);
    if(i>=0){if(S.cache.items[i].rev>it.rev)return;S.cache.items[i]=it;}else S.cache.items.push(it);
    if(S.cache.items.filter(isOpen).length>LIM.openMax)S.cache.openMore=true;
    S.cache.items=keepList(S.cache.items);saveCache();}
  function cacheDrop(id){S.dropped.add(id);if(!S.cache)return;const n=S.cache.items.length;S.cache.items=S.cache.items.filter(i=>i.id!==id);if(S.cache.items.length!==n)saveCache();}
  // 보낸 뒤 — 서버가 "이미 지워진 글"(gone)이라고 하면 화면에 만들어 넣지 않고 받아 둔 목록에서도 뺌(감사 지적)
  async function onSent(x,b){await oxRemove(x.oid);const gone=b.gone===true;
    if(x.op==="post"){if(gone)cacheDrop(x.id);else cacheAdd(x,b.item);if(x.from)await dropFailed(x.from.id,x.from.at);}
    else if(x.op==="ack"){if(gone)cacheDrop(x.id);else cacheAck(x);}else cacheDrop(x.id);}
  // 응답 모양 — 작업마다 확정 기록(올린 글·조치 완료) 또는 지워진 글 표시가 꼭 있어야 성공(둘 다 없으면 보낼 목록에 남기고 다시 — 설계 표 36, 감사 지적)
  function shapeOf(x){
    if(x.op==="post")return b=>b.gone===true||(itemOk(b.item)&&b.item.id===x.id);
    return null;}

  // 보낼 목록을 앞에서부터 하나씩 보냄 — 같은 글 번호는 앞 항목이 막히면 뒤도 멈춤, 다른 서버·다른 사감용은 못 보낸 글로
  async function sendAll(snap){
    const tried=new Set(),skip=new Set();let rejected=0;
    for(;;){
      if(!still(snap))return "stale";
      const box=await withBox(readOutbox);if(!box)return "local";
      if(!still(snap))return "stale";
      let x=null,b="";
      for(const y of box){if(tried.has(y.oid)||skip.has(y.id))continue;b=bindOf(y,snap.cid,S.sv,S.me);if(b==="mine"||b==="other"){x=y;break;}skip.add(y.id);}
      if(!x)break;
      tried.add(x.oid);
      // 판 4 전에 남은 조치 완료 — 보내지 않고 못 보낸 글로(내용은 그대로 — 설계 7)
      if(x.op==="ack"&&x.data.kind==="done"){if(await toFailed(x,DONE_MOVED))rejected++;else skip.add(x.id);continue;}
      if(b==="other"){if(await toFailed(x,"다른 서버나 다른 사감용 글이라 보내지 않았습니다"))rejected++;else skip.add(x.id);continue;}
      if(x.op==="post"&&!x.att&&!(await markAtt(x.oid))){skip.add(x.id);continue;}
      const j=judge(await call(snap,x.op,x.data,null,null,x.me),shapeOf(x));
      if(!still(snap))return "stale";
      if(j.k==="net")return "net";
      if(j.k==="auth")return "auth";
      // 판이 다름 — 항목은 그대로 두고 멈춤(못 보낸 글로 옮기지 않음 — 설계 표 28)
      if(j.k==="proto")return j.hard?"proto!":"proto";
      // 개인 코드의 주인이 바뀜 — 항목은 그대로 두고 목록을 다시 받아 새 주인을 확인
      if(j.k==="who"){onWho();return "who";}
      if(j.k==="ok"){if(!learnMe(j.me))return "stale";await onSent(x,j.body);continue;}
      if(j.k==="reject"){
        if(x.op==="withdraw"&&j.err==="bad"){await oxRemove(x.oid);cacheDrop(x.id);continue;}
        rejected++;
        if(!(await toFailed(x,j.msg))){await bump(x.oid,j.msg);skip.add(x.id);}
        continue;
      }
      await bump(x.oid,j.msg);skip.add(x.id);S.lastErr=j.msg;
    }
    if(rejected&&still(snap))say("보내지 못한 글이 있습니다 — 업무 공유에서 확인하세요");
    return "done";
  }
  // 목록 — 글·팀 명단의 칸이 모두 맞는 응답만 받음(볼 수 있는 범위·미조치 판단 칸이 빠지면 받아 둔 목록을 그대로 — 감사 지적).
  // 요청하는 사이 다른 창이 이 연결의 인증 실패를 알렸으면 막기 전에 만든 성공 응답일 수 있어 버리고 멈춤, 막힌 표시는 그 표시가 있은 뒤 시작한 요청이 성공할 때만 지움
  async function fetchList(snap){
    const blk=rd(K.block),wg=S.wgen;
    const j=judge(await call(snap,"list",{}),b=>Array.isArray(b.items)&&b.items.every(itemOk)&&Array.isArray(b.team)&&cleanTeam(b.team).length===b.team.length&&Array.isArray(b.phrases));
    if(!still(snap))return;
    // 요청하는 사이 조치·끝내기·더하기가 성공했으면 이 목록은 그 전 것 — 버리고 다시 받음(설계 10)
    if(j.k==="ok"&&S.wgen!==wg){S.again=true;return;}
    if(j.k==="ok"){const nb=rd(K.block);
      if(nb===S.cid&&blk!==S.cid){onAuth();return;}
      if(!learnMe(j.me))return;
      S.cache={cid:snap.cid,u:snap.url,me:S.me,items:cleanList(j.body.items),team:cleanTeam(j.body.team),phrases:cleanPhrases(j.body.phrases),openMore:j.body.openMore===true,at:env.now()};
      for(const it of S.cache.items)S.dropped.delete(it.id);
      if(saveCache()&&nb!=null&&nb===blk)rm(K.block);
      S.lastOk=env.now();S.lastErr=S.protoHard?PROTO_MSG:"";S.authBlocked="";S.protoBad=S.protoHard;await checkSent();if(!still(snap))return;refreshUI();schedulePopup();return;}
    if(j.k==="auth"){onAuth();return;}
    if(j.k==="proto"){protoHit(j);refreshUI();return;}
    S.lastErr=j.k==="net"?"연결 안 됨":(j.smsg||j.msg||"서버 오류");refreshUI();
  }
  // 옛 판(v2)에서 옮긴 글 중 서버에 닿았을 수 있는 것 — 판 3 목록에 같은 내 글로 있으면 빼고 알림(설계 표 31).
  // 그 글을 쓴 사람(같은 서버·같은 사감 ID)의 목록으로만 판정 — 다른 사람·다른 서버 글의 표시는 그대로 둠
  function checkSent(){if(!S.cache||!S.me||!S.sv||!env.locks)return Promise.resolve();const items=S.cache.items,me=S.me.id,sv=S.sv;let gone=0;
    // 같은 번호·같은 작성자·같은 본문·같은 근무지가 목록에 있을 때만 이미 올라간 것으로 봄 — 없거나 다르면(목록 한도로 밀렸거나 고쳐 쓴 글) 원문과 "올라갔는지
    // 확인하지 못했습니다" 표시를 그대로 둠(감사 지적)
    const up=e=>validFail(e)&&e.op==="post"&&e.chk!==undefined&&e.sid===me&&e.sv===sv&&items.some(i=>i.id===e.id&&i.sid===me&&i.body===e.body&&i.place===e.place.trim());
    return withBox(()=>{const f=readFailed2();if(!f||!f.some(up))return;
      const g=f.filter(e=>!up(e));gone=f.length-g.length;
      if(!(g.length?wrKeep(K.failed2,JSON.stringify(g)):rm(K.failed2)))gone=0;}).then(()=>{if(gone)say(`이미 올라간 글 ${gone}건을 못 보낸 글에서 뺐습니다`);});}
  // 인증 실패 — 받은 목록·이름·팀·파일 목록·진행 중 파일 작업을 버림, 막힌 연결 번호를 적어 다른 탭도 멈춤
  // 이미 떠 있는 "확인 안 한 글" 알림도 닫음(감사 지적)
  function onAuth(){S.agen++;abortAll();closeView();S.authBlocked=S.cid;wipeCache(S.cid);S.me=null;S.lastErr="개인 코드를 확인하세요";S.F=freshF();S.fgen++;S.add=null;S.exp.clear();S.pick="";
    if(env.doc&&isShown("ho-pop")){try{env.closeOv("ho-pop");}catch(e){}}
    refreshUI();renderFiles();}
  // 코드가 막힌 동안은 보내지 않고 목록만 물어봄 — 다시 통하면 그때 보냄
  async function syncOnce(snap){
    // 옛 Apps Script 주소 — 보내지도 받지도 않고 안내만(받아 둔 글·보낼 글·못 보낸 글 경고는 그대로 — 설계 10)
    // 주소 지문은 보내지 않고 이 기기에서만 계산 — 세워 두어야 옛 판에서 못 보낸 글이 보드에 "보내는 중"으로 그대로 보임(제미나이 지적)
    // 받아 둔 목록이 없는 기기(지금 사람을 모름)에서도 보낼 목록을 읽어 못 보낸 수가 보이게(감사 지적 24)
    if(!validUrl(snap.url)){if(!S.sv){const h=await svHash(snap.url);if(!still(snap))return;S.sv=h;}
      await loadBox();if(!still(snap))return;
      if(S.lastErr!==OLD_URL_MSG)S.lastErr=OLD_URL_MSG;refreshUI();return;}
    if(!S.sv){const h=await svHash(snap.url);if(!still(snap))return;S.sv=h;}
    // 옛 판에서 남은 글·지우지 못한 옛 기록·저장하지 못한 초안을 동기화마다 다시 옮김(자리가 나면 — 결정 14, 감사 지적)
    await loadBox();if(!still(snap))return;
    if(!S.authBlocked){
      const r=await sendAll(snap);
      if(r==="stale"||!still(snap))return;
      if(r==="auth"){onAuth();return;}
      if(r==="net"){S.lastErr="연결 안 됨";refreshUI();return;}
      if(r==="proto"||r==="proto!"){protoHit(r==="proto!"?{hard:true}:null);refreshUI();return;}
      // 코드 주인이 바뀜 — 보내지 않고 목록으로 새 주인을 확인한 뒤 한 번 더(남은 항목은 다른 사감용으로 못 보낸 글로 감)
      if(r==="who")S.again=true;
    }
    const was=S.authBlocked;
    await fetchList(snap);
    if(was&&!S.authBlocked&&still(snap))S.again=true;
  }
  function runLocked(fn){
    const L=env.locks;if(!L)return Promise.resolve().then(fn);
    let ran=false;
    try{return Promise.resolve(L.request("handover-sync",()=>{ran=true;return fn();})).catch(()=>{if(!ran)return fn();});}
    catch(e){return Promise.resolve().then(fn);}
  }
  function sync(){
    if(!S.on)return Promise.resolve();
    if(S.syncing&&S.syncGen===S.gen){S.again=true;return S.syncing;}
    S.lastFetchAt=env.now();
    const gen=S.gen;
    const p=(async()=>{await null;let n=0;
      try{do{S.again=false;if(!S.on||S.gen!==gen)break;
          await runLocked(()=>(S.on&&S.gen===gen)?syncOnce(snapNow()):undefined);n++;
        }while(S.again&&n<=LIM.rerun&&S.on&&S.gen===gen);
      }catch(e){}finally{if(S.syncing===p)S.syncing=null;}
    })();
    S.syncing=p;S.syncGen=gen;
    return p;
  }

  // ── 켜기·끄기 ──
  function start(){if(S.started)return;S.started=true;apply();}
  function apply(){const cfg=loadCfg();const key=cfg.enabled?keyOf(cfg):"";
    if(S.on&&key!==S.runKey)teardown();
    if(cfg.enabled&&!S.on&&cfg.cid)turnOn(cfg.cid,key);else if(S.on)refreshUI();
    updateSettingsStatus();}
  function turnOn(cid,key){
    // 끌 때 저장하지 못해 메모리에 남긴 초안이 다른 연결 것이면 한 번 더 저장해 보고 글 쓰기에서 내림(다음 사람 화면에 그리지 않음 — 결정 12).
    // 그래도 저장하지 못하면 쓴 사람에게 묶어 메모리에 둠 — 그 사람이 돌아오면 이어 쓰고, 자리가 나면 저장(감사 지적)
    if(S.draft&&S.draft.cid!==cid){const d=S.draft;saveDraft();if(S.draftWarn)S.held=d;S.draft=null;S.draftWarn="";dropCompose();}
    S.on=true;S.gen++;S.cid=cid;S.runKey=key;S.box=[];S.sv="";S.authBlocked="";S.protoBad=false;S.protoHard=false;S.lastErr="";S.cache=loadCache();S.me=S.cache?S.cache.me:null;S.lastOk=S.cache?S.cache.at:0;
    // 근무일지 공유(옛 판)의 "공유됨" 표시·범위 정보 없는 옛 받아 둔 목록은 더 쓰지 않음
    if(rd(K.shared)!=null)rm(K.shared);
    if(rd(K.cache1)!=null)rm(K.cache1);
    if(rd(K.cache2)!=null)rm(K.cache2);
    buildUI();
    S.timer=env.setInterval(()=>{sync();},LIM.interval);
    if(env.doc){S.visH=()=>{try{if(env.doc.visibilityState==="visible"&&env.now()-S.lastFetchAt>LIM.visibleGap)sync();}catch(e){}};env.doc.addEventListener("visibilitychange",S.visH);}
    // 다른 탭의 인증 실패(막힌 연결 번호)는 이 탭도 바로 멈추고 받은 글을 비움(설계 표 21) — 저장소 알림(바뀐 값 그대로)과 탭 사이 방송(저장 공간을 쓰지 않음) 두 길
    if(env.bc){try{const c=env.bc("handover");c.onmessage=ev=>{try{const m=ev&&ev.data;if(isObj(m)&&m.t==="block"&&isStr(m.cid))blocked(m.cid);}catch(x){}};S.bc=c;}catch(e){S.bc=null;}}
    if(env.listen){try{S.stOff=env.listen(e=>{try{if(!e||e.key===null||e.key===K.cfg)apply();
      else if(e.key===K.block)blocked(e.newValue!==undefined?e.newValue:rd(K.block));
      else if(e.key===K.outbox||e.key===K.outbox1||e.key===K.outbox2||e.key===K.failed2)loadBox();}catch(x){}});}catch(e){S.stOff=null;}}
    refreshUI();loadBox();sync();}
  function teardown(){S.on=false;S.gen++;S.fgen++;
    if(S.timer!=null){try{env.clearInterval(S.timer);}catch(e){}S.timer=null;}
    S.timers.forEach(t=>{try{env.clearTimeout(t);}catch(e){}});S.timers.clear();
    if(S.visH&&env.doc){try{env.doc.removeEventListener("visibilitychange",S.visH);}catch(e){}}S.visH=null;
    if(S.stOff){try{S.stOff();}catch(e){}S.stOff=null;}
    if(S.bc){try{S.bc.close();}catch(e){}S.bc=null;}
    abortAll();clearAct();closeView();
    S.cache=null;S.me=null;S.cid="";S.runKey="";S.box=[];S.sv="";S.lastErr="";S.authBlocked="";S.protoBad=false;S.protoHard=false;S.lastOk=0;S.again=false;S.popTries=0;
    if(S.draft&&S.draftWarn)saveDraft();
    if(!(S.draft&&S.draftWarn)){S.draft=null;S.draftWarn="";dropCompose();}
    S.F=freshF();S.cmsg="";S.tab="post";S.filter="all";S.pick="";S.q="";S.exp.clear();S.add=null;S.phCat="";
    removeUI();}
  function blocked(cid){if(S.on&&cid===S.cid&&S.authBlocked!==S.cid)onAuth();}
  function abortAll(){[...S.inflight].forEach(f=>{try{f();}catch(e){}});S.inflight.clear();}
  function later(fn,ms){const t=env.setTimeout(()=>{S.timers.delete(t);try{fn();}catch(e){}},ms);S.timers.add(t);return t;}

  // ── 설정 ──
  function saveCfg(o){
    o=isObj(o)?o:{};const cur=readCfg();const url=normUrl(o.url);
    if(!validUrl(url))return "서버 주소가 맞지 않습니다 — https://worklog-share.○○○.workers.dev 모양이어야 합니다";
    // 주소를 바꾸면 코드를 다시 적음(저장된 코드를 새 주소로 보내지 않음 — 결정 10, 규칙 qq)
    let code=normCode(o.code);if(!code){if(!cur.code)return "개인 코드를 적어 주세요";if(cur.url!==url)return "서버 주소를 바꾸면 개인 코드를 다시 적어 주세요";code=cur.code;}
    if(code.length!==12)return "개인 코드는 12자입니다(줄표는 빼도 됩니다)";
    if(!CODE_RE.test(code))return "개인 코드에 쓰지 않는 글자가 있습니다(영문 I·O, 숫자 0·1은 없습니다)";
    const place=isStr(o.place)?o.place.trim():"";if(place.length>LIM.place)return "근무지는 30자까지입니다";
    const same=ready(cur)&&cur.url===url&&cur.code===code&&!!cur.cid;
    if(ready(cur)&&!same&&!ask("아직 보내지 못한 글이 있을 수 있습니다 — 다른 서버나 다른 사감으로 바꾸면 그 글은 보내지 않고 '못 보낸 글'로 옮깁니다. 바꿀까요?"))return "바꾸지 않았습니다";
    // 주소·코드를 바꾸면 새 연결 번호(앞 연결의 받아 둔 목록·초안·못 보낸 글과 섞이지 않음 — 설계 표 24·27)
    const cid=same?cur.cid:newId();if(!cid)return "설정을 저장하지 못했습니다(번호를 만들지 못함) — 앱을 다시 열어 주세요";
    // 같은 연결이면 이 연결로 처음 확인한 사감 ID도 그대로(근무지만 바꿔도 주인 확인이 풀리지 않게)
    if(!wr(K.cfg,JSON.stringify({enabled:cur.enabled,url,code,place,cid,sid:same?cur.sid:"",en:cur.en})))return "설정을 저장하지 못했습니다(저장 공간)";
    if(!same){abortAll();S.tseq++;rmCaches();}
    apply();return "저장했습니다";
  }
  function setEnabled(on){const cur=readCfg();if(on&&!ready(cur))return "주소와 개인 코드를 먼저 저장하세요";
    // 꺼져 있다 켤 때만 켜기 세대를 올림(이미 켜져 있으면 그대로 — 하던 일을 끊지 않음)
    const v=JSON.stringify({enabled:!!on,url:cur.url,code:cur.code,place:cur.place,cid:cur.cid,sid:cur.sid,en:on&&!cur.enabled?cur.en+1:cur.en});
    if(on){if(!wr(K.cfg,v))return "설정을 저장하지 못했습니다(저장 공간)";apply();return "켰습니다";}
    // 끄기는 저장보다 먼저 멈춤 — 저장 공간이 없으면 받아 둔 목록을 비우고, 그래도 안 되면 설정을 지움
    if(S.on)teardown();
    if(rd(K.cfg)==null||wrKeep(K.cfg,v)){apply();return "껐습니다";}
    if(rm(K.cfg)){apply();return "껐습니다 — 저장 공간이 부족해 설정을 지웠습니다(다시 켜려면 주소·코드를 다시 적으세요)";}
    updateSettingsStatus();return "끄지 못했습니다(저장 공간) — 지금은 멈췄지만 앱을 다시 열면 켜집니다";}
  function clearSettings(){
    if(!ask("업무 공유 설정(주소·개인 코드)을 지울까요? 아직 보내지 못한 글이 있으면 남겨 두지만, 다시 설정하기 전까지 보내지 않습니다."))return "";
    if(!rm(K.cfg))return "설정을 지우지 못했습니다(저장 공간)";
    abortAll();S.tseq++;rmCaches();apply();return "지웠습니다";}
  async function testConnection(){const cfg=readCfg();if(!ready(cfg))return "주소와 개인 코드를 먼저 저장하세요";
    // 시험을 시작할 때 이 설정이 켜진 연결이었으면 그 세대를 잡아 둠 — 판 다름·주인 바뀜은 그 세대가 그대로일 때만 연결에 반영(BGSEND 감사 지적, 규칙 ff)
    const live=S.on&&keyOf(cfg)===S.runKey?snapNow():null;
    const j=judge(await call({url:cfg.url,code:cfg.code},"list",{}),b=>Array.isArray(b.items));
    if(j.old)return OLD_URL_MSG;
    const cur=!!live&&still(live);
    // 지금 연결의 코드 주인이 바뀌었으면 목록과 같은 주인 바뀜 처리(보내던 조치도 멈춤)
    if(j.k==="ok"){if(cur&&S.me&&j.me.id!==S.me.id)learnMe(j.me);return `${j.me.name} 님으로 연결됨`;}
    if(j.k==="net")return "연결 안 됨 — 인터넷과 서버 주소를 확인하세요";
    // 시험한 주소·코드가 지금 설정이면 켜짐과 상관없이 받아 둔 목록을 지움(설계 표 23)
    if(j.k==="auth"){if(S.on&&keyOf(cfg)===S.runKey)onAuth();else{const c=readCfg();if(c.url===cfg.url&&c.code===cfg.code)wipeCache(c.cid);}return "개인 코드를 확인하세요 — 코드가 틀렸거나 중지된 사감입니다";}
    if(j.k==="proto"){if(cur&&j.hard){protoHit(j);refreshUI();}return PROTO_MSG;}
    if(j.k==="retry"&&j.maint)return j.smsg;
    if(j.k==="retry"&&j.busy)return "서버가 바쁩니다 — 잠시 뒤 다시 시험하세요";
    if(j.k==="reject")return "서버가 받지 않았습니다 — "+j.msg;
    return "서버 응답이 이상합니다 — 운영자에게 알려 주세요";}

  // ── 보내지 못하는 항목 ──
  // 다른 서버·다른 사감용인데 못 보낸 글로 옮기지 못한 항목(못 보낸 글이 가득 찼거나 저장 공간) — 화면에 보이고 버릴 수 있게
  function stuckItems(){return S.on?S.box.filter(x=>bindOf(x,S.cid,S.sv,S.me)==="other"):[];}
  async function dropStuck(oid){if(!S.on||!env.locks)return "";
    if(!ask("이 항목을 버릴까요? 서버로 보내지 않고 지웁니다."))return "";
    const r=await editOutbox(box=>{const i=box.findIndex(x=>x.oid===oid&&bindOf(x,S.cid,S.sv,S.me)==="other");if(i<0)return null;box.splice(i,1);return box;});
    if(!r.ok)return "지우지 못했습니다(저장 공간)";
    refreshUI();return "";}

  // ── 글 쓰기(업무 보드 안) — 쓰는 글은 초안으로 바로 저장, 보낼 목록에 들어간 것을 확인했을 때나 [취소] 때만 비움(규칙 m) ──
  // 초안 v2 = 본문·근무지·범위·직접 고른 사람·긴급·조치 필요·[다시 쓰기] 원문·연결 번호(다른 연결의 초안은 본문을 숨기고 버리기만 — 결정 12)
  function readDraft(){const d=parseJson(rd(K.draft));if(!isObj(d)||!isStr(d.id)||!ID20_RE.test(d.id)||!isStr(d.body)||!isStr(d.place))return null;
    const from=isObj(d.from)&&isStr(d.from.id)&&HID_RE.test(d.from.id)&&okMs(d.from.at)?{id:d.from.id,at:d.from.at}:null;
    const pick=Array.isArray(d.pick)?sidSort(d.pick.filter((y,i,a)=>isStr(y)&&SID_RE.test(y)&&a.indexOf(y)===i)).slice(0,LIM.to):[];
    return {id:d.id,body:cut(d.body,LIM.body),place:cut(d.place,LIM.place),scope:SCOPES.indexOf(d.scope)>=0?d.scope:"",pick,urgent:d.urgent===true,need:d.need===true,from,
      cid:isStr(d.cid)&&ID20_RE.test(d.cid)?d.cid:"",sv:isStr(d.sv)&&SV_RE.test(d.sv)?d.sv:"",sid:isStr(d.sid)&&SID_RE.test(d.sid)?d.sid:""};}
  // 초안은 연결 번호와 함께 쓴 사람(서버 주소 지문·사감 ID — 알 때)을 적음(그 코드로 돌아오면 다시 보이게 — 결정 12)
  function newDraft(o){const id=newId();if(!id)return null;
    return {id,body:cut(o.body||"",LIM.body),place:cut(o.place||"",LIM.place),scope:"",pick:[],urgent:o.urgent===true,need:o.need===true,from:o.from||null,cid:S.cid,
      sv:S.sv&&S.me?S.sv:"",sid:S.sv&&S.me?S.me.id:""};}
  // 글 쓰기 잠금 — "ok"(잡음·이미 잡고 있음), "busy"(다른 창이 쓰는 중), "fail"(잠금 오류)
  function takeCompose(){const L=env.locks;if(!L)return Promise.resolve("fail");if(S.cl)return Promise.resolve("ok");
    return new Promise(ok=>{let got=false;
      try{Promise.resolve(L.request("handover-compose",{ifAvailable:true},lock=>{if(!lock){got=true;ok("busy");return;}got=true;
          return new Promise(rel=>{S.cl={rel};ok("ok");});})).catch(()=>{if(!got)ok("fail");S.cl=null;});}
      catch(e){ok("fail");}});}
  function dropCompose(){const c=S.cl;S.cl=null;if(c){try{c.rel();}catch(e){}}}
  const COMPOSE_BUSY="다른 창에서 글을 쓰고 있습니다 — 그 창에서 이어 쓰거나 그 창을 닫은 뒤 다시 누르세요";
  const COMPOSE_FAIL="글 쓰기를 열지 못했습니다(탭 사이 잠금 오류) — 앱을 다시 열어 주세요";
  function saveDraft(){if(!S.draft)return;const d=S.draft;if(d.cid===S.cid&&S.sv&&S.me&&!d.sid){d.sv=S.sv;d.sid=S.me.id;}S.draftWarn=wrKeep(K.draft,JSON.stringify(S.draft))?"":"쓰던 글을 저장하지 못했습니다(저장 공간) — 올리기 전에 앱을 닫지 마세요";}
  const OTHER_DRAFT="다른 개인 코드로 쓰던 글이 있습니다(내용은 숨김 — 그 코드로 돌아오면 보입니다). 버리고 새로 쓸까요?";
  // pre — [다시 쓰기]로 채울 원문({body, place, urgent, need, from} — 받는 사람은 비워 다시 고르게), 없으면 쓰던 글 또는 새 글
  async function openCompose(pre){if(!S.on)return "";if(!env.locks)return NO_LOCKS;if(S.posting)return "";
    const gen=S.gen;
    const g=await takeCompose();if(g!=="ok")return g==="busy"?COMPOSE_BUSY:COMPOSE_FAIL;
    if(!S.on||S.gen!==gen){if(!S.draft)dropCompose();return "";}
    // 저장하지 못한 채 넘어갔던 이 사람의 초안(held)이 있으면 그것부터 — 저장 칸의 초안이 다른 사람 것이면 아래에서 묻고 비운 뒤(감사 지적)
    if(!S.draft){const d0=readDraft(),h=S.held&&ownData(S.held)?S.held:null;if(h&&(!d0||ownData(d0))){S.draft=h;S.held=null;}else S.draft=d0;}
    if(S.draft&&!ownData(S.draft)){if(!ask(OTHER_DRAFT)){S.draft=null;dropCompose();return "";}S.draft=null;S.draftWarn="";rm(K.draft);
      if(S.held&&ownData(S.held)){S.draft=S.held;S.held=null;}}
    // 같은 사람이 새 연결로 돌아옴 — 초안을 지금 연결로 옮김(아래 저장에서 적음)
    if(S.draft)S.draft.cid=S.cid;
    if(pre){if(S.draft&&S.draft.body.trim()&&!ask("쓰던 글이 있습니다 — 그 글을 지우고 이 글로 다시 쓸까요?"))return "";
      const d=newDraft(pre);if(!d)return "글 번호를 만들지 못했습니다 — 앱을 다시 열어 주세요";S.draft=d;}
    else if(!S.draft){const d=newDraft({place:(S.cfg&&S.cfg.place)||""});if(!d)return "글 번호를 만들지 못했습니다 — 앱을 다시 열어 주세요";S.draft=d;}
    S.cmsg="";S.caret=false;S.phCat="";saveDraft();renderCompose();renderInbox();return "";}
  // o — body·place(글자), scope(범위), toggle(직접 고르기 한 사람 넣고 빼기), urgent·need(켜고 끄기)
  function editDraft(o){const d=S.draft;if(!d||S.posting||!isObj(o))return;let parts=false;
    if(isStr(o.body))d.body=cut(o.body,LIM.body);
    if(isStr(o.place))d.place=cut(o.place,LIM.place);
    if(isStr(o.scope)&&SCOPES.indexOf(o.scope)>=0){d.scope=o.scope;parts=true;}
    if(isStr(o.toggle)&&SID_RE.test(o.toggle)){const i=d.pick.indexOf(o.toggle);if(i>=0)d.pick.splice(i,1);else if(d.pick.length<LIM.to)d.pick=sidSort(d.pick.concat([o.toggle]));parts=true;}
    if(typeof o.urgent==="boolean"){d.urgent=o.urgent;parts=true;}
    if(typeof o.need==="boolean"){d.need=o.need;parts=true;}
    saveDraft();S.cmsg="";if(parts)renderCompose();else paintComposeMsg();}
  // 자주 쓰는 문장 — 본문 커서 자리에(글 칸을 누른 적이 없으면 끝에) 넣음
  function insertPhrase(t){const d=S.draft;if(!d||S.posting||!isStr(t))return;const ta=byId("ho-c-text"),b=d.body;let at=b.length,end=b.length;
    if(S.caret&&ta&&Number.isInteger(ta.selectionStart)&&Number.isInteger(ta.selectionEnd)){at=Math.min(ta.selectionStart,b.length);end=Math.max(at,Math.min(ta.selectionEnd,b.length));}
    // 고른 자리 밖의 본문은 그대로 두고, 자리가 모자라면 넣을 문장만 줄임 — 한 글자도 못 넣으면 넣지 않고 알림(감사 지적)
    const ins=cut((at===b.length&&b&&!/\s$/.test(b)?" ":"")+t,Math.max(0,LIM.body-(b.length-(end-at))));
    if(!ins.trim()){S.cmsg="본문이 2000자라 문장을 더 넣을 수 없습니다";paintComposeMsg();return;}
    const nb=b.slice(0,at)+ins+b.slice(end);
    editDraft({body:nb});if(ta){ta.value=nb;try{const p=Math.min(at+ins.length,nb.length);ta.focus();ta.setSelectionRange(p,p);}catch(e){}}}
  // 지금 쓰는 글의 받는 사람 — 팀원 목록을 아직 못 받았으면 null
  function draftTo(d){if(!S.cache||!S.me)return null;return toOf(S.cache.team,S.me.id,d.scope,d.pick);}
  // 받는 사람이 0명 — 직접 고르기는 아직 안 고른 것, 묶음(사감·교사)은 지금 그 소속에 다른 팀원이 없는 것
  function noTo(d){return d.scope==="직접"?"받는 사람을 골라 주세요":"받는 사람이 없습니다 — 다시 골라 주세요";}
  function cancelCompose(){if(!S.draft||S.posting)return "";
    if(S.draft.body.trim()&&!ask("쓰던 글을 버릴까요?"))return "";
    S.draft=null;S.cmsg="";S.draftWarn="";rm(K.draft);dropCompose();renderCompose();renderInbox();return "";}
  function composeFail(m){S.cmsg=m;return m;}
  // [올리기] — 첫 누름에 잠김(두 번 눌러도 한 건), 날짜·시각은 누른 순간의 한국 시간
  async function submitPost(){
    if(!S.on||S.posting||!S.draft)return "";
    S.posting=true;S.cmsg="";renderCompose();
    try{
      const d=S.draft;
      const m=postCheck(d.body,d.place);if(m)return composeFail(m);
      if(!env.locks)return composeFail(NO_LOCKS);
      if(!validUrl(S.cfg.url))return composeFail(OLD_URL_MSG);
      if(!S.me||!S.sv)return composeFail(WAIT_ME);
      // 쓰던 글이 지금 사람 것인지 한 번 더(코드 주인이 바뀐 직후 — 감사 지적)
      if(d.sid?(d.sv!==S.sv||d.sid!==S.me.id):d.cid!==S.cid)return composeFail("다른 사감으로 쓰던 글이라 올리지 않았습니다 — 글 쓰기를 닫고 다시 열어 주세요");
      if(!d.scope)return composeFail("받는 사람을 고르세요");
      const to=draftTo(d);if(!to)return composeFail(NO_TEAM);
      if(!to.length)return composeFail(noTo(d));
      if(d.scope==="직접"&&to.length>LIM.to)return composeFail("받는 사람은 20명까지입니다");
      // 못 보낸 글 목록이 깨져 읽지 못해도 새 글은 막지 않음(나중에 못 보내면 보낼 목록에 남음)
      // [다시 쓰기]로 연 글은 못 보낸 글이 가득 차 있어도 올릴 수 있음(그 원문의 자리를 이어 씀)
      const f=readFailed2();
      if(!d.from&&f&&failedPosts(f)>=LIM.failedPosts)return composeFail("못 보낸 글이 20건입니다 — 못 보낸 글을 먼저 정리해 주세요");
      const now=env.now();
      const x={oid:"p:"+d.id,op:"post",id:d.id,cf:S.cid,sv:S.sv,me:S.me.id,
        data:{id:d.id,date:kstDay(now),time:kstStamp(now).slice(11,16),place:d.place.trim(),body:d.body,scope:d.scope,to,urgent:!!d.urgent,need:!!d.need},at:now,tries:0};
      if(d.from)x.from={id:d.from.id,at:d.from.at};
      const r=await oxAdd(x);
      // 같은 번호에 다른 내용이 이미 들어 있으면(다른 창이 같은 초안을 올림) 쓰던 글을 남기고 새 번호로 — 다시 누르면 새 글로 올라감
      if(r==="conflict"){const id=newId();if(id&&S.draft===d){d.id=id;saveDraft();}return composeFail("같은 글이 다른 창에서 먼저 올라갔습니다 — 지금 내용을 새 글로 올리려면 다시 누르세요");}
      if(r==="full")return composeFail("못 보낸 글이 50건이라 더 올릴 수 없습니다 — 인터넷 연결을 확인해 주세요");
      if(r!=="ok"&&r!=="dup")return composeFail("글을 저장하지 못했습니다(저장 공간) — 쓰던 글은 그대로 둡니다");
      if(S.draft===d){S.draft=null;S.draftWarn="";rm(K.draft);dropCompose();}
      refreshUI();sync();return "";
    }finally{S.posting=false;renderCompose();renderInbox();}
  }

  // ── 사용자 동작(글) ──
  async function ack(id,kind){if(!S.on||!isStr(id)||!HID_RE.test(id)||kind!=="ack")return "";
    if(!env.locks)return NO_LOCKS2;
    if(!validUrl(S.cfg.url))return OLD_URL_MSG;
    if(!S.me||!S.sv)return WAIT_ME;
    const r=await oxAdd({oid:`a:${id}:${kind}`,op:"ack",id,cf:S.cid,sv:S.sv,me:S.me.id,data:{id,kind,memo:""},at:env.now(),tries:0});
    if(r==="conflict")return "앞서 누른 확인이 아직 보내지는 중입니다 — 보내진 뒤 다시 누르세요";
    if(r==="fail"||r==="full")return "확인 저장 실패 — 다시 시도하거나 말로 전달하세요";
    refreshUI();sync();return "";}
  // 내 글 삭제 — 서버에 간 적 없는 글(보내기 시작 표식·시도가 모두 없고 받은 목록에도 없음)은 목록에서 지우기만, 나머지는 삭제를 덧붙임
  async function withdraw(id){if(!S.on||!isStr(id)||!HID_RE.test(id))return "";
    if(!env.locks)return NO_LOCKS2;
    if(!validUrl(S.cfg.url))return OLD_URL_MSG;
    if(!S.me||!S.sv)return WAIT_ME;
    const known=!!(S.cache&&S.cache.items.some(i=>i.id===id));
    const snap=snapNow(),sv=S.sv,me=S.me;
    let res="fail";
    const r=await editOutbox(box=>{if(!still(snap)||S.sv!==sv||!S.me||S.me.id!==me.id){res="stale";return null;}
      const p=box.find(x=>x.oid==="p:"+id);
      if(p&&!known&&!p.att&&p.tries===0&&p.firstFail===undefined){res="ok";return box.filter(x=>x.id!==id);}
      if(box.some(x=>x.oid==="w:"+id)){res="dup";return null;}
      if(box.length>=LIM.outboxWd){res="full";return null;}
      box.push({oid:"w:"+id,op:"withdraw",id,cf:snap.cid,sv,me:me.id,data:{id},at:env.now(),tries:0});res="ok";return box;});
    if(res==="stale")return "연결이 바뀌어 삭제하지 않았습니다 — 목록을 다시 확인해 주세요";
    if(!r.ok||res==="full")return "삭제 예약 실패 — 다시 시도하거나 말로 전달하세요";
    refreshUI();sync();return "";}
  // 받는 사람 더하기(작성자만, 판 3·"전체"가 아닌 글 — 결정 4) — 서버에 바로 보냄. 응답을 잃어도 같은 사람들로 다시 누르면 같은 요청 번호(서버에서 한 번)
  function openAdd(id){if(!S.on||held())return;S.add=S.add&&S.add.id===id?null:{id,ids:[],req:"",key:"",busy:false,msg:""};refreshUI();}
  function toggleAdd(sid){const A=S.add;if(!A||A.busy||!isStr(sid)||!SID_RE.test(sid))return;const i=A.ids.indexOf(sid);
    if(i>=0)A.ids.splice(i,1);else A.ids=sidSort(A.ids.concat([sid]));A.msg="";refreshUI();}
  async function addTo(){const A=S.add;if(!S.on||!A||A.busy)return "";
    const fail=m=>{A.msg=m;refreshUI();return m;};
    if(!validUrl(S.cfg.url))return fail(OLD_URL_MSG);
    if(!S.me||!S.sv)return WAIT_ME;
    if(!A.ids.length)return fail("더할 팀원을 고르세요");
    const key=A.ids.join(",");if(A.key!==key||!A.req){const r=newId();if(!r)return fail("요청 번호를 만들지 못했습니다 — 앱을 다시 열어 주세요");A.req=r;A.key=key;}
    const snap=snapNow(),me=S.me,id=A.id;
    A.busy=true;A.msg="더하는 중…";refreshUI();
    let j;
    try{j=judge(await call(snap,"addto",{id,req:A.req,ids:A.ids.slice()},null,null,me.id),b=>b.gone===true||(itemOk(b.item)&&b.item.id===id));}
    finally{A.busy=false;}
    if(!still(snap)||S.add!==A)return "";
    if(j.k==="auth"){onAuth();return "";}
    // 코드 주인이 바뀜 — 더하지 않고 목록으로 새 주인을 확인(감사 지적)
    if(j.k==="who"){onWho();sync();return j.msg;}
    if(j.k==="ok"){if(!learnMe(j.me))return "";
      // 그사이 지워진 글 — 아무도 더하지 않았음(감사 지적)
      if(j.body.gone===true){cacheDrop(id);S.wgen++;S.add=null;refreshUI();return "지워진 글이라 받는 사람을 더하지 않았습니다";}
      putItem(j.body.item);
      S.add=null;say("받는 사람을 더했습니다");refreshUI();return "";}
    if(j.k==="proto"){protoHit(j);return fail(PROTO_MSG);}
    return fail(j.k==="reject"?j.msg:j.k==="net"?"보내지 못했습니다 — 연결을 확인하고 다시 누르세요":(j.busy&&j.smsg)||"보내지 못했습니다 — 잠시 뒤 다시 누르세요");}

  // ── 조치·끝내기(판 4) — 받는 사람은 [조치했어요], 작성자는 [끝내기]. 연결될 때 바로 보냄(보낼 목록 없음 — 결정 13).
  // 입력은 메모리에만(글·사람·연결에 묶음, 다시 그려도 그대로, 성공하거나 [닫기]로만 지움 — 사진 바이트는 저장소·목록 어디에도 남기지 않음 — 설계 1)
  function actOk(A){return !!A&&A.cid===S.cid&&!!S.me&&A.sid===S.me.id;}
  function openAct(id,kind,pick){if(!S.on||!S.me||held()||!isStr(id)||!HID_RE.test(id)||(kind!=="act"&&kind!=="close"))return;
    const A=S.act;
    if(actOk(A)&&A.id===id&&A.kind===kind)return;
    // 칸은 한 번에 하나 — 접어서 보내는 중이면 다른 글의 칸을 열지 않고 알림만(BGSEND 1번)
    if(A&&A.busy){say("앞선 조치를 보내는 중입니다 — 끝난 뒤 눌러 주세요");return;}
    if(A&&A.shrinking)return;
    if(actOk(A)&&(A.memo.trim()||A.photos.length)&&!ask("적던 조치 내용을 버릴까요?"))return;
    clearAct();
    // 판 4 전에 보내지 못한 내 조치 완료가 있으면 그 내용을 채움(설계 7)
    const f=kind!=="act"?[]:(readFailed2()||[]).filter(e=>validFail(e)&&e.op==="ack"&&e.kind==="done"&&e.id===id&&ownData(e)&&isStr(e.memo)&&e.memo);
    const e=(pick&&f.find(x=>x.at===pick.at&&x.oid===pick.oid))||(pick?null:f[f.length-1])||null,memo=e?e.memo:"";
    S.act={id,kind,cid:S.cid,sid:S.me.id,memo,photos:[],req:"",fp:"",busy:false,retry:false,cut:null,final:null,shrinking:false,unsure:false,from:e?{at:e.at,oid:e.oid}:null,
      msg:memo?"보내지 못했던 내용을 채웠습니다 — 확인하고 보내 주세요":""};
    S.exp.add(id);refreshUI();}
  function closeAct(){const A=S.act;if(!A||A.busy)return;
    if(actOk(A)&&(A.memo.trim()||A.photos.length)&&!ask("적던 내용을 버리고 닫을까요?"))return;
    clearAct();refreshUI();}
  function clearAct(){const A=S.act;S.act=null;if(A)for(const p of A.photos)dropUrl(p.url);}
  function dropUrl(u){if(u){try{env.dropUrl(u);}catch(e){}}}
  function setActMemo(v){const A=S.act;if(!A||A.busy)return;A.memo=isStr(v)?v:"";const c=byId("ho-act-n");if(c)c.textContent=`${A.memo.trim().length}/${LIM.memo}`;
    const sb=byId("ho-act-send");if(sb)sb.disabled=!actSendable(view().find(x=>x.id===A.id&&!x.pending),A);}
  // 사진 붙이기 — 한 장씩 줄여(JPEG·1.5MB 안) 지문을 냄, 3장까지·같은 사진은 한 번
  async function addPhotos(files){const A=S.act;if(!actOk(A)||A.kind!=="act"||A.busy||A.shrinking)return "";
    const fs=Array.from(files||[]);if(!fs.length)return "";
    const over=A.photos.length+fs.length>LIM.photos;let bad=0;
    A.shrinking=true;A.msg="사진을 줄이는 중…";refreshUI();
    try{for(const f of fs){if(S.act!==A||A.photos.length>=LIM.photos)break;
        let b=null;try{b=await env.shrinkPhoto(f);}catch(e){b=null;}
        if(S.act!==A)return "";
        if(!(b instanceof Uint8Array)||b.length<3||b.length>LIM.photo||b[0]!==255||b[1]!==216||b[2]!==255){bad++;continue;}
        let sha="";try{sha=await env.sha256(b);}catch(e){sha="";}
        if(S.act!==A)return "";
        if(!isStr(sha)||!HEX64_RE.test(sha)){bad++;continue;}
        if(A.photos.some(p=>p.sha===sha)||A.photos.length>=LIM.photos)continue;
        let url="";try{url=env.photoUrl(b);}catch(e){url="";}
        A.photos.push({size:b.length,sha,bytes:b,url});}
    }finally{if(S.act===A)A.shrinking=false;}
    A.msg=bad?"줄이지 못한 사진이 있습니다 — 다른 사진을 골라 주세요":over?`사진은 ${LIM.photos}장까지입니다`:"";refreshUI();return A.msg;}
  function dropPhoto(i){const A=S.act;if(!actOk(A)||A.busy||A.shrinking||!A.photos[i])return;dropUrl(A.photos[i].url);A.photos.splice(i,1);A.msg="";
    // 뺀 뒤 같은 사진을 다시 골라도 새 요청 번호로(서버가 "사진을 다시 골라 주세요"로 거절한 옛 번호를 다시 쓰지 않게 — 제미나이 지적)
    A.req="";A.fp="";refreshUI();}
  // 보내기 — 보낼 때 입력을 굳히고 지문을 냄: 같은 입력이면 같은 요청 번호(응답을 잃고 다시 눌러도 서버에서 한 번), 바뀌면 새 번호.
  // 누르면 칸을 한 줄로 접고 뒤에서 보냄(BGSEND 1번) — 한 번 누름 = 한 차례: 누른 때부터 4분·8번, 응답이 없거나 이상하면 5초 뒤, 바쁨·점검이면 10초 뒤
  // 같은 번호·같은 who로 다시(2번). 결과 모름(unsure)은 차례 전체에 남김 — 연결 실패·시간 넘김·이상한 응답·점검이 한 번이라도 있었으면 뒤의 바쁨이
  // 지우지 않고, 요청 번호가 바뀔 때만 풂(3번). 성공은 내 조치(끝냄)가 실제로 든 응답으로만(4번). 이미 기록이 있거나(conflict)·끝난 글(closed)이면
  // 지금 글로 바꾸고 입력은 남긴 채 칸을 펼침([닫기]로 닫음 — 5번). 끄기·설정 변경·인증 실패·주인 바뀜·판 다름이면 멈추고 늦은 응답은 버림(6번)
  // 판 다름 — 앱을 새로 고칠 때까지 서버 요청을 막고, 뒤에서 보내던 조치는 지금 시도·기다림을 끊음(BGSEND 6번 — 주인 바뀜 onWho도 cutAct)
  // 판 다름 — 띠는 지금처럼, 확정(다른 정수 판)이면 새로 고칠 때까지 조치 보내기를 막고 보내던 것을 끊음(BGSEND 감사 지적)
  function protoHit(j){S.protoBad=true;S.lastErr=PROTO_MSG;if(j&&j.hard){S.protoHard=true;cutAct();}}
  // 보내던 조치를 끊음 — 멈춤 세대(cutSeq)도 올려 잠금을 기다리던 뒤처리가 멈춘 뒤 돌지 않게 함
  function cutAct(){S.cutSeq++;const A=S.act;if(A&&A.busy&&A.cut){try{A.cut();}catch(e){}}}
  // 역행하지 않는 시계(없으면 벽시계) — 마감은 두 시계 중 더 많이 흐른 쪽으로(시계를 뒤로 고쳐도·잠들어도 4분을 넘기지 않음)
  function mono(){try{const v=typeof env.mono==="function"?env.mono():NaN;return Number.isFinite(v)?v:env.now();}catch(e){return env.now();}}
  async function sendAct(){const A=S.act;if(!S.on||!A||A.busy||A.shrinking)return "";
    const fail=m=>{A.msg=m;refreshUI();return m;};
    if(!validUrl(S.cfg.url))return fail(OLD_URL_MSG);
    if(!S.me||!S.sv)return WAIT_ME;
    if(!actOk(A))return "";
    // 확정 판 다름 뒤에는 새로 고칠 때까지 보내지 않음(감사 지적)
    if(S.protoHard)return fail(PROTO_MSG);
    const memo=A.memo.trim();
    if(!memo||memo.length>LIM.memo)return fail(A.kind==="act"?"조치 내용을 1~200자로 적어 주세요":"끝내는 내용을 1~200자로 적어 주세요");
    const ph=A.kind==="act"?A.photos.slice():[];
    const fp=actFp(A);
    if(A.fp!==fp||!A.req){const r=newId();if(!r)return fail("요청 번호를 만들지 못했습니다 — 앱을 다시 열어 주세요");A.req=r;A.fp=fp;A.unsure=false;}
    const snap=snapNow(),me=S.me,id=A.id,op=A.kind,data={id,req:A.req,memo};
    if(ph.length)data.photos=ph.map(p=>({size:p.size,sha:p.sha}));
    const rest=ph.length?ph.map(p=>p.bytes):null;
    // 한 번 시도의 기다림 — 글만 15초, 사진은 25초 + 실제 보낼 본문(머리 + 줄바꿈 + 바이트) 1MB마다 15초, 언제나 마감까지 남은 시간 안으로
    const per=rest==null?LIM.timeout:LIM.actBase+Math.round((utf8Len(JSON.stringify({proto:PROTO,op,code:snap.code,who:me.id,data}))+1+ph.reduce((n,p)=>n+p.size,0))*LIM.actPerMB/1048576);
    // 마감 — 누른 때부터 벽시계·역행하지 않는 시계 중 더 많이 흐른 쪽으로 4분(시계를 뒤로 고쳐도·잠들어도 넘기지 않음 — 감사 지적)
    const w0=env.now(),m0=mono(),spent=()=>Math.max(env.now()-w0,mono()-m0);
    // 다른 창이 이 연결의 인증 실패를 적어 두었으면(알림보다 먼저 와도) 보내지도 결과를 반영하지도 않음(감사 지적, 규칙 ff)
    const stillMine=()=>{if(S.on&&S.cid&&rd(K.block)===S.cid){blocked(S.cid);return false;}return still(snap)&&S.act===A&&actOk(A);};
    // 멈춤 — 칸이 남는 경우(인증 실패로 숨김)만 이유를 남김(같은 사람이 다시 통하면 펼친 칸에 보임 — 6번)
    const halt=()=>{if(S.act===A)A.msg="보내기를 멈췄습니다 — 다시 누르세요(적은 내용은 그대로 있습니다)";return "";};
    let tries=0,last=null,unsure=A.unsure;
    A.busy=true;A.retry=false;A.msg="";refreshUI();
    try{
      for(;;){
        if(!stillMine())return halt();
        if(S.protoHard){last={k:"proto"};break;}
        const left=LIM.actBudget-spent();
        if(tries>=LIM.actTries||left<LIM.actMinLeft)break;
        tries++;A.retry=tries>1;if(tries>1)refreshUI();
        const r=await call(snap,op,data,rest,Math.min(per,left),me.id,f=>{A.cut=f;});A.cut=null;
        if(!r||r.kind!=="resp")unsure=true;
        A.unsure=unsure;
        // 보낸 뒤 응답을 판정하지 못하고 멈추면(인증 실패·끄기·판 다름·마감 넘김) 서버에 적혔을 수 있음 — 결과 모름(같은 번호로 다시 보낼 수 있게 — 감사 지적)
        if(!stillMine()){A.unsure=true;return halt();}
        if(S.protoHard){A.unsure=unsure=true;last={k:"proto"};break;}
        // 마감(4분)을 넘겨 온 응답은 반영하지 않음 — 잠든 사이 늦게 풀린 응답 등(2번, 감사 지적)
        if(spent()>LIM.actBudget){A.unsure=unsure=true;last={k:"net"};break;}
        let j=judge(r,b=>b.gone===true||(itemOk(b.item)&&b.item.id===id));
        // 판 번호가 없거나 정수가 아닌 응답은 이상한 응답(다시) — 올바른 다른 판 번호만 판 다름(4번)
        if(j.k==="proto"&&!j.hard)j={k:"retry",msg:"서버 응답이 이상합니다"};
        // 상태를 바꾸는 오류(인증·주인 바뀜·거절)는 정상 오류 모양(ok:false)일 때만 — 빠진 응답은 같은 번호로 다시(감사 지적, 규칙 cc·gg)
        if((j.k==="auth"||j.k==="who"||j.k==="reject")&&r.body.ok!==false)j={k:"retry",msg:"서버 응답이 이상합니다"};
        if(j.k==="auth"){onAuth();return halt();}
        // 코드 주인이 바뀜 — 입력은 앞사람 것이라 버리고 목록으로 새 주인을 확인
        if(j.k==="who"){onWho();sync();return j.msg;}
        if(j.k==="ok"){if(!learnMe(j.me))return "";
          // 지워진 글 — 앞서 확정된 이 요청의 재전송이면(saved) 적은 것으로 정리, 아니면 적은 내용·사진을 남기고 알림([닫기]로 정리 — 규칙 z, 감사 지적)
          if(j.body.gone===true){cacheDrop(id);S.wgen++;A.busy=false;
            if(j.body.saved===true){clearAct();dropFailedDone(id,A.from);say("적은 뒤 글이 지워졌습니다");refreshUI();return "";}
            A.unsure=false;A.final={err:"gone",fp};return fail("지워진 글이라 적지 않았습니다 — 적은 내용은 [닫기]로 정리하세요");}
          const ci=cleanItem(j.body.item);
          if(ci&&actLanded(ci,op,me.id,memo,ph.length)){A.busy=false;
            putItem(j.body.item);clearAct();dropFailedDone(id,A.from);say(op==="act"?"조치를 적었습니다":"글을 끝냈습니다");refreshUI();return "";}
          j={k:"retry",msg:"서버 응답이 이상합니다"};}
        if(j.k==="proto"){last=j;break;}
        // 거절 — 이 요청 번호는 적히지 않음(같은 번호의 다시 보내기는 서버가 성공으로 돌려줌) → 결과를 앎
        // 확정 거절은 칸에 남겨 카드·목록 밖 상자 모두 같은 보내기 가능 여부를 씀(감사 지적)
        if(j.k==="reject"){A.busy=false;A.unsure=false;A.final={err:j.err,fp};if(itemOk(j.item)&&j.item.id===id)putItem(j.item);return fail(j.msg);}
        // 다시 — 바쁨·점검은 10초, 연결 실패·시간 넘김·이상한 응답은 5초(점검은 확정 뒤에 올 수 있어 결과 모름 — 3번)
        if(j.k!=="retry"||!j.busy||j.maint)unsure=true;
        A.unsure=unsure;last=j;
        const g0=j.k==="retry"&&j.busy?LIM.actBusyGap:LIM.actNetGap;
        // 다음 시도를 보낼 수 없으면(8번 다 씀·기다린 뒤 남은 시간이 모자람) 헛기다리지 않고 바로 펼침(제미나이 지적)
        if(tries>=LIM.actTries||LIM.actBudget-spent()<g0+LIM.actMinLeft)break;
        if(!(await pause(g0,f=>{A.cut=f;}))){A.cut=null;if(stillMine()&&S.protoHard){last={k:"proto"};break;}return halt();}
        A.cut=null;
      }
    }finally{A.busy=false;A.retry=false;A.cut=null;}
    if(!stillMine())return halt();
    if(last&&last.k==="proto"){if(last.hard)protoHit(last);fail(PROTO_MSG);return PROTO_MSG;}
    fail(unsure?"보내지 못했습니다 — 다시 누르세요(적은 내용은 그대로 있습니다)":(last&&last.busy&&last.smsg)||"보내지 못했습니다 — 잠시 뒤 다시 누르세요");
    return op==="act"?"조치를 보내지 못했습니다 — 카드에서 다시 보내 주세요":"끝내기를 보내지 못했습니다 — 카드에서 다시 보내 주세요";}
  // 기다림 — 끄기·인증 실패·주인 바뀜(abortAll)·판 다름(protoHit)이면 바로 풀림(true = 끝까지 기다림)
  function pause(ms,hold){return new Promise(resolve=>{let t=null;const stop=()=>{S.inflight.delete(stop);S.timers.delete(t);try{env.clearTimeout(t);}catch(e){}resolve(false);};
    S.inflight.add(stop);if(hold)hold(stop);t=later(()=>{S.inflight.delete(stop);resolve(true);},ms);});}
  // 조치가 올라간 글의 옛 조치 완료(못 보낸 글) — 조치 칸에 채웠던 그 한 줄만(같은 글의 다른 옛 원문은 남김 — 감사 지적)
  function dropFailedDone(id,from){if(!from)return Promise.resolve();const snap=snapNow(),mid=S.me?S.me.id:"",cs=S.cutSeq;
    // 잠금을 기다리는 사이 끄기·설정 변경·인증 실패·주인 바뀜(다른 경로 포함)·확정 판 다름이 있었으면 저장소를 바꾸지 않음(규칙 ff — 제미나이·감사 지적)
    return withBox(()=>{if(!still(snap)||!S.me||S.me.id!==mid||S.cutSeq!==cs||S.protoHard)return;const f=readFailed2();if(!f)return;
      const g=f.filter(e=>!(validFail(e)&&e.op==="ack"&&e.kind==="done"&&e.id===id&&e.at===from.at&&e.oid===from.oid&&ownData(e)));
      if(g.length!==f.length){if(g.length)wr(K.failed2,JSON.stringify(g));else rm(K.failed2);}}).then(()=>refreshUI(),()=>{});}
  // 조치 사진 보기 — 한 번에 한 장, 받은 사진은 이 화면의 임시 주소로만(저장하지 않음), 연결·사람에 묶고 닫기·인증 실패·주인 바뀜·끄기에 지움(설계 5)
  function viewPhoto(id,sid,i){if(!S.on||!S.me||!S.cache||held())return Promise.resolve("");
    const it=S.cache.items.find(x=>x.id===id),d=it&&it.dones.find(x=>x.sid===sid);if(!d||!d.ph[i])return Promise.resolve("");
    return loadPhoto(id,sid,d.ph.slice(),i);}
  async function loadPhoto(id,sid,list,i){if(!S.on||!S.me)return "";closeView();
    const V={id,sid,list,i,url:"",busy:true,msg:"사진을 받는 중…",cid:S.cid,me:S.me.id};S.view=V;refreshUI();
    const snap=snapNow();
    // 받은 것 — 메타(크기·지문)와 바이트가 함께 온 응답만(바이트 없는 성공 JSON은 이상한 응답 — 설계 2)
    const r=await call(snap,"photo_get",{id,fid:list[i]},null,LIM.fileTimeout,undefined,f=>{V.stop=f;});
    const j=judge(r,b=>Number.isInteger(b.size)&&b.size>=3&&b.size<=LIM.photo&&isStr(b.sha256)&&HEX64_RE.test(b.sha256)&&r.bytes instanceof Uint8Array);
    if(!still(snap)||S.view!==V)return "";
    V.busy=false;
    if(j.k==="auth"){onAuth();return "";}
    if(j.k==="proto"){protoHit(j);V.msg=PROTO_MSG;refreshUI();return PROTO_MSG;}
    if(j.k==="ok"&&!learnMe(j.me))return "";
    if(j.k!=="ok"){V.msg=j.k==="reject"?j.msg:j.k==="net"?"받지 못했습니다 — 연결을 확인하고 다시 누르세요":(j.busy&&j.smsg)||"받지 못했습니다 — 잠시 뒤 다시 누르세요";refreshUI();return V.msg;}
    // 바이트 길이·JPEG 표시·지문이 메타와 같을 때만 염(연결 세대는 지문을 낸 뒤 다시 확인)
    const b=r.bytes;let sha="";
    if(b.length===j.body.size&&b[0]===255&&b[1]===216&&b[2]===255){try{sha=await env.sha256(b);}catch(e){sha="";}}
    if(!still(snap)||S.view!==V)return "";
    if(sha!==j.body.sha256){V.msg="받은 사진이 이상합니다 — 다시 누르세요";refreshUI();return V.msg;}
    let u="";try{u=env.photoUrl(b);}catch(e){u="";}
    if(S.view!==V){dropUrl(u);return "";}
    V.url=u;V.msg=u?"":"사진을 열지 못했습니다";refreshUI();return V.msg;}
  // 사진 보기 닫기 — 받던 요청을 끊고 임시 주소를 지움. 보드가 닫혀 있으면 다시 그리지 않으므로 목록 칸을 비움(열 때 open()이 새로 그림 — 제미나이 지적)
  function closeView(){const V=S.view;S.view=null;if(!V)return;
    if(V.busy&&V.stop){try{V.stop();}catch(e){}}dropUrl(V.url);
    if(env.doc&&!isShown("ho-inbox")){const b=byId("ho-in-body");if(b)b.textContent="";}}
  // 보드 닫기(✕) — 사진 보기를 함께 닫음
  function closeBoard(){env.closeOv("ho-inbox");closeView();}

  // ── 공용 파일 — 목록은 화면에만(저장하지 않음), 탭을 열 때·[새로 받기]·올린 뒤에만 받음 ──
  function fileAlive(snap,fg,F){return still(snap)&&S.fgen===fg&&S.F===F;}
  async function filesLoad(more){
    if(!S.on)return;const F=S.F;if(more&&!F.next)return;
    const snap=snapNow(),fg=S.fgen,tok=++F.load;
    F.msg="목록 받는 중…";renderFiles();
    const data={cat:F.cat};if(more)data.page=F.next;
    const j=judge(await call(snap,"files",data),b=>Array.isArray(b.items)&&Array.isArray(b.cats));
    if(!fileAlive(snap,fg,F)||F.load!==tok)return;
    if(j.k==="ok"){if(!learnMe(j.me))return;const list=j.body.items.slice(0,LIM.page*2).map(cleanFile).filter(Boolean);
      if(more){const have=new Set(F.items.map(i=>i.id));F.items=F.items.concat(list.filter(i=>!have.has(i.id)));}else F.items=list;
      F.cats=cleanCats(j.body.cats,LIM.cats);
      if(Array.isArray(j.body.oldCats)){F.old=cleanCats(j.body.oldCats,LIM.oldCats).filter(c=>F.cats.indexOf(c)<0);F.oldMore=j.body.oldMore===true||j.body.oldCats.length>LIM.oldCats;}
      F.next=isStr(j.body.next)&&PAGE_RE.test(j.body.next)?j.body.next:"";F.loaded=true;F.msg="";renderFiles();return;}
    if(j.k==="auth"){onAuth();return;}
    if(j.k==="proto"){if(j.hard){protoHit(j);refreshUI();}F.msg=PROTO_MSG;renderFiles();return;}
    F.msg=j.k==="net"?"연결 안 됨":(j.smsg||j.msg||"서버 오류");renderFiles();
  }
  function pickCat(c){if(!S.on||!isStr(c))return;const F=S.F;F.cat=c;F.items=[];F.next="";F.loaded=false;filesLoad(false);}
  // 올리기 시도 — 시도(번호·분류·파일)는 목록 그리기와 따로 앱이 켜져 있는 동안 남고, 분류나 파일을 바꾸면 새 번호
  function startUpload(){if(!S.on)return "";if(S.F.busy)return FILE_BUSY;
    if(!S.F.att){const id=newId();if(!id)return "올리기 번호를 만들지 못했습니다 — 앱을 다시 열어 주세요";
      S.F.att={id,cat:"",name:"",size:0,sha:"",bytes:null,msg:""};}
    renderFiles();return "";}
  function cancelUpload(){if(S.F.busy==="put")return "";S.F.att=null;renderFiles();return "";}
  function setUpCat(c){const a=S.F.att;if(!a||S.F.busy)return;c=isStr(c)?c:"";if(c!==a.cat){a.cat=c;a.id=newId();a.sent=false;}a.msg="";renderFiles();}
  async function setUpFile(f){const a=S.F.att;if(!a||S.F.busy)return "";const fg=S.fgen,snap=snapNow();
    Object.assign(a,{id:newId(),name:"",size:0,sha:"",bytes:null,msg:"",sent:false});const token=a.id;
    const fail=m=>{a.msg=m;renderFiles();return m;};
    if(!f){renderFiles();return "";}
    const nm=fileName(f.name);if(!nm.ok)return fail(nm.msg);
    if(!Number.isInteger(f.size)||f.size<1)return fail("빈 파일은 올릴 수 없습니다");
    if(f.size>LIM.file)return fail("파일은 10MB까지입니다");
    a.msg="파일 읽는 중…";renderFiles();
    let bytes=null,sha="";
    try{bytes=await env.readFile(f);if(bytes&&bytes.length===f.size)sha=await env.sha256(bytes);}catch(e){bytes=null;}
    if(S.fgen!==fg||S.F.att!==a||a.id!==token||!still(snap))return "";
    if(!(bytes instanceof Uint8Array)||bytes.length!==f.size||!isStr(sha)||!HEX64_RE.test(sha))return fail("파일을 읽지 못했습니다 — 다시 고르세요");
    Object.assign(a,{name:nm.name,size:f.size,sha,bytes,msg:""});renderFiles();return "";}
  async function doUpload(){const a=S.F.att,F=S.F;if(!S.on||!a)return "";if(F.busy)return FILE_BUSY;
    if(!a.cat||(!a.sent&&F.cats.indexOf(a.cat)<0)){a.msg="분류를 고르세요";renderFiles();return a.msg;}
    if(!a.bytes||!a.id){a.msg="파일을 고르세요";renderFiles();return a.msg;}
    const snap=snapNow(),fg=S.fgen;
    F.busy="put";a.sent=true;a.msg="올리는 중… 창을 닫지 마세요";renderFiles();
    let j;
    try{j=judge(await call(snap,"file_put",{id:a.id,cat:a.cat,name:a.name,size:a.size,sha:a.sha},[a.bytes],LIM.fileTimeout),b=>!!cleanFile(b.file));}
    finally{F.busy="";}
    if(!fileAlive(snap,fg,F))return "";
    if(j.k==="auth"){onAuth();return "";}
    if(j.k==="ok"){if(!learnMe(j.me))return "";const it=cleanFile(j.body.file);if(F.att===a)F.att=null;
      if(!F.items.some(i=>i.id===it.id)&&(!F.cat||F.cat===it.cat))F.items.unshift(it);
      say("올렸습니다 — 「"+it.name+"」");renderFiles();filesLoad(false);return "";}
    if(j.k==="proto"&&j.hard){protoHit(j);refreshUI();}
    a.msg=j.k==="proto"?PROTO_MSG:j.k==="reject"?j.msg:(j.busy&&j.smsg)?j.smsg:"올리지 못했습니다 — 다시 누르세요";
    renderFiles();return a.msg;}
  async function doDownload(id){if(!S.on)return "";const F=S.F;if(F.busy)return FILE_BUSY;if(F.att)return UP_OPEN;
    const it=F.items.find(i=>i.id===id);if(!it)return "";
    const snap=snapNow(),fg=S.fgen;
    F.busy="get";F.msg="받는 중… 「"+it.name+"」 창을 닫지 마세요";renderFiles();
    // 받은 것 — 메타(이름·크기·지문)와 바이트가 함께 온 응답만, 지문은 받는 중 표시를 둔 채로 냄(설계 2)
    let j,r=null,sha="";
    try{r=await call(snap,"file_get",{id:it.id},null,LIM.fileTimeout);
      j=judge(r,b=>isStr(b.name)&&Number.isInteger(b.size)&&isStr(b.sha256)&&HEX64_RE.test(b.sha256)&&r.bytes instanceof Uint8Array);
      if(j.k==="ok"&&r.bytes.length===j.body.size){try{sha=await env.sha256(r.bytes);}catch(e){sha="";}}}
    finally{F.busy="";}
    if(!fileAlive(snap,fg,F))return "";
    if(j.k==="auth"){onAuth();return "";}
    const done=m=>{F.msg=m;renderFiles();return m;};
    if(j.k==="proto"){if(j.hard){protoHit(j);refreshUI();}return done(PROTO_MSG);}
    if(j.k!=="ok")return done(j.k==="reject"?j.msg:j.k==="net"?"받지 못했습니다 — 연결을 확인하고 다시 누르세요":(j.busy&&j.smsg)||"받지 못했습니다 — 잠시 뒤 다시 누르세요");
    if(!learnMe(j.me))return "";
    const b=j.body,nm=fileName(b.name),bytes=r.bytes;
    if(!(nm.ok&&nm.name===b.name&&b.size>=1&&b.size<=LIM.file&&bytes.length===b.size&&sha===b.sha256))return done("받은 파일이 이상합니다 — 다시 누르세요");
    if(!fileAlive(snap,fg,F))return "";
    let ok=false;try{ok=env.save(bytes,nm.name)!==false;}catch(e){ok=false;}
    if(!ok)return done("저장하지 못했습니다 — 다시 누르세요");
    say("내려받기를 시작했습니다 — 「"+nm.name+"」 태블릿의 내려받기 폴더를 확인하세요");return done("");}

  // ── 표시 ──
  function view(){return S.on?mergeView(S.cache,S.box,S.cid,S.me,env.now(),S.sv,actOk(S.act)?S.act.id:""):[];}
  function unreadCount(){if(!S.on||!S.me)return 0;const now=env.now();return view().filter(it=>isUnread(it,S.me,now)).length;}

  // ── 화면 조각(서버 글·파일 이름은 textContent로만) ──
  function byId(id){try{return env.doc?env.doc.getElementById(id):null;}catch(e){return null;}}
  function isShown(id){const e=byId(id);return !!e&&e.classList.contains("show");}
  function val(id){const e=byId(id);return e?String(e.value||""):"";}
  function setVal(id,v){const e=byId(id);if(e)e.value=v;}
  function setMsg(m){S.tseq++;const e=byId("ho-set-msg");if(e)e.textContent=m||"";}
  // 연결 시험 — 기다리는 사이 다른 설정 문구(저장·켜기·끄기·지우기·창 다시 열기)가 나왔으면 늦게 온 결과는 버림
  function runTest(){setMsg("연결 시험 중…");const my=S.tseq;const done=m=>{if(S.tseq===my)setMsg(m);};
    return testConnection().then(done,()=>done("연결 시험 실패"));}
  function el(tag,attrs,kids){const d=env.doc;const n=d.createElement(tag);
    if(attrs)for(const k of Object.keys(attrs)){const v=attrs[k];
      if(v==null||v===false)continue;
      if(k==="class")n.className=v;
      else if(k==="style")n.style.cssText=v;
      else if(k==="checked"||k==="value")n[k]=v;
      else if(k.slice(0,2)==="on"&&typeof v==="function")n.addEventListener(k.slice(2),function(ev){try{v.call(n,ev);}catch(e){}});
      else n.setAttribute(k,String(v));}
    if(kids!=null)for(const c of (Array.isArray(kids)?kids:[kids])){if(c==null||c===false)continue;n.appendChild(isStr(c)?d.createTextNode(c):c);}
    return n;}
  function btn(text,cls,fn,small,off){return el("button",{type:"button",class:"btn "+cls,style:small?"flex:0 0 auto;height:38px;font-size:14px;padding:0 14px":null,disabled:!!off,onclick:fn},[text]);}
  function report(m){Promise.resolve(m).then(x=>{if(x)say(x);},()=>{});}
  function ensureStyle(){if(byId("ho-style"))return;(env.doc.head||env.doc.body).appendChild(el("style",{id:"ho-style"},[CSS]));}
  function buildUI(){if(!env.doc)return;try{ensureStyle();
    if(!byId("ho-btn")){const b=el("button",{type:"button",id:"ho-btn",class:"tool t-ho",onclick:()=>open()},["📨 업무 공유",el("span",{id:"ho-badge",class:"ho-badge"})]);
      const fs=byId("fs-btn");if(fs&&fs.parentNode)fs.parentNode.insertBefore(b,fs);else{const tb=env.doc.querySelector(".toolbar");if(tb)tb.appendChild(b);}}
    }catch(e){}}
  function removeUI(){if(!env.doc)return;try{
    for(const id of ["ho-inbox","ho-pop"])if(isShown(id))env.closeOv(id);
    for(const id of ["ho-btn","ho-inbox","ho-pop","ho-style"]){const e=byId(id);if(e&&e.parentNode)e.parentNode.removeChild(e);}
    updateSettingsStatus();}catch(e){}}
  function refreshUI(){if(!S.on||!env.doc)return;try{
    const b=byId("ho-badge");if(b){const n=unreadCount();b.textContent=n>99?"99+":String(n);b.className=n>0?"ho-badge show":"ho-badge";}
    if(isShown("ho-inbox")){renderInbox();renderCompose();}updateSettingsStatus();}catch(e){}}
  function fmtStamp(at){return at.slice(5,10)+" "+at.slice(11,16);}
  function fmtHM(ms){return okMs(ms)&&ms>0?kstStamp(ms).slice(11,16):"";}
  function statusText(){
    if(S.authBlocked)return "개인 코드를 확인하세요 — 설정에서 코드를 다시 적어 주세요";
    if(S.lastErr)return `마지막 받음 ${fmtHM(S.lastOk)||"없음"} — ${S.lastErr}`;
    if(S.lastOk)return `받음 ${fmtHM(S.lastOk)}`;
    return "받는 중…";
  }
  // 업무 보드(전체 화면) — 머리줄(제목·나·받은 시각·새로 받기·✕) / 거르기 줄(전체·나에게·미조치·공용 파일·찾기, 목록을 내려도 위에 남음) /
  // 글 쪽: 쓰기 칸(#ho-compose, 쓰는 동안 목록 대신)과 팀원 판·목록(#ho-in-body), 파일 쪽: #ho-files / 떠 있는 [글 쓰기]
  function ensureInbox(){if(byId("ho-inbox"))return;
    const fb=(k,label)=>el("button",{type:"button",class:"ho-fbtn",id:"ho-f-"+k,onclick:()=>pickFilter(k)},[label]);
    const sc=el("div",{class:"ho-main",id:"ho-scroll",onscroll:function(){paintFold();}},[
      el("div",{class:"ho-fbar"},[fb("all","전체"),fb("me","나에게"),fb("open","미조치"),el("button",{type:"button",class:"ho-fbtn",id:"ho-tab-file",onclick:()=>showTab("file")},["📁 공용 파일"]),
        el("button",{type:"button",class:"ho-fbtn sel",id:"ho-sel",style:"display:none",onclick:()=>pickPerson("")}),
        el("input",{type:"search",id:"ho-q",class:"ho-q",placeholder:"🔍 찾기",autocomplete:"off",oninput:function(){S.q=String(this.value||"");renderInbox();}})]),
      el("div",{id:"ho-post-pane"},[el("div",{id:"ho-compose"}),el("div",{id:"ho-in-body"})]),
      el("div",{id:"ho-file-pane",style:"display:none"},[el("div",{id:"ho-files"})])]);
    const ov=el("div",{class:"ov ho-full",id:"ho-inbox"},[el("div",{class:"ho-board",id:"ho-board"},[
      el("div",{class:"ho-head"},[el("h3",null,["📨 업무 공유"]),el("div",{class:"ho-who",id:"ho-who"}),el("div",{class:"ho-stat",id:"ho-stat"}),
        el("button",{type:"button",class:"ho-hbtn",id:"ho-refresh",onclick:()=>{sync();if(S.tab==="file")filesLoad(false);}},["새로 받기"]),
        el("button",{type:"button",class:"x",onclick:()=>closeBoard()},["✕"])]),
      el("div",{class:"ho-band",id:"ho-band"}),sc,
      el("button",{type:"button",id:"ho-c-open",class:"ho-fab",onclick:()=>report(openCompose())},["✏️ 글 쓰기"])])]);
    env.doc.body.appendChild(ov);}
  function paintHead(){const w=byId("ho-who");if(w)w.textContent=S.me?`${S.me.name} · ${S.me.team||"소속 없음"}`:"";
    const s=byId("ho-stat");if(s)s.textContent=statusText();
    const b=byId("ho-band");if(b)b.textContent=S.protoBad?PROTO_MSG:"";}
  function paintTabs(){const post=S.tab==="post",writing=post&&!!S.draft;
    for(const k of ["all","me","open"]){const b=byId("ho-f-"+k);if(b)b.className="ho-fbtn"+(post&&!writing&&S.filter===k?" on":"");}
    const tf=byId("ho-tab-file");if(tf)tf.className="ho-fbtn"+(post?"":" on");
    const pp=byId("ho-post-pane"),fp=byId("ho-file-pane");if(pp)pp.style.display=post?"":"none";if(fp)fp.style.display=post?"none":"";
    const fab=byId("ho-c-open");if(fab)fab.style.display=post&&!S.draft?"":"none";
    const q=byId("ho-q");if(q)q.style.display=post&&!writing?"":"none";
    paintFold();}
  // 목록을 내려 팀원 판이 위로 사라지면 거르기 줄에 "선택: 이름 ✕"만 남김(판 자체는 목록과 함께 흘러가 화면이 흔들리지 않음)
  function paintFold(){const sel=byId("ho-sel");if(!sel)return;const sc=byId("ho-scroll"),tm=byId("ho-team");
    const gone=!!(sc&&tm&&Number.isFinite(tm.offsetTop)&&Number.isFinite(tm.offsetHeight)&&sc.scrollTop>tm.offsetTop+tm.offsetHeight);
    const p=S.pick&&S.tab==="post"&&!S.draft?personName(S.pick):"";
    sel.textContent=p?`선택: ${p} ✕`:"";sel.style.display=p&&gone?"":"none";}
  function showTab(k){S.tab=k==="file"?"file":"post";closeView();paintTabs();
    if(S.tab==="file"){renderFiles();filesLoad(false);}else{renderCompose();renderInbox();}}
  function pickFilter(k){S.tab="post";S.filter=k==="me"||k==="open"?k:"all";closeView();paintTabs();renderCompose();renderInbox();const sc=byId("ho-scroll");if(sc)sc.scrollTop=0;}
  function pickPerson(id){S.pick=S.pick===id?"":id;renderInbox();}
  function personName(id){if(S.me&&id===S.me.id)return S.me.name+"(나)";const t=S.cache&&S.cache.team.find(y=>y.id===id);if(t)return t.name;
    const it=view().find(y=>y.sid===id);return it?it.name:id;}
  // 쓰기 칸 — 같은 초안이면 글 칸·근무지 칸은 그대로 두고 받는 사람·문장·켜기·안내 줄·단추만 다시 그림(쓰는 중인 글을 다시 그리지 않음)
  function renderCompose(){const host=byId("ho-compose");if(!host)return;const d=S.draft;paintTabs();
    if(!d){host.textContent="";host.className="";return;}
    const ta=byId("ho-c-text");
    if(!ta||ta.getAttribute("data-id")!==d.id){host.textContent="";host.className="ho-compose";
      host.appendChild(el("div",{class:"ho-ctitle"},["✏️ 글 쓰기"]));
      host.appendChild(el("div",{id:"ho-c-to"}));
      host.appendChild(el("div",{id:"ho-c-ph"}));
      host.appendChild(el("textarea",{id:"ho-c-text","data-id":d.id,maxlength:String(LIM.body),placeholder:"알릴 내용(2000자까지)",value:d.body,
        oninput:function(){S.caret=true;editDraft({body:this.value});},onfocus:function(){S.caret=true;}}));
      host.appendChild(el("input",{type:"text",id:"ho-c-place",maxlength:String(LIM.place),placeholder:"근무지(이 글에만 — 30자까지)",value:d.place,
        oninput:function(){editDraft({place:this.value});}}));
      host.appendChild(el("div",{class:"ho-opt",id:"ho-c-opt"}));
      host.appendChild(el("div",{class:"ho-note",id:"ho-c-note"}));
      host.appendChild(el("div",{class:"ho-cmsg",id:"ho-c-msg"}));
      host.appendChild(el("div",{class:"ho-acts"},[
        el("button",{type:"button",id:"ho-c-send",class:"btn btn-g",style:"flex:0 0 auto;height:42px;font-size:15px;padding:0 20px",onclick:()=>{submitPost().catch(()=>{});}},["올리기"]),
        btn("취소","btn-s",()=>report(cancelCompose()),true)]));}
    const to=draftTo(d),ok=!!d.scope&&!!to&&to.length>0&&(d.scope!=="직접"||to.length<=LIM.to);
    paintComposeTo(d);paintPhrases();paintComposeOpt(d);
    const nt=byId("ho-c-note");if(nt)nt.textContent=composeNote(d,to);
    const sb=byId("ho-c-send");if(sb){sb.disabled=!!S.posting||!ok;sb.textContent=S.posting?"올리는 중…":ok?`${to.length}명에게 올리기`:"올리기";}
    for(const fid of ["ho-c-text","ho-c-place"]){const e=byId(fid);if(e)e.readOnly=!!S.posting;}
    paintComposeMsg();}
  // 받는 사람 — [전체][사감][교사][직접 고르기], 기본은 아무것도 안 고름. 직접이면 지금 명단의 팀원 칩(나 빼고)
  function paintComposeTo(d){const host=byId("ho-c-to");if(!host)return;host.textContent="";const off=!!S.posting;
    host.appendChild(el("div",{class:"ho-sub"},["받는 사람"]));
    host.appendChild(el("div",{class:"ho-seg"},SCOPES.map(k=>el("button",{type:"button",class:"ho-fbtn"+(d.scope===k?" on":""),id:"ho-c-s-"+k,disabled:off,
      onclick:()=>editDraft({scope:k})},[k==="직접"?"직접 고르기":k]))));
    if(d.scope!=="직접"||!S.cache||!S.me)return;
    const team=S.cache.team.filter(t=>t.id!==S.me.id);
    for(const g of ["교사","사감",""]){const ms=team.filter(t=>t.team===g);if(!ms.length)continue;
      host.appendChild(el("div",{class:"ho-trow"},[el("div",{class:"ho-tl"},[g||"소속 없음"])].concat(ms.map(t=>el("button",{type:"button",class:"ho-pc"+(d.pick.indexOf(t.id)>=0?" on":""),
        disabled:off,onclick:()=>editDraft({toggle:t.id})},[pcName(t.name)])))));}}
  // 사람 칩의 이름 — 긴 이름은 이름만 줄임표로 자름(옆의 숫자는 늘 보이게)
  function pcName(n){return el("span",{class:"nm"},[n]);}
  // 자주 쓰는 문장 — 분류 단추 → 그 분류 문장 칩(누르면 본문에 넣음), 문장이 없으면 줄을 보이지 않음
  function paintPhrases(){const host=byId("ho-c-ph");if(!host)return;host.textContent="";const ph=S.cache?S.cache.phrases:[];if(!ph.length)return;
    const cats=[];for(const p of ph)if(cats.indexOf(p.cat)<0)cats.push(p.cat);if(cats.indexOf(S.phCat)<0)S.phCat="";
    host.appendChild(el("div",{class:"ho-sub"},["자주 쓰는 문장"]));
    host.appendChild(el("div",{class:"ho-chips",style:"margin-bottom:4px"},cats.map(c=>el("button",{type:"button",class:"ho-chip"+(S.phCat===c?" on":""),
      onclick:()=>{S.phCat=S.phCat===c?"":c;paintPhrases();}},[c]))));
    if(S.phCat)host.appendChild(el("div",{class:"ho-chips"},ph.filter(p=>p.cat===S.phCat).map(p=>el("button",{type:"button",class:"ho-chip old",disabled:!!S.posting,
      onclick:()=>insertPhrase(p.text)},[p.text]))));}
  function paintComposeOpt(d){const host=byId("ho-c-opt");if(!host)return;host.textContent="";const off=!!S.posting;
    host.appendChild(el("button",{type:"button",class:"ho-tg urg"+(d.urgent?" on":""),id:"ho-c-urg",disabled:off,onclick:()=>editDraft({urgent:!d.urgent})},[(d.urgent?"✔ ":"")+"긴급"]));
    host.appendChild(el("div",{class:"ho-optx"},["목록 맨 위·빨간 띠. 바로 울리지 않습니다 — 정말 급하면 전화"]));
    host.appendChild(el("button",{type:"button",class:"ho-tg need"+(d.need?" on":""),id:"ho-c-need",disabled:off,onclick:()=>editDraft({need:!d.need})},[(d.need?"✔ ":"")+"조치 필요"]));
    host.appendChild(el("div",{class:"ho-optx"},["끝날 때까지 14일이 지나도 남음"]));}
  // 올리기 단추 바로 위 안내 — 누가 보고 몇 명에게 확인을 요청하는지
  function composeNote(d,to){if(!d.scope)return "받는 사람을 고르세요";if(!to)return NO_TEAM;if(!to.length)return noTo(d);
    if(d.scope==="직접"&&to.length>LIM.to)return "받는 사람은 20명까지입니다";
    if(d.scope==="전체")return `팀원 모두(${to.length}명)가 봅니다. ${to.length}명에게 확인을 요청합니다.`;
    const names=to.slice(0,LIM.nameShow).map(id=>teamName(id)||id).join("·")+(to.length>LIM.nameShow?` 외 ${to.length-LIM.nameShow}명`:"");
    return `${names}${wa(names)} 나만 봅니다(운영자는 열람 가능). ${to.length}명에게 확인을 요청합니다.`;}
  function paintComposeMsg(){const m=byId("ho-c-msg");if(m)m.textContent=S.cmsg||S.draftWarn||"";}
  function failLabel(e){return e.op==="post"?"글":e.op==="ack"?(e.kind==="done"?"조치":"확인"):"삭제";}
  // 못 보낸 글 — 다른 연결(다른 개인 코드)의 것은 본문을 숨기고 [버리기]만(결정 12)
  function failRow(e){const other=!ownData(e);
    const acts=[];
    // [다시 쓰기]로 고친 글이 아직 보내지는 중이면 원문은 남기되 또 다시 쓰지 않게
    const resend=e.op==="post"&&S.box.some(x=>x.op==="post"&&x.from&&x.from.id===e.id&&x.from.at===e.at);
    if(e.op==="post"&&!resend&&!other)acts.push(btn("다시 쓰기","btn-p",()=>{report(openCompose({body:e.body,place:e.place,urgent:e.urgent,need:e.need,from:{id:e.id,at:e.at}}));
      const sc=byId("ho-scroll");if(sc)sc.scrollTop=0;},true));
    const memoE=!other&&e.op==="ack"&&e.kind==="done"&&isStr(e.memo)&&e.memo,fk=e.id+"|"+e.at+"|"+e.oid;
    if(memoE){acts.push(btn(S.failOpen.has(fk)?"접기":"내용 보기","btn-s",()=>{if(S.failOpen.has(fk))S.failOpen.delete(fk);else S.failOpen.add(fk);renderInbox();},true));
      const it=S.cache&&S.cache.items.find(x=>x.id===e.id);
      if(it&&S.me&&it.v===3&&!it.bad&&it.need&&!closedOf(it)&&rcpts(it).indexOf(S.me.id)>=0&&!it.dones.some(d=>d.sid===S.me.id))
        acts.push(btn("조치 칸에 채우기","btn-g",()=>{openAct(e.id,"act",{at:e.at,oid:e.oid});},true));}
    acts.push(btn("버리기","btn-r",()=>{if(!ask(e.op==="post"?"이 글을 버릴까요? 되돌릴 수 없습니다.":"이 기록을 버릴까요?"))return;dropFailed(e.id,e.at).then(()=>refreshUI(),()=>{});},true));
    if(other)return el("div",{class:"ho-fail"},[el("div",null,[e.own==="none"?`${failLabel(e)} — 예전 판 기록(쓴 사람을 알 수 없어 내용은 숨김 — 버려 주세요)`:`${failLabel(e)} — 다른 개인 코드로 보내지 못한 것(내용은 숨김 — 그 코드로 돌아오면 보입니다)`]),el("div",{class:"ho-acts",style:"margin-top:6px"},acts)]);
    const text=e.op==="post"?` 「${cut(e.body.replace(/\s+/g," ").trim(),40)}」`:e.op==="ack"&&isStr(e.memo)&&e.memo?(S.failOpen.has(e.id+"|"+e.at+"|"+e.oid)?` 「${e.memo}」`:` 「${cut(e.memo.replace(/\s+/g," ").trim(),40)}」`):"";
    const was=isStr(e.sv)&&e.sv&&S.sv&&(e.sv!==S.sv||(S.me&&e.sid&&e.sid!==S.me.id))?" (다른 서버·사감용이었음)":"";
    const note=resend?" — 다시 쓴 글을 보내는 중(보내지면 지워집니다)":e.chk!==undefined?" — 올라갔는지 확인하지 못했습니다(목록에서 먼저 찾아보세요)":"";
    return el("div",{class:"ho-fail"},[el("div",null,[`${failLabel(e)}${text} — ${e.msg}${was}${note}`]),el("div",{class:"ho-acts",style:"margin-top:6px"},acts)]);}
  // 팀원 판 — 소속별 줄(교사·사감·소속 없음 — 교사 줄이 위, 12-05 사용자 요청) + 받은 글의 명단 밖 작성자("그 밖", 읽기 전용 — 설계 표 34). 칩 숫자 = 그 사람이 나에게 보낸 미확인 수
  function teamBoard(all,unread){const me=S.me,team=S.cache?S.cache.team:[];
    const chip=(id,name,cls)=>{const n=unread.filter(it=>it.sid===id).length;
      return el("button",{type:"button",class:"ho-pc"+(S.pick===id?" on":"")+(cls||""),title:name,onclick:()=>pickPerson(id)},[pcName(name)].concat(n?[el("span",{class:"n"},[n>99?"99+":String(n)])]:[]));};
    const rows=[];
    for(const g of ["교사","사감",""]){const ms=team.filter(t=>t.team===g);if(!ms.length)continue;
      rows.push(el("div",{class:"ho-trow"},[el("div",{class:"ho-tl"},[g||"소속 없음"])].concat(ms.map(t=>me&&t.id===me.id?chip(t.id,t.name+"(나)"," me"):chip(t.id,t.name)))));}
    const out=[],seen=new Set(team.map(t=>t.id));if(me)seen.add(me.id);
    for(const it of all)if(!it.pending&&!seen.has(it.sid)){seen.add(it.sid);out.push(chip(it.sid,it.name," ro"));}
    if(out.length)rows.push(el("div",{class:"ho-trow"},[el("div",{class:"ho-tl"},["그 밖"])].concat(out)));
    if(!rows.length)rows.push(el("div",{class:"ho-status"},[S.lastErr?"팀원 목록을 받지 못했습니다 — [새로 받기]를 눌러 주세요":"팀원 목록을 받는 중…"]));
    return el("div",{class:"ho-team",id:"ho-team"},rows);}
  // 그 사람과 주고받은 글 — 그 사람이 쓴 글(내가 볼 수 있는 것) + 내가 그 사람을 받는 사람으로 보낸 글, 내 칩은 내 글
  function withPerson(it,p){const me=S.me;if(!me)return it.sid===p;if(p===me.id)return it.sid===me.id;return it.sid===p||(it.sid===me.id&&rcpts(it).indexOf(p)>=0);}
  function matchQ(it,q){return [it.body,it.name,it.place].some(s=>s.toLowerCase().indexOf(q)>=0);}
  function renderInbox(){const body=byId("ho-in-body");if(!body)return;const sc=byId("ho-scroll");const top=sc?sc.scrollTop:0;const foc=actFocus();body.textContent="";
    paintHead();
    // 거르기 단추의 숫자는 글 쓰기 중에도 같은 미확인·미조치로 새로 씀(인증이 풀리면 바로 사라지게 — 감사 지적)
    const now=env.now(),all=view(),me=S.me;
    const unread=all.filter(it=>isUnread(it,me,now)),open=all.filter(it=>!it.pending&&isOpen(it));
    const fm=byId("ho-f-me");if(fm)fm.textContent=unread.length?`나에게 ${unread.length}`:"나에게";
    const fo=byId("ho-f-open");if(fo)fo.textContent=open.length?`미조치 ${open.length}`:"미조치";
    if(S.draft){body.style.display="none";paintTabs();return;}
    body.style.display="";
    if(!env.locks)body.appendChild(el("div",{class:"ho-box warn"},[NO_LOCKS2]));
    const st=stuckItems();
    if(st.length)body.appendChild(el("div",{class:"ho-box bad"},[el("div",{style:"font-weight:800"},[`다른 서버·다른 사감용이라 보내지 않은 것 ${st.length}건 — 못 보낸 글이 가득 차 옮기지 못했습니다(못 보낸 글을 정리하면 옮겨집니다)`])]
      // 다른 사람 것일 수 있어 내용은 보이지 않음(못 보낸 글로 옮겨지면 그 사람에게만 보임 — 결정 12)
      .concat(st.map(x=>el("div",{class:"ho-fail"},[el("div",null,[`${x.op==="post"?"글":x.op==="ack"?"확인":"삭제"}(내용은 숨김)`]),
        el("div",{class:"ho-acts",style:"margin-top:6px"},[btn("버리기","btn-r",()=>report(dropStuck(x.oid)),true)])])))));
    // 지금 사람을 아직 모르는 동안(받아 둔 목록이 없는 기기·코드 확인 전) 보낼 목록의 항목 — 내용은 숨기고 수만 한 줄(감사 지적 24)
    const wt=S.on?S.box.filter(x=>bindOf(x,S.cid,S.sv,S.me)==="wait").length:0;
    if(wt)body.appendChild(el("div",{class:"ho-box warn"},[`이 기기에 아직 보내지 못한 것 ${wt}건이 있습니다 — ${validUrl(S.cfg.url)?"연결되면 보내거나 '못 보낸 글'로 옮깁니다":"주소를 바꾸기 전에 운영자에게 알려 주세요"}`]));
    // 옛 판에서 아직 옮기지 못한 글 수는 남았을 때만 한 줄(결정 14 — 내용은 옮긴 뒤 그 사람에게만)
    const f2=(readFailed2()||[]).filter(validFail),lv=leftV2();
    if(f2.length||lv)body.appendChild(el("div",{class:"ho-box bad"},[el("div",{style:"font-weight:800"},[`보내지 못한 것 ${f2.length}건 — 다시 쓰거나 버려 주세요`])]
      .concat(lv?[el("div",null,[`옛 판에서 옮기지 못한 것(글·조치·확인·삭제) ${lv}건이 더 있습니다 — 못 보낸 것을 하나 버리면 옮깁니다`])]:[],f2.slice().reverse().map(failRow))));
    const fl=readFailed()||[];
    // 옛 기록의 확인·삭제 조각(남의 글 앞 40자)은 지우기에 실패했어도 그리지 않음(설계 표 26, 감사 지적)
    if(fl.length)body.appendChild(el("div",{class:"ho-box bad"},[el("div",{style:"font-weight:800;margin-bottom:4px"},[`예전에 보내지 못한 것 ${fl.length}건 — 말로 전달하세요`])]
      .concat(fl.slice().reverse().map(f=>el("div",null,[`${failLabel(f)}${f.op==="post"&&f.snip?` 「${f.snip}」`:""}: ${f.msg}`])))
      .concat([el("div",{class:"ho-acts"},[btn("지우기","btn-s",()=>{clearFailed();refreshUI();},true)])])));
    body.appendChild(teamBoard(all,unread));
    // 거르기(전체·나에게·미조치) → 사람 → 찾기. 내 "보내는 중" 글은 거르기와 상관없이 맨 위(나중에 넣은 것이 위),
    // 그다음 내가 아직 확인 안 한 긴급 글, 나머지는 최신 먼저
    const q=S.q.trim().toLowerCase();
    const pend=all.filter(it=>it.pending).sort((a,b)=>b.seq-a.seq);
    let rest=S.filter==="me"?unread:S.filter==="open"?open:all.filter(it=>!it.pending);
    if(S.pick)rest=rest.filter(it=>withPerson(it,S.pick));
    if(q)rest=rest.filter(it=>matchQ(it,q));
    const un=new Set(unread.map(it=>it.id)),hot=rest.filter(it=>it.urgent&&un.has(it.id));
    rest=hot.concat(rest.filter(it=>!(it.urgent&&un.has(it.id))));
    // 조치 칸이 열린 글은 거르기·사람·찾기와 상관없이 맨 위(끝나도 적던 내용·거절 문구를 보고 닫을 수 있게), 글이 사라졌으면 적던 내용만 따로(제미나이 지적)
    if(actOk(S.act)){const A=S.act,ai=all.find(it=>it.id===A.id&&!it.pending);
      if(!ai)body.appendChild(lostAct(A));else if(!rest.includes(ai))rest.unshift(ai);}
    for(const it of pend)body.appendChild(card(it,false));
    if(S.filter==="open"&&S.cache&&S.cache.openMore)body.appendChild(el("div",{class:"ho-box warn"},["미조치 글이 더 있습니다 — 운영자에게 알려 주세요"]));
    if(!rest.length&&!pend.length)body.appendChild(el("div",{class:"ho-empty"},[q||S.pick?"맞는 글이 없습니다.":S.filter==="me"?"나에게 온 확인 안 한 글이 없습니다.":
      S.filter==="open"?"미조치 글이 없습니다.":"최근 14일 글이 없습니다."]));
    for(const it of rest)body.appendChild(card(it,un.has(it.id)));
    if(sc)sc.scrollTop=top;refocus(foc);paintTabs();}
  // 조치 칸이 열린 글이 목록에 없음(지워짐·14일·목록 한도 밖·볼 수 없게 됨) — 적던 내용·사진·안내를 그대로 보이고, [다시 보내기](서버가 지금 상태로 답함)·[닫기](감사 지적)
  // 목록에 없는 글의 칸 — 보내는 중에는 카드와 같은 한 줄만, 끝나면 원문·미리보기·정리 단추(감사 지적, 설계 1·2)
  function lostAct(A){if(A.busy)return el("div",{class:"ho-box"},[el("div",{class:"ho-status"},[actLine(A)])]);
    const kids=[el("div",{style:"font-weight:800"},[A.kind==="act"?"적던 조치 내용 — 이 글이 지금 목록에 없습니다":"적던 끝내기 내용 — 이 글이 지금 목록에 없습니다"]),
      el("div",{class:"ho-done"},[A.memo.trim()||"(내용 없음)"])];
    if(A.kind==="act"&&A.photos.length)kids.push(el("div",{class:"ho-thumbs"},A.photos.map((p,i)=>el("div",{class:"ho-thumb"},[
      p.url?el("img",{src:p.url,alt:`붙인 사진 ${i+1}`}):el("span",null,[`사진 ${i+1}`])]))));
    kids.push(el("div",{class:"ho-cmsg"},[A.msg||""]));
    kids.push(el("div",{class:"ho-acts",style:"margin-top:6px"},[btn("다시 보내기","btn-g",()=>report(sendAct()),true,!actGate(A)),
      btn("닫기","btn-s",()=>closeAct(),true,A.busy)]));
    return el("div",{class:"ho-box warn"},kids);}
  function actFocus(){try{const a=env.doc.activeElement;return a&&a.id==="ho-act-memo"?{s:a.selectionStart,e:a.selectionEnd}:null;}catch(e){return null;}}
  function refocus(f){if(!f)return;try{const x=byId("ho-act-memo");if(x&&!x.disabled){x.focus();x.setSelectionRange(f.s,f.e);}}catch(e){}}
  function whenOf(it){return it.date?`${it.date.slice(5)} ${it.time}`:fmtStamp(it.at);}
  // 이름 — 그 글의 받는 사람 이름(서버가 중지된 팀원 이름도 줌) → 지금 명단 → ID
  function namesOf(ids,max,to){const n=ids.map(id=>{const t=(to||[]).find(y=>y.id===id);return (t&&t.name)||teamName(id)||id;});return n.slice(0,max).join("·")+(n.length>max?` 외 ${n.length-max}명`:"");}
  // 받는 곳 — 전체 / 사감·교사 n명 / 이름들(옛 글은 모두)
  function target(it){if(it.v!==3)return "모두(옛 글)";if(it.bad)return "나만(범위 확인 필요)";
    const n=it.to.length;if(it.scope==="전체")return `전체 ${n}명`;
    const names=it.to.map(t=>t.name||t.id);
    if(it.scope==="직접")return names.slice(0,3).join("·")+(n>3?` 외 ${n-3}명`:"");
    return `${it.scope} ${n}명`;}
  // 확인·조치 현황 — 판 3: "확인 a/n · 조치 b/n(조치 필요 글만) · 대기 w · 중지 s"(받는 사람 중 지금 "사용"이 아닌 사람은 중지), 옛 글: "확인: 이름들"
  function ackLine(it){if(it.v!==3)return it.acks.length?"확인: "+it.acks.map(a=>a.name).join(", "):"";if(it.bad)return "";
    const did=new Set(it.acks.map(a=>a.sid));let a=0,w=0,s=0;for(const t of it.to){if(did.has(t.id))a++;else if(t.on)w++;else s++;}
    return [`확인 ${a}/${it.to.length}`].concat(it.need?[`조치 ${doneN(it)}/${it.to.length}`]:[],w?[`대기 ${w}`]:[],s?[`중지 ${s}`]:[]).join(" · ");}
  function doneN(it){const to=new Set(it.to.map(t=>t.id));return it.dones.filter(d=>to.has(d.sid)).length;}
  function oneLine(s,n){const x=String(s).replace(/\s+/g," ").trim(),c=cut(x,n);return c.length<x.length?c+"…":c;}
  // 접힌 카드의 한 줄 — 작성자가 끝냈으면 "끝냄: …", 아니면 가장 최근 조치(받는 사람이 모두 조치해 끝났으면 "조치 n/n"만 — 설계 6)
  function lastLine(it){if(it.v!==3||it.bad)return "";
    if(it.close)return `끝냄: ${it.close.name} ${fmtStamp(it.close.at)}`+(it.close.memo?` — ${oneLine(it.close.memo,40)}`:"");
    // 받는 사람 모두의 조치로 끝난 글도 가장 최근 조치 한 줄(결정 3 — 제미나이 지적)
    if(!it.dones.length)return "";
    let d=it.dones[0];for(const x of it.dones)if(x.at>=d.at)d=x;return `조치: ${d.name} ${fmtStamp(d.at)}`+(d.memo?` — ${oneLine(d.memo,40)}`:"");}
  function card(it,unread){const me=S.me,mine=!!me&&it.sid===me.id,v3=it.v===3&&!it.bad,openC=S.exp.has(it.id),rc=rcpts(it),closed=v3&&it.need&&closedOf(it);
    const tags=[];
    if(it.urgent)tags.push(el("span",{class:"ho-tag urg"},["긴급"]));
    if(v3&&it.need&&!closed)tags.push(el("span",{class:"ho-tag need"},["조치 필요"]));
    if(closed)tags.push(el("span",{class:"ho-tag done"},["끝남"]));
    if(it.pending||(actOk(S.act)&&S.act.id===it.id&&S.act.busy))tags.push(el("span",{class:"ho-tag"},["보내는 중"]));
    const main=[el("div",{class:"ho-tags"},tags),el("div",{class:"ho-from"},[`${it.name} → ${target(it)} `,el("span",null,["· "+whenOf(it)])]),
      el("div",{class:"ho-body"+(openC?"":" clip")},[it.body])];
    const al=ackLine(it);if(al)main.push(el("div",{class:"ho-acks"},[al]));
    if(!openC){const ll=lastLine(it);if(ll)main.push(el("div",{class:"ho-acks"},[ll]));}
    const kids=[el("div",{class:"ho-cmain",onclick:()=>{if(S.exp.has(it.id)){S.exp.delete(it.id);if(S.view&&S.view.id===it.id)closeView();}else S.exp.add(it.id);renderInbox();}},main)];
    if(openC)kids.push(detail(it));
    const acts=[];
    const acked=!!me&&it.acks.some(a=>a.sid===me.id);
    const A=actOk(S.act)&&S.act.id===it.id?S.act:null;
    if(me&&!mine&&!it.pending&&!acked&&(v3?rc.indexOf(me.id)>=0:it.v===2))acts.push(btn("확인했어요","btn-p",()=>report(ack(it.id,"ack")),true));
    if(me&&v3&&it.need&&!closed&&!it.pending&&!A){
      if(!mine&&rc.indexOf(me.id)>=0&&!it.dones.some(d=>d.sid===me.id))acts.push(btn("조치했어요","btn-g",()=>openAct(it.id,"act"),true));
      if(mine)acts.push(btn("끝내기","btn-g",()=>openAct(it.id,"close"),true));}
    if(mine&&v3&&it.scope!=="전체"&&!it.pending&&openC)acts.push(btn(S.add&&S.add.id===it.id?"더하기 닫기":"받는 사람 더하기","btn-s",()=>openAdd(it.id),true));
    if(mine&&!it.pending)acts.push(btn("삭제","btn-r",()=>{if(!ask("이 글을 모두에게서 지울까요? 서버에는 기록이 남습니다."))return;report(withdraw(it.id));},true));
    if(acts.length)kids.push(el("div",{class:"ho-acts"},acts));
    if(A)kids.push(actPanel(it,A));
    if(S.add&&S.add.id===it.id&&openC&&mine)kids.push(addPanel(it));
    return el("div",{class:"ho-card"+(unread?" unread":"")+(it.pending?" pend":"")+(it.urgent?" urg":"")},kids);}
  // [조치 보내기]·[끝내기 보내기]를 누를 수 있는지 — 보내는 중·줄이는 중이 아니고, 아직 보낼 수 있는 글(끝나지 않았고 조치는 내 기록이 없음)이며,
  // 내용이 앞뒤 빈칸을 뺀 1~200자(설계 1 — 제미나이 지적). 사진은 선택
  // 카드·목록 밖 상자가 함께 쓰는 보내기 조건 — 사람 확인·보내는 중 아님·내용 1~200자·확정 판 다름 아님·확정 거절(끝난 글·이미 내 조치·지워진 글은 늘, 형식·권한 거절은 같은 입력일 때) 아님
  function actGate(A){if(!S.me||A.busy||A.shrinking||S.protoHard)return false;const n=A.memo.trim().length;if(n<1||n>LIM.memo)return false;
    const f=A.final;return !(f&&(f.err==="closed"||f.err==="conflict"||f.err==="gone"||f.fp===actFp(A)));}
  function actSendable(it,A){if(!actGate(A))return false;
    if(A.unsure&&A.req&&A.fp===actFp(A))return true;
    if(!it)return false;const closed=closedOf(it);
    return A.kind==="act"?!closed&&!it.dones.some(d=>d.sid===S.me.id):!closed;}
  function actFp(A){return JSON.stringify([A.kind,A.id,A.memo.trim(),(A.kind==="act"?A.photos:[]).map(p=>p.sha)]);}
  // 접힌 칸의 한 줄 — 다시 보낼 때는 몇 번째인지 없이 "다시 보내는 중…"
  function actLine(A){return A.retry?"다시 보내는 중…":A.kind==="act"?`조치를 보내는 중…${A.photos.length?`(사진 ${A.photos.length}장)`:""}`:"끝내기를 보내는 중…";}
  // 조치·끝내기 입력 — 큰 칸(1~200자 꼭 적기)·사진은 선택으로 3장까지(받는 사람만). 이미 기록이 있거나 끝난 글이면 [보내기]만 막고 [닫기]로 닫음.
  // 보내는 동안은 한 줄로 접음(BGSEND 1번 — 입력·미리보기는 칸에 그대로, 못 보내면 다시 펼침)
  function actPanel(it,A){if(A.busy)return el("div",{class:"ho-status",style:"margin-top:8px"},[actLine(A)]);
    const off=A.shrinking;
    const kids=[el("div",{class:"ho-sub"},[A.kind==="act"?"어떤 조치를 했는지 적어 주세요":"어떻게 마무리했는지 적어 주세요"]),
      el("textarea",{id:"ho-act-memo",class:"ho-act-memo",rows:"4",disabled:off,
        placeholder:A.kind==="act"?"예: 302호에 가서 학생과 이야기하고 정리함":"예: 모두 조치되어 마무리함",value:A.memo,oninput:function(){setActMemo(this.value);}}),
      el("div",{class:"ho-status",id:"ho-act-n"},[`${A.memo.trim().length}/${LIM.memo}`])];
    if(A.kind==="act"){
      if(A.photos.length)kids.push(el("div",{class:"ho-thumbs"},A.photos.map((p,i)=>el("div",{class:"ho-thumb"},[
        p.url?el("img",{src:p.url,alt:`붙인 사진 ${i+1}`}):el("span",null,[`사진 ${i+1}`]),btn("빼기","btn-r",()=>dropPhoto(i),true,off)]))));
      if(A.photos.length<LIM.photos)kids.push(el("label",{class:"btn btn-s ho-pick"+(off?" off":"")},[`사진 붙이기 (선택 · ${A.photos.length}/${LIM.photos})`,
        el("input",{type:"file",accept:"image/*",multiple:"multiple",disabled:off,style:"display:none",onchange:function(){report(addPhotos(this.files));}})]));}
    kids.push(el("div",{class:"ho-cmsg"},[A.msg||""]));
    const send=btn(A.busy?"보내는 중…":A.kind==="act"?"조치 보내기":"끝내기 보내기","btn-g",()=>report(sendAct()),true,!actSendable(it,A));
    send.setAttribute("id","ho-act-send");send.disabled=!actSendable(it,A);
    kids.push(el("div",{class:"ho-acts"},[send,btn("닫기","btn-s",()=>closeAct(),true,A.busy)]));
    return el("div",{class:"ho-up ho-act",style:"margin-top:10px"},kids);}
  // 펼친 카드 — 근무지·받는 사람마다 확인/대기/중지·조치 시각과 내용 전체·사진 보기·더함 기록·끝냄
  function detail(it){const rows=[];
    if(it.place)rows.push(el("div",null,["근무지: "+it.place]));
    if(it.v===3&&!it.bad){const by=new Map(it.acks.map(a=>[a.sid,a])),dn=new Map(it.dones.map(d=>[d.sid,d]));
      for(const t of it.to){const a=by.get(t.id),d=dn.get(t.id);
        rows.push(el("div",null,[`${t.name||t.id} — ${a?"확인 "+fmtStamp(a.at)+(a.pending?"(보내는 중)":""):t.on?"대기":"중지"}`+(d?` · 조치 ${fmtStamp(d.at)}`:"")]));
        if(d)rows.push(doneRow(it,d));}
      for(const a of it.adds)rows.push(el("div",null,[`${fmtStamp(a.at)} 더함: ${namesOf(a.ids,LIM.to,it.to)}`]));
      if(it.close)rows.push(el("div",null,[`끝냄: ${it.close.name} ${fmtStamp(it.close.at)}`]),el("div",{class:"ho-done"},[it.close.memo||"(내용 없음)"]));}
    else for(const a of it.acks)rows.push(el("div",null,[`${a.name} — 확인 ${fmtStamp(a.at)}`]));
    return el("div",{class:"ho-det"},rows);}
  function doneRow(it,d){const box=el("div",{class:"ho-done"},[d.memo||"(내용 없음)"]);
    if(d.ph.length){box.appendChild(el("div",{class:"ho-acts",style:"margin-top:6px"},[btn(`사진 ${d.ph.length}장 보기`,"btn-s",()=>report(viewPhoto(it.id,d.sid,0)),true)]));
      const V=S.view;if(V&&V.id===it.id&&V.sid===d.sid&&V.cid===S.cid&&S.me&&V.me===S.me.id)box.appendChild(viewer(V));}
    return box;}
  function viewer(V){const kids=[];
    if(V.url)kids.push(el("img",{class:"ho-photo",src:V.url,alt:`조치 사진 ${V.i+1}`}));
    if(V.msg)kids.push(el("div",{class:"ho-cmsg"},[V.msg]));
    const b=[];
    if(V.list.length>1)b.push(btn(`다음 사진 (${V.i+1}/${V.list.length})`,"btn-s",()=>report(loadPhoto(V.id,V.sid,V.list,(V.i+1)%V.list.length)),true,V.busy));
    b.push(btn("사진 닫기","btn-s",()=>{closeView();refreshUI();},true));
    kids.push(el("div",{class:"ho-acts",style:"margin-top:6px"},b));
    return el("div",{class:"ho-view"},kids);}
  // 받는 사람 더하기 — 지금 명단의 팀원 중 나·이미 받는 사람을 뺀 칩에서 고름
  function addPanel(it){const A=S.add,have=new Set(rcpts(it)),off=!!A.busy;
    const team=(S.cache?S.cache.team:[]).filter(t=>t.id!==S.me.id&&!have.has(t.id));
    const kids=[el("div",{class:"ho-sub"},["더할 팀원"])];
    if(!team.length)kids.push(el("div",{class:"ho-status"},["더할 수 있는 팀원이 없습니다"]));
    else kids.push(el("div",{class:"ho-trow"},team.map(t=>el("button",{type:"button",class:"ho-pc"+(A.ids.indexOf(t.id)>=0?" on":""),disabled:off,onclick:()=>toggleAdd(t.id)},[pcName(t.name)]))));
    kids.push(el("div",{class:"ho-cmsg"},[A.msg||""]));
    kids.push(el("div",{class:"ho-acts"},[btn(A.busy?"더하는 중…":A.ids.length?`${A.ids.length}명 더하기`:"더하기","btn-g",()=>report(addTo()),true,off||!A.ids.length)]));
    return el("div",{class:"ho-up",style:"margin-top:10px"},kids);}
  // 공용 파일 탭
  function renderFiles(){const host=byId("ho-files");if(!host||S.tab!=="file"||!S.on)return;const F=S.F,busy=!!F.busy;host.textContent="";
    // 파일 목록 다시 받기는 머리줄 [새로 받기]가 함(파일 탭이면 파일도)
    host.appendChild(el("div",{class:"ho-bar"},[el("div",{class:"ho-status"},[F.msg||(F.loaded?`파일 ${F.items.length}개${F.next?" 이상":""}`:"")])]));
    const chip=(c,old)=>el("button",{type:"button",class:"ho-chip"+(F.cat===c?" on":"")+(old?" old":""),onclick:()=>pickCat(c)},[c||"전체"]);
    host.appendChild(el("div",{class:"ho-chips"},[chip("",false)].concat(F.cats.map(c=>chip(c,false)),F.old.map(c=>chip(c,true)))));
    if(F.oldMore)host.appendChild(el("div",{class:"hint",style:"margin:-4px 0 10px"},["옛 분류가 더 있습니다 — 나머지는 \"전체\"에서 찾으세요"]));
    if(!F.att)host.appendChild(el("button",{type:"button",class:"btn btn-p",style:"width:100%;margin-bottom:12px",disabled:busy,onclick:()=>report(startUpload())},["＋ 파일 올리기"]));
    else host.appendChild(upPanel(F.att,busy));
    if(F.loaded&&!F.items.length)host.appendChild(el("div",{class:"ho-empty"},[F.cat?"이 분류에 파일이 없습니다.":"올린 파일이 없습니다."]));
    for(const it of F.items){const meta=[it.cat,fmtSize(it.size),it.by,it.at?fmtStamp(it.at).slice(0,5):""].filter(Boolean).join(" · ");
      host.appendChild(el("div",{class:"ho-file"},[el("div",{class:"ho-fmain"},[el("div",{class:"ho-fname"},[it.name]),el("div",{class:"ho-meta",style:"margin:2px 0 0"},[meta])]),
        btn("받기","btn-p",()=>report(doDownload(it.id)),true,busy||!!F.att)]));}
    if(F.next)host.appendChild(btn("더 보기","btn-s",()=>{filesLoad(true);},false,!F.loaded));}
  function upPanel(a,busy){const F=S.F;
    const sel=el("select",{id:"ho-up-cat",disabled:busy,onchange:function(){setUpCat(this.value);}},
      [el("option",{value:""},["분류 고르기"])].concat(F.cats.map(c=>el("option",{value:c},[c]))));
    sel.value=a.cat;
    // 기본 파일 칸은 숨기고 단추로 엶 — 다시 그릴 때 기본 칸이 "선택된 파일 없음"으로 돌아가 고른 파일과 어긋나 보이지 않게
    const inp=el("input",{type:"file",id:"ho-up-file",accept:EXTS.map(e=>"."+e).join(","),disabled:busy,style:"display:none",
      onchange:function(){const f=this.files&&this.files[0];setUpFile(f||null).catch(()=>{});}});
    const pick=el("label",{for:"ho-up-file",id:"ho-up-pick",class:"btn btn-s",
      style:"display:flex;align-items:center;justify-content:center;width:100%;height:40px;font-size:14px;margin-top:8px;box-sizing:border-box"+(busy?";opacity:.5;pointer-events:none":"")},
      [a.name?"📎 다른 파일 고르기":"📎 파일 고르기"]);
    const info=a.name?`${a.name} · ${fmtSize(a.size)}`:"파일을 고르세요(10MB까지 — 한글·PDF·워드·엑셀·파워포인트·글·사진)";
    return el("div",{class:"ho-up"},[sel,inp,pick,el("div",{class:"hint",style:"margin-top:8px"},[info]),el("div",{class:"ho-cmsg"},[a.msg||""]),
      el("div",{class:"ho-acts"},[btn(F.busy==="put"?"올리는 중…":"올리기","btn-g",()=>report(doUpload()),true,busy||!a.bytes||!a.cat),
        btn("취소","btn-s",()=>report(cancelUpload()),true,F.busy==="put")])]);}
  // 창을 열 때 쓰던 글(지금 사람 것만 — 같은 사람이 새 연결로 돌아왔으면 지금 연결로 옮김)을 이어 엶 — 다른 사람의 초안은 [글 쓰기]를 누를 때 버릴지 물음
  // 저장하지 못한 채 넘어갔던 이 사람의 초안(held)도 이어 엶(저장 칸이 비었거나 이 사람 것일 때 — 감사 지적)
  function resumeDraft(){const d0=readDraft(),mineH=()=>!!S.held&&ownData(S.held);if(S.draft||!env.locks||!(mineH()&&(!d0||ownData(d0)))&&!(d0&&ownData(d0)))return;const gen=S.gen;
    takeCompose().then(g=>{if(g!=="ok")return;if(!S.on||S.gen!==gen||S.draft){if(!S.draft)dropCompose();return;}
      const d1=readDraft();let d=null,h=false;if(mineH()&&(!d1||ownData(d1))){d=S.held;S.held=null;h=true;}else if(d1&&ownData(d1))d=d1;
      if(!d){dropCompose();return;}d.cid=S.cid;S.draft=d;if(h)saveDraft();renderCompose();renderInbox();},()=>{});}
  function open(){if(!S.on||!env.doc)return;ensureStyle();ensureInbox();resumeDraft();if(!isShown("ho-inbox"))closeView();
    paintTabs();renderCompose();renderInbox();if(S.tab==="file"){renderFiles();filesLoad(false);}env.showOv("ho-inbox");sync();}

  // ── 첫 받기 뒤 한 번만 뜨는 알림 ──
  // 연결 번호·켜기 세대마다 한 번(코드를 바꾸거나 다시 켜면 새로 — 설계 표 35)
  function schedulePopup(){const key=S.cid+":"+S.gen;if(S.popKey===key)return;S.popKey=key;if(env.doc&&unreadCount()>0)later(tryPopup,LIM.popupDelay);}
  function tryPopup(){if(!S.on||!env.doc)return;
    if(isShown("ov-todonotify")){if(S.popTries++<LIM.popTries)later(tryPopup,LIM.popupDelay);return;}
    const n=unreadCount();if(isShown("ho-inbox")||!n)return;ensurePop(n);env.showOv("ho-pop");}
  function ensurePop(n){let ov=byId("ho-pop");
    if(!ov){ov=el("div",{class:"ov",id:"ho-pop"},[el("div",{class:"modal sm"},[
        el("div",{class:"m-head"},[el("h3",null,["📨 업무 공유"]),el("button",{type:"button",class:"x",onclick:()=>env.closeOv("ho-pop")},["✕"])]),
        el("div",{class:"m-body"},[el("div",{class:"ho-pop-text",id:"ho-pop-text"})]),
        el("div",{class:"m-foot"},[btn("업무 공유 열기","btn-p",()=>{env.closeOv("ho-pop");S.tab="post";open();}),btn("나중에","btn-s",()=>env.closeOv("ho-pop"))])])]);
      ov.addEventListener("click",e=>{if(e.target===ov){try{env.closeOv("ho-pop");}catch(x){}}});
      env.doc.body.appendChild(ov);}
    const t=byId("ho-pop-text");if(t)t.textContent=`확인 안 한 글 ${n}건`;}

  // ── 설정 화면(데이터 관리 창 안) ──
  function fill(){const c=readCfg();setVal("ho-url",c.url);setVal("ho-place",c.place);setVal("ho-code","");}
  function renderSettings(){if(!env.doc)return;const host=byId("ho-settings");if(!host)return;
    if(!byId("ho-url")){host.textContent="";
      const field=(label,input,extra)=>el("div",{class:"field"},[el("label",null,[label]),input,extra||null]);
      host.appendChild(el("div",{class:"sec-t"},["📨 업무 공유"]));
      host.appendChild(el("div",{class:"hint"},[GUIDE]));
      host.appendChild(field("서버 주소",el("input",{type:"url",id:"ho-url",autocomplete:"off",spellcheck:"false",placeholder:"https://worklog-share.○○○.workers.dev"})));
      host.appendChild(field("개인 코드",el("input",{type:"password",id:"ho-code",autocomplete:"new-password",spellcheck:"false"}),
        el("div",{id:"ho-code-hint",style:"font-size:12px;color:#64748b;margin-top:4px"})));
      host.appendChild(field("근무지(선택 — 글 쓰기 칸에 미리 채움)",el("input",{type:"text",id:"ho-place",maxlength:"30",placeholder:"예: 태하관 1층"})));
      host.appendChild(el("div",{class:"row2"},[
        btn("설정 저장","btn-p",()=>{const m=saveCfg({url:val("ho-url"),code:val("ho-code"),place:val("ho-place")});if(m==="저장했습니다")setVal("ho-code","");setMsg(m);updateSettingsStatus();}),
        btn("연결 시험","btn-s",()=>{runTest();})]));
      host.appendChild(el("label",{class:"hint",style:"display:flex;align-items:center;gap:8px;cursor:pointer;margin:10px 0"},[
        el("input",{type:"checkbox",id:"ho-on",style:"width:20px;height:20px;margin:0",onchange:function(){setMsg(setEnabled(!!this.checked));updateSettingsStatus();}}),"업무 공유 켜기"]));
      host.appendChild(el("div",{class:"hint",id:"ho-set-status"}));
      host.appendChild(el("div",{class:"hint",id:"ho-set-msg",style:"font-weight:700"}));
      host.appendChild(btn("설정 지우기","btn-r",()=>{const m=clearSettings();fill();if(m)setMsg(m);updateSettingsStatus();},true));}
    fill();setMsg("");updateSettingsStatus();}
  function updateSettingsStatus(){if(!env.doc)return;try{
    const st=byId("ho-set-status");
    if(st){let t;if(!S.on)t="꺼짐";else if(S.authBlocked)t="개인 코드를 확인하세요";
      else if(S.me)t=S.lastErr?`${S.me.name} 님 — ${S.lastErr}`:`${S.me.name} 님으로 연결됨`;else t=S.lastErr||"연결 확인 중";
      st.textContent="상태: "+t;}
    const c=readCfg();
    const h=byId("ho-code-hint");if(h)h.textContent=!c.code?"운영자에게 받은 12자 코드":validUrl(c.url)?"저장됨 — 주소나 코드를 바꿀 때 새로 적으세요":"새 주소와 함께 코드를 다시 적으세요";
    const o=byId("ho-on");if(o)o.checked=c.enabled;}catch(e){}}

  const safe=(fn,d)=>function(){try{return fn.apply(null,arguments);}catch(e){return d;}};
  const safeP=fn=>function(){try{return Promise.resolve(fn.apply(null,arguments)).catch(()=>{});}catch(e){return Promise.resolve();}};
  const api={version:2,start:safe(start),renderSettings:safe(renderSettings),open:safe(open),sync:safeP(sync),freeSpace:safe(freeSpace,false)};
  if(env.test)api._t={S,unreadCount,view,saveCfg,setEnabled,clearSettings,testConnection,runTest,setMsg,ack,withdraw,readOutbox,readFailed,readFailed2,
    stuckItems,dropStuck,statusText,peekOutbox,loadBox,openCompose,editDraft,cancelCompose,submitPost,readDraft,dropFailed,filesLoad,pickCat,startUpload,cancelUpload,setUpCat,setUpFile,doUpload,doDownload,
    showTab,renderInbox,renderFiles,pickFilter,pickPerson,insertPhrase,draftTo,openAdd,toggleAdd,addTo,composeNote,
    openAct,closeAct,setActMemo,addPhotos,dropPhoto,sendAct,viewPhoto,loadPhoto,closeView,actOk,actSendable,putItem,cacheDrop};
  return api;
}

const pure={okMs,isStr,isObj,parseJson,cut,normCode,validUrl,oldUrl,storedUrl,normUrl,joinBody,readMeta,validCode,parseCfg,ready,kstStamp,kstDay,validDate,dayAdd,stampMs,meOk,postCheck,fileName,cleanFile,cleanCats,fmtSize,
  judge,cleanAck,cleanDone,cleanClose,cleanDones,cleanItem,itemOk,cleanList,keepList,isOpen,closedOf,actLanded,cleanTeam,cleanPhrases,rcpts,toOf,sidSort,wa,bindOf,mergeView,isUnread,validOx,validOx2,validFail};
if(typeof module!=="undefined"&&module.exports)module.exports={create,pure,LIM,K,EXTS,browserEnv};
else if(root){try{root.Handover=create(browserEnv(root));}catch(e){}}
})(typeof window!=="undefined"?window:null);
