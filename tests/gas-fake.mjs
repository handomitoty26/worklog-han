// Apps Script 서버 시험용 가짜 시트·서비스(구글 없이 node에서 handover-server.gs를 돌림)
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";

export const NOW = Date.parse("2026-11-25T12:00:00+09:00");
export const DAY = 864e5;
const SRC = readFileSync(new URL("../apps-script/handover-server.gs", import.meta.url), "utf8");
const GUARD_RE = /^[=+\-@\t\r]/;

// 한국 시각 도장(서버 stamp_와 같은 모양)
export function stamp(ms) {
  return new Date(ms + 9 * 3600e3).toISOString().slice(0, 19) + "+09:00";
}

export class FakeSheet {
  constructor(name, opt = {}) {
    this.name = name;
    this.maxCols = opt.maxCols ?? 26;
    const rows = opt.maxRows ?? 1000;
    this.cells = Array.from({ length: rows }, () => []);
    this.fmt = Array.from({ length: rows }, () => []);
    this.frozen = 0;
    this.validations = [];
    this.quotePrefix = !!opt.quotePrefix;
    this.writes = 0;
    // 시험용 — 수식 칸("행,열" → 수식 글자), 다음 쓰기 실패(숫자만큼 setValues가 오류)
    this.formulas = new Map();
    this.failWrites = 0;
  }
  getMaxColumns() { return this.maxCols; }
  insertColumnsAfter(after, n) {
    if (after !== this.maxCols || !Number.isInteger(n) || n < 1) throw new Error("insertColumnsAfter는 끝에 붙이기만(가짜)");
    this.maxCols += n;
    return this;
  }
  // 시험용 — 운영자가 수식을 넣은 것처럼(보이는 값은 계산 결과)
  putFormula(row, col, formula, shown) {
    this.formulas.set(row + "," + col, formula);
    this.cells[row - 1][col - 1] = shown;
  }
  get maxRows() { return this.cells.length; }
  getName() { return this.name; }
  getMaxRows() { return this.maxRows; }
  getLastRow() {
    for (let r = this.maxRows; r >= 1; r--) {
      if (this.cells[r - 1].some(v => v !== undefined && v !== "")) return r;
    }
    return 0;
  }
  getRange(row, col, nr = 1, nc = 1) {
    const ok = [row, col, nr, nc].every(Number.isInteger) && row >= 1 && col >= 1 && nr >= 1 && nc >= 1
      && row + nr - 1 <= this.maxRows && col + nc - 1 <= this.maxCols;
    if (!ok) throw new Error(`범위 밖: ${this.name} ${row},${col},${nr},${nc} (줄 ${this.maxRows})`);
    return new FakeRange(this, row, col, nr, nc);
  }
  insertRowsAfter(after, n) {
    if (!Number.isInteger(after) || after < 1 || after > this.maxRows || !Number.isInteger(n) || n < 1) throw new Error("insertRowsAfter 인자");
    this.cells.splice(after, 0, ...Array.from({ length: n }, () => []));
    this.fmt.splice(after, 0, ...Array.from({ length: n }, () => []));
    return this;
  }
  deleteRows(start, n) {
    if (!Number.isInteger(start) || start < 1 || !Number.isInteger(n) || n < 1 || start + n - 1 > this.maxRows) throw new Error("deleteRows 범위 밖");
    if (this.maxRows - n <= this.frozen) throw new Error("고정되지 않은 줄을 모두 지울 수는 없습니다");
    this.cells.splice(start - 1, n);
    this.fmt.splice(start - 1, n);
    return this;
  }
  setFrozenRows(n) { this.frozen = n; return this; }
  getFrozenRows() { return this.frozen; }
  // 시험용 — 운영자가 손으로 적은 것처럼 검사 없이 넣기
  put(row, values) {
    if (row < 1 || row > this.maxRows) throw new Error("put 범위 밖");
    values.forEach((v, i) => { this.cells[row - 1][i] = v == null ? "" : String(v); });
  }
  // 시험용 — 머리줄 아래 자료 줄을 ncol칸 문자열로
  rowsOf(ncol) {
    const out = [];
    for (let r = 2; r <= this.getLastRow(); r++) out.push(Array.from({ length: ncol }, (_, c) => this.cells[r - 1][c] ?? ""));
    return out;
  }
}

class FakeRange {
  constructor(sh, row, col, nr, nc) { Object.assign(this, { sh, row, col, nr, nc }); }
  each(fn) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) fn(this.row + i - 1, this.col + j - 1, i, j); }
  setNumberFormat(f) { this.each((r, c) => { this.sh.fmt[r][c] = f; }); return this; }
  getDisplayValues() {
    const out = Array.from({ length: this.nr }, () => new Array(this.nc).fill(""));
    this.each((r, c, i, j) => { out[i][j] = this.sh.cells[r][c] ?? ""; });
    // 시험용 — 읽은 직후 불림(그 사이 다른 실행이 끼어드는 것을 흉내, 감사 지적 #34)
    if (this.sh.afterRead) this.sh.afterRead(this);
    return out;
  }
  getFormulas() {
    const out = Array.from({ length: this.nr }, () => new Array(this.nc).fill(""));
    this.each((r, c, i, j) => { out[i][j] = this.sh.formulas.get((r + 1) + "," + (c + 1)) ?? ""; });
    return out;
  }
  setValues(vals) {
    if (!Array.isArray(vals) || vals.length !== this.nr || vals.some(x => !Array.isArray(x) || x.length !== this.nc)) throw new Error("setValues 크기가 맞지 않습니다");
    if (this.sh.failWrites > 0) { this.sh.failWrites--; throw new Error("쓰기 실패(가짜): " + this.sh.name); }
    this.each((r, c, i, j) => {
      const v = vals[i][j];
      if (typeof v !== "string") throw new Error("문자열만 씁니다: " + typeof v);
      if (this.sh.fmt[r][c] !== "@") throw new Error(`텍스트 서식이 아닌 칸에 씀: ${this.sh.name} ${r + 1},${c + 1}`);
      if (GUARD_RE.test(v)) throw new Error("막지 않은 값: " + JSON.stringify(v));
    });
    this.each((r, c, i, j) => {
      const v = vals[i][j];
      this.sh.cells[r][c] = this.sh.quotePrefix && v.startsWith("'") ? v.slice(1) : v;
    });
    this.sh.writes++;
    return this;
  }
  setDataValidation(rule) { this.sh.validations.push({ row: this.row, col: this.col, nr: this.nr, nc: this.nc, rule }); return this; }
}

class FakeSpreadsheet {
  constructor(opt) { this.sheets = new Map(); this.tz = null; this.opt = opt; this.id = "test-sheet-id-not-real"; this.onGet = null; }
  getId() { return this.id; }
  // onGet(이름) — 시험용 끼어들기(요청 도중 운영자가 시트를 바꾼 것처럼)
  getSheetByName(n) { if (this.onGet) this.onGet(n); return this.sheets.get(n) ?? null; }
  insertSheet(n) {
    if (this.sheets.has(n)) throw new Error("이미 있는 시트");
    const sh = new FakeSheet(n, this.opt);
    this.sheets.set(n, sh);
    return sh;
  }
  setSpreadsheetTimeZone(tz) { this.tz = tz; }
}

// 가짜 드라이브 — drive.file처럼 이 앱이 만든 파일만 보임. 서버가 쓰는 질의 모양만 알아듣고, 모르는 모양은 오류로(서버 질의가 바뀌면 시험이 알려 줌)
const FOLDER_MIME = "application/vnd.google-apps.folder";
function makeDrive(clock) {
  const d = { files: new Map(), seq: 0, calls: [], quota: { limit: String(15 * 2 ** 30), usage: String(2 ** 30), usageInDrive: "0", usageInDriveTrash: "0" },
    failNext: {}, afterCreate: null };
  // 진짜 드라이브 v3처럼 — fields를 안 주면 kind·id·name·mimeType만(크기·만든 시각·appProperties는 빠짐)
  const pick = (o, fields) => {
    if (!fields) return { kind: "drive#file", id: o.id, name: o.name, mimeType: o.mimeType };
    const out = {};
    for (const k of fields.split(",").map(x => x.trim()).filter(Boolean)) if (o[k] !== undefined) out[k] = o[k];
    return out;
  };
  const trashedOf = f => f.trashed || (f.parents || []).some(p => d.files.get(p)?.trashed);
  const view = f => {
    const o = { id: f.id, name: f.name, mimeType: f.mimeType, parents: [...f.parents], trashed: trashedOf(f), createdTime: f.createdTime, description: f.description };
    if (f.bytes) o.size = String(f.bytes.length);
    else if (f.fakeSize) o.size = String(f.fakeSize);
    if (f.appProperties) o.appProperties = { ...f.appProperties };
    return o;
  };
  const failIf = k => { if (d.failNext[k]) { const e = d.failNext[k]; delete d.failNext[k]; throw new Error(e); } };
  const unq = s => s.replace(/\\(.)/g, "$1");
  const parseQ = q => {
    const conds = [];
    let rest = q.replace(/ and appProperties has \{ key='([A-Za-z]+)' and value='((?:[^'\\]|\\.)*)' \}/g, (_, k, v) => { conds.push(f => f.appProperties?.[k] === unq(v)); return ""; });
    for (const part of rest.split(" and ")) {
      let m;
      if ((m = /^'((?:[^'\\]|\\.)*)' in parents$/.exec(part))) { const p = unq(m[1]); conds.push(f => f.parents.includes(p)); }
      else if (part === "trashed = false") conds.push(f => !trashedOf(f));
      else if (part === `mimeType != '${FOLDER_MIME}'`) conds.push(f => f.mimeType !== FOLDER_MIME);
      else throw new Error("가짜 드라이브가 모르는 질의: " + part);
    }
    return f => conds.every(c => c(f));
  };
  const Drive = {
    Files: {
      // 미리 받는 파일 번호 — 진짜처럼 만들기에 id로 넘길 수 있고, 이미 있는 번호로 만들면 거절(409)
      generateIds(o = {}) {
        d.calls.push(["generateIds", o.count]);
        failIf("generateIds");
        d.gen = d.gen || new Set();
        const ids = Array.from({ length: o.count || 10 }, () => { const id = "gen" + String(++d.seq).padStart(8, "0") + "XyZ"; d.gen.add(id); return id; });
        return { kind: "drive#generatedIds", space: o.space, ids };
      },
      create(res, blob, opt = {}) {
        d.calls.push(["create", res.name]);
        if (res.id !== undefined && !(d.gen && d.gen.has(res.id))) throw new Error("가짜: 미리 받지 않은 파일 번호입니다");
        if (res.id !== undefined && d.files.has(res.id)) throw new Error("API call to drive.files.create failed with error: A file already exists with the provided ID.");
        failIf("create");
        const id = res.id !== undefined ? res.id : "drv" + String(++d.seq).padStart(8, "0") + "XyZ";
        const bytes = blob ? Uint8Array.from(blob.bytes.map(b => (b + 256) % 256)) : null;
        const f = { id, name: String(res.name), mimeType: res.mimeType || (blob ? blob.type : "application/octet-stream"), parents: [...(res.parents || [])],
          trashed: false, createdTime: new Date(clock.now + d.seq).toISOString(), description: res.description, appProperties: res.appProperties ? { ...res.appProperties } : undefined, bytes };
        for (const [k, v] of Object.entries(f.appProperties || {})) if (Buffer.byteLength(k + v, "utf8") > 124) throw new Error("appProperties가 너무 깁니다: " + k);
        d.files.set(id, f);
        if (d.afterCreate) { const fn = d.afterCreate; d.afterCreate = null; fn(f); }
        return pick(view(f), opt.fields);
      },
      get(id, o = {}) {
        d.calls.push(["get", id]);
        failIf("get");
        if (d.onGet) { const fn = d.onGet; d.onGet = null; fn(id); }
        if (o.alt) throw new Error("가짜: alt=media는 쓰지 않습니다");
        const f = d.files.get(id);
        if (!f) throw new Error("API call to drive.files.get failed with error: File not found: " + id);
        return pick(view(f), o.fields);
      },
      list(o = {}) {
        d.calls.push(["list", o.q]);
        failIf("list");
        if (d.onList) { const fn = d.onList; d.onList = null; fn(o); }
        const inner = /files\(([^)]*)\)/.exec(o.fields || "")?.[1];
        let all = [...d.files.values()].filter(parseQ(o.q || ""));
        if (o.orderBy === "createdTime desc") all.sort((a, b) => (a.createdTime < b.createdTime ? 1 : a.createdTime > b.createdTime ? -1 : 0));
        // 다음 쪽 표시는 진짜처럼 ~!!~·+·/·= 글자를 섞음, 모르는 표시는 드라이브처럼 오류
        let from = 0;
        if (o.pageToken !== undefined) {
          const m = /^~!!~AI9\+\/p(\d+)==$/.exec(o.pageToken);
          if (!m) throw new Error("API call to drive.files.list failed with error: Invalid Value");
          from = Number(m[1]);
        }
        const size = o.pageSize || 100;
        const page = all.slice(from, from + size).map(f => pick(view(f), inner));
        const out = { files: page };
        const wantNext = !o.fields || o.fields.split(",").map(x => x.trim()).includes("nextPageToken");
        if (from + size < all.length && wantNext) out.nextPageToken = "~!!~AI9+/p" + (from + size) + "==";
        return out;
      },
      update(res, id) {
        d.calls.push(["update", id]);
        failIf("update");
        const f = d.files.get(id);
        if (!f) throw new Error("File not found: " + id);
        if (res.trashed !== undefined) f.trashed = !!res.trashed;
        if (res.appProperties) {
          const ap = { ...(f.appProperties || {}) };
          for (const [k, v] of Object.entries(res.appProperties)) { if (v === null) delete ap[k]; else ap[k] = String(v); }
          f.appProperties = ap;
        }
        return pick(view(f));
      }
    },
    About: { get(o) { d.calls.push(["about", o?.fields]); return { storageQuota: { ...d.quota } }; } }
  };
  // 시험용 — 운영자가 드라이브에서 한 것처럼
  d.trash = (id, v = true) => { d.files.get(id).trashed = v; };
  // 시험용 — 이 앱이 만든 파일을 바로 넣기(내용 없이 크기만 흉내 낼 수 있음)
  d.addFile = o => {
    const id = "drv" + String(++d.seq).padStart(8, "0") + "XyZ";
    d.files.set(id, { id, name: o.name ?? "넣은 파일.pdf", mimeType: o.mimeType ?? "application/octet-stream", parents: [...(o.parents ?? [])], trashed: !!o.trashed,
      createdTime: new Date(clock.now + d.seq).toISOString(), appProperties: o.appProperties && o.appProperties.hoId && !o.unpublished && !("pub" in o.appProperties) ? { ...o.appProperties, pub: "1" } : o.appProperties, bytes: o.bytes ? Uint8Array.from(o.bytes) : null, fakeSize: o.size });
    return id;
  };
  d.rename = (id, name) => { d.files.get(id).name = name; };
  d.Drive = Drive;
  d.view = view;
  return d;
}

// 가짜 스크립트 캐시 — 시계 기준 만료
function makeCache(clock) {
  const m = new Map();
  return {
    m,
    api: {
      get: k => { const x = m.get(k); if (!x || x.until <= clock.now) { m.delete(k); return null; } return x.v; },
      put: (k, v, ttl) => { if (typeof v !== "string") throw new Error("캐시는 문자열만"); m.set(k, { v, until: clock.now + (ttl ?? 600) * 1000 }); },
      remove: k => { m.delete(k); }
    }
  };
}

export function makeServer(opt = {}) {
  const clock = { now: opt.now ?? NOW };
  const drive = makeDrive(clock);
  const cache = makeCache(clock);
  const fetches = [];
  const ss = new FakeSpreadsheet({ quotePrefix: opt.quotePrefix, maxRows: opt.maxRows, maxCols: opt.maxCols });
  // hook(n) — n번째 잠금 시도 때 불림(false를 돌려주면 그 시도만 실패, 시도 사이에 일어난 일을 흉내 낼 때)
  // cur — 지금 잠금을 잡은 실행. 잡혀 있는 동안 다른 실행(시험이 안에서 부른 요청)의 시도는 기다리다 실패(blocked — 실제 잠금처럼, 감사 지적 #34)
  const lock = { ok: true, held: 0, released: 0, waits: [], tries: 0, hook: null, cur: null, blocked: 0 };
  const props = new Map();
  const triggers = [];
  const logs = [], errors = [];
  let flushes = 0;
  // failFlush — 남은 수만큼 SpreadsheetApp.flush가 오류(쓰기는 이미 시트에 들어간 뒤 — 저장 성공 뒤 응답 전에 실패하는 것을 흉내)
  let failFlush = 0;
  // 실행 흉내 — 편집기(editor)가 아니면 getActive를 위반으로 적고 오류를 던짐(doPost가 삼켜도 run이 시험을 실패시킴)
  let mode = "editor", opens = 0;
  const violations = [];
  const ids = { script: "test-script-id-not-real" };
  const active = name => () => {
    if (mode !== "editor") {
      violations.push(mode + ": " + name);
      throw new Error("웹 앱·트리거에서는 " + name + "를 쓸 수 없습니다(가짜)");
    }
    return ss;
  };
  const sandbox = {
    SpreadsheetApp: {
      getActive: active("getActive"),
      getActiveSpreadsheet: active("getActiveSpreadsheet"),
      openById(id) {
        opens++;
        if (id === ss.id) return ss;
        throw new Error("없는 시트입니다(가짜)");
      },
      flush: () => { flushes++; if (failFlush > 0) { failFlush--; throw new Error("flush 실패(가짜)"); } },
      newDataValidation: () => {
        const rule = {};
        const b = {
          requireValueInList(list, show) { rule.list = [...list]; rule.show = show; return b; },
          setAllowInvalid(x) { rule.allowInvalid = x; return b; },
          build: () => rule
        };
        return b;
      }
    },
    LockService: {
      getScriptLock: () => {
        const tok = {};
        return {
          tryLock(ms) {
            lock.waits.push(ms); const n = ++lock.tries;
            if (lock.hook && lock.hook(n) === false) return false;
            if (!lock.ok) return false;
            if (lock.cur) { lock.blocked++; return false; }
            lock.cur = tok; lock.held++; return true;
          },
          releaseLock() { lock.released++; if (lock.cur === tok) lock.cur = null; }
        };
      }
    },
    ContentService: {
      MimeType: { JSON: "JSON", TEXT: "TEXT" },
      createTextOutput(s) {
        const o = { content: String(s), mime: null };
        o.setMimeType = m => { o.mime = m; return o; };
        o.getContent = () => o.content;
        o.getMimeType = () => o.mime;
        return o;
      }
    },
    Drive: drive.Drive,
    // 고급 Sheets 서비스 — 서버가 쓰는 모양('탭'!A2:열, 수식 그대로)만. 수식 칸은 수식 글, 나머지는 칸 값, 끝의 빈 칸·빈 줄은 빼고(실제 API처럼)
    Sheets: {
      Spreadsheets: {
        Values: {
          get(id, range, o) {
            if (id !== ss.id) throw new Error("없는 시트입니다(가짜)");
            if (!o || o.valueRenderOption !== "FORMULA") throw new Error("가짜: 수식 그대로 읽기만");
            const m = /^'([^']+)'!A2:([A-Z])$/.exec(range);
            if (!m) throw new Error("가짜: 범위 모양 " + range);
            const sh = ss.getSheetByName(m[1]);
            if (!sh) throw new Error("가짜: 없는 탭 " + m[1]);
            const nc = m[2].charCodeAt(0) - 64, values = [];
            for (let r = 2; r <= sh.getLastRow(); r++) {
              const row = [];
              for (let c = 1; c <= nc; c++) { const f = sh.formulas.get(r + "," + c); row.push(f !== undefined ? f : sh.cells[r - 1][c - 1] ?? ""); }
              while (row.length && row[row.length - 1] === "") row.pop();
              values.push(row);
            }
            while (values.length && !values[values.length - 1].length) values.pop();
            return values.length ? { range, values } : { range };
          }
        }
      }
    },
    CacheService: { getScriptCache: () => cache.api },
    UrlFetchApp: {
      fetch(url, o = {}) {
        fetches.push({ url, o });
        const m = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^/?#]+)\?alt=media$/.exec(url);
        if (!m) throw new Error("가짜: 허용하지 않은 주소 " + url);
        if (o.followRedirects !== false || o.muteHttpExceptions !== true) throw new Error("가짜: 리디렉션·오류 처리 설정이 빠짐");
        if (o.headers?.Authorization !== "Bearer fake-token") throw new Error("가짜: 토큰이 없음");
        if (drive.onFetch) { const fn = drive.onFetch; drive.onFetch = null; fn(); }
        const f = drive.files.get(decodeURIComponent(m[1]));
        const code = drive.fetchCode ?? (f ? 200 : 404);
        const bytes = f && f.bytes ? [...f.bytes].map(b => (b > 127 ? b - 256 : b)) : [];
        return { getResponseCode: () => code, getContent: () => (code === 200 ? bytes : []) };
      }
    },
    Utilities: {
      Charset: { UTF_8: "UTF_8" },
      base64Decode(s) {
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4) throw new Error("가짜: base64 아님");
        return [...Buffer.from(s, "base64")].map(b => (b > 127 ? b - 256 : b));
      },
      base64Encode(bytes) { return Buffer.from(bytes.map(b => (b + 256) % 256)).toString("base64"); },
      newBlob(bytes, type, name) { return { bytes: [...bytes], type, name }; },
      DigestAlgorithm: { SHA_256: "SHA_256" },
      formatDate(d, tz, fmt) {
        if (tz !== "Asia/Seoul") throw new Error("시간대: " + tz);
        const iso = new Date(d.getTime() + 9 * 3600e3).toISOString();
        if (fmt === "yyyy-MM-dd'T'HH:mm:ss'+09:00'") return iso.slice(0, 19) + "+09:00";
        if (fmt === "yyyy-MM-dd") return iso.slice(0, 10);
        throw new Error("형식: " + fmt);
      },
      getUuid: opt.uuid ?? (() => randomUUID()),
      computeDigest(alg, s, cs) {
        if (alg !== "SHA_256") throw new Error("알고리즘: " + alg);
        if (cs !== undefined && cs !== "UTF_8") throw new Error("문자셋: " + cs);
        const h = createHash("sha256");
        if (Array.isArray(s)) h.update(Buffer.from(s.map(b => (b + 256) % 256))); else h.update(String(s), "utf8");
        return [...h.digest()].map(b => (b > 127 ? b - 256 : b));
      }
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => (props.has(k) ? props.get(k) : null),
        setProperty(k, v) { props.set(k, String(v)); },
        deleteProperty(k) { props.delete(k); },
        // 실제처럼 두 번째 인자가 참일 때만 다른 속성을 모두 지움(기본은 합치기)
        setProperties(obj, deleteAll) {
          if (deleteAll) props.clear();
          Object.keys(obj).forEach(k => props.set(k, String(obj[k])));
        }
      })
    },
    ScriptApp: {
      getOAuthToken: () => "fake-token",
      getScriptId: () => ids.script,
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger(t) { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); },
      newTrigger(fn) {
        const t = { fn, getHandlerFunction: () => fn };
        const b = {
          timeBased: () => b,
          everyDays(n) { t.days = n; return b; },
          atHour(h) { t.hour = h; return b; },
          create() { triggers.push(t); return t; }
        };
        return b;
      }
    },
    Logger: { log: m => { logs.push(String(m)); } },
    console: { error: m => errors.push(String(m)), warn: m => errors.push(String(m)), log: m => logs.push(String(m)) }
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(SRC, ctx, { filename: "handover-server.gs" });
  ctx.nowMs_ = () => clock.now;
  // 모드는 finally로 반드시 되돌리고(안에서 부른 다른 요청이 끝나도 바깥 실행의 모드는 그대로), 위반이 생겼으면 원래 결과와 상관없이 실패
  const run = (m, fn) => {
    const before = violations.length, prev = mode;
    mode = m;
    let out, err, threw = false;
    try { out = fn(); } catch (e) { threw = true; err = e; } finally { mode = prev; }
    if (violations.length > before) throw new Error("웹 앱·트리거 흉내에서 getActive를 불렀습니다: " + violations.slice(before).join(", "));
    if (threw) throw err;
    return out;
  };
  const s = {
    ctx, ss, clock, lock, props, triggers, logs, errors, ids, violations, drive, cache: cache.m, fetches,
    get flushes() { return flushes; },
    get failFlush() { return failFlush; },
    set failFlush(n) { failFlush = n; },
    get opens() { return opens; },
    sheet: n => ss.getSheetByName(n),
    // 웹 앱에 POST를 보낸 것처럼 doPost를 부르고 JSON 응답을 돌려줌 — 객체면 v4 앱처럼 proto 4를 붙인 머리 한 줄(+ rest가 있으면 줄바꿈 뒤 내용),
    // 문자열이면 그대로(옛 판·깨진 요청 시험용). 모든 응답에 proto 4가 있는지 확인한 뒤 그 칸은 빼고 돌려줌
    // 글 쓰기(post·ack·act·close·addto·withdraw)에 who가 없으면 그 코드의 지금 사감 ID를 채움(앱이 항목을 만든 팀원 ID를 보내는 것처럼 — who 자체는 따로 시험)
    call(body, rest) {
      if (typeof body === "object" && ["post", "ack", "act", "close", "addto", "withdraw"].includes(body.op) && !("who" in body)) {
        const norm = c => String(c ?? "").replace(/[\s-]/g, "").toUpperCase(), sh = ss.sheets.get("사감");
        const row = sh ? sh.rowsOf(6).find(r => norm(r[2]) === norm(body.code)) : null;
        body = { ...body, who: row ? String(row[0]).trim() : "" };
      }
      const contents = typeof body === "string" ? body : JSON.stringify("proto" in body ? body : { proto: 4, ...body }) + (rest === undefined ? "" : "\n" + rest);
      const out = run("web", () => ctx.doPost({ postData: { contents, type: "text/plain" } }));
      if (out.getMimeType() !== "JSON") throw new Error("응답 형식이 JSON이 아닙니다");
      const r = JSON.parse(out.getContent());
      if (r.proto !== 4) throw new Error("응답에 proto 4가 없습니다: " + out.getContent().slice(0, 200));
      delete r.proto;
      return r;
    },
    // 앱 시험용 — 앱이 보낸 본문 그대로 doPost를 부르고 응답 글자 그대로(proto 칸 포함)
    callRaw(contents) {
      const out = run("web", () => ctx.doPost({ postData: { contents, type: "text/plain" } }));
      return out.getContent();
    },
    // 웹 앱 실행 흉내(doGet·날 것의 doPost)
    web: fn => run("web", fn),
    // 시간 트리거 실행 흉내
    trigger: name => run("trigger", () => ctx[name]())
  };
  return s;
}

// 시트 준비 + 사감 이름(·소속) 넣고 코드 발급까지 — 사감 목록을 돌려줌. 이름 자리에 ["이름", "교사"]처럼 주면 소속도(기본은 "사감")
export function boot(names = ["김사감", "이사감"], opt = {}) {
  const s = makeServer(opt);
  s.ctx.setupSheets();
  names.forEach((n, i) => {
    const [name, team] = Array.isArray(n) ? n : [n, "사감"];
    s.sheet("사감").put(i + 2, ["", name, "", "", "", team]);
  });
  s.ctx.issueCodes();
  s.staff = s.sheet("사감").rowsOf(6).map(r => ({ id: r[0], name: r[1], code: r[2], st: r[3], made: r[4], team: r[5] }));
  return s;
}
