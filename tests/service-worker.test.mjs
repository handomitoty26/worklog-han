// 서비스 워커(service-worker.js) 시험 — 가짜 캐시·네트워크·창 위에서 진짜 파일로 설치·활성화·알림·요청 처리, 판 지문·배포 규칙, 화면 등록 코드(WORKLOG-SW-ATOMIC)
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const BASE = "https://h.test/worklog-han/";
const SW_SRC = readFileSync(new URL("../service-worker.js", import.meta.url), "utf8");
const HTML = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const SHELL = readFileSync(new URL("../index.html", import.meta.url));
// 이번 판 업무 공유 스크립트 — 서비스 워커 RELEASE.script에서 꺼낸다(새 파일 이름으로 바꿔도 시험을 고칠 필요 없게)
const SCRIPT_REL = /script:\s*\['([^']+)'/.exec(SW_SRC)[1];
const SCRIPT_FILE = new URL(SCRIPT_REL, BASE).pathname.split("/").pop();
const SCRIPT = readFileSync(new URL("../" + SCRIPT_FILE, import.meta.url));
const hex = b => createHash("sha256").update(b).digest("hex");
const OLD_SHELL = Buffer.from("<!doctype html><title>옛 화면</title><script src=\"handover.js?v=3\"></script>");
const NEW_SCRIPT = Buffer.from("/* 다음 판 업무 공유 */");

// 이미 배포한 업무 공유 스크립트 파일 → 지문(이 파일들의 내용은 바꾸지 않는다 — 고칠 땐 새 이름, README "새 판으로 바꿀 때")
const DEPLOYED_SCRIPTS = {
  "handover.js": "a272399f5c85d442b5ba673f4a53cd0fddee5176beed3fb8747786e42bd6e560",
  "handover-5.js": "312a6e994b0c9dbd8175b126cca9e5be5fbfb6a20103f1f7e0b772c2716a38c8",
  "handover-6.js": "13ae3aef4eb80e7de63583960a128d834293f55ff1432037a7c2020141f6678d",
  "handover-7.js": "55b025469e79c9709f897149d92c84639bfcf049d9358581c9b3beaf6a684aef",
};

const keyOf = r => (typeof r === "string" ? r : r.url);
const reqHeaders = r => (typeof r === "string" ? new Headers() : new Headers(r.headers || {}));
// 브라우저처럼 Vary에 적힌 요청 머리가 저장할 때와 같아야 맞음
const varyOk = (e, r) => {
  const vary = new Headers(e.headers).get("vary");
  if (vary) for (const h of vary.split(",").map(s => s.trim()).filter(Boolean)) if (reqHeaders(r).get(h) !== new Headers(e.req).get(h)) return false;
  return true;
};
// 브라우저처럼 같은 주소에 요청 머리가 다른 여러 항목(Vary 변형)을 둔다 — m: 주소 → 항목 배열
class FakeCache {
  constructor(name, st) { this.name = name; this.st = st; this.m = new Map(); }
  async match(r) {
    if (this.st.failMatch) throw new Error("캐시 읽기 실패");
    const e = (this.m.get(keyOf(r)) || []).find(x => varyOk(x, r));
    if (!e) return undefined;
    return new Response(e.buf.slice(0), { status: e.status, headers: e.headers });
  }
  async put(r, res) {
    const k = keyOf(r);
    if (this.st.failPut && this.st.failPut(this.name, k)) throw new Error("QuotaExceededError");
    const buf = new Uint8Array(await res.arrayBuffer());
    if (this.st.onPut) await this.st.onPut(this.name, k);
    // 이 요청에 맞는 항목만 바꾸고 다른 변형은 둔다
    this.m.set(k, [...(this.m.get(k) || []).filter(x => !varyOk(x, r)), { buf, status: res.status, headers: [...res.headers], req: [...reqHeaders(r)] }]);
    this.st.log.push(["put", this.name, k]);
  }
  async delete(r) {
    const k = keyOf(r), list = this.m.get(k) || [], rest = list.filter(x => !varyOk(x, r));
    if (rest.length) this.m.set(k, rest); else this.m.delete(k);
    return rest.length < list.length;
  }
  async keys() { return [...this.m.entries()].flatMap(([k, list]) => list.map(e => new Request(k, { headers: e.req || [] }))); } // 브라우저처럼 저장한 요청 객체로
}
// 만든 순서를 지키는 가짜 CacheStorage(전역 match도 만든 순서로 — 브라우저와 같게)
class FakeStorage {
  constructor() { this.map = new Map(); this.log = []; }
  async open(n) {
    if (this.failOpen && this.failOpen(n)) throw new Error("캐시 열기 실패");
    if (!this.map.has(n)) this.map.set(n, new FakeCache(n, this));
    return this.map.get(n);
  }
  async has(n) { return this.map.has(n); }
  async keys() { if (this.failKeys) throw new Error("캐시 목록 실패"); return [...this.map.keys()]; }
  async delete(n) { this.log.push(["delete", n]); return this.map.delete(n); }
  async match(r) { for (const c of this.map.values()) { const x = await c.match(r); if (x) return x; } }
  async putRaw(name, url, body, type = "text/html") { (await this.open(name)).m.set(url, [{ buf: new Uint8Array(Buffer.from(body)), status: 200, headers: [["content-type", type]] }]); }
}

const ok = (body, type = "text/plain") => new Response(Buffer.from(body), { status: 200, headers: { "content-type": type, "content-length": "999999" } });
// 리다이렉트를 따라간 응답 — 브라우저처럼 clone()도 그 표시를 이어 간다
const redirected = res => { const c = res.clone.bind(res); Object.defineProperty(res, "redirected", { value: true }); res.clone = () => redirected(c()); return res; };

function makeEnv() {
  const caches = new FakeStorage();
  const net = { offline: false, calls: [], routes: new Map(), hook: null };
  // Pages처럼 ?v=는 무시하고 지금 파일을 준다
  const pages = url => {
    const u = new URL(url);
    if (u.origin === "https://h.test") {
      const p = u.pathname;
      if (p === "/worklog-han/" || p === "/worklog-han/index.html") return ok(SHELL, "text/html");
      const f = p.slice("/worklog-han/".length);
      if (Object.hasOwn(DEPLOYED_SCRIPTS, f)) return ok(readFileSync(new URL("../" + f, import.meta.url)), "text/javascript");
      if (p === "/worklog-han/manifest.json") return ok("{}", "application/json");
      if (p.startsWith("/worklog-han/icons/")) return ok("PNG", "image/png");
      return new Response("없음", { status: 404 });
    }
    if (u.host === "cdn.jsdelivr.net" || u.host === "cdnjs.cloudflare.com") return ok("/*lib " + u.pathname + "*/", "text/javascript");
    return ok("다른 곳");
  };
  const fetchFn = async input => {
    const url = keyOf(input);
    net.calls.push(url);
    if (net.hook) await net.hook(url, input);
    if (net.offline) throw new TypeError("Failed to fetch");
    const r = net.routes.get(url);
    const res = r ? r(url, input) : pages(url);
    if (res instanceof Error) throw res;
    return res;
  };
  const handlers = {};
  const clients = { wins: [{ id: "w1", type: "window", url: BASE }], claimed: 0, async claim() { this.claimed++; }, async matchAll() { return this.wins; } };
  const self = {
    location: new URL(BASE + "service-worker.js"), registration: { scope: BASE }, clients, skips: 0,
    addEventListener(t, h) { (handlers[t] ||= []).push(h); },
    async skipWaiting() { self.skips++; },
  };
  const ctx = vm.createContext({ self, caches, fetch: fetchFn, Request, Response, Headers, URL, crypto: globalThis.crypto, console });
  vm.runInContext(SW_SRC + "\n;globalThis.__t = { CACHE_NAME, RELEASE, LIB_CACHE, LIBS, isOwnCache, SHELL_URL, SCRIPT_URL };", ctx, { filename: "service-worker.js" });
  const fire = (type, init = {}) => {
    const waits = []; let responded;
    const ev = Object.assign({ waitUntil: p => waits.push(p), respondWith: p => { responded = p; } }, init);
    for (const h of handlers[type] || []) h(ev);
    return { responded, done: Promise.all(waits) };
  };
  const t = ctx.__t;
  return {
    caches, net, self, clients, t,
    install: () => fire("install").done,
    activate: () => fire("activate").done,
    message: (data, extra = {}) => fire("message", Object.assign({ data }, extra)).done,
    fetch: req => fire("fetch", { request: typeof req === "string" ? new Request(req) : req }).responded,
    rel: async () => caches.map.get(t.CACHE_NAME),
  };
}
const nav = url => ({ url, method: "GET", mode: "navigate", headers: new Headers() });
const bytes = async res => Buffer.from(await res.arrayBuffer());
const URL_SHELL = BASE + "index.html", URL_ROOT = BASE, URL_SCRIPT = new URL(SCRIPT_REL, BASE).href;

// ── 판 지문·배포 규칙(정적) ──

test("판 지문 — RELEASE의 화면·업무 공유 지문이 실제 파일과 같고, 캐시 이름 꼬리가 화면 지문 앞 8자(화면을 고치면 서비스 워커도 바뀜)", () => {
  const { t } = makeEnv();
  const sh = hex(SHELL), sc = hex(SCRIPT);
  assert.equal(t.RELEASE.shell[0], "./index.html");
  assert.equal(t.RELEASE.shell[1], sh, `index.html이 바뀌었습니다 — service-worker.js RELEASE.shell 지문을 '${sh}'로, CACHE_NAME 꼬리를 '${sh.slice(0, 8)}'로(번호 하나 올림)`);
  assert.equal(t.RELEASE.script[1], sc, `업무 공유 스크립트 지문이 다릅니다 — 배포한 스크립트는 내용을 바꾸지 않습니다(새 파일 이름으로, README)`);
  const m = /^pwa-worklog-han-v(\d+)-([0-9a-f]{8})$/.exec(t.CACHE_NAME);
  assert.ok(m, t.CACHE_NAME);
  assert.equal(m[2], sh.slice(0, 8), `CACHE_NAME 꼬리를 '${sh.slice(0, 8)}'로(번호 하나 올림)`);
  assert.ok(+m[1] >= 9);
});

test("배포한 업무 공유 스크립트는 내용이 그대로 — 지문 목록과 같고, 이번 판 스크립트도 목록에 있음", () => {
  const { t } = makeEnv();
  for (const [f, h] of Object.entries(DEPLOYED_SCRIPTS)) assert.equal(hex(readFileSync(new URL("../" + f, import.meta.url))), h, `${f}의 내용이 바뀌었습니다 — 새 파일 이름으로 만드세요`);
  const file = new URL(t.RELEASE.script[0], BASE).pathname.split("/").pop();
  assert.equal(DEPLOYED_SCRIPTS[file], t.RELEASE.script[1], "새 스크립트 파일이면 DEPLOYED_SCRIPTS에 더하세요");
});

// 직전 커밋(HEAD)을 고칠 수 없는 기준으로 — 커밋 전에 돌리는 시험이 옛 주소 내용 바꾸기를 잡는다
const REPO = fileURLToPath(new URL("..", import.meta.url));
const gitOut = args => { try { return execFileSync("git", args, { cwd: REPO, stdio: ["ignore", "pipe", "ignore"], windowsHide: true }); } catch { return null; } };

test("배포한 업무 공유 스크립트는 직전 커밋과 같음 — HEAD의 handover*.js와 바이트가 같고, HEAD 시험의 지문 목록 항목도 그대로(목록을 함께 고쳐 옛 주소 내용을 바꾸지 못하게)", t => {
  const names = gitOut(["ls-tree", "--name-only", "HEAD"]);
  if (!names) { t.skip("git 기록을 읽을 수 없음(git 밖에서 시험)"); return; }
  const files = names.toString().split("\n").filter(n => /^handover[^/]*\.js$/.test(n));
  assert.ok(files.length >= 1);
  for (const f of files) assert.deepEqual(readFileSync(new URL("../" + f, import.meta.url)), gitOut(["show", "HEAD:" + f]), `${f}는 배포한 파일 — 고치지 말고 새 파일 이름으로`);
  const prev = gitOut(["show", "HEAD:tests/service-worker.test.mjs"]);
  const block = prev ? /const DEPLOYED_SCRIPTS = \{([\s\S]*?)\};/.exec(prev.toString())?.[1] ?? "" : "";
  for (const m of block.matchAll(/"([^"]+)":\s*"([0-9a-f]{64})"/g)) assert.equal(DEPLOYED_SCRIPTS[m[1]], m[2], `${m[1]}의 지문 항목을 바꾸거나 지웠습니다`);
});

test("판 번호 — 화면 지문이 직전 커밋(HEAD)과 다르면 번호가 HEAD보다 큼, 같아도 줄지 않음(새 판은 번호가 낮은 판 캐시만 지우므로 꼭 올림 — 결정 8)", t => {
  const prev = gitOut(["show", "HEAD:service-worker.js"]);
  if (!prev) { t.skip("git 기록을 읽을 수 없음(git 밖에서 시험)"); return; }
  const p = /const CACHE_NAME = 'pwa-worklog-han-v(\d+)(?:-([0-9a-f]{8}))?'/.exec(prev.toString());
  assert.ok(p, "HEAD의 캐시 이름을 읽지 못함");
  const { t: sw } = makeEnv();
  const now = +/^pwa-worklog-han-v(\d+)-/.exec(sw.CACHE_NAME)[1];
  assert.ok(now >= +p[1], `판 번호가 줄었습니다(HEAD v${p[1]} → v${now})`);
  if (p[2] !== hex(SHELL).slice(0, 8)) assert.ok(now > +p[1], `화면이 바뀌었으니 판 번호를 v${+p[1] + 1}로 올리세요`);
});

// 화면의 업무 공유 <script> 요소를 브라우저처럼 읽어 문제를 돌려준다 — 주석을 빼고, 속성 이름은 소문자·같은 이름은 첫 것만, 따옴표 안의 > 도 속성으로
function scriptProblems(html, want) {
  const live = html.replace(/<!--[\s\S]*?-->/g, "");
  const out = [];
  if (/<base[\s/>]/i.test(live)) out.push("<base> 요소");
  const tags = [...live.matchAll(/<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)].map(m => {
    const a = new Map();
    for (const x of m[1].matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      const k = x[1].toLowerCase();
      if (!a.has(k)) a.set(k, x[2] ?? x[3] ?? x[4] ?? "");
    }
    return a;
  });
  const isHo = a => { try { const u = new URL(a.get("src"), BASE + "index.html"); return u.origin === "https://h.test" && /\/handover[^/]*\.js$/.test(u.pathname); } catch { return false; } };
  const ho = tags.filter(a => a.has("src") && isHo(a));
  if (ho.length !== 1) return [...out, `업무 공유 스크립트 요소 ${ho.length}개`];
  const a = ho[0], src = a.get("src");
  if (src.includes("&")) out.push("주소에 문자 참조(&) — 브라우저는 풀어서 읽어 서비스 워커 주소와 달라짐");
  if (new URL(src, BASE + "index.html").href !== want) out.push(`주소 ${src} ≠ ${want}`);
  if (a.has("nomodule")) out.push("nomodule — 모듈을 아는 브라우저는 실행하지 않음");
  const type = (a.get("type") ?? "").trim().toLowerCase();
  if (a.has("type") && !["", "text/javascript", "application/javascript"].includes(type)) out.push(`type=${type} — 보통 스크립트로 실행되지 않음`);
  return out;
}

test("화면의 업무 공유 <script> 요소 — 실제 요소가 정확히 하나·주소가 서비스 워커 필수 묶음과 같음·실행되는 보통 스크립트, <base> 없음, 필수 파일에 CR 없음", () => {
  assert.deepEqual(scriptProblems(HTML, URL_SCRIPT), []);
  assert.equal(SHELL.includes(13), false);
  assert.equal(SCRIPT.includes(13), false);
});

test("업무 공유 <script> 읽기 — 브라우저와 다르게 읽힐 모양을 잡음(data-src·nomodule·type·문자 참조·<base/·요소 둘·주석 안)", () => {
  const good = '<script src="handover.js?v=4"></script>';
  assert.deepEqual(scriptProblems(good, BASE + "handover.js?v=4"), []);
  for (const bad of [
    '<script data-src="handover.js?v=4" src="missing.js"></script>',
    '<script src="handover.js?v=4" nomodule></script>',
    '<script type="text/plain" src="handover.js?v=4"></script>',
    '<script type="module" src="handover.js?v=4"></script>',
    '<script src="handover.js?v=4&amp;source=pwa"></script>',
    '<base/href="./old/">' + good,
    good + "<script src='handover.js?v=3'></script>",
    "<!-- " + good + " -->",
  ]) assert.notDeepEqual(scriptProblems(bad, BASE + "handover.js?v=4"), [], bad);
});

test("캐시 판정 — 이 앱의 다른 판·옛 이름만 이 앱 것, 지금 판·라이브러리 캐시·다른 기숙사 앱은 아님, 모든 삭제가 판정을 거침(공통 검사기 규칙)", () => {
  const { t } = makeEnv();
  for (const k of ["pwa-worklog-han-v8", "pwa-worklog-han-v10-deadbeef", "dormitory-journal-v16"]) assert.equal(t.isOwnCache(k), true, k);
  for (const k of [t.CACHE_NAME, t.LIB_CACHE, "pwa-electronic-seo-v1", "seohyeon-v3", "pwa-worklog-han-backup"]) assert.equal(t.isOwnCache(k), false, k);
  const lines = SW_SRC.split("\n");
  const dels = lines.map((l, i) => [l, i]).filter(([l]) => l.includes("caches.delete("));
  assert.ok(dels.length >= 1);
  for (const [, i] of dels) assert.ok(lines.slice(Math.max(0, i - 4), i + 1).some(l => l.includes("isOwnCache")), `${i + 1}번 줄`);
});

// ── 설치 ──

test("설치 — 필수는 스크립트 먼저·화면 마지막, 지문 맞는 바이트, 있으면 좋은 것·라이브러리 캐시, 설치 뒤 바로 켜지 않음(skipWaiting 없음)", async () => {
  const env = makeEnv();
  await env.install();
  const puts = env.caches.log.filter(l => l[0] === "put" && l[1] === env.t.CACHE_NAME).map(l => l[2]);
  assert.deepEqual(puts.slice(0, 2), [URL_SCRIPT, URL_SHELL]);
  const rel = await env.rel();
  assert.deepEqual(await bytes(await rel.match(URL_SHELL)), SHELL);
  assert.deepEqual(await bytes(await rel.match(URL_SCRIPT)), SCRIPT);
  assert.equal((await rel.match(URL_SHELL)).headers.get("content-length"), null);
  for (const u of ["manifest.json", "icons/icons8-home2-192.png", "icons/icons8-home2-512.png"]) assert.ok(await rel.match(BASE + u), u);
  const lib = env.caches.map.get(env.t.LIB_CACHE);
  assert.deepEqual((await lib.keys()).map(r => r.url).sort(), [...env.t.LIBS].sort());
  assert.equal(env.self.skips, 0);
});

for (const [name, url, route] of [
  ["스크립트 네트워크 실패", URL_SCRIPT, () => new TypeError("Failed to fetch")],
  ["스크립트 404", URL_SCRIPT, () => new Response("", { status: 404 })],
  ["스크립트가 다음 판 내용(Pages는 ?v=를 무시)", URL_SCRIPT, () => ok(NEW_SCRIPT)],
  ["화면 네트워크 실패", URL_SHELL, () => new TypeError("Failed to fetch")],
  ["화면 404", URL_SHELL, () => new Response("", { status: 404 })],
  ["화면 리다이렉트", URL_SHELL, () => redirected(ok(SHELL, "text/html"))],
  ["화면이 배포 전환 중 옛 내용(200)", URL_SHELL, () => ok(OLD_SHELL, "text/html")],
]) {
  test(`설치 실패 — ${name}: 설치가 실패하고 판 캐시에 화면이 없음(옛 판 그대로)`, async () => {
    const env = makeEnv();
    env.net.routes.set(url, route);
    await assert.rejects(env.install());
    const rel = await env.rel();
    assert.equal(await rel.match(URL_SHELL), undefined);
    if (url === URL_SCRIPT) assert.equal(env.net.calls.includes(URL_SHELL), false, "스크립트가 안 되면 화면은 받지도 않음");
  });
}

test("설치 — 화면이 판 캐시에 들어가는 순간 스크립트는 이미 지문이 맞게 있음(옛 워커가 전역 caches.match로 들여다봐도 반쪽 묶음 없음)", async () => {
  const env = makeEnv();
  let checked = 0;
  env.caches.onPut = async (name, k) => {
    if (name !== env.t.CACHE_NAME || k !== URL_SHELL) return;
    const s = await env.caches.match(URL_SCRIPT);
    assert.ok(s);
    assert.equal(hex(await bytes(s)), env.t.RELEASE.script[1]);
    checked++;
  };
  await env.install();
  assert.equal(checked, 1);
});

test("설치 — 화면 저장이 실패(저장 공간)해도 새 캐시를 지우지 않고 실패, 다음 설치는 지문 맞는 스크립트를 다시 받지 않고 이어 함", async () => {
  const env = makeEnv();
  env.caches.failPut = (name, k) => k === URL_SHELL;
  await assert.rejects(env.install());
  assert.ok(env.caches.map.has(env.t.CACHE_NAME));
  assert.equal(env.caches.log.some(l => l[0] === "delete"), false);
  assert.ok(await (await env.rel()).match(URL_SCRIPT));
  env.caches.failPut = null;
  env.net.calls.length = 0;
  env.net.routes.set(URL_SCRIPT, () => new TypeError("Failed to fetch"));
  await env.install();
  assert.equal(env.net.calls.includes(URL_SCRIPT), false);
  assert.ok(await (await env.rel()).match(URL_SHELL));
});

test("설치 — 판 캐시에 지문이 틀린 스크립트가 미리 있으면 다시 받아 바꿈", async () => {
  const env = makeEnv();
  await env.caches.putRaw(env.t.CACHE_NAME, URL_SCRIPT, "틀린 내용", "text/javascript");
  await env.install();
  assert.deepEqual(await bytes(await (await env.rel()).match(URL_SCRIPT)), SCRIPT);
});

test("설치 — 앱 정보·아이콘·라이브러리 실패는 설치를 막지 않음, 라이브러리 캐시에 이미 있는 것은 다시 받지 않음", async () => {
  const env = makeEnv();
  env.net.routes.set(BASE + "manifest.json", () => new Response("", { status: 404 }));
  env.net.routes.set(BASE + "icons/icons8-home2-192.png", () => new TypeError("Failed to fetch"));
  env.net.routes.set(env.t.LIBS[0], () => new TypeError("Failed to fetch"));
  await env.caches.putRaw(env.t.LIB_CACHE, env.t.LIBS[1], "/*있던 pdf*/", "text/javascript");
  await env.install();
  const rel = await env.rel();
  assert.equal(await rel.match(BASE + "manifest.json"), undefined);
  assert.ok(await rel.match(URL_SHELL));
  assert.equal(env.net.calls.includes(env.t.LIBS[1]), false);
  assert.equal((await bytes(await env.caches.map.get(env.t.LIB_CACHE).match(env.t.LIBS[1]))).toString(), "/*있던 pdf*/");
});

test("설치 — 이 앱 옛 판 캐시(v8)의 CDN 응답(목록 라이브러리·글꼴)은 라이브러리 캐시로 옮김(CDN이 안 돼도 남음), 200 아님·다른 앱 캐시·이 앱 파일은 옮기지 않음", async () => {
  const env = makeEnv();
  const font = "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/woff2/Pretendard-Bold.woff2";
  await env.caches.putRaw("pwa-worklog-han-v8", env.t.LIBS[0], "/*v8의 xlsx*/", "text/javascript");
  await env.caches.putRaw("pwa-worklog-han-v8", font, "WOFF2", "font/woff2");
  await env.caches.putRaw("pwa-worklog-han-v8", URL_SCRIPT, "옛 스크립트", "text/javascript");
  (await env.caches.open("pwa-worklog-han-v8")).m.set(env.t.LIBS[1], [{ buf: new Uint8Array(Buffer.from("")), status: 404, headers: [] }]);
  await env.caches.putRaw("pwa-electronic-seo-v1", env.t.LIBS[2], "/*다른 앱의 것*/", "text/javascript");
  for (const u of env.t.LIBS) env.net.routes.set(u, () => new TypeError("Failed to fetch")); // CDN 장애
  env.net.routes.set(env.t.LIBS[2], () => ok("/*새로 받은 pdf 워커*/", "text/javascript"));
  await env.install();
  const lib = env.caches.map.get(env.t.LIB_CACHE);
  assert.equal((await bytes(await lib.match(env.t.LIBS[0]))).toString(), "/*v8의 xlsx*/");
  assert.equal((await bytes(await lib.match(font))).toString(), "WOFF2");
  assert.equal(await lib.match(env.t.LIBS[1]), undefined);
  assert.equal((await bytes(await lib.match(env.t.LIBS[2]))).toString(), "/*새로 받은 pdf 워커*/");
  assert.equal(await lib.match(URL_SCRIPT), undefined);
  assert.equal(env.net.calls.includes(env.t.LIBS[0]), false, "옮긴 것은 다시 받지 않음");
  assert.ok(await env.caches.has("pwa-worklog-han-v8"), "옛 판 캐시는 설치 때 지우지 않음");
});

test("옛 판 라이브러리 옮기기 — 원래 요청 그대로(Vary 머리가 맞아야 쓰이는 사본도 오프라인에서 맞음), 한 항목 실패는 나머지를 막지 않음, 설치 때 못 옮긴 것은 활성화가 지우기 전에 옮김", async () => {
  const env = makeEnv();
  const css = "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/extra.css";
  const font = "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/woff2/Pretendard-Light.woff2";
  const v8 = await env.caches.open("pwa-worklog-han-v8");
  await v8.put(env.t.LIBS[1], ok("/*v8 pdf*/", "text/javascript")); // 먼저 — 이것만 저장 실패
  await v8.put(new Request(css, { headers: { accept: "text/css" } }), new Response("/*css*/", { status: 200, headers: { "content-type": "text/css", vary: "Accept" } }));
  await v8.put(font, ok("WOFF2", "font/woff2"));
  for (const u of env.t.LIBS) env.net.routes.set(u, () => new TypeError("Failed to fetch"));
  env.caches.failPut = (name, k) => name === env.t.LIB_CACHE && k === env.t.LIBS[1];
  await env.install();
  const lib = env.caches.map.get(env.t.LIB_CACHE);
  assert.equal(await lib.match(env.t.LIBS[1]), undefined);
  assert.equal((await bytes(await lib.match(font))).toString(), "WOFF2", "실패한 항목 뒤의 것도 옮김");
  assert.equal((await bytes(await lib.match(new Request(css, { headers: { accept: "text/css" } })))).toString(), "/*css*/");
  env.caches.failPut = null;
  await env.activate();
  assert.equal(await env.caches.has("pwa-worklog-han-v8"), false);
  assert.equal((await bytes(await lib.match(env.t.LIBS[1]))).toString(), "/*v8 pdf*/", "활성화가 지우기 전에 옮김");
});

test("옛 판 라이브러리 옮기기 — 라이브러리 캐시에 같은 주소의 다른 변형만 있으면 옛 판의 변형도 옮김(주소만 같다고 '이미 있음'으로 보지 않음), 있던 변형은 그대로", async () => {
  const env = makeEnv();
  const css = "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/extra.css";
  const varied = body => new Response(body, { status: 200, headers: { "content-type": "text/css", vary: "Accept" } });
  await (await env.caches.open(env.t.LIB_CACHE)).put(css, varied("/*다른 변형*/"));
  await (await env.caches.open("pwa-worklog-han-v8")).put(new Request(css, { headers: { accept: "text/css" } }), varied("/*css 변형*/"));
  for (const u of env.t.LIBS) env.net.routes.set(u, () => new TypeError("Failed to fetch"));
  await env.install();
  const lib = env.caches.map.get(env.t.LIB_CACHE);
  const got = await lib.match(new Request(css, { headers: { accept: "text/css" } }));
  assert.ok(got, "옛 판의 변형을 옮김");
  assert.equal((await bytes(got)).toString(), "/*css 변형*/");
  assert.equal((await bytes(await lib.match(css))).toString(), "/*다른 변형*/", "있던 변형은 그대로");
});

test("설치 — 필수 둘을 넣은 뒤 라이브러리 캐시 열기·캐시 목록 읽기가 실패해도 설치는 성공(선택 자산 실패는 모두 격리)", async () => {
  for (const breakIt of [s => { s.failOpen = n => n === "pwa-worklog-han-lib"; }, s => { s.failKeys = true; }]) {
    const env = makeEnv();
    breakIt(env.caches);
    await env.install();
    const rel = await env.rel();
    assert.ok(await rel.match(URL_SHELL));
    assert.ok(await rel.match(URL_SCRIPT));
  }
});

test("라이브러리 캐시 — 리다이렉트·200 아닌 응답은 넣지 않음(설치·실행 중 모두, 오래 두는 캐시라)", async () => {
  const env = makeEnv();
  env.net.routes.set(env.t.LIBS[0], () => redirected(ok("/*포털 화면*/", "text/html")));
  env.net.routes.set(env.t.LIBS[1], () => new Response(null, { status: 204 }));
  await env.install();
  const lib = env.caches.map.get(env.t.LIB_CACHE);
  assert.equal(await lib.match(env.t.LIBS[0]), undefined);
  assert.equal(await lib.match(env.t.LIBS[1]), undefined);
  await env.fetch(env.t.LIBS[0]);
  await env.fetch(env.t.LIBS[1]);
  const font = "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/woff2/Pretendard-Thin.woff2";
  env.net.routes.set(font, () => redirected(ok("포털", "text/html")));
  await env.fetch(font);
  assert.equal(await lib.match(env.t.LIBS[0]), undefined);
  assert.equal(await lib.match(env.t.LIBS[1]), undefined);
  assert.equal(await lib.match(font), undefined);
});

// ── 활성화 ──

test("활성화 — 이 앱의 번호가 더 낮은 판·옛 이름 계열만 지우고 지금 판·더 높은 번호 판·라이브러리·다른 기숙사 앱 캐시는 그대로, 창을 맡음", async () => {
  const env = makeEnv();
  const no = +/^pwa-worklog-han-v(\d+)-/.exec(env.t.CACHE_NAME)[1];
  const lower = [`pwa-worklog-han-v${no - 1}`, `pwa-worklog-han-v${no - 2}-0123abcd`, "dormitory-journal-v16"];
  const higher = `pwa-worklog-han-v${no + 1}-deadbeef`;
  for (const n of [...lower, "pwa-electronic-seo-v1", "seohyeon-v3", "pwa-worklog-han-backup", env.t.LIB_CACHE]) await env.caches.open(n);
  await env.install();
  await env.caches.open(higher);
  await env.activate();
  assert.deepEqual((await env.caches.keys()).sort(), [env.t.CACHE_NAME, env.t.LIB_CACHE, higher, "pwa-electronic-seo-v1", "pwa-worklog-han-backup", "seohyeon-v3"].sort());
  assert.equal(env.clients.claimed, 1);
});

test("활성화 — 다음 판이 설치 중에 캐시를 열어 화면을 넣는 사이 이 판이 켜져도(배포 두 번이 가까울 때) 다음 판 캐시와 내용은 그대로", async () => {
  const env = makeEnv();
  await env.install();
  const no = +/^pwa-worklog-han-v(\d+)-/.exec(env.t.CACHE_NAME)[1];
  const next = `pwa-worklog-han-v${no + 1}-0f0f0f0f`;
  await env.caches.putRaw(next, URL_SCRIPT, SCRIPT, "text/javascript"); // 다음 판 설치가 스크립트까지 넣은 상태
  await env.activate();
  assert.ok(await env.caches.has(next));
  assert.ok(await env.caches.map.get(next).match(URL_SCRIPT));
});

// ── 화면에서 온 알림 ──

test("켤 때 새 판 적용 — 이 앱 창이 알려 온 그 창 하나뿐일 때만 켬(창 둘·다른 창·보낸 창 모름이면 안 켬), 같은 주소의 다른 기숙사 앱 창은 세지 않음", async () => {
  const one = makeEnv();
  await one.message({ type: "worklog-apply" }, { source: { id: "w1" } });
  assert.equal(one.self.skips, 1);
  // matchAll은 같은 주소의 다른 앱 창도 준다 — 이 앱 창이 하나면 켬
  const others = makeEnv();
  others.clients.wins = [{ id: "e1", url: "https://h.test/electronic-seo/" }, { id: "w1", url: BASE + "index.html" }, { id: "r1", url: "https://h.test/worklog-han-old/" }];
  await others.message({ type: "worklog-apply" }, { source: { id: "w1" } });
  assert.equal(others.self.skips, 1);
  const W1 = { id: "w1", url: BASE }, W2 = { id: "w2", url: BASE + "index.html" };
  for (const [wins, source] of [[[W1, W2], { id: "w1" }], [[W2], { id: "w1" }], [[W1], null], [[{ id: "w1" }], { id: "w1" }]]) {
    const env = makeEnv();
    env.clients.wins = wins;
    await env.message({ type: "worklog-apply" }, { source });
    assert.equal(env.self.skips, 0, JSON.stringify(wins));
  }
  const other = makeEnv();
  await other.message({ type: "다른 알림" }, { source: { id: "w1" } });
  assert.equal(other.self.skips, 0);
});

test("오프라인 준비 묻기 — 판 캐시에 필수 둘이 지문이 맞으면 됨(판 v9 등), 없거나 틀리면 안 됨", async () => {
  const ask = async env => { let got; await env.message({ type: "worklog-status" }, { ports: [{ postMessage: d => { got = d; } }] }); return got; };
  const env = makeEnv();
  assert.equal((await ask(env)).ready, false);
  await env.install();
  const r = await ask(env);
  assert.equal(r.ready, true);
  assert.equal(r.release, /^pwa-worklog-han-(v\d+)-/.exec(env.t.CACHE_NAME)[1]);
  await env.caches.putRaw(env.t.CACHE_NAME, URL_SHELL, OLD_SHELL);
  assert.equal((await ask(env)).ready, false);
});

// ── 요청 처리 ──

test("요청 — 화면(./·./index.html)과 업무 공유는 판 캐시에서만, 캐시에 있으면 네트워크를 부르지 않음(뒤에서 갱신 없음)", async () => {
  const env = makeEnv();
  await env.install();
  env.net.calls.length = 0;
  assert.deepEqual(await bytes(await env.fetch(nav(URL_ROOT))), SHELL);
  assert.deepEqual(await bytes(await env.fetch(nav(URL_ROOT + "?source=pwa"))), SHELL);
  assert.deepEqual(await bytes(await env.fetch(URL_SHELL)), SHELL);
  assert.deepEqual(await bytes(await env.fetch(URL_SCRIPT)), SCRIPT);
  assert.deepEqual(env.net.calls, []);
});

test("요청 — 먼저 만든 다른 판·다른 기숙사 앱 캐시에 같은 주소가 있어도 지금 판·라이브러리 캐시 것(전역 caches.match를 쓰지 않음)", async () => {
  const env = makeEnv();
  await env.caches.putRaw("pwa-worklog-han-v8", URL_SHELL, OLD_SHELL);
  await env.caches.putRaw("pwa-worklog-han-v8", URL_SCRIPT, "옛 스크립트", "text/javascript");
  await env.caches.putRaw("pwa-electronic-seo-v1", env.t.LIBS[0], "/*다른 앱의 것*/", "text/javascript");
  await env.install();
  assert.deepEqual(await bytes(await env.fetch(nav(URL_ROOT))), SHELL);
  assert.deepEqual(await bytes(await env.fetch(URL_SCRIPT)), SCRIPT);
  assert.notEqual((await bytes(await env.fetch(env.t.LIBS[0]))).toString(), "/*다른 앱의 것*/");
});

test("요청 — 판 캐시에 없을 때: 지문이 맞으면 저장·반환, 스크립트가 틀리면 오류(실행하지 않음)·저장 안 함, 화면이 틀리면 저장하지 않고 그대로 줌", async () => {
  const env = makeEnv();
  assert.deepEqual(await bytes(await env.fetch(URL_SCRIPT)), SCRIPT);
  assert.ok(await (await env.rel()).match(URL_SCRIPT));
  const bad = makeEnv();
  bad.net.routes.set(URL_SCRIPT, () => ok(NEW_SCRIPT, "text/javascript"));
  bad.net.routes.set(URL_SHELL, () => ok(OLD_SHELL, "text/html"));
  const s = await bad.fetch(URL_SCRIPT);
  assert.equal(s.status, 503);
  const h = await bad.fetch(nav(URL_ROOT));
  assert.deepEqual(await bytes(h), OLD_SHELL);
  const rel = await bad.rel();
  assert.equal(await rel.match(URL_SCRIPT), undefined);
  assert.equal(await rel.match(URL_SHELL), undefined);
  bad.caches.failMatch = true;
  bad.net.routes.delete(URL_SHELL);
  assert.deepEqual(await bytes(await bad.fetch(nav(URL_ROOT))), SHELL);
});

test("요청 — 판 캐시가 비었을 때 온라인으로 한 번 열면 같은 판 스크립트를 먼저 확보한 뒤 화면을 저장 → 바로 오프라인으로 열려도 화면·업무 공유가 뜸", async () => {
  const env = makeEnv();
  assert.deepEqual(await bytes(await env.fetch(nav(URL_ROOT))), SHELL);
  const rel = await env.rel();
  assert.deepEqual(await bytes(await rel.match(URL_SCRIPT)), SCRIPT);
  assert.deepEqual(await bytes(await rel.match(URL_SHELL)), SHELL);
  const puts = env.caches.log.filter(l => l[0] === "put" && l[1] === env.t.CACHE_NAME).map(l => l[2]);
  assert.deepEqual(puts, [URL_SCRIPT, URL_SHELL], "스크립트 먼저");
  env.net.offline = true;
  assert.deepEqual(await bytes(await env.fetch(nav(URL_ROOT))), SHELL);
  assert.deepEqual(await bytes(await env.fetch(URL_SCRIPT)), SCRIPT);
});

test("요청 — 판 캐시가 비었을 때 스크립트를 확보하지 못하면(틀린 사본은 바꿈, 받기 실패·다른 내용이면) 화면은 주되 저장하지 않음(반쪽 묶음 없음)", async () => {
  const wrong = makeEnv();
  await wrong.caches.putRaw(wrong.t.CACHE_NAME, URL_SCRIPT, "틀린 스크립트", "text/javascript");
  assert.deepEqual(await bytes(await wrong.fetch(URL_SHELL)), SHELL);
  assert.deepEqual(await bytes(await (await wrong.rel()).match(URL_SCRIPT)), SCRIPT, "틀린 사본은 받아서 바꿈");
  assert.ok(await (await wrong.rel()).match(URL_SHELL));
  for (const route of [() => new TypeError("Failed to fetch"), () => ok(NEW_SCRIPT, "text/javascript"), () => new Response("", { status: 404 })]) {
    const env = makeEnv();
    env.net.routes.set(URL_SCRIPT, route);
    assert.deepEqual(await bytes(await env.fetch(nav(URL_ROOT))), SHELL);
    assert.equal(await (await env.rel()).match(URL_SHELL), undefined);
  }
});

test("요청 — 판 캐시가 비었을 때 화면이 리다이렉트되면 따라간 응답을 주지 않고 원래 요청을 그대로 보냄(브라우저가 따라감), 저장하지 않음", async () => {
  const env = makeEnv();
  env.net.routes.set(URL_SHELL, () => redirected(ok(SHELL, "text/html")));
  const req = nav(URL_ROOT + "?source=pwa");
  const res = await env.fetch(req);
  assert.equal(res.redirected, false);
  assert.equal(env.net.calls.at(-1), req.url, "원래 요청으로");
  assert.equal(await (await env.rel()).match(URL_SHELL), undefined);
});

test("요청 — 오프라인: 두 화면 주소와 업무 공유는 판 캐시에서, 앱 범위의 다른 탐색 주소는 화면 대체 없이 그대로(서비스 워커가 손대지 않음)", async () => {
  const env = makeEnv();
  await env.install();
  env.net.offline = true;
  assert.deepEqual(await bytes(await env.fetch(nav(URL_ROOT))), SHELL);
  assert.deepEqual(await bytes(await env.fetch(nav(URL_SHELL))), SHELL);
  assert.deepEqual(await bytes(await env.fetch(URL_SCRIPT)), SCRIPT);
  assert.equal(env.fetch(nav(BASE + "reports/2026/")), undefined);
  await assert.rejects(env.fetch(BASE + "없는파일.json"));
});

test("요청 — 손대지 않는 것: GET 아님·구글 인증·드라이브·Apps Script·목록 밖 다른 출처·다른 기숙사 앱 경로", async () => {
  const env = makeEnv();
  await env.install();
  for (const r of [
    new Request(BASE + "index.html", { method: "POST", body: "x" }),
    "https://accounts.google.com/gsi/client",
    "https://www.googleapis.com/drive/v3/files",
    "https://script.google.com/macros/s/AKfycbTEST1234567890/exec",
    "https://example.org/a.js",
    "https://h.test/electronic-seo/index.html",
  ]) assert.equal(env.fetch(r), undefined, keyOf(r));
});

test("요청 — 이 앱의 그 밖 파일은 판 캐시 → 네트워크(받으면 저장), CDN 글꼴 등은 라이브러리 캐시에 원래 요청 그대로 저장하고 다음엔 네트워크 없이", async () => {
  const env = makeEnv();
  await env.install();
  env.net.routes.set(BASE + "extra.json", () => ok("{\"a\":1}", "application/json"));
  assert.equal((await bytes(await env.fetch(BASE + "extra.json"))).toString(), "{\"a\":1}");
  assert.ok(await (await env.rel()).match(BASE + "extra.json"));
  const font = "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/woff2/Pretendard-Regular.woff2";
  await env.fetch(font);
  env.net.calls.length = 0;
  env.net.offline = true;
  assert.ok(await env.fetch(font));
  assert.deepEqual(env.net.calls, []);
  // 목록의 라이브러리를 실행 중 받을 땐 CORS로
  const fresh = makeEnv();
  let mode;
  fresh.net.hook = (url, input) => { if (url === fresh.t.LIBS[3]) mode = input.mode; };
  await fresh.fetch(new Request(fresh.t.LIBS[3], { mode: "no-cors" }));
  assert.equal(mode, "cors");
});

// ── 화면(index.html) 등록 코드·오프라인 준비 표시 ──

// window를 주지 않는다 — 등록 코드가 load(늦게 오는 구글 로그인 스크립트까지 기다림)를 쓰면 시험이 깨진다
const REG_CODE = (() => { const i = HTML.indexOf("if ('serviceWorker' in navigator)"); return HTML.slice(i, HTML.indexOf("</script>", i)); })();
function runRegister({ controller = true, waiting = true } = {}) {
  const doc = { l: {}, addEventListener(t, h) { this.l[t] = h; } };
  const reg = { waiting: waiting ? { msgs: [], postMessage(m) { this.msgs.push(JSON.parse(JSON.stringify(m))); } } : null }; // vm 안 객체라 JSON으로 옮김
  const sw = { controller: controller ? {} : null, l: {}, addEventListener(t, h) { this.l[t] = h; }, register: async () => reg };
  const location = { reloads: 0, reload() { this.reloads++; } };
  vm.runInContext(REG_CODE, vm.createContext({ document: doc, navigator: { serviceWorker: sw }, location, console }));
  const start = async () => { doc.l.DOMContentLoaded(); await new Promise(r => setImmediate(r)); };
  return { doc, reg, sw, location, start };
}

test("등록 코드 — 화면을 읽자마자(DOMContentLoaded, load 아님) 새 판이 준비돼 있고 이 창에 워커가 있으면 새 워커에 알림, 워커 없는 창(첫 설치)·새 판 없음은 알리지 않음", async () => {
  const a = runRegister();
  assert.deepEqual(Object.keys(a.doc.l), ["DOMContentLoaded"]);
  await a.start();
  assert.deepEqual(a.reg.waiting.msgs, [{ type: "worklog-apply" }]);
  const b = runRegister({ controller: false });
  await b.start();
  assert.deepEqual(b.reg.waiting.msgs, []);
  const c = runRegister({ waiting: false });
  await c.start();
  assert.equal(c.reg.waiting, null);
});

test("등록 코드 — 새 판이 켜져도 지금 화면을 다시 열지 않음(결정 7 — 입력 중 다시 열기·할 일 알림·자동 백업 두 번 없음, 새 화면은 다음 실행부터)", async () => {
  const a = runRegister();
  await a.start();
  assert.equal(a.sw.l.controllerchange, undefined, "판이 바뀌는 순간을 듣지 않음");
  assert.equal(a.location.reloads, 0);
  assert.equal(/\breload\s*\(|location\s*\.\s*(href|replace|assign)\b|\bhistory\s*\.\s*go\b/.test(REG_CODE), false, "다시 여는 길이 없음");
});

function runStatus({ controller = true, reply, noChannel = false } = {}) {
  const fn = src => { const f = HTML.indexOf(src); return HTML.slice(f, HTML.indexOf("\n}\n", f) + 2); };
  const escLine = HTML.slice(HTML.indexOf("function esc(s){"), HTML.indexOf("\n", HTML.indexOf("function esc(s){")));
  const el = { innerHTML: "", set textContent(v) { this.innerHTML = String(v); } };
  const timers = [];
  class Channel { constructor() { this.port1 = { onmessage: null }; const p1 = this.port1; this.port2 = { send: d => p1.onmessage && p1.onmessage({ data: d }) }; } }
  const ctl = controller ? { posts: [], postMessage(m, ports) { this.posts.push(m); if (reply !== undefined) ports[0].send(reply); } } : null;
  const ctx = vm.createContext({
    document: { getElementById: id => (id === "offline-status" ? el : null) },
    navigator: { serviceWorker: { controller: ctl } },
    MessageChannel: noChannel ? undefined : Channel,
    setTimeout: f => timers.push(f), clearTimeout: () => {},
  });
  vm.runInContext(escLine + "\n" + fn("function renderOfflineStatus(){") + "\nrenderOfflineStatus();", ctx);
  return { el, ctl, fireTimers: () => timers.forEach(f => f()) };
}

test("설정의 오프라인 준비 — 워커가 됨이라고 하면 '됨 · 판 v9'(판 글자는 이스케이프), 안 됨·대답 없음·워커 없음은 '안 됨'과 다시 열기 안내", () => {
  const yes = runStatus({ reply: { ready: true, release: "v9" } });
  assert.equal(yes.ctl.posts[0].type, "worklog-status");
  assert.match(yes.el.innerHTML, /오프라인 준비: <b>됨<\/b> · 판 v9/);
  yes.fireTimers();
  assert.match(yes.el.innerHTML, /<b>됨<\/b>/);
  assert.match(runStatus({ reply: { ready: true, release: "<i>x" } }).el.innerHTML, /판 &lt;i&gt;x/);
  for (const r of [runStatus({ reply: { ready: false } }), runStatus({ controller: false }), runStatus({ noChannel: true })]) assert.match(r.el.innerHTML, /<b>안 됨<\/b> — 인터넷이 되는 곳에서/);
  const silent = runStatus({});
  assert.match(silent.el.innerHTML, /확인 중/);
  silent.fireTimers();
  assert.match(silent.el.innerHTML, /<b>안 됨<\/b>/);
  assert.ok(/renderSaveStatus\(\);renderOfflineStatus\(\);/.test(HTML), "설정을 열 때 부름");
  assert.ok(HTML.includes('<div class="hint" id="offline-status"></div>'));
});
