import { NextResponse } from "next/server";
import { cookieIsValid, isShareMode } from "./share-gate";

export function shareNotFound(): NextResponse {
  return new NextResponse("Not found", {
    status: 404,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

/** Read APIs used by /bokun. Local dev (SHARE_MODE off) is not checked. */
export function denyUnlessShareReader(cookieValue: string | undefined): NextResponse | null {
  if (!isShareMode()) return null;
  if (!cookieIsValid(cookieValue)) return shareNotFound();
  return null;
}

/** Sync and every other write stay unreachable on the shared deployment. */
export function denyShareWrites(): NextResponse | null {
  if (!isShareMode()) return null;
  return shareNotFound();
}

/**
 * Friends see a generic failure. The real reason (missing key, Bokun HTTP
 * status) is logged on the server only.
 */
export function publicError(message: string): string {
  if (!isShareMode()) return message;
  console.error("share-mode data error:", message);
  return "暫時讀不到訂單資料";
}

export function jsonHeaders(): HeadersInit | undefined {
  if (!isShareMode()) return undefined;
  return {
    "cache-control": "private, no-store",
    "x-robots-tag": "noindex, nofollow",
  };
}
