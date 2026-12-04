"use client";

import { useEffect, useState } from "react";
import type { TokenStatus } from "@/app/api/fb-token/route";

/**
 * FB token 到期提示。
 *
 * 平常不出現 —— 還有兩週以上就安靜，免得變成每天都在的裝飾品而被忽略。
 * 只在真的要處理時才現身：剩 ≤14 天（黃）、剩 ≤7 天或已失效（紅）。
 */
export default function TokenBadge() {
  const [st, setSt] = useState<TokenStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/fb-token")
      .then((r) => r.json())
      .then((j) => !cancelled && setSt(j))
      .catch(() => {
        /* 檢查本身失敗就不顯示，別用假警訊蓋掉真問題 */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!st) return null;

  const dead = !st.valid;
  const days = st.daysLeft;

  if (!dead && (days == null || days > 14)) return null;

  const urgent = dead || (days != null && days <= 7);
  const tone = urgent
    ? "border-rose-800 bg-rose-500/10 text-rose-300"
    : "border-amber-800 bg-amber-500/10 text-amber-300";

  // 導覽列分頁已經很滿，文字壓到最短，細節留給 title
  const label = dead ? "FB 失效" : days === 0 ? "FB 今天到期" : `FB ${days} 天`;

  const detail = dead
    ? st.error ?? "請重新產生 token"
    : `到期：${st.expiresAt ? new Date(st.expiresAt).toLocaleString("zh-TW") : "—"}`;

  return (
    <a
      href="https://developers.facebook.com/tools/debug/accesstoken/"
      target="_blank"
      rel="noopener noreferrer"
      title={`${detail}\n權限：${st.scopes.join(", ") || "—"}\n點擊開啟 Meta 權杖偵錯工具`}
      className={`flex shrink-0 whitespace-nowrap items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition hover:brightness-125 ${tone}`}
    >
      <span>⚠</span>
      <span>{label}</span>
    </a>
  );
}
