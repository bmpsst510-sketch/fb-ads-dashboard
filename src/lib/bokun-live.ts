import { createHmac } from "node:crypto";
import { unstable_cache } from "next/cache";
import { readEnv } from "./share-gate";
import { normalizeBooking, type LiveSnapshot } from "./bokun-normalize";

/**
 * Read-only Bokun pull for the shared deployment.
 *
 * The local app keeps using data/bokun.db (see src/lib/bokun.ts). On Vercel
 * that file does not survive, and the account only has about a hundred
 * bookings, so the shared site asks Bokun directly and caches the snapshot.
 * Nothing here writes back to Bokun.
 *
 * booking-search ignores page size and caps a response at 50 rows, so this
 * walks half-year windows and splits any window that hits the cap — the same
 * strategy as scripts/sync-bokun.mjs. Top-level windows run in parallel.
 */

const HARD_CAP = 50;
const PATH = "/booking.json/booking-search?currency=USD";

type RawBooking = Parameters<typeof normalizeBooking>[0];

function lookbackYears(): number {
  const n = Number(readEnv("BOKUN_LOOKBACK_YEARS"));
  if (!Number.isFinite(n) || n <= 0) return 3;
  return Math.min(n, 10);
}

function cacheSeconds(): number {
  const n = Number(readEnv("BOKUN_CACHE_SECONDS"));
  if (!Number.isFinite(n) || n < 60) return 3600;
  return Math.min(Math.floor(n), 60 * 60 * 24);
}

function credentials() {
  const accessKey = readEnv("BOKUN_ACCESS_KEY");
  const secretKey = readEnv("BOKUN_SECRET_KEY");
  if (!accessKey || !secretKey) {
    throw new Error("缺少 BOKUN_ACCESS_KEY / BOKUN_SECRET_KEY");
  }
  const host = (readEnv("BOKUN_HOST") || "https://api.bokun.io").replace(/\/+$/, "");
  return { accessKey, secretKey, host };
}

function bokunDate(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}`;
}

function sign(secret: string, accessKey: string, method: string, path: string, date: string): string {
  return createHmac("sha1", secret).update(date + accessKey + method + path, "utf8").digest("base64");
}

function scrub(text: string, accessKey: string): string {
  return text.replaceAll(accessKey, "[redacted]").slice(0, 180);
}

async function call(body: unknown, attempt = 0): Promise<unknown> {
  const { accessKey, secretKey, host } = credentials();
  const date = bokunDate();
  try {
    const res = await fetch(host + PATH, {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
      headers: {
        "X-Bokun-Date": date,
        "X-Bokun-AccessKey": accessKey,
        "X-Bokun-Signature": sign(secretKey, accessKey, "POST", PATH, date),
        "Content-Type": "application/json;charset=UTF-8",
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: { errorCode?: string; items?: RawBooking[]; totalHits?: number } | null = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${scrub(json?.errorCode || text, accessKey)}`);
    }
    return json;
  } catch (e) {
    if (attempt < 3) {
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      return call(body, attempt + 1);
    }
    const msg = e instanceof Error ? e.message : "unknown";
    throw new Error(scrub(msg, accessKey));
  }
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

async function fetchRange(from: Date, to: Date): Promise<{ items: RawBooking[]; totalHits: number }> {
  const res = (await call({
    bookingRole: "SELLER",
    startDateRange: { from: isoDay(from), includeLower: true, to: isoDay(to), includeUpper: true },
  })) as { items?: RawBooking[]; totalHits?: number } | null;
  return { items: res?.items || [], totalHits: Number(res?.totalHits ?? 0) };
}

/** Half-year windows, split in half when a window is at the 50-row cap. */
async function collect(from: Date, to: Date): Promise<RawBooking[]> {
  const { items, totalHits } = await fetchRange(from, to);
  const spanDays = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86400000));
  if (totalHits >= HARD_CAP && spanDays > 1) {
    const mid = new Date(from.getTime() + (to.getTime() - from.getTime()) / 2);
    const midEnd = new Date(mid);
    midEnd.setUTCHours(0, 0, 0, 0);
    const midStart = new Date(midEnd.getTime() + 86400000);
    const left = await collect(from, midEnd);
    const right = await collect(midStart, to);
    return left.concat(right);
  }
  return items;
}

function buildRanges(now: Date): Array<[Date, Date]> {
  const years = lookbackYears();
  const past = new Date(now.getTime() - years * 365 * 24 * 60 * 60 * 1000);
  const future = new Date(now.getTime() + 2 * 365 * 24 * 60 * 60 * 1000);
  const halfYear = 183 * 86400000;
  const ranges: Array<[Date, Date]> = [];
  let segStart = past;
  while (segStart < future) {
    const segEnd = new Date(Math.min(segStart.getTime() + halfYear - 86400000, future.getTime()));
    ranges.push([new Date(segStart), segEnd]);
    segStart = new Date(segEnd.getTime() + 86400000);
  }
  return ranges;
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      out[idx] = await fn(items[idx]);
    }
  }
  const n = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: n }, () => worker()));
  return out;
}

export async function fetchBokunSnapshot(now = new Date()): Promise<LiveSnapshot> {
  const t0 = Date.now();
  const ranges = buildRanges(now);
  const batches = await mapPool(ranges, 5, ([from, to]) => collect(from, to));

  const seen = new Set<string>();
  const bookings: LiveSnapshot["bookings"] = [];
  const products: LiveSnapshot["products"] = [];
  for (const batch of batches) {
    for (const raw of batch) {
      const id = String(raw?.id ?? "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const norm = normalizeBooking(raw);
      bookings.push(norm.booking);
      products.push(...norm.products);
    }
  }

  console.log(
    `bokun live snapshot: ${bookings.length} bookings, ${products.length} products, ${Date.now() - t0}ms`
  );
  return { fetchedAt: new Date().toISOString(), bookings, products };
}

let inflight: Promise<LiveSnapshot> | null = null;

/**
 * Cached across warm instances via Next's data cache, and de-duplicated
 * inside one instance so a burst of page views triggers one Bokun pull.
 */
export function loadSharedSnapshot(): Promise<LiveSnapshot> {
  if (!inflight) {
    const cached = unstable_cache(fetchBokunSnapshot, ["bokun-live-snapshot-v1"], {
      revalidate: cacheSeconds(),
    });
    inflight = cached().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}
