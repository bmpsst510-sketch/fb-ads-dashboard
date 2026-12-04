"use client";

import { useState } from "react";
import { fmtNum } from "@/lib/format";

/** /api/meepshop/sync 與 view=status 回傳的完整狀態。 */
export type MeepSyncStatus = {
  ordersLastSync: string | null;
  attributionLastSync: string | null;
  orderCount: number;
  firstOrder: string | null;
  lastOrder: string | null;
  attributionCount: number;
  attributionMatched: number;
};

/**
 * 「更新資料」按鈕。
 *
 * 按一下 POST /api/meepshop/sync，後端用子行程跑 scripts/sync-meepshop.mjs 增量同步
 * （約 15 秒）。同步成功後把最新狀態透過 onSynced 回拋，讓外層即時刷新畫面。
 */
export default function SyncButton({
  onSynced,
}: {
  onSynced?: (status: MeepSyncStatus) => void;
}) {
  const [state, setState] = useState<"idle" | "syncing" | "done" | "error">("idle");
  const [msg, setMsg] = useState<string | null>(null);

  async function run() {
    if (state === "syncing") return;
    setState("syncing");
    setMsg(null);
    try {
      const res = await fetch("/api/meepshop/sync", { method: "POST" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);

      onSynced?.(j.status);
      const secs = Math.max(1, Math.round((j.durationMs ?? 0) / 1000));
      setMsg(
        j.wrote != null
          ? j.wrote > 0
            ? `已更新 ${fmtNum(j.wrote)} 筆訂單（${secs} 秒）`
            : `已是最新（${secs} 秒）`
          : `完成（${secs} 秒）`
      );
      setState("done");
      setTimeout(() => setState("idle"), 4000);
    } catch (e: any) {
      setMsg(e.message || "同步失敗");
      setState("error");
    }
  }

  const syncing = state === "syncing";

  return (
    <div className="flex items-center gap-3">
      {msg && (
        <span className={`text-xs ${state === "error" ? "text-rose-400" : "text-emerald-400"}`}>
          {state === "error" ? "⚠ " : "✓ "}
          {msg}
        </span>
      )}
      <button
        onClick={run}
        disabled={syncing}
        className="flex items-center gap-2 px-3.5 py-2 rounded-xl border border-sky-800 bg-sky-500/10
                   text-sky-300 text-sm font-medium transition hover:bg-sky-500/20 hover:border-sky-600
                   disabled:opacity-60 disabled:cursor-not-allowed"
        title="從 meepShop 抓取自上次同步後有異動的訂單（約 15 秒）"
      >
        <svg
          viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
          strokeLinecap="round" strokeLinejoin="round"
          className={`w-4 h-4 ${syncing ? "animate-spin" : ""}`}
        >
          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
          <path d="M21 3v6h-6" />
        </svg>
        {syncing ? "更新中…" : "更新資料"}
      </button>
    </div>
  );
}
