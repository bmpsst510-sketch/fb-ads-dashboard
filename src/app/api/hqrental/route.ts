import { NextRequest, NextResponse } from "next/server";
import { rentalAnalysis, fbSpend, syncStatus, type RentalAnalysis, type FbSpend, type Range } from "@/lib/hqrental";

export const dynamic = "force-dynamic";

/** 把 FB 花費按日 merge 進 daily rows；同時附上總花費、ROAS 等給前端。 */
async function loadPeriod(range: Range) {
  // 兩件事同時做：HQ 分析（本地 SQLite，很快）+ FB 花費（打外部 API，較慢）
  const [analysis, fb] = await Promise.all([
    Promise.resolve(rentalAnalysis(range)),
    fbSpend(range).catch((e) => ({ error: e.message }) as { error: string }),
  ]);

  const fbOk: FbSpend | null = fb && !("error" in fb) ? fb : null;
  const fbError = fb && "error" in fb ? fb.error : null;

  if (fbOk) {
    // 每日趨勢圖疊上花費線：daily 陣列多一個 spend 欄
    const dailyMap = new Map(analysis.daily.map((d) => [d.date, d]));
    for (const [date, spendUsd] of fbOk.byDate) {
      const day = dailyMap.get(date);
      if (day) {
        (day as any).spend = spendUsd;
      } else {
        // 這一天有花費但沒營收，也顯示出來
        analysis.daily.push({
          date,
          shortRevenue: 0,
          longRevenue: 0,
          shortOrders: 0,
          longOrders: 0,
          ...({ spend: spendUsd } as any),
        });
      }
    }
    // 填 0 給沒花費那天，讓 recharts 的線不會斷
    for (const d of analysis.daily) {
      if ((d as any).spend == null) (d as any).spend = 0;
    }
    analysis.daily.sort((a, b) => a.date.localeCompare(b.date));
  }

  const totalRevenue = analysis.short.revenue + analysis.long.revenue;
  const spendUsd = fbOk?.totalUsd ?? 0;
  const roas = spendUsd > 0 ? totalRevenue / spendUsd : 0;

  return {
    ...analysis,
    fb: fbOk
      ? {
          spendUsd,
          spendTwd: fbOk.totalTwd,
          excludedCampaigns: fbOk.excludedCampaigns,
          excludedTwd: fbOk.excludedTwd,
          usdToTwd: fbOk.usdToTwd,
          roas,
        }
      : null,
    fbError,
  };
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const since = sp.get("since");
  const until = sp.get("until");
  if (!since || !until) {
    return NextResponse.json({ error: "since and until required" }, { status: 400 });
  }

  const cmpSince = sp.get("compareSince");
  const cmpUntil = sp.get("compareUntil");

  try {
    const data = await loadPeriod({ since, until });
    const compare = cmpSince && cmpUntil
      ? await loadPeriod({ since: cmpSince, until: cmpUntil })
      : null;
    // 同步狀態一併回傳，UI 誠實顯示「資料到什麼時候」
    let sync: ReturnType<typeof syncStatus> | null = null;
    try { sync = syncStatus(); } catch { /* DB 讀失敗就當沒有 */ }
    return NextResponse.json({ data, compare, sync });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
