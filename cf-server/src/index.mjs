// 업무 공유 서버 Worker 입구 — 앞문(front.mjs)과 Durable Object Board(board.mjs)를 묶고 새벽 3시 정리·지우기 재시도 알람을 맞춤
import { DurableObject } from "cloudflare:workers";
import { BoardCore } from "./board.mjs";
import { front } from "./front.mjs";
import { next3am } from "./rules.mjs";

export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = new BoardCore({
      storage: { sql: ctx.storage.sql, transactionSync: fn => ctx.storage.transactionSync(fn) },
      bucket: env.FILES,
      codeSecret: env.CODE_SECRET,
      adminKey: env.ADMIN_KEY,
      // 받기 스트림이 끝난 뒤 자리 풀기를 객체 생명주기에 묶음(감사 지적 — 호환 플래그 durable_object_io_tasks_prevent_eviction과 함께)
      waitUntil: p => ctx.waitUntil(p),
      fixed: n => new FixedLengthStream(n),
      digest: () => new crypto.DigestStream("SHA-256")
    });
    ctx.blockConcurrencyWhile(async () => {
      if ((await ctx.storage.getAlarm()) == null) await ctx.storage.setAlarm(next3am(Date.now()));
    });
  }

  async fetch(request) {
    return new URL(request.url).pathname === "/admin" ? this.core.admin(request) : this.core.handle(request);
  }

  // 새벽 3시 정리(그날 처음이면) 또는 지우기 대기열 재시도 — 대기열이 남았거나 실패하면 1시간 뒤 다시(감사 지적)
  async alarm() {
    let retry = true;
    try {
      retry = (await this.core.alarm()).retry;
    } finally {
      const now = Date.now();
      await this.ctx.storage.setAlarm(retry ? Math.min(next3am(now), now + 3600000) : next3am(now));
    }
  }
}

export default {
  fetch: (request, env) => front(request, env)
};
