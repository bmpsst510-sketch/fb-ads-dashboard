import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import path from "node:path";

export const dynamic = "force-dynamic";
// 整支腳本大約 15 秒；給 90 秒 buffer 避免 Bokun API 偶發延遲時被 Next 提前中止。
export const maxDuration = 90;

/**
 * POST /api/bokun/sync
 *
 * 觸發 scripts/sync-bokun.mjs，等它結束再回應。
 * 這只給本地 dev 用（跟整個 dashboard 一樣沒有 auth），所以不用擋濫用 —— 但如果之後
 * 部署到公網一定要加驗證（同步會刪整張表重寫）。
 */
export async function POST() {
  const script = path.join(process.cwd(), "scripts", "sync-bokun.mjs");

  return await new Promise<Response>((resolve) => {
    const t0 = Date.now();
    const child = spawn("node", [script], {
      cwd: process.cwd(),
      env: process.env,
      // 收集輸出而不繼承 tty，才拿得到 log 回傳給前端
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (b) => { stdout += b.toString(); });
    child.stderr.on("data", (b) => { stderr += b.toString(); });

    child.on("error", (err) => {
      resolve(
        NextResponse.json({ ok: false, error: err.message, stdout, stderr }, { status: 500 })
      );
    });
    child.on("close", (code) => {
      const elapsedMs = Date.now() - t0;
      if (code === 0) {
        resolve(NextResponse.json({ ok: true, elapsedMs, log: stdout.trim() }));
      } else {
        resolve(
          NextResponse.json(
            { ok: false, exitCode: code, elapsedMs, stdout, stderr },
            { status: 500 }
          )
        );
      }
    });
  });
}
