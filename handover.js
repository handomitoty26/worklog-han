// 관리일지 업무 공유 — 켜졌을 때만 서버와 글·확인·공용 파일을 주고받는 추가 모듈(끄면 아무것도 하지 않음)
(function(root){"use strict";

// 저장 키·서버 작업 이름은 옛 이름 그대로(내부 이름 — 화면에 안 보이고, 바꾸면 설치된 태블릿·시트를 옮겨야 함)
// 보낼 목록만 새 열쇠(결정 11) — 옛 판(v1) 열쇠의 항목은 켤 때 못 보낸 글로 옮기고, 열린 옛 판 탭은 새 목록을 건드리지 못함
const K={cfg:"handover_cfg_v1",cache:"handover_cache_v1",outbox:"handover_outbox_v2",outbox1:"handover_outbox_v1",shared:"handover_shared_v1",failed:"handover_failed_v1",failed2:"handover_failed_v2",bad:"handover_outbox_bad_v1",draft:"handover_draft_v1"};
const LIM={body:2000,place:30,memo:200,name:40,cache:200,outbox:50,outboxWd:100,failed:50,failedPosts:20,listDays:14,unreadDays:7,timeout:15000,fileTimeout:180000,interval:600000,visibleGap:120000,rerun:3,popupDelay:1500,popTries:40,msg:80,file:10485760,fileName:100,cat:20,cats:20,oldCats:50,page:100,revoke:60000};
const PROTO=2;
const EXTS=["hwp","hwpx","pdf","doc","docx","xls","xlsx","ppt","pptx","txt","csv","jpg","jpeg","png","gif"];
const URL_RE=/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{10,200}\/exec$/;
const CF_RE=/^[0-9a-f]{8}$/;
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
const GUIDE="공유한 글과 파일은 사감 모두와 운영자(시트·드라이브)가 봅니다. 학생 이름·개인정보는 꼭 필요할 때만 쓰세요.";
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
".ho-filter{display:flex;align-items:center;gap:8px;font-size:14px;margin-bottom:10px;cursor:pointer}",
".ho-box{border-radius:10px;padding:10px 12px;margin-bottom:10px;font-size:13px}",
".ho-box.warn{background:#fef3c7;color:#92400e}",
".ho-box.bad{background:#fee2e2;color:#991b1b}",
".ho-fail{border-top:1px solid rgba(153,27,27,.2);padding-top:8px;margin-top:8px;word-break:break-word}",
".ho-empty{text-align:center;color:var(--sub,#64748b);padding:24px 0;font-size:14px}",
".ho-pop-text{font-size:17px;font-weight:700;text-align:center;padding:8px 0}",
".ho-tabs{display:flex;gap:8px;margin-bottom:12px}",
".ho-tab{flex:1;height:42px;border-radius:10px;border:1px solid var(--line,#e5e7eb);background:#fff;font-size:15px;font-weight:800;color:var(--sub,#64748b)}",
".ho-tab.on{background:#0f766e;border-color:#0f766e;color:#fff}",
".ho-compose,.ho-up{border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:12px;margin-bottom:12px;background:#f8fafc}",
".ho-compose textarea{display:block;width:100%;min-height:120px;box-sizing:border-box;font-size:15px;padding:10px;border-radius:8px;border:1px solid var(--line,#e5e7eb);resize:vertical}",
".ho-compose input,.ho-up select,.ho-up input{display:block;width:100%;box-sizing:border-box;min-height:38px;font-size:14px;padding:4px 10px;border-radius:8px;border:1px solid var(--line,#e5e7eb);margin-top:8px;background:#fff}",
".ho-cmsg{font-size:13px;font-weight:700;color:#991b1b;margin-top:6px}",
".ho-cmsg:empty{display:none}",
".ho-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}",
".ho-chip{height:32px;padding:0 12px;border-radius:16px;border:1px solid var(--line,#e5e7eb);background:#fff;font-size:13px;font-weight:700;color:var(--ink,#0f172a)}",
".ho-chip.on{background:#0f766e;border-color:#0f766e;color:#fff}",
".ho-chip.old{border-style:dashed}",
".ho-file{display:flex;align-items:center;gap:10px;border:1px solid var(--line,#e5e7eb);border-radius:10px;padding:10px;margin-bottom:8px;background:#fff}",
".ho-fmain{flex:1;min-width:0}",
".ho-fname{font-size:15px;font-weight:700;word-break:break-all;color:var(--ink,#0f172a)}"
].join("\n");

// ── 순수 함수(시험에서 바로 부름) ──
function okMs(n){return Number.isFinite(n)&&n>=0&&n<=8e15;}
function isStr(x){return typeof x==="string";}
function isObj(x){return !!x&&typeof x==="object"&&!Array.isArray(x);}
function parseJson(s){if(!isStr(s))return undefined;try{return JSON.parse(s);}catch(e){return undefined;}}
function cut(s,n){if(!isStr(s))return "";if(s.length<=n)return s;let t=s.slice(0,n);const c=t.charCodeAt(t.length-1);if(c>=0xd800&&c<=0xdbff)t=t.slice(0,-1);return t;}
function normCode(s){return isStr(s)?s.replace(/[\s-]/g,"").toUpperCase():"";}
function validUrl(u){return isStr(u)&&URL_RE.test(u);}
function validCode(c){return isStr(c)&&CODE_RE.test(c);}
function fnv(s){let h=0x811c9dc5;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,0x01000193);}return (h>>>0).toString(16).padStart(8,"0");}
function cfOf(url,code){return fnv(url+"\n"+code);}
function parseCfg(raw){const def={enabled:false,url:"",code:"",place:""};const c=parseJson(raw);if(!isObj(c))return def;
  const url=validUrl(c.url)?c.url:"";const code=validCode(c.code)?c.code:"";
  return {enabled:c.enabled===true&&!!url&&!!code,url,code,place:cut(isStr(c.place)?c.place:"",LIM.place)};}
function ready(cfg){return !!cfg&&!!cfg.url&&!!cfg.code;}
function kstStamp(ms){return new Date(ms+KST).toISOString().slice(0,19)+"+09:00";}
function kstDay(ms){return new Date(ms+KST).toISOString().slice(0,10);}
function validDate(s){if(!isStr(s)||!DATE_RE.test(s))return false;const d=new Date(s+"T00:00:00Z");return !isNaN(d.getTime())&&d.toISOString().slice(0,10)===s;}
function dayAdd(s,n){return new Date(Date.parse(s+"T00:00:00Z")+n*DAY_MS).toISOString().slice(0,10);}
function stampMs(s){return isStr(s)&&STAMP_RE.test(s)?Date.parse(s):NaN;}
function meOk(me){return isObj(me)&&isStr(me.id)&&SID_RE.test(me.id)&&isStr(me.name)&&me.name.length>=1&&me.name.length<=LIM.name;}
function b64Len(n){return 4*Math.ceil(n/3);}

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

// 서버 응답 판정: ok·net·auth·reject(다시 보내도 안 됨)·retry(나중에 다시 — 서버가 바쁘면 서버 문구도)
function judge(res,shapeOk){
  if(!res||res.kind!=="resp")return {k:"net"};
  const b=res.body;if(res.status!==200||!isObj(b))return {k:"retry",msg:"서버 응답이 이상합니다"};
  if(b.ok===true){let good=false;try{good=meOk(b.me)&&(!shapeOk||!!shapeOk(b));}catch(e){}
    return good?{k:"ok",body:b,me:{id:b.me.id,name:b.me.name}}:{k:"retry",msg:"서버 응답이 이상합니다"};}
  if(b.error==="auth")return {k:"auth"};
  const sm=cut(isStr(b.message)?b.message.trim():"",LIM.msg);
  if(b.error==="bad"||b.error==="forbidden")return {k:"reject",err:b.error,msg:sm||"서버가 받지 않았습니다"};
  if(b.error==="busy")return {k:"retry",msg:"서버가 바쁩니다",busy:true,smsg:sm};
  return {k:"retry",msg:"서버 오류"};
}

function cleanAck(a){
  if(!isObj(a)||!isStr(a.sid)||!SID_RE.test(a.sid)||(a.kind!=="ack"&&a.kind!=="done")||!isStr(a.at)||!STAMP_RE.test(a.at))return null;
  if(!isStr(a.name)||a.name.length>LIM.name||!isStr(a.memo)||a.memo.length>LIM.memo)return null;
  return {sid:a.sid,name:a.name,kind:a.kind,at:a.at,memo:a.kind==="done"?a.memo:""};
}
function cleanItem(x){
  if(!isObj(x)||!isStr(x.id)||!HID_RE.test(x.id)||!isStr(x.at)||!STAMP_RE.test(x.at)||!isStr(x.sid)||!SID_RE.test(x.sid)||!isStr(x.body)||x.body.length>LIM.body)return null;
  if(!validDate(x.date)||!isStr(x.time)||!TIME_RE.test(x.time)||!isStr(x.place)||x.place.length>LIM.place||!isStr(x.name)||x.name.length>LIM.name)return null;
  const acks=[],seen=new Set();
  if(Array.isArray(x.acks))for(const a of x.acks.slice(0,500)){const c=cleanAck(a);if(!c)continue;const k=c.sid+"|"+c.kind;if(seen.has(k))continue;seen.add(k);acks.push(c);}
  return {id:x.id,at:x.at,date:x.date,time:x.time,place:x.place,sid:x.sid,name:x.name,body:x.body,acks};
}
function cleanList(items){
  if(!Array.isArray(items))return [];
  const out=[],seen=new Set();
  for(const x of items.slice(0,1000)){const c=cleanItem(x);if(!c||seen.has(c.id))continue;seen.add(c.id);out.push(c);}
  out.sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:0);
  return out.slice(0,LIM.cache);
}

// 보낼 항목이 지금 연결 것인지 — 서버 주소 지문과 사감 ID가 둘 다 같을 때만 "mine", 다르면 "other"(못 보낸 글로), 아직 모르면 "wait"
function bindOf(x,cf,sv,me){
  if(!sv||!me)return "wait";
  return x.sv===sv&&x.me===me.id?"mine":"other";
}

// 받아 둔 목록 + 아직 못 보낸 내 항목을 합친 화면용 목록(보내는 중 글에는 보낼 목록 순번 seq)
function mergeView(cache,box,cf,me,now,sv){
  const from=kstStamp(now-LIM.listDays*DAY_MS);
  let items=(cache&&Array.isArray(cache.items)?cache.items:[]).filter(it=>it.at>=from).map(it=>Object.assign({},it,{acks:it.acks.map(a=>Object.assign({},a))}));
  (Array.isArray(box)?box:[]).forEach((x,i)=>{
    if(bindOf(x,cf,sv,me)!=="mine")return;
    const d=x.data;
    if(x.op==="withdraw"){items=items.filter(it=>it.id!==x.id);return;}
    if(x.op==="post"){if(items.some(it=>it.id===x.id))return;
      items.push({id:x.id,at:kstStamp(x.at),date:d.date,time:d.time,place:d.place.trim(),sid:me?me.id:"",name:me?me.name:"나",body:d.body,acks:[],pending:true,seq:i});return;}
    if(x.op==="ack"){const it=items.find(i2=>i2.id===x.id);const sid=me?me.id:"";
      if(it&&!it.acks.some(a=>a.sid===sid&&a.kind===d.kind))it.acks.push({sid,name:me?me.name:"나",kind:d.kind,at:kstStamp(x.at),memo:d.kind==="done"?(d.memo||""):"",pending:true});}
  });
  items.sort((a,b)=>a.at<b.at?1:a.at>b.at?-1:0);
  return items;
}
function isUnread(it,me,now){
  if(!me||it.pending||it.sid===me.id)return false;
  if(!(stampMs(it.at)>=now-LIM.unreadDays*DAY_MS))return false;
  if(it.acks.some(a=>a.kind==="done"))return false;
  if(it.acks.some(a=>a.sid===me.id))return false;
  return true;
}

// 보낼 목록 한 항목의 모양 검사 — 서버 주소 지문·사감 ID 필수(옛 v1 항목은 다른 열쇠), 글은 20자 번호, [다시 쓰기] 글은 원문 표시(from)
function validOx(x){
  if(!isObj(x)||!isStr(x.id)||!HID_RE.test(x.id)||!isStr(x.cf)||!CF_RE.test(x.cf)||!isObj(x.data)||x.data.id!==x.id)return false;
  if(!Number.isInteger(x.tries)||x.tries<0||!okMs(x.at))return false;
  if(!isStr(x.me)||!SID_RE.test(x.me)||!isStr(x.sv)||!SV_RE.test(x.sv))return false;
  if(x.from!==undefined&&!(isObj(x.from)&&isStr(x.from.id)&&HID_RE.test(x.from.id)&&okMs(x.from.at)))return false;
  if(x.firstFail!==undefined&&!okMs(x.firstFail))return false;
  if(x.msg!==undefined&&!isStr(x.msg))return false;
  if(x.att!==undefined&&x.att!==true)return false;
  const d=x.data;
  if(x.op==="post")return x.oid==="p:"+x.id&&ID20_RE.test(x.id)&&isStr(d.body)&&isStr(d.date)&&isStr(d.time)&&isStr(d.place);
  if(x.op==="ack")return (d.kind==="ack"||d.kind==="done")&&x.oid===`a:${x.id}:${d.kind}`&&(d.memo===undefined||isStr(d.memo));
  if(x.op==="withdraw")return x.oid==="w:"+x.id;
  return false;
}
// 못 보낸 글 한 항목 — 글은 원문 전체·근무지, 확인·삭제는 앞 40자
function validFail(e){
  if(!isObj(e)||!isStr(e.id)||!HID_RE.test(e.id)||!isStr(e.msg)||!okMs(e.at))return false;
  if(e.op==="post")return isStr(e.body)&&e.body.length<=LIM.body&&isStr(e.place)&&e.place.length<=LIM.place;
  if(e.op==="ack")return (e.kind==="ack"||e.kind==="done")&&isStr(e.snip);
  if(e.op==="withdraw")return isStr(e.snip);
  return false;
}

// 브라우저에서 쓰는 환경(시험에서는 가짜 환경을 넣음)
function browserEnv(win){
  const ls=()=>win.localStorage;
  const cr=()=>win.crypto;
  return {
    store:{get:k=>ls().getItem(k),set:(k,v)=>ls().setItem(k,v),remove:k=>ls().removeItem(k)},
    fetch:(u,o)=>win.fetch(u,o), now:()=>Date.now(),
    setTimeout:(f,ms)=>win.setTimeout(f,ms),clearTimeout:t=>win.clearTimeout(t),setInterval:(f,ms)=>win.setInterval(f,ms),clearInterval:t=>win.clearInterval(t),
    AbortController:win.AbortController||null, doc:win.document||null,
    confirm:m=>win.confirm(m),alert:m=>win.alert(m),prompt:(m,d)=>win.prompt(m,d),
    notify:m=>{if(typeof win.toast==="function")win.toast(m);else win.alert(m);},
    locks:win.navigator&&win.navigator.locks&&typeof win.navigator.locks.request==="function"?win.navigator.locks:null,
    listen:f=>{win.addEventListener("storage",f);return ()=>{win.removeEventListener("storage",f);};},
    showOv:id=>{if(typeof win.showOv==="function")win.showOv(id);else{const e=win.document.getElementById(id);if(e)e.classList.add("show");}},
    closeOv:id=>{if(typeof win.closeOv==="function")win.closeOv(id);else{const e=win.document.getElementById(id);if(e)e.classList.remove("show");}},
    // 영숫자 난수 20자(글·올리기 번호)
    randomId:()=>{const A="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";let s="";
      while(s.length<20){const r=new Uint8Array(32);cr().getRandomValues(r);for(const v of r){if(v<248&&s.length<20)s+=A[v%62];}}return s;},
    sha256:x=>Promise.resolve().then(()=>cr().subtle.digest("SHA-256",isStr(x)?new win.TextEncoder().encode(x):x))
      .then(h=>Array.from(new Uint8Array(h),v=>v.toString(16).padStart(2,"0")).join("")),
    readFile:f=>Promise.resolve().then(()=>f.arrayBuffer()).then(b=>new Uint8Array(b)),
    b64enc:bytes=>{let s="";for(let i=0;i<bytes.length;i+=0x8000)s+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));return win.btoa(s);},
    b64dec:str=>{try{const s=win.atob(str);const b=new Uint8Array(s.length);for(let i=0;i<s.length;i++)b[i]=s.charCodeAt(i);return b;}catch(e){return null;}},
    // 받은 파일은 내려받기로만 — 앱 안에서 열거나 그 주소로 이동하지 않음(규칙 j), 주소는 1분 뒤 해제
    save:(bytes,name)=>{const d=win.document;const u=win.URL.createObjectURL(new win.Blob([bytes],{type:"application/octet-stream"}));
      const a=d.createElement("a");a.href=u;a.download=name;a.rel="noopener";a.style.display="none";d.body.appendChild(a);
      try{a.click();}finally{a.remove();win.setTimeout(()=>{try{win.URL.revokeObjectURL(u);}catch(e){}},LIM.revoke);}return true;}
  };
}

function create(env){
  const S={cfg:null,on:false,gen:0,agen:0,runCf:"",runKey:"",box:[],cl:null,sv:"",started:false,timer:null,timers:new Set(),visH:null,tseq:0,stOff:null,inflight:new Set(),syncing:null,syncGen:-1,again:false,
    lastOk:0,lastErr:"",lastFetchAt:0,cache:null,me:null,authBlocked:"",popupShown:false,popTries:0,onlyUnread:false,alerted:false,
    tab:"post",draft:null,draftWarn:"",posting:false,cmsg:"",F:freshF(),fgen:0};
  function freshF(){return {cats:[],old:[],oldMore:false,cat:"",items:[],next:"",loaded:false,load:0,msg:"",busy:"",att:null};}

  // ── 저장소: 읽기 실패(undefined)와 없음(null)을 구분, 쓰기는 다시 읽어 확인 ──
  function rd(k){try{const v=env.store.get(k);return v==null?null:v;}catch(e){return undefined;}}
  function wr(k,v){try{env.store.set(k,v);return env.store.get(k)===v;}catch(e){return false;}}
  function rm(k){try{env.store.remove(k);return env.store.get(k)==null;}catch(e){return false;}}
  function readCfg(){return parseCfg(rd(K.cfg));}
  function loadCfg(){S.cfg=readCfg();return S.cfg;}
  function say(m){try{env.notify(m);}catch(e){}}
  function ask(m){try{return !!env.confirm(m);}catch(e){return false;}}
  function alertMsg(m){try{env.alert(m);}catch(e){}}
  function alertOnce(m){if(S.alerted)return;S.alerted=true;alertMsg(m);}
  function newId(){let id="";try{id=env.randomId();}catch(e){id="";}return isStr(id)&&ID20_RE.test(id)?id:"";}

  function loadCache(){const c=parseJson(rd(K.cache));if(!isObj(c)||c.cf!==S.runCf||c.u!==S.cfg.url||!meOk(c.me))return null;
    return {cf:c.cf,u:c.u,me:{id:c.me.id,name:c.me.name},items:cleanList(c.items),at:okMs(c.at)?c.at:0};}
  function saveCache(){if(!S.cache)return;S.cache.me=S.me;if(!wr(K.cache,JSON.stringify(S.cache)))rm(K.cache);}
  // 저장 공간이 모자랄 때 가장 덜 중요한 받아 둔 목록부터 비움(일지·보낼 목록 저장을 위해 — 꺼져 있어도 지우기만 함)
  function freeSpace(){S.cache=null;return rm(K.cache);}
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
  function oldEntry(x,at){if(!isObj(x)||!isStr(x.id)||!HID_RE.test(x.id)||!isObj(x.data))return null;
    const base={id:x.id,at,oid:"v1:"+(isStr(x.oid)?x.oid:x.op+":"+x.id),sv:"",sid:isStr(x.me)?x.me:""};
    if(x.op==="post"&&isStr(x.data.body))return Object.assign({op:"post",body:cut(x.data.body,LIM.body),place:cut(isStr(x.data.place)?x.data.place:"",LIM.place),
      msg:"예전 판에서 보내지 못한 글입니다 — 다시 쓰거나 버려 주세요"},base);
    let src="";if(S.cache){const it=S.cache.items.find(i=>i.id===x.id);if(it)src=it.body;}
    const t={snip:cut(src.replace(/\s+/g," ").trim(),40),msg:"예전 판에서 보내지 못한 것입니다 — 목록에서 다시 누르거나 버려 주세요"};
    if(x.op==="ack"&&(x.data.kind==="ack"||x.data.kind==="done"))return Object.assign({op:"ack",kind:x.data.kind},t,base);
    if(x.op==="withdraw")return Object.assign({op:"withdraw",kind:""},t,base);
    return null;}
  // 옛 열쇠 옮기기(보낼 목록 잠금 안) — 못 보낸 글에 적고 나서 옛 열쇠를 지움, 지우지 못해 다시 옮겨도 같은 항목(oid)은 한 번만
  function migrateV1(){const raw=rd(K.outbox1);if(raw===undefined||raw===null)return;
    const f=readFailed2();if(!f)return;
    const a=parseJson(raw),have=new Set(f.filter(isObj).map(e=>e.oid)),now=env.now(),add=[],bad=Array.isArray(a)?[]:[raw];
    (Array.isArray(a)?a:[]).forEach((x,i)=>{const e=oldEntry(x,now+i);if(!e){bad.push(rawOf(x));return;}if(!have.has(e.oid)){have.add(e.oid);add.push(e);}});
    if(add.length&&!wrKeep(K.failed2,JSON.stringify(f.concat(add))))return;
    if(bad.length&&!keepBad(bad))return;
    rm(K.outbox1);
    if(add.length)say(`예전 판에서 보내지 못한 것 ${add.length}건을 '못 보낸 글'로 옮겼습니다 — 업무 공유에서 확인하세요`);}
  function writeBox(arr){return arr.length?wrKeep(K.outbox,JSON.stringify(arr)):rm(K.outbox);}
  function editNow(fn){const box=readOutbox();if(box===null)return {ok:false,changed:false};let next;
    try{next=fn(box.slice());}catch(e){return {ok:false,changed:false};}
    if(next==null)return {ok:true,changed:false};if(!writeBox(next))return {ok:false,changed:false};S.box=next;return {ok:true,changed:true};}
  function editOutbox(fn){return withBox(()=>editNow(fn)).then(r=>r||{ok:false,changed:false});}
  // 다른 창이 보낼 목록을 바꿨을 때·켤 때 — 잠금 안에서 다시 읽어 화면 사본을 새로
  function loadBox(){return withBox(()=>{migrateV1();readOutbox();return true;}).then(()=>{refreshUI();});}
  // 넣기 — 넣고 쓴 뒤 같은 잠금 안에서 다시 읽어 들어갔는지 확인
  function sameAdd(y,x){const a=y.data,b=x.data;return y.sv===x.sv&&y.me===x.me&&(x.op!=="post"||(a.body===b.body&&a.place===b.place))&&(x.op!=="ack"||a.memo===b.memo);}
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
  function failEntry(x,msg){const now=env.now(),m=cut(String(msg||""),LIM.msg),to={oid:x.oid,sv:x.sv||"",sid:x.me||""};
    if(x.op==="post")return Object.assign({op:"post",id:x.id,body:x.data.body,place:x.data.place,msg:m,at:now},to);
    let src="";if(S.cache){const it=S.cache.items.find(i=>i.id===x.id);if(it)src=it.body;}
    return Object.assign({op:x.op,id:x.id,kind:x.op==="ack"?x.data.kind:"",snip:cut(src.replace(/\s+/g," ").trim(),40),msg:m,at:now},to);}
  // 보낼 목록 → 못 보낸 글로 옮김(한 잠금 안: 못 보낸 글에 적고 → 보낼 목록에서 지움, 지우기에 실패하면 적은 것을 되돌림)
  function toFailed(x,msg){return withBox(()=>{const f=readFailed2();if(!f)return false;
      const dropBox=()=>editNow(box=>{const i=box.findIndex(y=>y.oid===x.oid);if(i<0)return null;box.splice(i,1);return box;});
      // 앞서 옮기다 끊겼으면(못 보낸 글에는 적혔는데 보낼 목록에 남음) 다시 적지 않고 보낼 목록에서만 지움
      if(f.some(e=>isObj(e)&&e.oid===x.oid&&e.at>=x.at))return dropBox().ok;
      if(f.length>=LIM.failed||(x.op==="post"&&failedPosts(f)>=LIM.failedPosts))return false;
      f.push(failEntry(x,msg));if(!wrKeep(K.failed2,JSON.stringify(f)))return false;
      const r=dropBox();
      if(r.ok)return true;
      f.pop();if(f.length)wr(K.failed2,JSON.stringify(f));else rm(K.failed2);return false;}).then(v=>v===true);}
  function dropFailed(id,at){return withBox(()=>{const f=readFailed2();if(!f)return false;const i=f.findIndex(e=>isObj(e)&&e.id===id&&e.at===at);if(i<0)return true;
      f.splice(i,1);return f.length?wr(K.failed2,JSON.stringify(f)):rm(K.failed2);}).then(v=>v===true);}

  // ── 서버 호출(시간 제한 — 글 15초·파일 180초, 끄면 중단). 본문 = 머리 한 줄(proto·op·code·data) + (파일 올리기만) 줄바꿈 + 내용 ──
  function call(snap,op,data,rest,ms){return new Promise(resolve=>{let done=false,ctl=null,t=null;
    if(snap.gen!==undefined&&!still(snap)){resolve({kind:"net"});return;}
    const stop=()=>{try{if(ctl)ctl.abort();}catch(e){}fin({kind:"net"});};
    const fin=r=>{if(done)return;done=true;try{env.clearTimeout(t);}catch(e){}S.inflight.delete(stop);resolve(r);};
    try{
      S.inflight.add(stop);
      if(env.AbortController)ctl=new env.AbortController();
      t=env.setTimeout(stop,ms||LIM.timeout);
      const head=JSON.stringify({proto:PROTO,op,code:snap.code,data});
      const p=env.fetch(snap.url,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},body:rest==null?head:head+"\n"+rest,
        cache:"no-store",credentials:"omit",redirect:"follow",signal:ctl?ctl.signal:undefined});
      Promise.resolve(p).then(r=>r.text().then(t2=>({kind:"resp",status:r.status,body:parseJson(t2)}))).then(fin,()=>fin({kind:"net"}));
    }catch(e){fin({kind:"net"});}
  });}

  function snapNow(){return {gen:S.gen,agen:S.agen,cf:S.runCf,url:S.cfg.url,code:S.cfg.code,place:S.cfg.place};}
  function keyOf(c){return c.url+"\n"+c.code;}
  // 다른 창에서 끄기·지우기·코드 변경을 했으면 여기서 멈춤(설정을 읽지 못할 때는 하던 대로 — 끈 것과 구별)
  function still(snap){if(!S.on||S.gen!==snap.gen||S.agen!==snap.agen)return false;const raw=rd(K.cfg);if(raw===undefined)return true;
    const c=parseCfg(raw);if(c.enabled&&c.url===snap.url&&c.code===snap.code)return true;apply();return false;}
  function learnMe(me){
    if(S.me&&S.me.id===me.id&&S.me.name===me.name)return;
    if((!S.me||S.me.id!==me.id)&&S.box.length)S.again=true;
    S.me={id:me.id,name:me.name};
    if(S.cache)saveCache();
  }
  // 서버 주소 지문(SHA-256 앞 16자) — 보낼 곳 묶기
  function svHash(url){try{return Promise.resolve(env.sha256(url)).then(h=>isStr(h)&&HEX64_RE.test(h)?h.slice(0,16):"",()=>"");}catch(e){return Promise.resolve("");}}

  function cacheAdd(x){if(!S.cache||!S.me)return;const d=x.data;if(S.cache.items.some(i=>i.id===d.id))return;
    S.cache.items.unshift({id:d.id,at:kstStamp(env.now()),date:d.date,time:d.time,place:d.place.trim(),sid:S.me.id,name:S.me.name,body:d.body,acks:[]});
    S.cache.items=S.cache.items.slice(0,LIM.cache);saveCache();}
  function cacheAck(x){if(!S.cache||!S.me)return;const d=x.data;const it=S.cache.items.find(i=>i.id===d.id);
    if(!it||it.acks.some(a=>a.sid===S.me.id&&a.kind===d.kind))return;
    it.acks.push({sid:S.me.id,name:S.me.name,kind:d.kind,at:kstStamp(env.now()),memo:d.kind==="done"?(d.memo||"").trim():""});saveCache();}
  function cacheDrop(id){if(!S.cache)return;const n=S.cache.items.length;S.cache.items=S.cache.items.filter(i=>i.id!==id);if(S.cache.items.length!==n)saveCache();}
  async function onSent(x){await oxRemove(x.oid);
    if(x.op==="post"){cacheAdd(x);if(x.from)await dropFailed(x.from.id,x.from.at);}else if(x.op==="ack")cacheAck(x);else cacheDrop(x.id);}

  // 보낼 목록을 앞에서부터 하나씩 보냄 — 같은 글 번호는 앞 항목이 막히면 뒤도 멈춤, 다른 서버·다른 사감용은 못 보낸 글로
  async function sendAll(snap){
    const tried=new Set(),skip=new Set();let rejected=0;
    for(;;){
      if(!still(snap))return "stale";
      const box=await withBox(readOutbox);if(!box)return "local";
      if(!still(snap))return "stale";
      let x=null,b="";
      for(const y of box){if(tried.has(y.oid)||skip.has(y.id))continue;b=bindOf(y,snap.cf,S.sv,S.me);if(b==="mine"||b==="other"){x=y;break;}skip.add(y.id);}
      if(!x)break;
      tried.add(x.oid);
      if(b==="other"){if(await toFailed(x,"다른 서버나 다른 사감용 글이라 보내지 않았습니다"))rejected++;else skip.add(x.id);continue;}
      if(x.op==="post"&&!x.att&&!(await markAtt(x.oid))){skip.add(x.id);continue;}
      const j=judge(await call(snap,x.op,x.data),null);
      if(!still(snap))return "stale";
      if(j.k==="net")return "net";
      if(j.k==="auth")return "auth";
      if(j.k==="ok"){learnMe(j.me);await onSent(x);continue;}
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
  async function fetchList(snap){
    const j=judge(await call(snap,"list",{}),b=>Array.isArray(b.items));
    if(!still(snap))return;
    if(j.k==="ok"){learnMe(j.me);S.cache={cf:snap.cf,u:snap.url,me:S.me,items:cleanList(j.body.items),at:env.now()};saveCache();
      S.lastOk=env.now();S.lastErr="";S.authBlocked="";refreshUI();schedulePopup();return;}
    if(j.k==="auth"){onAuth();return;}
    S.lastErr=j.k==="net"?"연결 안 됨":(j.msg||"서버 오류");refreshUI();
  }
  // 인증 실패 — 받은 목록·이름·파일 목록·진행 중 파일 작업을 버림
  function onAuth(){S.agen++;abortAll();S.authBlocked=S.runCf;S.cache=null;S.me=null;rm(K.cache);S.lastErr="개인 코드를 확인하세요";S.F=freshF();S.fgen++;refreshUI();renderFiles();}
  // 코드가 막힌 동안은 보내지 않고 목록만 물어봄 — 다시 통하면 그때 보냄
  async function syncOnce(snap){
    if(!S.sv){const h=await svHash(snap.url);if(!still(snap))return;S.sv=h;}
    if(!S.authBlocked){
      const r=await sendAll(snap);
      if(r==="stale"||!still(snap))return;
      if(r==="auth"){onAuth();return;}
      if(r==="net"){S.lastErr="연결 안 됨";refreshUI();return;}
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
    if(cfg.enabled&&!S.on)turnOn(cfOf(cfg.url,cfg.code),key);else if(S.on)refreshUI();
    updateSettingsStatus();}
  function turnOn(cf,key){S.on=true;S.gen++;S.runCf=cf;S.runKey=key;S.box=[];S.sv="";S.authBlocked="";S.lastErr="";S.cache=loadCache();S.me=S.cache?S.cache.me:null;S.lastOk=S.cache?S.cache.at:0;
    // 근무일지 공유(옛 판)의 "공유됨" 표시는 더 쓰지 않음
    if(rd(K.shared)!=null)rm(K.shared);
    buildUI();
    S.timer=env.setInterval(()=>{sync();},LIM.interval);
    if(env.doc){S.visH=()=>{try{if(env.doc.visibilityState==="visible"&&env.now()-S.lastFetchAt>LIM.visibleGap)sync();}catch(e){}};env.doc.addEventListener("visibilitychange",S.visH);}
    if(env.listen){try{S.stOff=env.listen(e=>{try{if(!e||e.key===null||e.key===K.cfg)apply();else if(e.key===K.outbox||e.key===K.outbox1||e.key===K.failed2)loadBox();}catch(x){}});}catch(e){S.stOff=null;}}
    refreshUI();loadBox();sync();}
  function teardown(){S.on=false;S.gen++;S.fgen++;
    if(S.timer!=null){try{env.clearInterval(S.timer);}catch(e){}S.timer=null;}
    S.timers.forEach(t=>{try{env.clearTimeout(t);}catch(e){}});S.timers.clear();
    if(S.visH&&env.doc){try{env.doc.removeEventListener("visibilitychange",S.visH);}catch(e){}}S.visH=null;
    if(S.stOff){try{S.stOff();}catch(e){}S.stOff=null;}
    abortAll();
    S.cache=null;S.me=null;S.runCf="";S.runKey="";S.box=[];S.sv="";S.lastErr="";S.authBlocked="";S.lastOk=0;S.again=false;S.popTries=0;
    if(S.draft&&S.draftWarn)saveDraft();
    if(!(S.draft&&S.draftWarn)){S.draft=null;S.draftWarn="";dropCompose();}
    S.F=freshF();S.cmsg="";S.tab="post";
    removeUI();}
  function abortAll(){[...S.inflight].forEach(f=>{try{f();}catch(e){}});S.inflight.clear();}
  function later(fn,ms){const t=env.setTimeout(()=>{S.timers.delete(t);try{fn();}catch(e){}},ms);S.timers.add(t);return t;}

  // ── 설정 ──
  function saveCfg(o){
    o=isObj(o)?o:{};const cur=readCfg();const url=isStr(o.url)?o.url.trim():"";
    if(!validUrl(url))return "웹 앱 주소가 맞지 않습니다 — https://script.google.com/macros/s/…/exec 모양이어야 합니다";
    let code=normCode(o.code);if(!code){if(!cur.code)return "개인 코드를 적어 주세요";code=cur.code;}
    if(code.length!==12)return "개인 코드는 12자입니다(줄표는 빼도 됩니다)";
    if(!CODE_RE.test(code))return "개인 코드에 쓰지 않는 글자가 있습니다(영문 I·O, 숫자 0·1은 없습니다)";
    const place=isStr(o.place)?o.place.trim():"";if(place.length>LIM.place)return "근무지는 30자까지입니다";
    const same=ready(cur)&&cur.url===url&&cur.code===code;
    if(ready(cur)&&!same&&!ask("아직 보내지 못한 글이 있을 수 있습니다 — 다른 서버나 다른 사감으로 바꾸면 그 글은 보내지 않고 '못 보낸 글'로 옮깁니다. 바꿀까요?"))return "바꾸지 않았습니다";
    if(!wr(K.cfg,JSON.stringify({enabled:cur.enabled,url,code,place})))return "설정을 저장하지 못했습니다(저장 공간)";
    if(!same){abortAll();S.tseq++;rm(K.cache);}
    apply();return "저장했습니다";
  }
  function setEnabled(on){const cur=readCfg();if(on&&!ready(cur))return "주소와 개인 코드를 먼저 저장하세요";
    const v=JSON.stringify({enabled:!!on,url:cur.url,code:cur.code,place:cur.place});
    if(on){if(!wr(K.cfg,v))return "설정을 저장하지 못했습니다(저장 공간)";apply();return "켰습니다";}
    // 끄기는 저장보다 먼저 멈춤 — 저장 공간이 없으면 받아 둔 목록을 비우고, 그래도 안 되면 설정을 지움
    if(S.on)teardown();
    if(rd(K.cfg)==null||wrKeep(K.cfg,v)){apply();return "껐습니다";}
    if(rm(K.cfg)){apply();return "껐습니다 — 저장 공간이 부족해 설정을 지웠습니다(다시 켜려면 주소·코드를 다시 적으세요)";}
    updateSettingsStatus();return "끄지 못했습니다(저장 공간) — 지금은 멈췄지만 앱을 다시 열면 켜집니다";}
  function clearSettings(){
    if(!ask("업무 공유 설정(주소·개인 코드)을 지울까요? 아직 보내지 못한 글이 있으면 남겨 두지만, 다시 설정하기 전까지 보내지 않습니다."))return "";
    if(!rm(K.cfg))return "설정을 지우지 못했습니다(저장 공간)";
    abortAll();S.tseq++;rm(K.cache);apply();return "지웠습니다";}
  async function testConnection(){const cfg=readCfg();if(!ready(cfg))return "주소와 개인 코드를 먼저 저장하세요";
    const j=judge(await call({url:cfg.url,code:cfg.code},"list",{}),b=>Array.isArray(b.items));
    if(j.k==="ok")return `${j.me.name} 님으로 연결됨`;
    if(j.k==="net")return "연결 안 됨 — 인터넷과 웹 앱 주소(배포 권한 ‘모든 사용자’)를 확인하세요";
    if(j.k==="auth"){if(S.on&&keyOf(cfg)===S.runKey)onAuth();return "개인 코드를 확인하세요 — 코드가 틀렸거나 중지된 사감입니다";}
    if(j.k==="retry"&&j.busy)return "서버가 바쁩니다 — 잠시 뒤 다시 시험하세요";
    if(j.k==="reject")return "서버가 받지 않았습니다 — "+j.msg;
    return "서버 응답이 이상합니다 — 운영자에게 알려 주세요";}

  // ── 보내지 못하는 항목 ──
  // 다른 서버·다른 사감용인데 못 보낸 글로 옮기지 못한 항목(못 보낸 글이 가득 찼거나 저장 공간) — 화면에 보이고 버릴 수 있게
  function stuckItems(){return S.on?S.box.filter(x=>bindOf(x,S.runCf,S.sv,S.me)==="other"):[];}
  async function dropStuck(oid){if(!S.on||!env.locks)return "";
    if(!ask("이 항목을 버릴까요? 서버로 보내지 않고 지웁니다."))return "";
    const r=await editOutbox(box=>{const i=box.findIndex(x=>x.oid===oid&&bindOf(x,S.runCf,S.sv,S.me)==="other");if(i<0)return null;box.splice(i,1);return box;});
    if(!r.ok)return "지우지 못했습니다(저장 공간)";
    refreshUI();return "";}

  // ── 글 쓰기(업무 공유 창 안) — 쓰는 글은 초안으로 바로 저장, 보낼 목록에 들어간 것을 확인했을 때나 [취소] 때만 비움(규칙 m) ──
  function readDraft(){const d=parseJson(rd(K.draft));if(!isObj(d)||!isStr(d.id)||!ID20_RE.test(d.id)||!isStr(d.body)||!isStr(d.place))return null;
    const from=isObj(d.from)&&isStr(d.from.id)&&HID_RE.test(d.from.id)&&okMs(d.from.at)?{id:d.from.id,at:d.from.at}:null;
    return {id:d.id,body:cut(d.body,LIM.body),place:cut(d.place,LIM.place),from};}
  // 글 쓰기 잠금 — "ok"(잡음·이미 잡고 있음), "busy"(다른 창이 쓰는 중), "fail"(잠금 오류)
  function takeCompose(){const L=env.locks;if(!L)return Promise.resolve("fail");if(S.cl)return Promise.resolve("ok");
    return new Promise(ok=>{let got=false;
      try{Promise.resolve(L.request("handover-compose",{ifAvailable:true},lock=>{if(!lock){got=true;ok("busy");return;}got=true;
          return new Promise(rel=>{S.cl={rel};ok("ok");});})).catch(()=>{if(!got)ok("fail");S.cl=null;});}
      catch(e){ok("fail");}});}
  function dropCompose(){const c=S.cl;S.cl=null;if(c){try{c.rel();}catch(e){}}}
  const COMPOSE_BUSY="다른 창에서 글을 쓰고 있습니다 — 그 창에서 이어 쓰거나 그 창을 닫은 뒤 다시 누르세요";
  const COMPOSE_FAIL="글 쓰기를 열지 못했습니다(탭 사이 잠금 오류) — 앱을 다시 열어 주세요";
  function saveDraft(){if(!S.draft)return;S.draftWarn=wrKeep(K.draft,JSON.stringify(S.draft))?"":"쓰던 글을 저장하지 못했습니다(저장 공간) — 올리기 전에 앱을 닫지 마세요";}
  // pre — [다시 쓰기]로 채울 원문({body, place, from}), 없으면 쓰던 글 또는 새 글
  async function openCompose(pre){if(!S.on)return "";if(!env.locks)return NO_LOCKS;if(S.posting)return "";
    const gen=S.gen;
    const g=await takeCompose();if(g!=="ok")return g==="busy"?COMPOSE_BUSY:COMPOSE_FAIL;
    if(!S.on||S.gen!==gen){if(!S.draft)dropCompose();return "";}
    if(!S.draft)S.draft=readDraft();
    if(pre){if(S.draft&&S.draft.body.trim()&&!ask("쓰던 글이 있습니다 — 그 글을 지우고 이 글로 다시 쓸까요?"))return "";
      const id=newId();if(!id)return "글 번호를 만들지 못했습니다 — 앱을 다시 열어 주세요";
      S.draft={id,body:cut(pre.body,LIM.body),place:cut(pre.place,LIM.place),from:pre.from||null};}
    else if(!S.draft){const id=newId();if(!id)return "글 번호를 만들지 못했습니다 — 앱을 다시 열어 주세요";
      S.draft={id,body:"",place:(S.cfg&&S.cfg.place)||"",from:null};}
    S.cmsg="";saveDraft();renderCompose();return "";}
  function editDraft(o){if(!S.draft||S.posting||!isObj(o))return;
    if(isStr(o.body))S.draft.body=cut(o.body,LIM.body);
    if(isStr(o.place))S.draft.place=cut(o.place,LIM.place);
    saveDraft();S.cmsg="";paintComposeMsg();}
  function cancelCompose(){if(!S.draft||S.posting)return "";
    if(S.draft.body.trim()&&!ask("쓰던 글을 버릴까요?"))return "";
    S.draft=null;S.cmsg="";S.draftWarn="";rm(K.draft);dropCompose();renderCompose();return "";}
  function composeFail(m){S.cmsg=m;return m;}
  // [올리기] — 첫 누름에 잠김(두 번 눌러도 한 건), 날짜·시각은 누른 순간의 한국 시간
  async function submitPost(){
    if(!S.on||S.posting||!S.draft)return "";
    S.posting=true;S.cmsg="";renderCompose();
    try{
      const d=S.draft;
      const m=postCheck(d.body,d.place);if(m)return composeFail(m);
      if(!env.locks)return composeFail(NO_LOCKS);
      if(!S.me||!S.sv)return composeFail(WAIT_ME);
      // 못 보낸 글 목록이 깨져 읽지 못해도 새 글은 막지 않음(나중에 못 보내면 보낼 목록에 남음)
      // [다시 쓰기]로 연 글은 못 보낸 글이 가득 차 있어도 올릴 수 있음(그 원문의 자리를 이어 씀)
      const f=readFailed2();
      if(!d.from&&f&&failedPosts(f)>=LIM.failedPosts)return composeFail("못 보낸 글이 20건입니다 — 못 보낸 글을 먼저 정리해 주세요");
      const now=env.now();
      const x={oid:"p:"+d.id,op:"post",id:d.id,cf:S.runCf,sv:S.sv,me:S.me.id,
        data:{id:d.id,date:kstDay(now),time:kstStamp(now).slice(11,16),place:d.place.trim(),body:d.body},at:now,tries:0};
      if(d.from)x.from={id:d.from.id,at:d.from.at};
      const r=await oxAdd(x);
      // 같은 번호에 다른 내용이 이미 들어 있으면(다른 창이 같은 초안을 올림) 쓰던 글을 남기고 새 번호로 — 다시 누르면 새 글로 올라감
      if(r==="conflict"){const id=newId();if(id&&S.draft===d){d.id=id;saveDraft();}return composeFail("같은 글이 다른 창에서 먼저 올라갔습니다 — 지금 내용을 새 글로 올리려면 다시 누르세요");}
      if(r==="full")return composeFail("못 보낸 글이 50건이라 더 올릴 수 없습니다 — 인터넷 연결을 확인해 주세요");
      if(r!=="ok"&&r!=="dup")return composeFail("글을 저장하지 못했습니다(저장 공간) — 쓰던 글은 그대로 둡니다");
      if(S.draft===d){S.draft=null;S.draftWarn="";rm(K.draft);dropCompose();}
      refreshUI();sync();return "";
    }finally{S.posting=false;renderCompose();}
  }

  // ── 사용자 동작(글) ──
  async function ack(id,kind,memo){if(!S.on||!isStr(id)||!HID_RE.test(id)||(kind!=="ack"&&kind!=="done"))return "";
    if(!env.locks)return NO_LOCKS2;
    if(!S.me||!S.sv)return WAIT_ME;
    let m="";
    if(kind==="done"){m=String(memo==null?"":memo).trim();if(m.length>LIM.memo){m=cut(m,LIM.memo);say("메모는 200자까지라 뒤를 잘랐습니다");}}
    const r=await oxAdd({oid:`a:${id}:${kind}`,op:"ack",id,cf:S.runCf,sv:S.sv,me:S.me.id,data:{id,kind,memo:m},at:env.now(),tries:0});
    // 같은 글의 조치 완료를 다른 메모로 이미 넣어 둠(아직 안 보내짐) — 앞의 것을 덮지 않음
    if(r==="conflict")return "앞서 누른 조치 완료(다른 메모)가 아직 보내지는 중입니다 — 보내진 뒤 다시 누르세요";
    if(r==="fail"||r==="full")return "확인 저장 실패 — 다시 시도하거나 말로 전달하세요";
    refreshUI();sync();return "";}
  // 내 글 삭제 — 서버에 간 적 없는 글(보내기 시작 표식·시도가 모두 없고 받은 목록에도 없음)은 목록에서 지우기만, 나머지는 삭제를 덧붙임
  async function withdraw(id){if(!S.on||!isStr(id)||!HID_RE.test(id))return "";
    if(!env.locks)return NO_LOCKS2;
    if(!S.me||!S.sv)return WAIT_ME;
    const known=!!(S.cache&&S.cache.items.some(i=>i.id===id));
    const snap=snapNow(),sv=S.sv,me=S.me;
    let res="fail";
    const r=await editOutbox(box=>{if(!still(snap)||S.sv!==sv||!S.me||S.me.id!==me.id){res="stale";return null;}
      const p=box.find(x=>x.oid==="p:"+id);
      if(p&&!known&&!p.att&&p.tries===0&&p.firstFail===undefined){res="ok";return box.filter(x=>x.id!==id);}
      if(box.some(x=>x.oid==="w:"+id)){res="dup";return null;}
      if(box.length>=LIM.outboxWd){res="full";return null;}
      box.push({oid:"w:"+id,op:"withdraw",id,cf:snap.cf,sv,me:me.id,data:{id},at:env.now(),tries:0});res="ok";return box;});
    if(res==="stale")return "연결이 바뀌어 삭제하지 않았습니다 — 목록을 다시 확인해 주세요";
    if(!r.ok||res==="full")return "삭제 예약 실패 — 다시 시도하거나 말로 전달하세요";
    refreshUI();sync();return "";}

  // ── 공용 파일 — 목록은 화면에만(저장하지 않음), 탭을 열 때·[새로 받기]·올린 뒤에만 받음 ──
  function fileAlive(snap,fg,F){return still(snap)&&S.fgen===fg&&S.F===F;}
  async function filesLoad(more){
    if(!S.on)return;const F=S.F;if(more&&!F.next)return;
    const snap=snapNow(),fg=S.fgen,tok=++F.load;
    F.msg="목록 받는 중…";renderFiles();
    const data={cat:F.cat};if(more)data.page=F.next;
    const j=judge(await call(snap,"files",data),b=>Array.isArray(b.items)&&Array.isArray(b.cats));
    if(!fileAlive(snap,fg,F)||F.load!==tok)return;
    if(j.k==="ok"){learnMe(j.me);const list=j.body.items.slice(0,LIM.page*2).map(cleanFile).filter(Boolean);
      if(more){const have=new Set(F.items.map(i=>i.id));F.items=F.items.concat(list.filter(i=>!have.has(i.id)));}else F.items=list;
      F.cats=cleanCats(j.body.cats,LIM.cats);
      if(Array.isArray(j.body.oldCats)){F.old=cleanCats(j.body.oldCats,LIM.oldCats).filter(c=>F.cats.indexOf(c)<0);F.oldMore=j.body.oldMore===true||j.body.oldCats.length>LIM.oldCats;}
      F.next=isStr(j.body.next)&&PAGE_RE.test(j.body.next)?j.body.next:"";F.loaded=true;F.msg="";renderFiles();return;}
    if(j.k==="auth"){onAuth();return;}
    F.msg=j.k==="net"?"연결 안 됨":(j.smsg||j.msg||"서버 오류");renderFiles();
  }
  function pickCat(c){if(!S.on||!isStr(c))return;const F=S.F;F.cat=c;F.items=[];F.next="";F.loaded=false;filesLoad(false);}
  // 올리기 시도 — 시도(번호·분류·파일)는 목록 그리기와 따로 앱이 켜져 있는 동안 남고, 분류나 파일을 바꾸면 새 번호
  function startUpload(){if(!S.on)return "";if(S.F.busy)return FILE_BUSY;
    if(!S.F.att){const id=newId();if(!id)return "올리기 번호를 만들지 못했습니다 — 앱을 다시 열어 주세요";
      S.F.att={id,cat:"",name:"",size:0,sha:"",b64:"",msg:""};}
    renderFiles();return "";}
  function cancelUpload(){if(S.F.busy==="put")return "";S.F.att=null;renderFiles();return "";}
  function setUpCat(c){const a=S.F.att;if(!a||S.F.busy)return;c=isStr(c)?c:"";if(c!==a.cat){a.cat=c;a.id=newId();a.sent=false;}a.msg="";renderFiles();}
  async function setUpFile(f){const a=S.F.att;if(!a||S.F.busy)return "";const fg=S.fgen,snap=snapNow();
    Object.assign(a,{id:newId(),name:"",size:0,sha:"",b64:"",msg:"",sent:false});const token=a.id;
    const fail=m=>{a.msg=m;renderFiles();return m;};
    if(!f){renderFiles();return "";}
    const nm=fileName(f.name);if(!nm.ok)return fail(nm.msg);
    if(!Number.isInteger(f.size)||f.size<1)return fail("빈 파일은 올릴 수 없습니다");
    if(f.size>LIM.file)return fail("파일은 10MB까지입니다");
    a.msg="파일 읽는 중…";renderFiles();
    let bytes=null,sha="",b64="";
    try{bytes=await env.readFile(f);if(bytes&&bytes.length===f.size){sha=await env.sha256(bytes);b64=env.b64enc(bytes);}}catch(e){bytes=null;}
    if(S.fgen!==fg||S.F.att!==a||a.id!==token||!still(snap))return "";
    if(!bytes||bytes.length!==f.size||!isStr(sha)||!HEX64_RE.test(sha)||!isStr(b64)||b64.length!==b64Len(f.size))return fail("파일을 읽지 못했습니다 — 다시 고르세요");
    Object.assign(a,{name:nm.name,size:f.size,sha,b64,msg:""});renderFiles();return "";}
  async function doUpload(){const a=S.F.att,F=S.F;if(!S.on||!a)return "";if(F.busy)return FILE_BUSY;
    if(!a.cat||(!a.sent&&F.cats.indexOf(a.cat)<0)){a.msg="분류를 고르세요";renderFiles();return a.msg;}
    if(!a.b64||!a.id){a.msg="파일을 고르세요";renderFiles();return a.msg;}
    const snap=snapNow(),fg=S.fgen;
    F.busy="put";a.sent=true;a.msg="올리는 중… 창을 닫지 마세요";renderFiles();
    let j;
    try{j=judge(await call(snap,"file_put",{id:a.id,cat:a.cat,name:a.name,size:a.size,sha:a.sha},a.b64,LIM.fileTimeout),b=>!!cleanFile(b.file));}
    finally{F.busy="";}
    if(!fileAlive(snap,fg,F))return "";
    if(j.k==="auth"){onAuth();return "";}
    if(j.k==="ok"){learnMe(j.me);const it=cleanFile(j.body.file);if(F.att===a)F.att=null;
      if(!F.items.some(i=>i.id===it.id)&&(!F.cat||F.cat===it.cat))F.items.unshift(it);
      say("올렸습니다 — 「"+it.name+"」");renderFiles();filesLoad(false);return "";}
    a.msg=j.k==="reject"?j.msg:(j.busy&&j.smsg)?j.smsg:"올리지 못했습니다 — 다시 누르세요";
    renderFiles();return a.msg;}
  async function doDownload(id){if(!S.on)return "";const F=S.F;if(F.busy)return FILE_BUSY;if(F.att)return UP_OPEN;
    const it=F.items.find(i=>i.id===id);if(!it)return "";
    const snap=snapNow(),fg=S.fgen;
    F.busy="get";F.msg="받는 중… 「"+it.name+"」 창을 닫지 마세요";renderFiles();
    let j;
    try{j=judge(await call(snap,"file_get",{id:it.id},null,LIM.fileTimeout),b=>isStr(b.b64)&&isStr(b.name)&&Number.isInteger(b.size));}
    finally{F.busy="";}
    if(!fileAlive(snap,fg,F))return "";
    if(j.k==="auth"){onAuth();return "";}
    const done=m=>{F.msg=m;renderFiles();return m;};
    if(j.k!=="ok")return done(j.k==="reject"?j.msg:j.k==="net"?"받지 못했습니다 — 연결을 확인하고 다시 누르세요":(j.busy&&j.smsg)||"받지 못했습니다 — 잠시 뒤 다시 누르세요");
    learnMe(j.me);
    const b=j.body,nm=fileName(b.name);let bytes=null;
    if(nm.ok&&nm.name===b.name&&b.size>=1&&b.size<=LIM.file&&b.b64.length===b64Len(b.size)){try{bytes=env.b64dec(b.b64);}catch(e){bytes=null;}}
    if(!bytes||bytes.length!==b.size)return done("받은 파일이 이상합니다 — 다시 누르세요");
    if(!fileAlive(snap,fg,F))return "";
    let ok=false;try{ok=env.save(bytes,nm.name)!==false;}catch(e){ok=false;}
    if(!ok)return done("저장하지 못했습니다 — 다시 누르세요");
    say("내려받기를 시작했습니다 — 「"+nm.name+"」 태블릿의 내려받기 폴더를 확인하세요");return done("");}

  // ── 표시 ──
  function view(){return S.on?mergeView(S.cache,S.box,S.runCf,S.me,env.now(),S.sv):[];}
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
  // 창 — 탭 두 개, 글 탭은 쓰기 칸(#ho-compose, 다시 그리기 밖)과 목록(#ho-in-body), 파일 탭은 #ho-files
  function ensureInbox(){if(byId("ho-inbox"))return;
    const tab=(k,label)=>el("button",{type:"button",class:"ho-tab",id:"ho-tab-"+k,onclick:()=>showTab(k)},[label]);
    const ov=el("div",{class:"ov",id:"ho-inbox"},[el("div",{class:"modal"},[
      el("div",{class:"m-head"},[el("h3",null,["📨 업무 공유"]),el("button",{type:"button",class:"x",onclick:()=>env.closeOv("ho-inbox")},["✕"])]),
      el("div",{class:"m-body",id:"ho-scroll"},[
        el("div",{class:"ho-tabs"},[tab("post","📝 글"),tab("file","📁 공용 파일")]),
        el("div",{id:"ho-post-pane"},[el("div",{id:"ho-compose"}),el("div",{id:"ho-in-body"})]),
        el("div",{id:"ho-file-pane",style:"display:none"},[el("div",{id:"ho-files"})])])])]);
    ov.addEventListener("click",e=>{if(e.target===ov){try{env.closeOv("ho-inbox");}catch(x){}}});
    env.doc.body.appendChild(ov);}
  function paintTabs(){for(const k of ["post","file"]){const t=byId("ho-tab-"+k);if(t)t.className="ho-tab"+(S.tab===k?" on":"");}
    const pp=byId("ho-post-pane"),fp=byId("ho-file-pane");if(pp)pp.style.display=S.tab==="post"?"":"none";if(fp)fp.style.display=S.tab==="file"?"":"none";}
  function showTab(k){S.tab=k==="file"?"file":"post";paintTabs();
    if(S.tab==="file"){renderFiles();filesLoad(false);}else{renderCompose();renderInbox();}}
  // 쓰기 칸 — 같은 초안이면 글 칸은 그대로 두고 단추·문구만 고침(쓰는 중인 글을 다시 그리지 않음)
  function renderCompose(){const host=byId("ho-compose");if(!host)return;const d=S.draft;
    if(!d){if(byId("ho-c-open"))return;host.textContent="";host.className="";
      host.appendChild(el("button",{type:"button",id:"ho-c-open",class:"btn btn-p",style:"width:100%;margin-bottom:12px",onclick:()=>report(openCompose())},["✏️ 글 쓰기"]));return;}
    const ta=byId("ho-c-text");
    if(!ta||ta.getAttribute("data-id")!==d.id){host.textContent="";host.className="ho-compose";
      host.appendChild(el("textarea",{id:"ho-c-text","data-id":d.id,maxlength:String(LIM.body),placeholder:"사감 모두에게 알릴 내용(2000자까지)",value:d.body,
        oninput:function(){editDraft({body:this.value});}}));
      host.appendChild(el("input",{type:"text",id:"ho-c-place",maxlength:String(LIM.place),placeholder:"근무지(이 글에만 — 30자까지)",value:d.place,
        oninput:function(){editDraft({place:this.value});}}));
      host.appendChild(el("div",{class:"ho-cmsg",id:"ho-c-msg"}));
      host.appendChild(el("div",{class:"ho-acts"},[
        el("button",{type:"button",id:"ho-c-send",class:"btn btn-g",style:"flex:0 0 auto;height:38px;font-size:14px;padding:0 18px",onclick:()=>{submitPost().catch(()=>{});}},["올리기"]),
        btn("취소","btn-s",()=>report(cancelCompose()),true)]));}
    const sb=byId("ho-c-send");if(sb){sb.disabled=!!S.posting;sb.textContent=S.posting?"올리는 중…":"올리기";}
    for(const fid of ["ho-c-text","ho-c-place"]){const e=byId(fid);if(e)e.readOnly=!!S.posting;}
    paintComposeMsg();}
  function paintComposeMsg(){const m=byId("ho-c-msg");if(m)m.textContent=S.cmsg||S.draftWarn||"";}
  function failLabel(e){return e.op==="post"?"글":e.op==="ack"?(e.kind==="done"?"조치 완료":"확인"):"삭제";}
  function failRow(e){const text=e.op==="post"?cut(e.body.replace(/\s+/g," ").trim(),40):e.snip;
    const acts=[];
    // [다시 쓰기]로 고친 글이 아직 보내지는 중이면 원문은 남기되 또 다시 쓰지 않게
    const resend=e.op==="post"&&S.box.some(x=>x.op==="post"&&x.from&&x.from.id===e.id&&x.from.at===e.at);
    if(e.op==="post"&&!resend)acts.push(btn("다시 쓰기","btn-p",()=>{report(openCompose({body:e.body,place:e.place,from:{id:e.id,at:e.at}}));const sc=byId("ho-scroll");if(sc)sc.scrollTop=0;},true));
    acts.push(btn("버리기","btn-r",()=>{if(!ask(e.op==="post"?"이 글을 버릴까요? 되돌릴 수 없습니다.":"이 기록을 버릴까요?"))return;dropFailed(e.id,e.at).then(()=>refreshUI(),()=>{});},true));
    const other=isStr(e.sv)&&e.sv&&S.sv&&(e.sv!==S.sv||(S.me&&e.sid&&e.sid!==S.me.id))?" (다른 서버·사감용이었음)":"";
    const note=resend?" — 다시 쓴 글을 보내는 중(보내지면 지워집니다)":"";
    return el("div",{class:"ho-fail"},[el("div",null,[`${failLabel(e)} 「${text}」 — ${e.msg}${other}${note}`]),el("div",{class:"ho-acts",style:"margin-top:6px"},acts)]);}
  function renderInbox(){const body=byId("ho-in-body");if(!body)return;const sc=byId("ho-scroll");const top=sc?sc.scrollTop:0;body.textContent="";
    body.appendChild(el("div",{class:"ho-bar"},[el("div",{class:"ho-status"},[statusText()]),btn("새로 받기","btn-s",()=>{sync();},true)]));
    body.appendChild(el("label",{class:"ho-filter"},[el("input",{type:"checkbox",checked:S.onlyUnread,style:"width:20px;height:20px;margin:0",
      onchange:function(){S.onlyUnread=!!this.checked;renderInbox();}}),"확인 안 한 것만"]));
    if(!env.locks)body.appendChild(el("div",{class:"ho-box warn"},[NO_LOCKS2]));
    const st=stuckItems();
    if(st.length)body.appendChild(el("div",{class:"ho-box bad"},[el("div",{style:"font-weight:800"},[`다른 서버·다른 사감용이라 보내지 않은 것 ${st.length}건 — 못 보낸 글이 가득 차 옮기지 못했습니다(못 보낸 글을 정리하면 옮겨집니다)`])]
      .concat(st.map(x=>el("div",{class:"ho-fail"},[el("div",{style:"white-space:pre-wrap"},[`${x.op==="post"?"글":x.op==="ack"?"확인":"삭제"} 「${x.op==="post"?x.data.body:x.id}」`]),
        el("div",{class:"ho-acts",style:"margin-top:6px"},[btn("버리기","btn-r",()=>report(dropStuck(x.oid)),true)])])))));
    const f2=(readFailed2()||[]).filter(validFail);
    if(f2.length)body.appendChild(el("div",{class:"ho-box bad"},[el("div",{style:"font-weight:800"},[`보내지 못한 것 ${f2.length}건 — 다시 쓰거나 버려 주세요`])]
      .concat(f2.slice().reverse().map(failRow))));
    const fl=readFailed()||[];
    if(fl.length)body.appendChild(el("div",{class:"ho-box bad"},[el("div",{style:"font-weight:800;margin-bottom:4px"},[`예전에 보내지 못한 것 ${fl.length}건 — 말로 전달하세요`])]
      .concat(fl.slice().reverse().map(f=>el("div",null,[`${failLabel(f)} 「${f.snip}」: ${f.msg}`])))
      .concat([el("div",{class:"ho-acts"},[btn("지우기","btn-s",()=>{clearFailed();refreshUI();},true)])])));
    const now=env.now(),all=view();
    // 내 "보내는 중" 글은 거르기와 상관없이 맨 위(나중에 넣은 것이 위), 나머지는 최신 먼저
    const pend=all.filter(it=>it.pending).sort((a,b)=>b.seq-a.seq);
    let rest=all.filter(it=>!it.pending).map(it=>({it,u:isUnread(it,S.me,now)}));
    if(S.onlyUnread)rest=rest.filter(x=>x.u);
    for(const it of pend)body.appendChild(card(it,false));
    if(!rest.length&&!pend.length)body.appendChild(el("div",{class:"ho-empty"},[S.onlyUnread?"확인 안 한 글이 없습니다.":"최근 14일 글이 없습니다."]));
    for(const x of rest)body.appendChild(card(x.it,x.u));
    if(sc)sc.scrollTop=top;}
  function card(it,unread){const me=S.me;const mine=!!me&&it.sid===me.id;
    const meta=[it.place,it.name,it.date?`${it.date.slice(5)} ${it.time}`:fmtStamp(it.at)].filter(Boolean).join(" · ")+(it.pending?" · 보내는 중":"");
    const kids=[el("div",{class:"ho-meta"},[meta]),el("div",{class:"ho-body"},[it.body])];
    const acks=it.acks.filter(a=>a.kind==="ack").map(a=>a.name);
    if(acks.length)kids.push(el("div",{class:"ho-acks"},["확인: "+acks.join(", ")]));
    for(const a of it.acks)if(a.kind==="done")kids.push(el("div",{class:"ho-acks"},[`조치 완료: ${a.name} ${fmtStamp(a.at)}`+(a.memo?` (${a.memo})`:"")]));
    const acts=[];
    if(me&&!mine&&!it.acks.some(a=>a.sid===me.id))acts.push(btn("확인했어요","btn-p",()=>report(ack(it.id,"ack")),true));
    if(me&&!it.pending&&!it.acks.some(a=>a.sid===me.id&&a.kind==="done"))acts.push(btn("조치 완료","btn-g",()=>{
      const m=env.prompt("조치 내용을 적어 주세요(선택 — 비워 두어도 됩니다, 200자까지)","");if(m==null)return;report(ack(it.id,"done",String(m)));},true));
    if(mine&&!it.pending)acts.push(btn("삭제","btn-r",()=>{if(!ask("이 글을 사감 모두에게서 지울까요? 시트에는 기록이 남습니다."))return;report(withdraw(it.id));},true));
    if(acts.length)kids.push(el("div",{class:"ho-acts"},acts));
    return el("div",{class:"ho-card"+(unread?" unread":"")+(it.pending?" pend":"")},kids);}
  // 공용 파일 탭
  function renderFiles(){const host=byId("ho-files");if(!host||S.tab!=="file"||!S.on)return;const F=S.F,busy=!!F.busy;host.textContent="";
    host.appendChild(el("div",{class:"ho-bar"},[el("div",{class:"ho-status"},[F.msg||(F.loaded?`파일 ${F.items.length}개${F.next?" 이상":""}`:"")]),
      btn("새로 받기","btn-s",()=>{filesLoad(false);},true)]));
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
      el("div",{class:"ho-acts"},[btn(F.busy==="put"?"올리는 중…":"올리기","btn-g",()=>report(doUpload()),true,busy||!a.b64||!a.cat),
        btn("취소","btn-s",()=>report(cancelUpload()),true,F.busy==="put")])]);}
  function resumeDraft(){if(S.draft||!env.locks||!readDraft())return;const gen=S.gen;
    takeCompose().then(g=>{if(g!=="ok")return;if(!S.on||S.gen!==gen||S.draft){if(!S.draft)dropCompose();return;}S.draft=readDraft();if(!S.draft){dropCompose();return;}renderCompose();},()=>{});}
  function open(){if(!S.on||!env.doc)return;ensureStyle();ensureInbox();resumeDraft();
    paintTabs();renderCompose();renderInbox();if(S.tab==="file"){renderFiles();filesLoad(false);}env.showOv("ho-inbox");sync();}

  // ── 첫 받기 뒤 한 번만 뜨는 알림 ──
  function schedulePopup(){if(S.popupShown)return;S.popupShown=true;if(env.doc&&unreadCount()>0)later(tryPopup,LIM.popupDelay);}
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
      host.appendChild(field("웹 앱 주소",el("input",{type:"url",id:"ho-url",autocomplete:"off",spellcheck:"false",placeholder:"https://script.google.com/macros/s/…/exec"})));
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
    const h=byId("ho-code-hint");if(h)h.textContent=c.code?"저장됨 — 바꿀 때만 새로 적으세요":"운영자에게 받은 12자 코드";
    const o=byId("ho-on");if(o)o.checked=c.enabled;}catch(e){}}

  const safe=(fn,d)=>function(){try{return fn.apply(null,arguments);}catch(e){return d;}};
  const safeP=fn=>function(){try{return Promise.resolve(fn.apply(null,arguments)).catch(()=>{});}catch(e){return Promise.resolve();}};
  const api={version:2,start:safe(start),renderSettings:safe(renderSettings),open:safe(open),sync:safeP(sync),freeSpace:safe(freeSpace,false)};
  if(env.test)api._t={S,unreadCount,view,saveCfg,setEnabled,clearSettings,testConnection,runTest,setMsg,ack,withdraw,readOutbox,readFailed,readFailed2,
    stuckItems,dropStuck,statusText,peekOutbox,loadBox,openCompose,editDraft,cancelCompose,submitPost,readDraft,dropFailed,filesLoad,pickCat,startUpload,cancelUpload,setUpCat,setUpFile,doUpload,doDownload,
    showTab,renderInbox,renderFiles};
  return api;
}

const pure={okMs,isStr,isObj,parseJson,cut,normCode,validUrl,validCode,fnv,cfOf,parseCfg,ready,kstStamp,kstDay,validDate,dayAdd,stampMs,meOk,postCheck,fileName,cleanFile,cleanCats,fmtSize,
  judge,cleanAck,cleanItem,cleanList,bindOf,mergeView,isUnread,validOx,validFail};
if(typeof module!=="undefined"&&module.exports)module.exports={create,pure,LIM,K,EXTS,browserEnv};
else if(root){try{root.Handover=create(browserEnv(root));}catch(e){}}
})(typeof window!=="undefined"?window:null);
