import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  SHARE_COOKIE,
  cookieIsValid,
  expectedShareCookie,
  isShareMode,
  isShareSurface,
  isUngatedAsset,
  keyIsValid,
  shareToken,
} from "@/lib/share-gate";
import { shareNotFound } from "@/lib/share-guard";

/**
 * When SHARE_MODE is on, the deployment only serves /bokun and the two read
 * APIs that page calls. Everything else — including /api/bokun/sync — is 404.
 * A valid ?key= on /bokun sets an httpOnly cookie and redirects the key off
 * the URL. Local dev leaves SHARE_MODE unset and this function does nothing.
 */
export function proxy(request: NextRequest) {
  if (!isShareMode()) return NextResponse.next();

  const { pathname } = request.nextUrl;
  if (isUngatedAsset(pathname)) {
    const res = NextResponse.next();
    res.headers.set("x-robots-tag", "noindex, nofollow");
    return res;
  }

  // Fail closed: a share deploy with no token must not become a public site.
  if (!shareToken()) return shareNotFound();

  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (path === "/bokun") {
    const key = request.nextUrl.searchParams.get("key");
    if (key) {
      if (!keyIsValid(key)) return shareNotFound();
      const url = request.nextUrl.clone();
      url.searchParams.delete("key");
      const res = NextResponse.redirect(url);
      const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
      const https = request.nextUrl.protocol === "https:" || forwarded === "https";
      res.cookies.set(SHARE_COOKIE, expectedShareCookie(shareToken()), {
        httpOnly: true,
        // Secure on https (Vercel). Plain http, including a local next start, stays usable.
        secure: https,
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 30,
      });
      res.headers.set("x-robots-tag", "noindex, nofollow");
      res.headers.set("cache-control", "no-store");
      return res;
    }
  }

  if (!isShareSurface(pathname, request.method)) return shareNotFound();
  if (!cookieIsValid(request.cookies.get(SHARE_COOKIE)?.value)) return shareNotFound();

  const res = NextResponse.next();
  res.headers.set("x-robots-tag", "noindex, nofollow");
  res.headers.set("cache-control", "private, no-store");
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
