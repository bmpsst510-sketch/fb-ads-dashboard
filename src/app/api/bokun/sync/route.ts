import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import path from "node:path";
import { denyShareWrites } from "@/lib/share-guard";

export const dynamic = "force-dynamic";
// 整支腳本大約 15 秒；給 90 秒 buffer 避免 Bokun API 偶發延遲時被 Next 提前中止。
export const maxDuration = 90;

/**
 * POST /api/bokun/sync
 *
 * 觸發 scripts/sync-bokun.mjs，等它結束再回應。
 * 只給本機用。SHARE_MODE 的分享站一律 404（proxy 也會擋），同步會刪表重寫，不能公開。
 */
export async function POST() {
  const locked = denyShareWrites();
  if (locked) return locked;

  // turbopackIgnore plus process.execPath: a literal `spawn("node", [path.join(...)])`
  // makes Turbopack try to bundle the script and fail the production build.
  const script = path.join(/*turbopackIgnore: true*/ process.cwd(), "scripts", "sync-bokun.mjs");

  return await new Promise<Response>((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [script], {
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
