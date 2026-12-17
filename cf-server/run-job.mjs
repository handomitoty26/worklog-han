// 관리 도구가 ego lite 작업을 띄우는 함수 — 두 출력을 상한 없이 그대로 흘려 보내며 줄 첫머리 RESULT 줄만 모아 판정에 넘김
import { spawn } from "node:child_process";

// spawnSync의 maxBuffer(1MiB)처럼 출력이 많다고 작업을 끊지 않는다. 판정에는 RESULT로 시작하는 줄만 필요하다(jobOk — 하나일 때만 믿으므로 열 개까지만 모음).
// 띄우지 못하면 status null
export function runJob(cmd, args, out = process.stdout, err = process.stderr) {
  return new Promise(resolve => {
    const results = [];
    const watch = (stream, sink) => {
      let rest = "";
      const take = l => { if (l.startsWith("RESULT") && results.length < 10) results.push(l.endsWith("\r") ? l.slice(0, -1) : l); };
      stream.setEncoding("utf8");
      stream.on("data", c => {
        sink.write(c);
        const lines = (rest + c).split("\n");
        rest = lines.pop();
        if (rest.length > 65536) rest = rest.slice(0, 64); // 줄바꿈 없이 긴 출력 — 줄 첫머리만 있으면 판정할 수 있음
        lines.forEach(take);
      });
      stream.on("end", () => take(rest));
    };
    let p;
    try { p = spawn(cmd, args, { stdio: ["inherit", "pipe", "pipe"], windowsHide: true }); } catch { resolve({ status: null, results }); return; }
    watch(p.stdout, out);
    watch(p.stderr, err);
    p.on("error", () => resolve({ status: null, results }));
    p.on("close", code => resolve({ status: code, results }));
  });
}
