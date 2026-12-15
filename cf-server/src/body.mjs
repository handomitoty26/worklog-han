// 요청 본문 읽기 — 인증 전에는 첫 줄(머리)만 최대 바이트까지, 줄바꿈 뒤(사진·파일 바이트)는 인증 뒤에 정확한 길이로만 꺼냄

const EMPTY = new Uint8Array(0);

function concat(parts, n) {
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const u8 = v => (v instanceof Uint8Array ? v : new Uint8Array(v));

// 머리 읽기 — 줄바꿈이 max바이트 안에 없으면 null(본문은 더 읽지 않고 닫음). 줄바꿈이 없이 끝나면 본문 전체가 머리.
// 조각마다 남은 머리 한도 안에서만 줄바꿈을 찾고 머리 부분만 복사함 — 줄바꿈 뒤는 받은 조각의 보기(view)로 둠(감사 지적).
// 읽기가 실패하면(연결 끊김·길이 어긋남) null
export async function readHead(stream, max) {
  if (!stream) return new Rest(EMPTY, false, EMPTY, null);
  const reader = stream.getReader();
  const parts = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new Rest(concat(parts, total), false, EMPTY, null);
      const v = u8(value), room = max - total;
      const i = v.subarray(0, Math.min(v.length, room + 1)).indexOf(10);
      if (i >= 0) {
        parts.push(v.subarray(0, i));
        return new Rest(concat(parts, total + i), true, v.subarray(i + 1), reader);
      }
      if (v.length > room) { reader.cancel().catch(() => {}); return null; }
      parts.push(v);
      total += v.length;
    }
  } catch {
    reader.cancel().catch(() => {});
    return null;
  }
}

// 머리 뒤 — 이미 읽은 부분(left)을 잃지 않고 이어서 꺼냄. 읽기 실패는 본문이 끝난 것으로(앞문 길이 확인이 끊김을 오류로 냄)
export class Rest {
  constructor(head, nl, left, reader) {
    this.head = head;
    this.nl = nl;
    this.headLen = head.length;
    this.left = left;
    this.reader = reader;
  }

  // 다음 조각을 left에 — 끝났거나 읽기가 실패하면 false
  async fill() {
    if (!this.reader) return false;
    let r;
    try { r = await this.reader.read(); } catch { this.reader = null; return false; }
    if (r.done) { this.reader = null; return false; }
    this.left = u8(r.value);
    return true;
  }

  // 정확히 n바이트를 조각마다 fn에 넘김(조각 끝까지 쓰면 보기 그대로, 조각 일부면 그 부분만 복사 — 넘긴 바이트를 쓰는 쪽이 버퍼를 가져가도
  // 남은 부분이 상하지 않게). 넘긴 바이트 수를 돌려줌(본문이 먼저 끝나면 n보다 작음). fn이 던지면 그대로 던짐
  async pump(n, fn) {
    let got = 0;
    while (got < n) {
      if (!this.left.length) { if (!(await this.fill())) return got; continue; }
      const k = Math.min(n - got, this.left.length);
      const part = k === this.left.length ? this.left : this.left.slice(0, k);
      this.left = k === this.left.length ? EMPTY : this.left.subarray(k);
      got += k;
      await fn(part);
    }
    return got;
  }

  // 남은 바이트가 없는지(정확한 길이 확인) — 읽기 실패는 깨끗이 끝나지 않은 것(false)
  async end() {
    while (!this.left.length) {
      if (!this.reader) return true;
      let r;
      try { r = await this.reader.read(); } catch { this.reader = null; return false; }
      if (r.done) { this.reader = null; return true; }
      this.left = u8(r.value);
    }
    return false;
  }

  // 남은 바이트를 끝까지 읽어 버림(인증된 요청이 일찍 답할 때 — 업로드 도중 응답은 연결 방식에 따라 끊김으로 보일 수 있음).
  // max바이트를 넘거나 읽기가 실패하면 닫음(던지지 않음)
  async drain(max) {
    let n = this.left.length;
    this.left = EMPTY;
    try {
      while (this.reader) {
        if (n > max) { this.close(); return; }
        const { done, value } = await this.reader.read();
        if (done) { this.reader = null; return; }
        n += value.byteLength;
      }
    } catch {
      this.close();
    }
  }

  close() {
    if (this.reader) { this.reader.cancel().catch(() => {}); this.reader = null; }
    this.left = EMPTY;
  }
}
