import type { NextRequest } from "next/server";
import { spawn } from "node:child_process";
import path from "node:path";

/**
 * 用 Server-Sent Events 串流同步進度。
 * GET /api/hqrental/sync
 *   event: message → 一行來自 sync-hqrental.mjs stdout/stderr 的進度
 *   event: done    → 帶 exit code；正常結束是 "0"
 *
 * 為什麼用 SSE 而不是「按下去等 2 分半」：
 * 用戶按了按鈕，UI 需要一路顯示 "已抓 500/2467、900/2467..." 才不會像當機。
 * SSE 是單向、瀏覽器原生支援、比 WebSocket 輕；正好符合這個場景。
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs"; // 需要 child_process，不能是 edge

// 全站唯一：避免用戶連按兩下開兩個同步 process 打爆 HQ API。
let inFlight = false;

export async function GET(_req: NextRequest) {
  if (inFlight) {
    return new Response(
      `event: error\ndata: 已有同步作業正在進行中，請等它跑完。\n\n`,
      { headers: sseHeaders(), status: 200 }
    );
  }

  inFlight = true;
  const enc = new TextEncoder();
  const script = path.join(/*turbopackIgnore: true*/ process.cwd(), "scripts", "sync-hqrental.mjs");

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: string) => {
        // SSE 每行 data 需要獨立前綴 "data: "，多行結尾兩個 \n
        const payload = data.split("\n").map((l) => `data: ${l}`).join("\n");
        controller.enqueue(enc.encode(`event: ${event}\n${payload}\n\n`));
      };

      // 打開連線先送一個 "message" 讓瀏覽器知道通道已開
      send("message", "→ 啟動同步…");

      const proc = spawn(process.execPath, [script], {
        cwd: process.cwd(),
        env: process.env,
      });

      const handleChunk = (buf: Buffer) => {
        for (const line of buf.toString().split("\n")) {
          const t = line.trimEnd();
          if (t) send("message", t);
        }
      };
      proc.stdout.on("data", handleChunk);
      proc.stderr.on("data", handleChunk);

      proc.on("error", (e) => {
        send("error", `無法啟動同步：${e.message}`);
        inFlight = false;
        controller.close();
      });

      proc.on("close", (code) => {
        send("done", String(code ?? 0));
        inFlight = false;
        controller.close();
      });
    },
    cancel() {
      // 用戶關頁面：不強殺 child process，讓它跑完，資料才不會半途中斷。
      // inFlight 由 process close 事件重置。
    },
  });

  return new Response(stream, { headers: sseHeaders() });
}

function sseHeaders() {
  return {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store, no-transform",
    Connection: "keep-alive",
    // 關掉 Next 的緩衝，SSE 才不會被卡住
    "X-Accel-Buffering": "no",
  };
}
