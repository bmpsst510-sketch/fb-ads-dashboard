import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";

/**
 * HQ Rental Software (CaagCRM) 的查詢層。
 *
 * 這裡完全不打 HQ 的 API —— 資料是 scripts/sync-hqrental.mjs 事先同步下來的。
 * 原因見那支腳本：這個 API 每頁 ~9.4MB 且產生一頁要 ~25 秒，全量 10+ 分鐘，
 * 且 per_page / 日期 / fields 參數一律被忽略，無法在 API 端縮小 → 只能先鏡像到本地。
 *
 * 為什麼用 process.getBuiltinModule("node:sqlite")：跟 src/lib/meepshop.ts 一樣，
 * Turbopack 會攔截 `import { DatabaseSync } from "node:sqlite"`，用這個 API 繞過。
 */
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

const DB_PATH = path.join(process.cwd(), "data", "hqrental.db");

/** 租期 ≥ 這個天數算「長期租車」。可用 .env.local 覆寫。存 days、讀時才判斷，換門檻不用重新同步。 */
export const LONGTERM_MIN_DAYS = Number(process.env.HQRENTAL_LONGTERM_MIN_DAYS || 30);

let _db: DatabaseSyncType | null = null;

function db() {
  if (!_db) {
    if (!fs.existsSync(DB_PATH)) {
      throw new Error("找不到 data/hqrental.db，請先執行：npm run sync:hqrental");
    }
    _db = new DatabaseSync(DB_PATH, { readOnly: true });
  }
  return _db;
}

export type Range = { since: string; until: string }; // YYYY-MM-DD

/**
 * 不計入營收的狀態。與 HQ 後台「本月」清單一致 —— 實測後台排除 pending 與 cancelled，
 * 只算 open / rental / completed，這樣總額才跟後台逐筆對得起來。
 */
const EXCLUDED_STATUS_LIKE = ["cancel", "void", "no.?show", "declin", "pending"];
function isCountable(status: string): boolean {
  return !new RegExp(EXCLUDED_STATUS_LIKE.join("|"), "i").test(status);
}

/* ------------------------------------------------------------------ */
/*  分析：一般 vs 長期，拆營收 / 訂單 / 地區                             */
/* ------------------------------------------------------------------ */

export type Bucket = {
  revenue: number;
  orders: number;
  totalDays: number;
  avgDays: number;
  aov: number; // 平均客單
  customers: number;
};

export type DailyPoint = {
  date: string;
  shortRevenue: number;
  longRevenue: number;
  shortOrders: number;
  longOrders: number;
};

export type RegionRow = {
  region: string;
  shortRevenue: number;
  shortOrders: number;
  longRevenue: number;
  longOrders: number;
  totalRevenue: number;
  totalOrders: number;
};

/** 租車業標準年齡分層。低於 25 通常有額外保費、25-34 是主力客群、55+ 是退休/旅遊客。 */
export const AGE_GROUP_KEYS = [
  "<25",
  "25-34",
  "35-44",
  "45-54",
  "55-64",
  "65+",
  "未知",
] as const;
export type AgeGroupKey = (typeof AGE_GROUP_KEYS)[number];

export type AgeGroupRow = {
  group: AgeGroupKey;
  shortRevenue: number;
  shortOrders: number;
  longRevenue: number;
  longOrders: number;
  totalRevenue: number;
  totalOrders: number;
  customers: number; // 該年齡層的獨立客戶數
};

/** 用「取車日 - 生日」算租車當下的年齡；避免用今日日期造成資料失真。 */
function ageAt(pickupDate: string | null, birthdate: string | null): number | null {
  if (!birthdate) return null;
  // 沒有取車日就退回用建立日；都沒有就用今天
  const ref = pickupDate ?? new Date().toISOString().slice(0, 10);
  const b = new Date(birthdate);
  const p = new Date(ref);
  if (isNaN(b.getTime()) || isNaN(p.getTime())) return null;
  let age = p.getFullYear() - b.getFullYear();
  const m = p.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && p.getDate() < b.getDate())) age--;
  // 顯而易見的壞資料（e.g. 生日在未來、或 100 歲以上）當未知處理
  if (age < 0 || age > 100) return null;
  return age;
}

function ageGroupOf(age: number | null): AgeGroupKey {
  if (age == null) return "未知";
  if (age < 25) return "<25";
  if (age < 35) return "25-34";
  if (age < 45) return "35-44";
  if (age < 55) return "45-54";
  if (age < 65) return "55-64";
  return "65+";
}

export type RentalAnalysis = {
  thresholdDays: number;
  currency: string; // 期間內最主要的幣別（給前端格式化）
  short: Bucket;
  long: Bucket;
  daily: DailyPoint[];
  regions: RegionRow[];
  ageGroups: AgeGroupRow[];
  totalReservations: number;
};

type Row = {
  date: string | null; // 建立日（created_date）
  pickup_date: string | null;
  days: number;
  revenue: number;
  currency: string | null;
  region: string | null;
  status: string;
  customer_id: string | null;
  birthdate: string | null;
};

function emptyBucket() {
  return {
    revenue: 0,
    orders: 0,
    totalDays: 0,
    avgDays: 0,
    aov: 0,
    customers: 0,
    customerSet: new Set<string>(),
  };
}

/**
 * 以「建立日（訂單成立日）」落在 range 內、且狀態計入營收的預約來分析。
 * 為什麼用建立日：要跟 HQ 後台的「本月」對得起來 —— 後台是用訂單建立日在篩，
 * 不是取車日（實測逐筆吻合）。取車日會把未來月份才出車的預付單也算進本月。
 */
export function analyze(range: Range): RentalAnalysis {
  const threshold = LONGTERM_MIN_DAYS;

  const rows = db()
    .prepare(
      `SELECT created_date AS date, pickup_date, days, revenue, currency, region, status, customer_id, birthdate
       FROM reservations
       WHERE created_date IS NOT NULL AND created_date BETWEEN ? AND ?`
    )
    .all(range.since, range.until) as Row[];

  const short = emptyBucket();
  const long = emptyBucket();
  const daily = new Map<string, DailyPoint>();
  const regions = new Map<string, RegionRow>();
  const ages = new Map<AgeGroupKey, AgeGroupRow & { _customers: Set<string> }>();
  for (const g of AGE_GROUP_KEYS) {
    ages.set(g, {
      group: g, shortRevenue: 0, shortOrders: 0, longRevenue: 0, longOrders: 0,
      totalRevenue: 0, totalOrders: 0, customers: 0, _customers: new Set(),
    });
  }
  const currencyCount = new Map<string, number>();
  let counted = 0;

  for (const r of rows) {
    if (!isCountable(r.status)) continue;
    counted++;

    const isLong = r.days >= threshold;
    const region = r.region || "（未指定據點）";
    if (r.currency) currencyCount.set(r.currency, (currencyCount.get(r.currency) ?? 0) + 1);

    const b = isLong ? long : short;
    b.revenue += r.revenue;
    b.orders += 1;
    b.totalDays += r.days;
    if (r.customer_id) b.customerSet.add(r.customer_id);

    const day = daily.get(r.date!) ?? {
      date: r.date!,
      shortRevenue: 0,
      longRevenue: 0,
      shortOrders: 0,
      longOrders: 0,
    };
    if (isLong) {
      day.longRevenue += r.revenue;
      day.longOrders += 1;
    } else {
      day.shortRevenue += r.revenue;
      day.shortOrders += 1;
    }
    daily.set(r.date!, day);

    const reg = regions.get(region) ?? {
      region,
      shortRevenue: 0,
      shortOrders: 0,
      longRevenue: 0,
      longOrders: 0,
      totalRevenue: 0,
      totalOrders: 0,
    };
    if (isLong) {
      reg.longRevenue += r.revenue;
      reg.longOrders += 1;
    } else {
      reg.shortRevenue += r.revenue;
      reg.shortOrders += 1;
    }
    reg.totalRevenue += r.revenue;
    reg.totalOrders += 1;
    regions.set(region, reg);

    // 年齡層：以「取車日」當時的年齡分組，未知就歸「未知」
    const group = ageGroupOf(ageAt(r.pickup_date, r.birthdate));
    const ag = ages.get(group)!;
    if (isLong) { ag.longRevenue += r.revenue; ag.longOrders += 1; }
    else { ag.shortRevenue += r.revenue; ag.shortOrders += 1; }
    ag.totalRevenue += r.revenue;
    ag.totalOrders += 1;
    if (r.customer_id) ag._customers.add(r.customer_id);
  }

  const finish = (b: ReturnType<typeof emptyBucket>): Bucket => ({
    revenue: b.revenue,
    orders: b.orders,
    totalDays: b.totalDays,
    avgDays: b.orders > 0 ? b.totalDays / b.orders : 0,
    aov: b.orders > 0 ? b.revenue / b.orders : 0,
    customers: b.customerSet.size,
  });

  const currency =
    [...currencyCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "usd";

  const ageGroups: AgeGroupRow[] = AGE_GROUP_KEYS.map((g) => {
    const a = ages.get(g)!;
    return {
      group: a.group,
      shortRevenue: a.shortRevenue,
      shortOrders: a.shortOrders,
      longRevenue: a.longRevenue,
      longOrders: a.longOrders,
      totalRevenue: a.totalRevenue,
      totalOrders: a.totalOrders,
      customers: a._customers.size,
    };
  });

  return {
    thresholdDays: threshold,
    currency,
    short: finish(short),
    long: finish(long),
    daily: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)),
    regions: [...regions.values()].sort((a, b) => b.totalRevenue - a.totalRevenue),
    ageGroups,
    totalReservations: counted,
  };
}

export function rentalAnalysis(range: Range): RentalAnalysis {
  return analyze(range);
}

/* ------------------------------------------------------------------ */
/*  FB 廣告花費（HQ Rental 專用帳號，排除 Alaska 活動，TWD → USD）        */
/* ------------------------------------------------------------------ */

const FB_ACCOUNT = process.env.HQRENTAL_FB_ACCOUNT_ID || "";
const FB_EXCLUDE = process.env.HQRENTAL_FB_EXCLUDE_CAMPAIGN_KEYWORD || "";
const USD_TO_TWD = Number(process.env.HQRENTAL_USD_TO_TWD || 32);

export type FbSpend = {
  /** 期間內的日→USD 花費（已排除 Alaska、已換算）。key = YYYY-MM-DD */
  byDate: Map<string, number>;
  /** 期間內的美金總花費 */
  totalUsd: number;
  /** 期間內的台幣總花費（給明細參考） */
  totalTwd: number;
  /** 排除掉幾個活動、被排除的總花費 TWD */
  excludedCampaigns: number;
  excludedTwd: number;
  /** 這次用的匯率（讓 UI 誠實顯示） */
  usdToTwd: number;
};

/** 抓 HQ Rental FB 帳號的每日花費，排除 Alaska 活動，換算成 USD。 */
export async function fbSpend(range: Range): Promise<FbSpend | null> {
  if (!FB_ACCOUNT) return null;

  // 動態 import 避免在無 FB token 的情境下拖累 SSR
  const { fetchInsights } = await import("./fb");

  // level=campaign + time_increment=1 → 一筆一筆 (活動 × 日)。方便按活動名過濾。
  const rows = await fetchInsights({
    since: range.since,
    until: range.until,
    level: "campaign",
    timeIncrement: "1",
    accountId: FB_ACCOUNT,
  });

  const re = FB_EXCLUDE ? new RegExp(FB_EXCLUDE, "i") : null;
  const byDate = new Map<string, number>();
  const excludedNames = new Set<string>();
  let totalTwd = 0;
  let excludedTwd = 0;

  for (const r of rows) {
    const twd = r.spend || 0;
    if (re && r.campaign_name && re.test(r.campaign_name)) {
      excludedNames.add(r.campaign_name);
      excludedTwd += twd;
      continue;
    }
    totalTwd += twd;
    const d = String(r.date_start || "").slice(0, 10);
    if (!d) continue;
    // TWD → USD
    const usd = USD_TO_TWD > 0 ? twd / USD_TO_TWD : 0;
    byDate.set(d, (byDate.get(d) ?? 0) + usd);
  }

  return {
    byDate,
    totalUsd: USD_TO_TWD > 0 ? totalTwd / USD_TO_TWD : 0,
    totalTwd,
    excludedCampaigns: excludedNames.size,
    excludedTwd,
    usdToTwd: USD_TO_TWD,
  };
}

/** 資料狀態：讓 UI 誠實顯示「資料同步到什麼時候、涵蓋哪段」。 */
export function syncStatus() {
  const state = db().prepare("SELECT value FROM sync_state WHERE key = ?").get(
    "reservations_last_sync"
  ) as { value: string } | undefined;
  const agg = db()
    .prepare(
      "SELECT COUNT(*) AS c, MIN(pickup_date) AS min, MAX(pickup_date) AS max FROM reservations"
    )
    .get() as { c: number; min: string | null; max: string | null };
  return {
    lastSync: state?.value ?? null,
    count: agg.c ?? 0,
    firstPickup: agg.min ?? null,
    lastPickup: agg.max ?? null,
  };
}
