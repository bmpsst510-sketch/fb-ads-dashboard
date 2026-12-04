import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Share-deployment gate. Server-only: do not import this from a client component.
 * Secrets are read at runtime (computed process.env access) so they are not
 * inlined into the client bundle at build time.
 */

export const SHARE_COOKIE = "bokun_share";

const ON = new Set(["1", "true", "yes", "on"]);

/** Runtime env read. Bracket access avoids Next inlining the value into a bundle. */
export function readEnv(name: string): string {
  const value = process.env[name];
  return typeof value === "string" ? value.trim() : "";
}

export function isShareMode(): boolean {
  return ON.has(readEnv("SHARE_MODE").toLowerCase());
}

export function shareToken(): string {
  return readEnv("BOKUN_SHARE_TOKEN");
}

/** Cookie value derived from the token. The raw token never sits in the cookie. */
export function expectedShareCookie(token: string): string {
  return createHmac("sha256", token).update("bokun-share-v1").digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) {
    timingSafeEqual(bb, bb);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

export function cookieIsValid(value: string | undefined | null): boolean {
  const token = shareToken();
  if (!token || !value) return false;
  return safeEqual(value, expectedShareCookie(token));
}

export function keyIsValid(key: string | null): boolean {
  const token = shareToken();
  if (!token || key == null || key === "") return false;
  return safeEqual(key, token);
}

/**
 * Framework assets the page needs (JS, CSS, dev HMR, image optimizer).
 * These are not gated; they contain no booking data.
 */
export function isUngatedAsset(pathname: string): boolean {
  return (
    pathname.startsWith("/_next/") ||
    pathname === "/favicon.ico" ||
    pathname === "/robots.txt"
  );
}

/**
 * Routes the shared site is willing to serve. GET/HEAD only.
 * /api/bokun/sync is intentionally absent — no public write path.
 */
export function isShareSurface(pathname: string, method: string): boolean {
  const m = method.toUpperCase();
  if (m !== "GET" && m !== "HEAD") return false;
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  return path === "/bokun" || path === "/api/bokun" || path === "/api/bokun/monthly";
}
