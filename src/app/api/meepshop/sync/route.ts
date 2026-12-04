import { NextResponse } from "next/server";
import { execFile } from "node:child_process";
import path from "node:path";
import { syncStatus } from "@/lib/meepshop";

// 要跑 node 子行程 + node:sqlite，必須是 Node runtime
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 「更新資料」按鈕的後端。
 *
 * 直接用子行程跑既有的 scripts/sync-meepshop.mjs（增量），不重寫同步邏輯 ——
 * 那支腳本已經處理好限流、分頁、去重、重試，重寫只會製造第二套會壞的東西。
 *
 * 增量同步實測約 15 秒。第一次建鏡像（全量約 13 分）請用 CLI：
 *   npm run sync:meepshop:full
 */

// 防止同時觸發兩次同步（單人本機用，module 級旗標就夠）
let running = false;

const SYNC_TIMEOUT_MS = 5 * 60 * 1000;

export async function POST() {
  if (running) {
    return NextResponse.json(
      { error: "同步進行中，請稍候" },
      { status: 409 }
    );
  }

  running = true;
  const startedAt = Date.now();
  const script = path.join(/*turbopackIgnore: true*/ process.cwd(), "scripts", "sync-meepshop.mjs");

  try {
    const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) => {
      execFile(
        process.execPath,
        [script],
        { cwd: process.cwd(), timeout: SYNC_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err) {
            // 腳本自己印的中文錯誤（❌ 同步失敗：…）比 node 的 stack 有用
            const scriptErr = (stdout + stderr).match(/❌[^\n]*/)?.[0];
            reject(new Error(scriptErr || stderr || err.message));
          } else {
            resolve({ stdout });
          }
        }
      );
    });

    // 腳本結尾會印「本次寫入 N 筆訂單」，撈出來給前端顯示
    const wrote = Number(stdout.match(/本次寫入\s+(\d+)\s+筆訂單/)?.[1] ?? NaN);

    return NextResponse.json({
      ok: true,
      wrote: Number.isFinite(wrote) ? wrote : null,
      durationMs: Date.now() - startedAt,
      status: syncStatus(),
    });
  } catch (e: any) {
    return NextResponse.json(
      { error: e.message || "同步失敗", durationMs: Date.now() - startedAt },
      { status: 500 }
    );
  } finally {
    running = false;
  }
}
