import { NextRequest, NextResponse } from "next/server";
import { fetchGA4 } from "@/lib/ga4";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const since = sp.get("since");
  const until = sp.get("until");
  const dimensionsRaw = sp.get("dimensions") || undefined;
  const dateGranularity = sp.get("date_granularity") === "1";
  const propertyId = sp.get("property_id") || undefined;

  if (!since || !until) {
    return NextResponse.json({ error: "since and until required" }, { status: 400 });
  }

  try {
    const dimensions = dimensionsRaw ? dimensionsRaw.split(",") : undefined;
    const data = await fetchGA4({ since, until, dimensions, dateGranularity, propertyId });
    return NextResponse.json({ data });
  } catch (e: any) {
    console.error("GA4 API error:", e?.stack || e);
    console.error("GA4 error code:", e?.code, "status:", e?.status, "details:", e?.details);
    const msg = e.message || e.details || JSON.stringify(e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
