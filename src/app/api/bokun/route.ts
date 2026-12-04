import { NextRequest, NextResponse } from "next/server";
import { analyze, syncStatus } from "@/lib/bokun";
import { SHARE_COOKIE } from "@/lib/share-gate";
import { denyUnlessShareReader, jsonHeaders, publicError } from "@/lib/share-guard";

export const dynamic = "force-dynamic";
// First load in share mode pulls Bokun (normally a few seconds; cold cache can be longer).
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const locked = denyUnlessShareReader(req.cookies.get(SHARE_COOKIE)?.value);
  if (locked) return locked;

  const sp = req.nextUrl.searchParams;
  const since = sp.get("since");
  const until = sp.get("until");

  if (!since || !until) {
    return NextResponse.json(
      { error: "since and until required" },
      { status: 400, headers: jsonHeaders() }
    );
  }

  const cmpSince = sp.get("compareSince");
  const cmpUntil = sp.get("compareUntil");

  try {
    const data = await analyze({ since, until });
    const compare =
      cmpSince && cmpUntil ? await analyze({ since: cmpSince, until: cmpUntil }) : null;
    return NextResponse.json(
      { data, compare, sync: await syncStatus() },
      { headers: jsonHeaders() }
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "unknown";
    return NextResponse.json({ error: publicError(msg) }, { status: 500, headers: jsonHeaders() });
  }
}
