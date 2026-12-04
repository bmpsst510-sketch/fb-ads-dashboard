import { NextRequest, NextResponse } from "next/server";
import { analyze, syncStatus } from "@/lib/bokun";

export const dynamic = "force-dynamic";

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
    const data = analyze({ since, until });
    const compare = cmpSince && cmpUntil ? analyze({ since: cmpSince, until: cmpUntil }) : null;
    return NextResponse.json({ data, compare, sync: syncStatus() });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "unknown";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
