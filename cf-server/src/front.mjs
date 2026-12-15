// 업무 공유 서버 앞문(Worker) — 운영 출처 CORS·본문 길이·접속 주소만 다루고, 머리 읽기부터의 일은 Board(Durable Object)로 넘김
import { HO } from "./rules.mjs";

export const BOARD_NAME = "board";

export function boardStub(env) {
  return env.BOARD.get(env.BOARD.idFromName(BOARD_NAME), { locationHint: "apac" });
}

// 본문을 Board로 이어 넘김 — 길이 머리글이 있으면 그 길이로 고정(운영은 JS를 거치지 않는 내장 통로, Node 시험은 표준 통로), 없으면 그대로
// (일반 JSON 요청 — Board가 머리 한도까지만 읽음, 바이트 요청은 Board가 길이 없음을 거절). Board가 다 읽기 전에 답하면 남은 넘기기가
// 응답 뒤에 실패하는데, 그 실패를 여기서 받음(받지 않으면 응답 뒤 '처리되지 않은 오류'가 되고 wrangler dev는 멈춤)
function pass(body, len) {
  if (len === null) return body;
  const t = typeof FixedLengthStream === "function" ? new FixedLengthStream(len) : new TransformStream();
  body.pipeTo(t.writable).catch(() => {});
  return t.readable;
}

export async function front(request, env, stub = boardStub) {
  const url = new URL(request.url), origin = request.headers.get("origin"), allow = env.ALLOWED_ORIGIN;
  const cors = origin && allow && origin === allow
    ? { "access-control-allow-origin": allow, "access-control-expose-headers": "X-Share-Meta", vary: "Origin" }
    : { vary: "Origin" };
  const text = (s, status) => new Response(s, { status, headers: { "content-type": "text/plain; charset=utf-8", ...cors } });
  const json = o => new Response(JSON.stringify({ ...o, proto: HO.PROTO }), { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...cors } });
  const raw = request.headers.get("content-length"), n = raw === null ? null : Number(raw);
  const len = n === null ? null : Number.isInteger(n) && n >= 0 ? n : NaN;
  const ip = request.headers.get("cf-connecting-ip") || "";

  // 관리 입구 — 브라우저용이 아님(CORS 없음), 열쇠 확인과 실패 제한(접속 주소마다)은 Board가
  if (url.pathname === "/admin") {
    if (request.method !== "POST") return text("", 405);
    if (!(len >= 1 && len <= 2000000) || !request.body) return text("", 413);
    try {
      return await stub(env).fetch("https://board/admin", { method: "POST", headers: { authorization: request.headers.get("authorization") || "", "x-share-ip": ip }, body: pass(request.body, len) });
    } catch {
      return json({ ok: false, error: "server" });
    }
  }
  if (url.pathname !== "/") return text("", 404);
  // 다른 출처의 브라우저 요청은 받지 않음(출처 머리글이 없는 요청은 브라우저 밖 — 코드로 막음)
  if (origin && origin !== allow) return text("", 403);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" } });
  }
  if (request.method === "GET") return text("관리일지 업무 공유 서버입니다. 관리일지 앱에서만 씁니다.", 200);
  if (request.method !== "POST") return text("", 405);
  // 길이 머리글은 있으면 1 ~ 한도, 없으면 일반 JSON으로(바이트 요청은 Board가 길이 없음을 거절 — 감사 지적). 본문이 없는 요청도 같은 bad
  if (Number.isNaN(len) || len === 0 || (len !== null && len > HO.PUT_MAX) || !request.body) return json({ ok: false, error: "bad", message: "요청 형식이 맞지 않습니다" });
  let res;
  try {
    res = await stub(env).fetch("https://board/", {
      method: "POST",
      headers: { "x-share-ip": ip, "x-share-len": len === null ? "" : String(len) },
      body: pass(request.body, len)
    });
  } catch {
    // Board가 다시 뜨는 중이거나 연결이 끊긴 경우 — 계약대로 HTTP 200 JSON에 CORS(감사 지적)
    return json({ ok: false, error: "server" });
  }
  const h = new Headers(res.headers);
  for (const [k, v] of Object.entries(cors)) h.set(k, v);
  return new Response(res.body, { status: res.status, headers: h });
}
