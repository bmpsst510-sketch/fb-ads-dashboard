import { NextRequest, NextResponse } from "next/server";
import {
  productPerformance,
  brandPerformance,
  tagPerformance,
  dailyRevenue,
  discountBreakdown,
  revenueByChannel,
  productsByChannel,
  brandsByChannel,
  modelChannelGap,
  syncStatus,
  type Range,
} from "@/lib/meepshop";

// node:sqlite 只能跑在 Node runtime（不是 Edge）
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const view = p.get("view") ?? "products";

  // status 只回報同步狀態，不吃日期區間
  if (view === "status") {
    try {
      return NextResponse.json(syncStatus());
    } catch (e: any) {
      return NextResponse.json({ error: e.message }, { status: 500 });
    }
  }

  const since = p.get("since");
  const until = p.get("until");
  if (!since || !until) {
    return NextResponse.json({ error: "缺少 since / until" }, { status: 400 });
  }
  const range: Range = { since, until };
  const includeCanceled = p.get("includeCanceled") === "1";

  try {
    switch (view) {
      case "products": {
        const groupBy = p.get("groupBy") ?? "product";
        if (groupBy === "brand") {
          return NextResponse.json({ rows: brandPerformance(range, { includeCanceled }) });
        }
        return NextResponse.json({
          rows: productPerformance(range, {
            includeCanceled,
            groupBy: groupBy as "product" | "sku",
          }),
        });
      }

      case "tags":
        return NextResponse.json({ rows: tagPerformance(range, { includeCanceled }) });

      case "daily":
        return NextResponse.json({ rows: dailyRevenue(range, { includeCanceled }) });

      case "discounts":
        return NextResponse.json({ rows: discountBreakdown(range, { includeCanceled }) });

      case "channels":
        return NextResponse.json({
          rows: revenueByChannel(
            range,
            (p.get("groupBy") as "sourceMedium" | "campaign" | "source") ?? "sourceMedium",
            { includeCanceled }
          ),
        });

      case "channelProducts":
        return NextResponse.json({
          rows: productsByChannel(
            range,
            {
              source: p.get("source") ?? undefined,
              medium: p.get("medium") ?? undefined,
              campaign: p.get("campaign") ?? undefined,
            },
            { includeCanceled, limit: Number(p.get("limit")) || 50 }
          ),
        });

      case "channelBrands":
        return NextResponse.json({
          rows: brandsByChannel(
            range,
            {
              source: p.get("source") ?? undefined,
              medium: p.get("medium") ?? undefined,
              campaign: p.get("campaign") ?? undefined,
            },
            { includeCanceled }
          ),
        });

      case "modelGap":
        return NextResponse.json({
          rows: modelChannelGap(range, {
            includeCanceled,
            minRevenue: Number(p.get("minRevenue")) || 0,
          }),
        });

      case "status":
        return NextResponse.json(syncStatus());

      default:
        return NextResponse.json({ error: `未知的 view: ${view}` }, { status: 400 });
    }
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
