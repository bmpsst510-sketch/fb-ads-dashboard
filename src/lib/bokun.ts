import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import type { LiveSnapshot } from "./bokun-normalize";
import { isShareMode } from "./share-gate";

/**
 * Bokun 分析查詢層。
 *
 * 本機（SHARE_MODE 沒開）：資料由 scripts/sync-bokun.mjs 事先鏡像到 data/bokun.db，
 * 頁面只查本地。Bokun booking-search 一頁硬 cap 50 筆，即時查又慢又不穩。
 *
 * 分享部署（SHARE_MODE 開）：伺服器沒有持久磁碟，改為唯讀向 Bokun 拉一份快照、
 * 放進記憶體裡的 SQLite，下面的 SQL 完全同一套。見 src/lib/bokun-live.ts。
 *
 * 幣別：帳號目前是 USD。查詢會回傳期間內最主要的幣別，前端動態格式化（跟 HQ Rental 一致）。
 *
 * process.getBuiltinModule 的用法跟 hqrental / meepshop 一樣，繞過 Turbopack 對 node:sqlite 的攔截。
 */
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

const DB_PATH = path.join(process.cwd(), "data", "bokun.db");

let _db: DatabaseSyncType | null = null;
function fileDb(): DatabaseSyncType {
  if (!_db) {
    if (!fs.existsSync(DB_PATH)) {
      throw new Error("找不到 data/bokun.db，請先執行：npm run sync:bokun");
    }
    _db = new DatabaseSync(DB_PATH, { readOnly: true });
  }
  return _db;
}

const SNAPSHOT_SCHEMA = `
  CREATE TABLE bookings (
    id TEXT PRIMARY KEY,
    created_date TEXT,
    currency TEXT,
    channel_type TEXT,
    channel_title TEXT,
    sales_segment TEXT,
    amount_due REAL NOT NULL DEFAULT 0,
    amount_paid REAL NOT NULL DEFAULT 0
  );
  CREATE TABLE booking_products (
    id TEXT PRIMARY KEY,
    booking_id TEXT NOT NULL,
    product_id TEXT,
    product_title TEXT,
    amount_due REAL NOT NULL DEFAULT 0,
    num_people INTEGER NOT NULL DEFAULT 0,
    status TEXT,
    start_date TEXT
  );
  CREATE TABLE sync_state (
    key TEXT PRIMARY KEY,
    value TEXT
  );
`;

/** In-memory copy of a live snapshot. Callers close it when they are done. */
export function openSnapshotDb(snap: LiveSnapshot): DatabaseSyncType {
  const d = new DatabaseSync(":memory:") as DatabaseSyncType;
  d.exec(SNAPSHOT_SCHEMA);
  const insB = d.prepare(
    `INSERT INTO bookings
       (id, created_date, currency, channel_type, channel_title, sales_segment, amount_due, amount_paid)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insP = d.prepare(
    `INSERT INTO booking_products
       (id, booking_id, product_id, product_title, amount_due, num_people, status, start_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insS = d.prepare(`INSERT INTO sync_state (key, value) VALUES (?, ?)`);
  d.exec("BEGIN");
  for (const b of snap.bookings) {
    insB.run(
      b.id, b.created_date, b.currency, b.channel_type, b.channel_title,
      b.sales_segment, b.amount_due, b.amount_paid
    );
  }
  for (const p of snap.products) {
    insP.run(
      p.id, p.booking_id, p.product_id, p.product_title,
      p.amount_due, p.num_people, p.status, p.start_date
    );
  }
  insS.run("last_sync", snap.fetchedAt);
  d.exec("COMMIT");
  return d;
}

async function readDb(): Promise<{ d: DatabaseSyncType; close: () => void }> {
  if (!isShareMode()) return { d: fileDb(), close: () => {} };
  const { loadSharedSnapshot } = await import("./bokun-live");
  const snap = await loadSharedSnapshot();
  const d = openSnapshotDb(snap);
  return { d, close: () => d.close() };
}

export type Range = { since: string; until: string }; // YYYY-MM-DD (created_date)

/**
 * 產品層狀態的判定：
 *   CONFIRMED / ARRIVED  → 算數
 *   CANCELLED / REJECTED → 不算
 * 這樣訂單數與後台「有效訂單」對得起來。若某個 booking 只有一個產品且被取消，整筆等同取消。
 */
const COUNTABLE_STATUSES = new Set(["CONFIRMED", "ARRIVED"]);

/* ------------------------------------------------------------------ */
/*  類型                                                                */
/* ------------------------------------------------------------------ */

export type KPI = {
  bookings: number;          // 有效訂單數（去重的 booking id）
  revenue: number;           // 有效產品的 amount_due 加總（USD）
  paidAmount: number;        // 實收金額（paidAmount 加總，僅計入 countable 訂單）
  people: number;            // 有效產品的人數加總
  aov: number;               // 平均訂單金額 = revenue / bookings
  cancelled: number;         // 被取消或拒絕的訂單數（拿來提醒，不計入 revenue）
};

export type DailyPoint = {
  date: string;              // YYYY-MM-DD
  bookings: number;
  revenue: number;
};

export type ProductRow = {
  productId: string;
  title: string;
  bookings: number;          // 訂單去重
  revenue: number;
  people: number;
  share: number;             // 佔總營收的 %
};

export type ChannelRow = {
  channel: string;           // 顯示用（channel_title 或 sales_segment 的中文化）
  channelType: string;       // BACKEND / OTHER / PAYMENT_LINK
  bookings: number;
  revenue: number;
  share: number;
};

export type Analysis = {
  currency: string;          // 期間內最主要的幣別（給前端動態格式化）
  kpi: KPI;
  daily: DailyPoint[];
  products: ProductRow[];    // 依 revenue 由高到低
  channels: ChannelRow[];    // 依 revenue 由高到低
};

/* ------------------------------------------------------------------ */
/*  分析                                                                */
/* ------------------------------------------------------------------ */

type BookingRow = {
  id: string;
  created_date: string | null;
  currency: string | null;
  channel_type: string | null;
  channel_title: string | null;
  sales_segment: string | null;
  amount_due: number;
  amount_paid: number;
};

type ProdRow = {
  booking_id: string;
  product_id: string | null;
  product_title: string | null;
  amount_due: number;
  num_people: number;
  status: string | null;
};

// 把 Bokun 的 channel_title 保留原文；如果只有 channel_type 就用 type 顯示。
function channelDisplay(title: string | null, type: string | null): string {
  return title || type || "（未指定通路）";
}

export function analyzeDb(d: DatabaseSyncType, range: Range): Analysis {

  // 訂單：以「建立日」落在區間內的為主體
  const bookings = d.prepare(
    `SELECT id, created_date, currency, channel_type, channel_title, sales_segment,
            amount_due, amount_paid
       FROM bookings
      WHERE created_date IS NOT NULL AND created_date BETWEEN ? AND ?`
  ).all(range.since, range.until) as BookingRow[];

  const bookingIdSet = new Set(bookings.map((b) => b.id));
  if (bookingIdSet.size === 0) {
    return {
      currency: "USD",
      kpi: { bookings: 0, revenue: 0, paidAmount: 0, people: 0, aov: 0, cancelled: 0 },
      daily: [], products: [], channels: [],
    };
  }

  // 對應這些訂單的產品明細
  const placeholders = Array.from(bookingIdSet, () => "?").join(",");
  const productRows = d.prepare(
    `SELECT booking_id, product_id, product_title, amount_due, num_people, status
       FROM booking_products
      WHERE booking_id IN (${placeholders})`
  ).all(...bookingIdSet) as ProdRow[];

  // 分兩堆：countable（計入營收）/ cancelled（只算數量提醒）
  const countableProducts = productRows.filter((p) => COUNTABLE_STATUSES.has(p.status || ""));
  const cancelledBookingIds = new Set<string>();
  // 一筆 booking 若「所有」產品都被 cancel/reject 才算取消（有些訂單 4 個產品其中 1 個被取消）。
  const bookingProductStatuses = new Map<string, string[]>();
  for (const p of productRows) {
    const arr = bookingProductStatuses.get(p.booking_id) ?? [];
    arr.push(p.status || "");
    bookingProductStatuses.set(p.booking_id, arr);
  }
  for (const [bId, statuses] of bookingProductStatuses) {
    if (statuses.every((s) => !COUNTABLE_STATUSES.has(s))) cancelledBookingIds.add(bId);
  }

  // 有效訂單 = 至少一個產品 countable 的訂單
  const activeBookingIds = new Set(countableProducts.map((p) => p.booking_id));

  const bookingsById = new Map(bookings.map((b) => [b.id, b]));

  /* KPI */
  const revenue = countableProducts.reduce((s, p) => s + (p.amount_due || 0), 0);
  const people = countableProducts.reduce((s, p) => s + (p.num_people || 0), 0);
  const paidAmount = [...activeBookingIds].reduce(
    (s, id) => s + (bookingsById.get(id)?.amount_paid || 0), 0
  );
  const kpi: KPI = {
    bookings: activeBookingIds.size,
    revenue,
    paidAmount,
    people,
    aov: activeBookingIds.size > 0 ? revenue / activeBookingIds.size : 0,
    cancelled: cancelledBookingIds.size,
  };

  /* Daily */
  const daily = new Map<string, DailyPoint>();
  // 訂單數依 booking.created_date 計
  for (const id of activeBookingIds) {
    const b = bookingsById.get(id);
    if (!b?.created_date) continue;
    const day = daily.get(b.created_date) ?? { date: b.created_date, bookings: 0, revenue: 0 };
    day.bookings += 1;
    daily.set(b.created_date, day);
  }
  // 營收也依 booking.created_date 累加（把該 booking 的 countable 產品加總）
  const revByBooking = new Map<string, number>();
  for (const p of countableProducts) {
    revByBooking.set(p.booking_id, (revByBooking.get(p.booking_id) || 0) + (p.amount_due || 0));
  }
  for (const [bId, rev] of revByBooking) {
    const b = bookingsById.get(bId);
    if (!b?.created_date) continue;
    const day = daily.get(b.created_date) ?? { date: b.created_date, bookings: 0, revenue: 0 };
    day.revenue += rev;
    daily.set(b.created_date, day);
  }
  const dailyArr = [...daily.values()].sort((a, b) => a.date.localeCompare(b.date));

  /* Product ranking */
  const byProduct = new Map<string, {
    productId: string; title: string; bookingSet: Set<string>; revenue: number; people: number;
  }>();
  for (const p of countableProducts) {
    const pid = p.product_id || "unknown";
    const cur = byProduct.get(pid) ?? {
      productId: pid,
      title: p.product_title || "（未命名產品）",
      bookingSet: new Set<string>(),
      revenue: 0,
      people: 0,
    };
    cur.bookingSet.add(p.booking_id);
    cur.revenue += p.amount_due || 0;
    cur.people += p.num_people || 0;
    byProduct.set(pid, cur);
  }
  const products: ProductRow[] = [...byProduct.values()]
    .map((p) => ({
      productId: p.productId,
      title: p.title,
      bookings: p.bookingSet.size,
      revenue: p.revenue,
      people: p.people,
      share: revenue > 0 ? (p.revenue / revenue) * 100 : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  /* Channel attribution */
  const byChannel = new Map<string, {
    channel: string; channelType: string; bookingSet: Set<string>; revenue: number;
  }>();
  for (const bId of activeBookingIds) {
    const b = bookingsById.get(bId);
    if (!b) continue;
    const key = channelDisplay(b.channel_title, b.channel_type);
    const cur = byChannel.get(key) ?? {
      channel: key, channelType: b.channel_type || "OTHER",
      bookingSet: new Set<string>(), revenue: 0,
    };
    cur.bookingSet.add(bId);
    cur.revenue += revByBooking.get(bId) || 0;
    byChannel.set(key, cur);
  }
  const channels: ChannelRow[] = [...byChannel.values()]
    .map((c) => ({
      channel: c.channel,
      channelType: c.channelType,
      bookings: c.bookingSet.size,
      revenue: c.revenue,
      share: revenue > 0 ? (c.revenue / revenue) * 100 : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  /* Currency: 期間內最主要的 */
  const currencyCount = new Map<string, number>();
  for (const b of bookings) {
    const c = (b.currency || "USD").toUpperCase();
    currencyCount.set(c, (currencyCount.get(c) ?? 0) + 1);
  }
  const currency = [...currencyCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "USD";

  return { currency, kpi, daily: dailyArr, products, channels };
}

export async function analyze(range: Range): Promise<Analysis> {
  const { d, close } = await readDb();
  try {
    return analyzeDb(d, range);
  } finally {
    close();
  }
}

/* ------------------------------------------------------------------ */
/*  月度分析（給「每月下單 vs 營收 vs 廣告花費」區塊用）                   */
/*                                                                      */
/*  兩個指標要分開：                                                     */
/*    下單金額 = 訂單「建立」那個月的金額（代表該月的銷售動能）           */
/*    營收金額 = 行程「出發」那個月的金額（代表該月會計上該認列的收入）    */
/*  同一筆單常常跨月（12 月下單、隔年 7 月出發），所以分兩張表看才準。    */
/* ------------------------------------------------------------------ */

export type MonthlyRow = {
  ym: string;          // YYYY-MM
  bookingCount: number;
  bookingAmount: number;   // USD（下單月份當下的金額）
  revenueCount: number;
  revenueAmount: number;   // USD（出發月份認列的金額）
};

/**
 * 回傳 [since, until] 區間內每個月的下單與營收數字（兩欄合在一列）。
 * - since / until 形如 "2026-01" ~ "2027-12"
 * - 以 start_date 或 created_date 落在月份內的 CONFIRMED/ARRIVED 產品為主
 * - 空月份（兩邊都是 0）也會有一列，前端自己要不要濾
 */
export function monthlyBreakdownDb(
  d: DatabaseSyncType,
  sinceYm: string,
  untilYm: string
): MonthlyRow[] {

  const byCreated = d.prepare(
    `SELECT SUBSTR(b.created_date, 1, 7) ym,
            COUNT(DISTINCT b.id) n,
            COALESCE(SUM(bp.amount_due), 0) amt
       FROM bookings b
       JOIN booking_products bp ON bp.booking_id = b.id
      WHERE b.created_date >= ? || '-01'
        AND b.created_date <  date(? || '-01', '+1 month')
        AND bp.status IN ('CONFIRMED','ARRIVED')
      GROUP BY ym`
  ).all(sinceYm, untilYm) as { ym: string; n: number; amt: number }[];

  const byStart = d.prepare(
    `SELECT SUBSTR(bp.start_date, 1, 7) ym,
            COUNT(DISTINCT bp.booking_id) n,
            COALESCE(SUM(bp.amount_due), 0) amt
       FROM booking_products bp
      WHERE bp.start_date >= ? || '-01'
        AND bp.start_date <  date(? || '-01', '+1 month')
        AND bp.status IN ('CONFIRMED','ARRIVED')
      GROUP BY ym`
  ).all(sinceYm, untilYm) as { ym: string; n: number; amt: number }[];

  const creMap = new Map(byCreated.map((r) => [r.ym, r]));
  const strMap = new Map(byStart.map((r) => [r.ym, r]));

  // 把 sinceYm..untilYm 的每個月都列出來（含兩邊都 0 的）
  const [sy, sm] = sinceYm.split("-").map(Number);
  const [uy, um] = untilYm.split("-").map(Number);
  const out: MonthlyRow[] = [];
  let y = sy, m = sm;
  while (y < uy || (y === uy && m <= um)) {
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    const c = creMap.get(ym);
    const s = strMap.get(ym);
    out.push({
      ym,
      bookingCount: c?.n ?? 0,
      bookingAmount: c?.amt ?? 0,
      revenueCount: s?.n ?? 0,
      revenueAmount: s?.amt ?? 0,
    });
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

export async function monthlyBreakdown(sinceYm: string, untilYm: string): Promise<MonthlyRow[]> {
  const { d, close } = await readDb();
  try {
    return monthlyBreakdownDb(d, sinceYm, untilYm);
  } finally {
    close();
  }
}

/** 給 UI 顯示「資料同步到什麼時候」用。 */
export function syncStatusDb(d: DatabaseSyncType) {
  const state = d.prepare("SELECT value FROM sync_state WHERE key = ?").get("last_sync") as
    | { value: string }
    | undefined;
  const agg = d.prepare(
    "SELECT COUNT(*) AS c, MIN(created_date) AS min, MAX(created_date) AS max FROM bookings"
  ).get() as { c: number; min: string | null; max: string | null };
  return {
    lastSync: state?.value ?? null,
    count: agg.c ?? 0,
    firstBooking: agg.min ?? null,
    lastBooking: agg.max ?? null,
  };
}

export async function syncStatus() {
  const { d, close } = await readDb();
  try {
    return syncStatusDb(d);
  } finally {
    close();
  }
}
