import { NextRequest, NextResponse } from "next/server";
import { monthlyBreakdown } from "@/lib/bokun";
import { alaskaMonthlySpend, USD_TO_TWD } from "@/lib/meta-alaska-ads";
import { SHARE_COOKIE, isShareMode } from "@/lib/share-gate";
import { denyUnlessShareReader, jsonHeaders, publicError } from "@/lib/share-guard";

export const dynamic = "force-dynamic";
// Meta call 每次打，大約 2-5 秒。分享站第一次還要向 Bokun 拉快照，給 60 秒 buffer。
export const maxDuration = 60;

/**
 * GET /api/bokun/monthly?since=2026-01&until=2027-12
 *
 * 回傳每月：Bokun 下單金額 / 營收金額 + Meta Alaska 花費 + 匯率換算後的 ROAS。
 * 兩邊失敗分開處理 —— Meta 掛掉不應該讓 Bokun 數字也看不到。
 */
export async function GET(req: NextRequest) {
  const locked = denyUnlessShareReader(req.cookies.get(SHARE_COOKIE)?.value);
  if (locked) return locked;

  const sp = req.nextUrl.searchParams;
  const since = sp.get("since") || "2026-01";
  const until = sp.get("until") || "2027-12";

  // Bokun：失敗直接回 500（本地 SQLite 失敗代表沒同步過，沒救）
  let bokun;
  try {
    bokun = await monthlyBreakdown(since, until);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "unknown";
    return NextResponse.json({ error: publicError(msg) }, { status: 500, headers: jsonHeaders() });
  }

  // Meta：失敗不擋，把錯誤訊息回給前端讓 UI 可以淡化顯示
  let ads: Awaited<ReturnType<typeof alaskaMonthlySpend>> | null = null;
  let adsError: string | null = null;
  try {
    ads = await alaskaMonthlySpend(since, until);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "unknown";
    // Don't tell visitors which server env var is missing.
    adsError = isShareMode() ? "廣告花費暫時無法顯示" : msg;
    if (isShareMode()) console.error("share-mode ads error:", msg);
  }

  const adsMap = new Map((ads?.rows ?? []).map((r) => [r.ym, r]));
  const rows = bokun.map((b) => {
    const a = adsMap.get(b.ym);
    const spendTwd = a?.spendTwd ?? 0;
    // ROAS 用「下單金額 TWD / 花費 TWD」—— 當月下的單是當月廣告最直接的效果。
    // 用營收金額算 ROAS 會低估廣告（因為營收認列的是幾個月前下的單）。
    const bookingAmountTwd = b.bookingAmount * USD_TO_TWD;
    // 兩邊都要有值才算 ROAS。只有花費沒下單 → 不能說「ROAS=0 廣告無效」，可能是當月沒排團或淡季。
    const roas = spendTwd > 0 && bookingAmountTwd > 0 ? bookingAmountTwd / spendTwd : null;
    return {
      ym: b.ym,
      bookingCount: b.bookingCount,
      bookingAmountUsd: b.bookingAmount,
      bookingAmountTwd,
      revenueCount: b.revenueCount,
      revenueAmountUsd: b.revenueAmount,
      revenueAmountTwd: b.revenueAmount * USD_TO_TWD,
      spendTwd,
      impressions: a?.impressions ?? 0,
      clicks: a?.clicks ?? 0,
      roas,
    };
  });

  return NextResponse.json(
    {
      rows,
      fxRate: USD_TO_TWD,
      adsAccountId: "act_1096200495023692",
      alaskaCampaignIds: ads?.campaignIds ?? [],
      adsError,
    },
    { headers: jsonHeaders() }
  );
}
