/* =====================================================
   기숙사 관리일지 Service Worker — 판마다 화면·업무 공유 지문을 고정한 원자적 설치(WORKLOG-SW-ATOMIC, 2026-12-05)
   - 판(RELEASE): 화면(index.html)과 업무 공유(handover.js)의 SHA-256 지문을 이 파일에 적는다. 화면을 고치면 지문이 바뀌어
     이 파일도 바뀌므로 브라우저가 새 판으로 설치한다(뒤에서 갱신은 하지 않는다). 지문·캐시 이름은 시험이 실제 파일과 대조한다.
   - 설치: 필수 둘을 받아 지문까지 맞을 때만 저장 — 스크립트 먼저, 화면 마지막(화면이 든 판 캐시는 언제나 완전). 하나라도 틀리면 설치 실패(옛 판 그대로).
   - 판 바꾸기: 설치 뒤 기다린다. 옛 판을 쓰는 창이 없거나, 앱을 켤 때 화면이 알려 오고 이 앱 창이 그 하나뿐일 때만 켜진다(index.html 등록 코드 —
     지금 화면은 다시 열지 않고 새 화면은 다음 실행부터). 켜지면 번호가 더 낮은 이 앱 판 캐시만 지운다(설치 중인 더 새 판은 그대로).
   - CDN 라이브러리(엑셀·PDF·한글·글꼴)는 판과 상관없이 오래 두는 라이브러리 캐시에(주소에 판이 박혀 내용이 안 바뀜). 옛 판 캐시의 사본은 옮겨 온다.
   - 업무 공유 스크립트를 고칠 땐 새 파일 이름으로(옛 파일 내용은 그대로 — Pages는 ?v=를 무시한다). 되돌리기도 새 판으로만.
   - Google 인증·Drive API·업무 공유 서버(POST): 서비스 워커가 손대지 않음
   ===================================================== */

const CACHE_NAME = 'pwa-worklog-han-v13-08de8895';
/* 이 앱 캐시 판정 — 같은 주소의 다른 기숙사 앱 캐시는 지우지 않는다(원본 규칙: ROSA scripts/dorm-pwa) */
const OWN_PREFIXES = ['pwa-worklog-han-v', 'dormitory-journal-v'];
function isOwnCache(key) {
  if (key === CACHE_NAME) return false;
  return OWN_PREFIXES.some(p => key.startsWith(p) && /^[0-9]/.test(key.slice(p.length)));
}
/* 라이브러리 캐시 — 판 판정(접두어 바로 뒤가 숫자)에 걸리지 않는 이름이라 판이 바뀌어도 지워지지 않는다 */
const LIB_CACHE = 'pwa-worklog-han-lib';

/* 이번 판의 필수 묶음과 지문(SHA-256, 16진수) — 설치는 script → shell 순서로 저장한다 */
const RELEASE = {
  script: ['./handover-7.js', '55b025469e79c9709f897149d92c84639bfcf049d9358581c9b3beaf6a684aef'],
  shell: ['./index.html', '08de8895ad544bf2be887eccf129701a8dc40a533f5d9d15be0250032bf44aa0'],
};
/* 있으면 좋은 이 앱 파일(실패해도 설치를 막지 않음) */
const EXTRAS = ['./manifest.json', './icons/icons8-home2-192.png', './icons/icons8-home2-512.png'];
/* CDN 라이브러리 — 주소에 판이 박혀 있다 */
const LIBS = [
  'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pako/2.1.0/pako.min.js',
  'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css',
];
const LIB_HOSTS = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com'];

/* 서비스 워커가 손대지 않는 요청(Google 인증·Drive API·Apps Script는 늘 네트워크 그대로) */
const NO_CACHE_PATTERNS = [
  'accounts.google.com',
  'googleapis.com/drive',
  'googleapis.com/upload',
  'oauth2',
  'script.google.com',
  'script.googleusercontent.com',
];

const abs = u => new URL(u, self.location.href).href;
const SHELL_URL = abs(RELEASE.shell[0]);
const SCRIPT_URL = abs(RELEASE.script[0]);
/* 앱 화면: 설치 앱(./)과 주소 직접 입력(./index.html)은 한 저장본 */
const SHELL_PATHS = [new URL('./', self.location.href).pathname, new URL(SHELL_URL).pathname];
const LIB_URLS = LIBS.map(abs);
const RELEASE_LABEL = CACHE_NAME.slice('pwa-worklog-han-'.length).split('-')[0];

async function sha256hex(buf) {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, '0')).join('');
}
/* 200·리다이렉트 아님·지문 일치면 그 바이트로 만든 새 응답, 아니면 null(본문을 읽으므로 넘긴 응답은 다시 쓰지 않는다).
   머리는 Content-Type만 옮긴다(압축·길이 머리가 풀린 본문과 어긋나지 않게) */
async function verified(res, hash) {
  if (!res || res.status !== 200 || res.redirected) return null;
  const buf = await res.arrayBuffer();
  if (await sha256hex(buf) !== hash) return null;
  return new Response(buf, { status: 200, headers: { 'Content-Type': res.headers.get('Content-Type') || '' } });
}
const fresh = url => fetch(new Request(url, { cache: 'no-store' }));
const openRelease = () => caches.open(CACHE_NAME);

/* ── 설치 ── */
self.addEventListener('install', event => {
  event.waitUntil(install());
});

async function install() {
  const cache = await openRelease();
  // 필수 — 스크립트 먼저, 화면 마지막. 지문이 맞는 항목이 이미 있으면(중단된 설치) 다시 받지 않는다.
  // 실패하면 설치 실패로 끝내고 새 캐시는 그대로 둔다(지문이 맞는 것만 들어 있고, 다음 판이 켜질 때 정리된다).
  for (const [u, hash] of [RELEASE.script, RELEASE.shell]) {
    const url = abs(u);
    if (await verified(await cache.match(url), hash)) continue;
    const res = await verified(await fresh(url), hash);
    if (!res) throw new Error('이번 판과 다른 필수 파일: ' + u);
    await cache.put(url, res);
  }
  // 있으면 좋은 것 — 캐시 열기·목록 읽기까지 실패는 모두 무시(필수 묶음이 들었으면 설치는 성공)
  try {
    await Promise.all(EXTRAS.map(async u => {
      try {
        const res = await fresh(abs(u));
        if (res.status === 200 && !res.redirected) await cache.put(abs(u), res);
      } catch (e) {}
    }));
    // 라이브러리 — 옛 판 캐시의 사본을 먼저 옮기고(첫 전환 때 CDN이 안 돼도 남게), 그래도 없는 목록 항목만 받는다
    await migrateLibs();
    const lib = await caches.open(LIB_CACHE);
    await Promise.all(LIB_URLS.map(async u => {
      try {
        if (await lib.match(u)) return;
        const res = await fetch(new Request(u, { mode: 'cors' }));
        if (res.status === 200 && !res.redirected) await lib.put(u, res);
      } catch (e) {}
    }));
  } catch (e) {}
}

/* 이 앱 옛 판 캐시(v8 등 — isOwnCache)에 있는 CDN 응답(200·리다이렉트 아님)을 라이브러리 캐시로 옮긴다. 원래 요청 그대로(요청 머리·Vary 맞추기 유지),
   항목마다 실패는 무시하고 다음 것을 계속. 설치 때와, 활성화가 옛 판 캐시를 지우기 직전(설치 때 못 옮긴 것)에 부른다. 옛 캐시는 읽기만 한다 */
async function migrateLibs() {
  const lib = await caches.open(LIB_CACHE);
  for (const k of (await caches.keys()).filter(isOwnCache)) {
    let old, reqs;
    try { old = await caches.open(k); reqs = await old.keys(); } catch (e) { continue; }
    for (const r of reqs) {
      try {
        if (!LIB_HOSTS.includes(new URL(r.url).host) || await lib.match(r)) continue;
        const res = await old.match(r);
        if (res && res.status === 200 && !res.redirected) await lib.put(r, res);
      } catch (e) {}
    }
  }
}

/* 판 번호 — 'pwa-worklog-han-v12-…' → 12, 옛 이름 계열('dormitory-journal-v16' 등)은 -1(언제나 더 낮음) */
function releaseNo(key) {
  const m = /^pwa-worklog-han-v(\d+)/.exec(key);
  return m ? +m[1] : -1;
}

/* ── 활성화: 이 앱의 더 낮은 번호 판 캐시만 삭제 — 지금 판·그 사이 설치 중인 더 새 판(번호가 큼)·라이브러리 캐시·다른 기숙사 앱 캐시는 그대로
   (WORKLOG-SW-ATOMIC 결정 8). 지우기 전에 라이브러리 사본을 한 번 더 옮긴다 ── */
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try { await migrateLibs(); } catch (e) {}
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => isOwnCache(k) && releaseNo(k) < releaseNo(CACHE_NAME)).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

/* ── 화면에서 온 알림 ── */
self.addEventListener('message', event => {
  const d = event.data || {};
  // 켤 때 새 판 적용 — 이 앱 창이 알려 온 그 창 하나뿐일 때만(다른 창은 옛 판 파일이 더 필요할 수 있다).
  // matchAll은 같은 주소의 모든 창(다른 기숙사 앱 포함)을 주므로 이 앱 범위의 창만 센다
  if (d.type === 'worklog-apply') {
    event.waitUntil((async () => {
      const wins = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
        .filter(w => String(w.url || '').startsWith(self.registration.scope));
      if (wins.length === 1 && event.source && wins[0].id === event.source.id) await self.skipWaiting();
    })());
  }
  // 설정 화면의 "오프라인 준비" — 지금 판 캐시에 필수 둘이 지문이 맞게 있는지
  if (d.type === 'worklog-status' && event.ports && event.ports[0]) {
    event.waitUntil((async () => {
      let ready = false;
      try {
        const cache = await openRelease();
        ready = !!(await verified(await cache.match(SCRIPT_URL), RELEASE.script[1])) &&
                !!(await verified(await cache.match(SHELL_URL), RELEASE.shell[1]));
      } catch (e) {}
      event.ports[0].postMessage({ ready, release: RELEASE_LABEL });
    })());
  }
});

/* 판 캐시에 지문이 맞는 스크립트가 있게 한다 — 없거나 틀리면 받아서 넣는다. 들어 있으면 true */
async function haveScript(cache) {
  if (await verified(await cache.match(SCRIPT_URL), RELEASE.script[1])) return true;
  const s = await verified(await fresh(SCRIPT_URL), RELEASE.script[1]);
  if (!s) return false;
  await cache.put(SCRIPT_URL, s);
  return true;
}

/* 필수 파일 — 지금 판 캐시에서만. 없으면(캐시가 지워짐) 네트워크에서 받아 지문이 맞을 때만 저장·반환 —
   화면은 같은 판 스크립트를 먼저 판 캐시에 확보한 뒤에만 저장한다(반쪽 묶음 없음 — 온라인으로 한 번 열면 다음엔 오프라인으로 열림).
   화면이 안 맞으면 저장하지 않고 그대로 준다(더 새 판일 수 있다 — 그 화면의 스크립트 주소는 내용이 고정돼 네트워크가 맞는 내용을 준다).
   리다이렉트된 화면은 원래 요청으로 다시 보내 브라우저가 따라가게 한다(탐색에 따라간 응답을 주면 열리지 않음).
   스크립트가 안 맞으면 오류로 응답한다(틀린 스크립트를 실행하지 않는다). */
async function pinned([u, hash], req) {
  const url = abs(u);
  let cached;
  try { cached = await (await openRelease()).match(url); } catch (e) {}
  if (cached) return cached;
  const res = await fresh(url);
  const ok = await verified(res.clone(), hash);
  if (ok) {
    try {
      const cache = await openRelease();
      if (url !== SHELL_URL || await haveScript(cache)) await cache.put(url, ok.clone());
    } catch (e) {}
    return ok;
  }
  if (url === SHELL_URL) return res.redirected ? fetch(req) : res;
  return new Response('', { status: 503, statusText: 'Release Mismatch' });
}

/* 그 밖의 이 앱 파일 — 지금 판 캐시 → 네트워크(받으면 저장) */
async function ownFile(req) {
  let cached;
  try { cached = await (await openRelease()).match(req); } catch (e) {}
  if (cached) return cached;
  const res = await fetch(new Request(req.url, { cache: 'no-store' }));
  if (res.status === 200 && !res.redirected) {
    const copy = res.clone();
    try { await (await openRelease()).put(req, copy); } catch (e) {}
  }
  return res;
}

/* CDN 라이브러리 — 라이브러리 캐시 → 네트워크(받으면 원래 요청 그대로 저장).
   <script> 태그 요청은 opaque라 저장할 수 없어 목록의 라이브러리는 CORS로 받는다(실패하면 원래 요청 그대로) */
async function libFile(req) {
  let cached;
  try { cached = await (await caches.open(LIB_CACHE)).match(req); } catch (e) {}
  if (cached) return cached;
  const res = LIB_URLS.includes(req.url)
    ? await fetch(new Request(req.url, { mode: 'cors' })).catch(() => fetch(req))
    : await fetch(req);
  if (res.status === 200 && !res.redirected) { // 오래 두는 캐시라 리다이렉트·200 아닌 응답은 넣지 않는다
    const copy = res.clone();
    try { await (await caches.open(LIB_CACHE)).put(req, copy); } catch (e) {}
  }
  return res;
}

/* ── 요청 가로채기 — 캐시는 이름을 정해서만 찾는다(다른 판·다른 기숙사 앱 캐시가 걸리지 않게) ── */
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (NO_CACHE_PATTERNS.some(p => req.url.includes(p))) return;
  const u = new URL(req.url);
  if (u.origin === self.location.origin) {
    if (SHELL_PATHS.includes(u.pathname)) { event.respondWith(pinned(RELEASE.shell, req)); return; }
    if (u.href === SCRIPT_URL) { event.respondWith(pinned(RELEASE.script, req)); return; }
    // 앱 범위 밖(다른 기숙사 앱)이나 다른 화면 주소로 가는 탐색은 그대로 — 오프라인 화면 대체는 두 화면 주소만
    if (!u.href.startsWith(self.registration.scope) || req.mode === 'navigate') return;
    event.respondWith(ownFile(req));
    return;
  }
  if (LIB_HOSTS.includes(u.host)) event.respondWith(libFile(req));
});
