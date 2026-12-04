import fs from "node:fs";
import path from "node:path";
import { brandOf, categoryOf, modelsOf, GENERIC_BRAND } from "./brands";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";

/**
 * 為什麼不直接 `import { DatabaseSync } from "node:sqlite"`：
 * Turbopack（Next 16.2.3）會把它當外部模組，然後在 ESM 環境用 require 載入 →
 * `ReferenceError: require is not defined`。改用 createRequire 也會被靜態分析攔截 →
 * `Unsupported external type Url for commonjs reference`。
 *
 * process.getBuiltinModule() 是 Node 22.3+ 專為這個情境提供的 API：
 * 直接取內建模組，不經過模組解析，打包器攔不到。
 */
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

/**
 * meepShop 本地鏡像的查詢層。
 *
 * 這裡完全不打 meepShop API —— 資料是 scripts/sync-meepshop.mjs 事先同步下來的。
 * 原因見那支腳本的註解：Open API 有複雜度限流，全量 46,000+ 筆訂單無法即時查。
 */

const DB_PATH = path.join(process.cwd(), "data", "meepshop.db");

let _db: DatabaseSyncType | null = null;

function db() {
  if (!_db) {
    if (!fs.existsSync(DB_PATH)) {
      throw new Error(
        "找不到 data/meepshop.db，請先執行：npm run sync:meepshop:full"
      );
    }
    _db = new DatabaseSync(DB_PATH, { readOnly: true });
  }
  return _db;
}

/** 不計入業績的訂單狀態。取消與退貨不該算成商品成效。 */
const EXCLUDED_STATUS = ["CANCELED", "RETURN"];

function statusFilter(includeCanceled: boolean) {
  return includeCanceled
    ? ""
    : `AND o.status NOT IN (${EXCLUDED_STATUS.map(() => "?").join(",")})`;
}

function statusParams(includeCanceled: boolean) {
  return includeCanceled ? [] : EXCLUDED_STATUS;
}

export type Range = { since: string; until: string };

/** since/until 是 YYYY-MM-DD（本地日期）；DB 存的是 UTC ISO 字串。 */
function rangeParams({ since, until }: Range) {
  return [`${since}T00:00:00.000Z`, `${until}T23:59:59.999Z`];
}

/* ------------------------------------------------------------------ */
/*  A. 商品成效                                                        */
/* ------------------------------------------------------------------ */

export type ProductRow = {
  productId: string | null;
  title: string;
  sku: string | null;
  tags: string[];
  revenue: number;
  originalRevenue: number;
  discount: number;
  discountRate: number;
  quantity: number;
  orders: number;
  buyers: number;
  asp: number;
  revenuePerOrder: number;
  /**
   * 庫存刻意不做加總。這間店有商品帶 48 個款式、且不少款式庫存填 999
   * （等同「不限量」的慣例值），加總出來是個沒有意義的大數字。
   * 改成回報「幾個款式 / 幾個缺貨 / 最低庫存」，最低庫存才是真正的瓶頸。
   */
  variantCount: number;
  outOfStock: number;
  minStock: number | null;
  retailPrice: number | null;
  repeatBuyers: number;
  repeatRate: number;
  /** 只有「依品牌」分組才有：這個品牌底下有幾個商品 */
  productCount?: number;
};

export function productPerformance(
  range: Range,
  opts: { includeCanceled?: boolean; groupBy?: "product" | "sku" } = {}
): ProductRow[] {
  const includeCanceled = opts.includeCanceled ?? false;
  const bySku = opts.groupBy === "sku";
  const key = bySku ? "li.sku" : "COALESCE(li.product_id, li.title)";

  const rows = db()
    .prepare(
      `
      SELECT
        ${key}                                       AS group_key,
        MAX(li.product_id)                           AS product_id,
        MAX(li.product_title)                        AS product_title,
        MAX(li.title)                                AS line_title,
        MAX(li.sku)                                  AS sku,
        MAX(li.product_tags)                         AS tags,
        SUM(li.total_price)                          AS revenue,
        SUM(li.original_total_price)                 AS original_revenue,
        SUM(li.quantity)                             AS quantity,
        COUNT(DISTINCT li.order_number)              AS orders,
        COUNT(DISTINCT o.shopper_id)                 AS buyers
      FROM line_items li
      JOIN orders o ON o.order_number = li.order_number
      WHERE o.created_at BETWEEN ? AND ?
        ${statusFilter(includeCanceled)}
      GROUP BY group_key
      ORDER BY revenue DESC
      `
    )
    .all(...rangeParams(range), ...statusParams(includeCanceled)) as any[];

  // 庫存與定價來自 variants / products，跟訂單是不同的表
  type StockInfo = { variantCount: number; outOfStock: number; minStock: number | null; price: number | null };

  const STOCK_SELECT = `
    COUNT(*)                                        AS variant_count,
    SUM(CASE WHEN COALESCE(stock,0) = 0 THEN 1 ELSE 0 END) AS out_of_stock,
    MIN(COALESCE(stock,0))                          AS min_stock,
    MAX(retail_price)                               AS price
  `;

  const toInfo = (v: any): StockInfo => ({
    variantCount: v.variant_count ?? 0,
    outOfStock: v.out_of_stock ?? 0,
    minStock: v.min_stock ?? null,
    price: v.price ?? null,
  });

  const stockByProduct = new Map<string, StockInfo>();
  for (const v of db()
    .prepare(`SELECT product_id, ${STOCK_SELECT} FROM variants GROUP BY product_id`)
    .all() as any[]) {
    if (v.product_id) stockByProduct.set(v.product_id, toInfo(v));
  }

  const stockBySku = new Map<string, StockInfo>();
  for (const v of db()
    .prepare(`SELECT sku, ${STOCK_SELECT} FROM variants WHERE sku IS NOT NULL GROUP BY sku`)
    .all() as any[]) {
    stockBySku.set(v.sku, toInfo(v));
  }

  // 回購：同一個買家在期間內買過這個商品 2 次以上（以訂單計）
  const repeatRows = db()
    .prepare(
      `
      SELECT group_key, COUNT(*) AS repeat_buyers FROM (
        SELECT ${key} AS group_key, o.shopper_id, COUNT(DISTINCT li.order_number) AS c
        FROM line_items li
        JOIN orders o ON o.order_number = li.order_number
        WHERE o.created_at BETWEEN ? AND ?
          AND o.shopper_id IS NOT NULL
          ${statusFilter(includeCanceled)}
        GROUP BY group_key, o.shopper_id
        HAVING c > 1
      )
      GROUP BY group_key
      `
    )
    .all(...rangeParams(range), ...statusParams(includeCanceled)) as any[];
  const repeatMap = new Map(repeatRows.map((r) => [r.group_key, r.repeat_buyers as number]));

  return rows.map((r) => {
    const revenue = r.revenue ?? 0;
    const originalRevenue = r.original_revenue ?? 0;
    const discount = originalRevenue - revenue;
    const stockInfo = bySku
      ? stockBySku.get(r.sku)
      : r.product_id
        ? stockByProduct.get(r.product_id)
        : undefined;
    const repeatBuyers = repeatMap.get(r.group_key) ?? 0;

    let tags: string[] = [];
    try {
      tags = r.tags ? JSON.parse(r.tags) : [];
    } catch {
      tags = [];
    }

    return {
      productId: r.product_id ?? null,
      title: r.product_title || r.line_title || "(未命名)",
      sku: r.sku ?? null,
      tags,
      revenue,
      originalRevenue,
      discount,
      discountRate: originalRevenue > 0 ? (discount / originalRevenue) * 100 : 0,
      quantity: r.quantity ?? 0,
      orders: r.orders ?? 0,
      buyers: r.buyers ?? 0,
      asp: r.quantity > 0 ? revenue / r.quantity : 0,
      revenuePerOrder: r.orders > 0 ? revenue / r.orders : 0,
      variantCount: stockInfo?.variantCount ?? 0,
      outOfStock: stockInfo?.outOfStock ?? 0,
      minStock: stockInfo?.minStock ?? null,
      retailPrice: stockInfo?.price ?? null,
      repeatBuyers,
      repeatRate: r.buyers > 0 ? (repeatBuyers / r.buyers) * 100 : 0,
    };
  });
}

/**
 * 依車廠品牌聚合。
 *
 * 為什麼不在 SQL 做：品牌藏在 JSON 標籤陣列裡，SQL 無法乾淨地拆。
 * 所以拉出「商品 × 訂單」層級的明細再於 JS 收斂 —— 這樣訂單數與買家數
 * 才是正確的**去重**計數。若改成把各商品的 orders/buyers 相加，
 * 一張訂單買了同品牌兩個商品就會被算成兩筆，數字會膨脹。
 */
export function brandPerformance(
  range: Range,
  opts: { includeCanceled?: boolean } = {}
): ProductRow[] {
  const includeCanceled = opts.includeCanceled ?? false;

  const rows = db()
    .prepare(
      `
      SELECT
        li.product_id                   AS product_id,
        MAX(li.product_tags)            AS tags,
        li.order_number                 AS order_number,
        o.shopper_id                    AS shopper_id,
        SUM(li.total_price)             AS revenue,
        SUM(li.original_total_price)    AS original_revenue,
        SUM(li.quantity)                AS quantity
      FROM line_items li
      JOIN orders o ON o.order_number = li.order_number
      WHERE o.created_at BETWEEN ? AND ?
        ${statusFilter(includeCanceled)}
      GROUP BY li.product_id, li.order_number, o.shopper_id
      `
    )
    .all(...rangeParams(range), ...statusParams(includeCanceled)) as any[];

  type Acc = {
    revenue: number;
    originalRevenue: number;
    quantity: number;
    orders: Set<string>;
    products: Set<string>;
    /** shopper → 他在這個品牌下的訂單集合，用來算回購 */
    shopperOrders: Map<string, Set<string>>;
  };

  const acc = new Map<string, Acc>();

  for (const r of rows) {
    let tags: string[] = [];
    try {
      tags = r.tags ? JSON.parse(r.tags) : [];
    } catch {
      tags = [];
    }
    const brand = brandOf(tags);

    let e = acc.get(brand);
    if (!e) {
      e = {
        revenue: 0, originalRevenue: 0, quantity: 0,
        orders: new Set(), products: new Set(), shopperOrders: new Map(),
      };
      acc.set(brand, e);
    }

    e.revenue += r.revenue ?? 0;
    e.originalRevenue += r.original_revenue ?? 0;
    e.quantity += r.quantity ?? 0;
    e.orders.add(r.order_number);
    if (r.product_id) e.products.add(r.product_id);
    if (r.shopper_id) {
      let s = e.shopperOrders.get(r.shopper_id);
      if (!s) { s = new Set(); e.shopperOrders.set(r.shopper_id, s); }
      s.add(r.order_number);
    }
  }

  return [...acc.entries()]
    .map(([brand, e]) => {
      const buyers = e.shopperOrders.size;
      let repeatBuyers = 0;
      for (const orders of e.shopperOrders.values()) if (orders.size > 1) repeatBuyers++;
      const discount = e.originalRevenue - e.revenue;
      const orders = e.orders.size;

      return {
        productId: null,
        title: brand,
        sku: null,
        tags: [],
        revenue: e.revenue,
        originalRevenue: e.originalRevenue,
        discount,
        discountRate: e.originalRevenue > 0 ? (discount / e.originalRevenue) * 100 : 0,
        quantity: e.quantity,
        orders,
        buyers,
        asp: e.quantity > 0 ? e.revenue / e.quantity : 0,
        revenuePerOrder: orders > 0 ? e.revenue / orders : 0,
        // 庫存指標對品牌層級沒有意義，不提供
        variantCount: 0,
        outOfStock: 0,
        minStock: null,
        retailPrice: null,
        repeatBuyers,
        repeatRate: buyers > 0 ? (repeatBuyers / buyers) * 100 : 0,
        productCount: e.products.size,
      } satisfies ProductRow;
    })
    .sort((a, b) => b.revenue - a.revenue);
}

/** 依商品標籤聚合（你的 tags 是車型／車系，這是後台看不到的切角）。 */
export function tagPerformance(
  range: Range,
  opts: { includeCanceled?: boolean } = {}
) {
  const products = productPerformance(range, opts);
  const map = new Map<string, { tag: string; revenue: number; quantity: number; orders: number; products: Set<string> }>();

  for (const p of products) {
    for (const tag of p.tags.length ? p.tags : ["(無標籤)"]) {
      let e = map.get(tag);
      if (!e) {
        e = { tag, revenue: 0, quantity: 0, orders: 0, products: new Set() };
        map.set(tag, e);
      }
      e.revenue += p.revenue;
      e.quantity += p.quantity;
      e.orders += p.orders;
      e.products.add(p.title);
    }
  }

  return [...map.values()]
    .map((e) => ({ tag: e.tag, revenue: e.revenue, quantity: e.quantity, orders: e.orders, productCount: e.products.size }))
    .sort((a, b) => b.revenue - a.revenue);
}

/* ------------------------------------------------------------------ */
/*  每日營收（給趨勢圖 / 跟廣告花費混合）                                */
/* ------------------------------------------------------------------ */

export type DailyRow = {
  date: string;
  revenue: number;
  orders: number;
  units: number;
  buyers: number;
  aov: number;
  /** 訂單層級折扣（免運門檻、折價券）。這間店的折扣幾乎都在這層，不在商品明細上。 */
  discount: number;
};

export function dailyRevenue(
  range: Range,
  opts: { includeCanceled?: boolean } = {}
): DailyRow[] {
  const includeCanceled = opts.includeCanceled ?? false;
  const rows = db()
    .prepare(
      `
      SELECT
        substr(o.created_at, 1, 10)      AS date,
        SUM(o.total_price)               AS revenue,
        COUNT(*)                         AS orders,
        COUNT(DISTINCT o.shopper_id)     AS buyers
      FROM orders o
      WHERE o.created_at BETWEEN ? AND ?
        ${statusFilter(includeCanceled)}
      GROUP BY date
      ORDER BY date
      `
    )
    .all(...rangeParams(range), ...statusParams(includeCanceled)) as any[];

  const units = new Map<string, number>();
  for (const u of db()
    .prepare(
      `SELECT substr(li.order_created_at, 1, 10) AS date, SUM(li.quantity) AS units
       FROM line_items li
       JOIN orders o ON o.order_number = li.order_number
       WHERE li.order_created_at BETWEEN ? AND ?
         ${statusFilter(includeCanceled)}
       GROUP BY date`
    )
    .all(...rangeParams(range), ...statusParams(includeCanceled)) as any[]) {
    units.set(u.date, u.units);
  }

  const discounts = new Map<string, number>();
  for (const d of db()
    .prepare(
      `SELECT substr(o.created_at, 1, 10) AS date, SUM(od.discount_price) AS discount
       FROM order_discounts od
       JOIN orders o ON o.order_number = od.order_number
       WHERE o.created_at BETWEEN ? AND ?
         ${statusFilter(includeCanceled)}
       GROUP BY date`
    )
    .all(...rangeParams(range), ...statusParams(includeCanceled)) as any[]) {
    discounts.set(d.date, d.discount);
  }

  return rows.map((r) => ({
    date: r.date,
    revenue: r.revenue ?? 0,
    orders: r.orders ?? 0,
    units: units.get(r.date) ?? 0,
    buyers: r.buyers ?? 0,
    aov: r.orders > 0 ? r.revenue / r.orders : 0,
    discount: discounts.get(r.date) ?? 0,
  }));
}

/** 折扣活動排行（訂單層級）。免運門檻通常是這裡最大的一筆支出。 */
export function discountBreakdown(
  range: Range,
  opts: { includeCanceled?: boolean } = {}
) {
  const includeCanceled = opts.includeCanceled ?? false;
  return db()
    .prepare(
      `
      SELECT
        COALESCE(od.title, '(未命名)') AS title,
        od.target_type                 AS targetType,
        COUNT(*)                       AS uses,
        SUM(od.discount_price)         AS amount
      FROM order_discounts od
      JOIN orders o ON o.order_number = od.order_number
      WHERE o.created_at BETWEEN ? AND ?
        ${statusFilter(includeCanceled)}
      GROUP BY title, targetType
      ORDER BY amount DESC
      `
    )
    .all(...rangeParams(range), ...statusParams(includeCanceled)) as any[];
}

/* ------------------------------------------------------------------ */
/*  B. 廣告 × 實際成交（靠 GA4 transactionId = meepShop orderNumber）    */
/* ------------------------------------------------------------------ */

export type ChannelRow = {
  key: string;
  source: string;
  medium: string;
  campaign: string;
  revenue: number;
  orders: number;
  units: number;
  aov: number;
};

export function revenueByChannel(
  range: Range,
  groupBy: "sourceMedium" | "campaign" | "source",
  opts: { includeCanceled?: boolean } = {}
): ChannelRow[] {
  const includeCanceled = opts.includeCanceled ?? false;
  const keyExpr =
    groupBy === "campaign"
      ? "a.campaign"
      : groupBy === "source"
        ? "a.source"
        : "a.source || ' / ' || a.medium";

  const rows = db()
    .prepare(
      `
      SELECT
        ${keyExpr}                    AS key,
        MAX(a.source)                 AS source,
        MAX(a.medium)                 AS medium,
        MAX(a.campaign)               AS campaign,
        SUM(o.total_price)            AS revenue,
        COUNT(*)                      AS orders
      FROM orders o
      JOIN attribution a ON a.order_number = o.order_number
      WHERE o.created_at BETWEEN ? AND ?
        ${statusFilter(includeCanceled)}
      GROUP BY key
      ORDER BY revenue DESC
      `
    )
    .all(...rangeParams(range), ...statusParams(includeCanceled)) as any[];

  const units = db()
    .prepare(
      `
      SELECT ${keyExpr} AS key, SUM(li.quantity) AS units
      FROM line_items li
      JOIN orders o ON o.order_number = li.order_number
      JOIN attribution a ON a.order_number = o.order_number
      WHERE o.created_at BETWEEN ? AND ?
        ${statusFilter(includeCanceled)}
      GROUP BY key
      `
    )
    .all(...rangeParams(range), ...statusParams(includeCanceled)) as any[];
  const unitMap = new Map(units.map((u) => [u.key, u.units as number]));

  return rows.map((r) => ({
    key: r.key ?? "(未知)",
    source: r.source ?? "",
    medium: r.medium ?? "",
    campaign: r.campaign ?? "",
    revenue: r.revenue ?? 0,
    orders: r.orders ?? 0,
    units: unitMap.get(r.key) ?? 0,
    aov: r.orders > 0 ? r.revenue / r.orders : 0,
  }));
}

/** 某個來源／廣告活動實際賣出了哪些商品 —— 三個後台都看不到的東西。 */
export function productsByChannel(
  range: Range,
  filter: { source?: string; medium?: string; campaign?: string },
  opts: { includeCanceled?: boolean; limit?: number } = {}
) {
  const includeCanceled = opts.includeCanceled ?? false;
  const conds: string[] = [];
  const params: any[] = [];
  if (filter.source) { conds.push("a.source = ?"); params.push(filter.source); }
  if (filter.medium) { conds.push("a.medium = ?"); params.push(filter.medium); }
  if (filter.campaign) { conds.push("a.campaign = ?"); params.push(filter.campaign); }

  return db()
    .prepare(
      `
      SELECT
        COALESCE(li.product_title, li.title)  AS title,
        MAX(li.sku)                           AS sku,
        SUM(li.total_price)                   AS revenue,
        SUM(li.quantity)                      AS quantity,
        COUNT(DISTINCT li.order_number)       AS orders
      FROM line_items li
      JOIN orders o      ON o.order_number = li.order_number
      JOIN attribution a ON a.order_number = o.order_number
      WHERE o.created_at BETWEEN ? AND ?
        ${statusFilter(includeCanceled)}
        ${conds.length ? "AND " + conds.join(" AND ") : ""}
      GROUP BY title
      ORDER BY revenue DESC
      LIMIT ?
      `
    )
    .all(
      ...rangeParams(range),
      ...statusParams(includeCanceled),
      ...params,
      opts.limit ?? 50
    ) as any[];
}

export type ChannelBrandRow = {
  brand: string;
  revenue: number;
  quantity: number;
  orders: number;
};

/**
 * 依車廠品牌聚合銷售 —— 可選擇只看某個通路帶進來的。
 *
 * 跟 `brandPerformance` 的差別：那支是給「商品成效」頁看整體經營的（含回購、
 * 折扣率等指標），這支只回營收／件數／訂單，但能用 source/medium/campaign 篩，
 * 回答「這個通路賣的是哪些車的架子」。
 *
 * 沒帶 filter 時不 JOIN attribution —— 這樣看到的是**全部訂單**的品牌分佈，
 * 跟頁面上的「實際營收」對得起來；帶了 filter 才 JOIN，範圍限縮成已歸因訂單。
 * 兩者的母體不同，呼叫端要把這件事說清楚，不然會以為數字兜不攏。
 */
export function brandsByChannel(
  range: Range,
  filter: { source?: string; medium?: string; campaign?: string } = {},
  opts: { includeCanceled?: boolean } = {}
): ChannelBrandRow[] {
  const includeCanceled = opts.includeCanceled ?? false;

  const conds: string[] = [];
  const params: string[] = [];
  if (filter.source) { conds.push("a.source = ?"); params.push(filter.source); }
  if (filter.medium) { conds.push("a.medium = ?"); params.push(filter.medium); }
  if (filter.campaign) { conds.push("a.campaign = ?"); params.push(filter.campaign); }
  const scoped = conds.length > 0;

  const rows = db()
    .prepare(
      `
      SELECT
        li.product_tags    AS tags,
        li.sku             AS sku,
        li.order_number    AS order_number,
        li.total_price     AS revenue,
        li.quantity        AS quantity
      FROM line_items li
      JOIN orders o ON o.order_number = li.order_number
      ${scoped ? "JOIN attribution a ON a.order_number = o.order_number" : ""}
      WHERE o.created_at BETWEEN ? AND ?
        ${statusFilter(includeCanceled)}
        ${scoped ? "AND " + conds.join(" AND ") : ""}
      `
    )
    .all(...rangeParams(range), ...statusParams(includeCanceled), ...params) as unknown as {
      tags: string | null;
      sku: string | null;
      order_number: string;
      revenue: number | null;
      quantity: number | null;
    }[];

  const acc = new Map<string, { revenue: number; quantity: number; orders: Set<string> }>();

  for (const r of rows) {
    let tags: string[] = [];
    try {
      tags = r.tags ? JSON.parse(r.tags) : [];
    } catch {
      tags = [];
    }
    const brand = categoryOf(tags, r.sku);

    let e = acc.get(brand);
    if (!e) {
      e = { revenue: 0, quantity: 0, orders: new Set() };
      acc.set(brand, e);
    }
    e.revenue += r.revenue ?? 0;
    e.quantity += r.quantity ?? 0;
    e.orders.add(r.order_number);
  }

  return [...acc.entries()]
    .map(([brand, e]) => ({
      brand,
      revenue: e.revenue,
      quantity: e.quantity,
      orders: e.orders.size,
    }))
    .sort((a, b) => b.revenue - a.revenue);
}

/* ------------------------------------------------------------------ */
/*  E. 車系 × 通路（廣告素材分析用）                                        */
/* ------------------------------------------------------------------ */

/**
 * 通路分群 —— 比 source/medium 粗，但這是「要不要補素材」需要的顆粒度。
 *
 * 關鍵區分是「Meta 付費」與「社群自然」：
 * `facebook / ads` 是廣告帶進來的，`l.facebook.com / referral` 是有人分享貼文
 * 或社團連結進來的。後者是**沒花錢就存在的需求**，正是補素材的訊號。
 */
export type Channel =
  | "Meta 付費"
  | "Google 付費"
  | "社群自然"
  | "搜尋自然"
  | "直接/其他"
  | "未歸因";

export function channelOf(source: string | null, medium: string | null): Channel {
  const s = (source ?? "").toLowerCase();
  const m = (medium ?? "").toLowerCase();
  const metaSource = /facebook|instagram|^fb$|^ig$/.test(s);
  const paidMedium = /ads|paid|cpc|ppc/.test(m);

  if (metaSource && paidMedium) return "Meta 付費";
  if (/^google$/.test(s) && paidMedium) return "Google 付費";
  if (metaSource) return "社群自然"; // referral / social：分享、社團、限動
  if (/organic/.test(m)) return "搜尋自然";
  return "直接/其他";
}

export type ModelGapRow = {
  key: string;
  brand: string;
  model: string;
  revenue: number;
  quantity: number;
  orders: number;
  aov: number;
  /** 各通路營收，key 是 Channel */
  byChannel: Record<Channel, number>;
  /** Meta 付費 ÷ 已歸因營收（未歸因不列入分母，否則會低估） */
  metaShare: number;
  /** (Meta + Google) ÷ 已歸因營收 */
  paidShare: number;
  /** 已歸因營收扣掉 Meta 帶來的部分 —— 「需求存在，但不是 Meta 促成的」那塊 */
  unmetRevenue: number;
};

const EMPTY_CHANNELS = (): Record<Channel, number> => ({
  "Meta 付費": 0,
  "Google 付費": 0,
  社群自然: 0,
  搜尋自然: 0,
  "直接/其他": 0,
  未歸因: 0,
});

/**
 * 每個車系的營收怎麼從各通路進來的。
 *
 * ⚠️ 跟 brandPerformance 一樣，車系藏在 JSON 標籤陣列裡，**不能在 SQL 分組**，
 * 要拉出「商品 × 訂單」明細後在 JS 收斂。訂單數一樣要用 Set 去重
 * （一張單買同車系兩個商品不能算兩筆）。
 *
 * ⚠️ 一個商品可以掛多個車系標籤，那筆營收會**同時計入多個車系**。
 * 所以車系營收加總會大於實際總營收 —— 這是刻意的，這頁問的是
 * 「這個車系的池子有多大」，不是要跟總營收對帳。
 */
export function modelChannelGap(
  range: Range,
  opts: { includeCanceled?: boolean; minRevenue?: number } = {}
): ModelGapRow[] {
  const includeCanceled = opts.includeCanceled ?? false;
  const minRevenue = opts.minRevenue ?? 0;

  const rows = db()
    .prepare(
      `
      SELECT
        li.order_number              AS order_number,
        MAX(li.product_tags)         AS tags,
        SUM(li.total_price)          AS revenue,
        SUM(li.quantity)             AS quantity,
        a.source                     AS source,
        a.medium                     AS medium
      FROM line_items li
      JOIN orders o ON o.order_number = li.order_number
      LEFT JOIN attribution a ON a.order_number = li.order_number
      WHERE o.created_at BETWEEN ? AND ?
        ${statusFilter(includeCanceled)}
      GROUP BY li.order_number, li.product_id
      `
    )
    .all(...rangeParams(range), ...statusParams(includeCanceled)) as any[];

  type Acc = {
    /** 車系名稱的各種寫法 → 營收，用來挑一個顯示用的拼法 */
    spellings: Map<string, number>;
    /** 品牌 → 營收。同一台車可能被標成不同品牌（有些商品漏掛品牌標籤
     *  就會落到「通用配件」），取營收最高的非通用品牌當標籤 */
    brands: Map<string, number>;
    revenue: number;
    quantity: number;
    orders: Set<string>;
    byChannel: Record<Channel, number>;
  };
  // key 用小寫車系名 —— 不含品牌。同一台 Focus 不管被標成 Ford 還是漏標，
  // 都該是同一列；分開會讓「有沒有素材」判斷錯。
  const acc = new Map<string, Acc>();

  for (const r of rows) {
    let tags: string[] = [];
    try {
      tags = r.tags ? JSON.parse(r.tags) : [];
    } catch {
      tags = [];
    }
    const models = modelsOf(tags);
    if (!models.length) continue;

    const brand = brandOf(tags);
    // source 是 null 代表這筆訂單 GA4 沒對到，不能當成「直接流量」
    const channel: Channel = r.source ? channelOf(r.source, r.medium) : "未歸因";

    for (const model of models) {
      const key = model.toLowerCase();
      let e = acc.get(key);
      if (!e) {
        e = {
          spellings: new Map(),
          brands: new Map(),
          revenue: 0,
          quantity: 0,
          orders: new Set(),
          byChannel: EMPTY_CHANNELS(),
        };
        acc.set(key, e);
      }
      const revenue = r.revenue ?? 0;
      e.spellings.set(model, (e.spellings.get(model) ?? 0) + revenue);
      e.brands.set(brand, (e.brands.get(brand) ?? 0) + revenue);
      e.revenue += revenue;
      e.quantity += r.quantity ?? 0;
      e.orders.add(r.order_number);
      e.byChannel[channel] += revenue;
    }
  }

  const pickTop = (m: Map<string, number>, exclude?: string) => {
    const entries = [...m.entries()].sort((a, b) => b[1] - a[1]);
    return entries.find(([k]) => k !== exclude)?.[0] ?? entries[0]?.[0] ?? "";
  };

  return [...acc.values()]
    .map((e) => {
      const meta = e.byChannel["Meta 付費"];
      const google = e.byChannel["Google 付費"];
      const attributed = e.revenue - e.byChannel["未歸因"];
      const orders = e.orders.size;
      const model = pickTop(e.spellings);
      // 通用配件只在「這台車完全沒被掛過品牌」時才拿來當標籤
      const brand = pickTop(e.brands, GENERIC_BRAND);
      return {
        key: `${brand} / ${model}`,
        brand,
        model,
        revenue: e.revenue,
        quantity: e.quantity,
        orders,
        aov: orders > 0 ? e.revenue / orders : 0,
        byChannel: e.byChannel,
        metaShare: attributed > 0 ? (meta / attributed) * 100 : 0,
        paidShare: attributed > 0 ? ((meta + google) / attributed) * 100 : 0,
        unmetRevenue: Math.max(attributed - meta, 0),
      } satisfies ModelGapRow;
    })
    .filter((r) => r.revenue >= minRevenue)
    .sort((a, b) => b.revenue - a.revenue);
}

/* ------------------------------------------------------------------ */
/*  資料狀態（讓 UI 誠實顯示「資料到哪一天」）                            */
/* ------------------------------------------------------------------ */

export function syncStatus() {
  const state = Object.fromEntries(
    (db().prepare("SELECT key, value FROM sync_state").all() as any[]).map((r) => [
      r.key,
      r.value,
    ])
  );
  const orders = db()
    .prepare("SELECT COUNT(*) AS c, MIN(created_at) AS min, MAX(created_at) AS max FROM orders")
    .get() as any;
  const attribution = db().prepare("SELECT COUNT(*) AS c FROM attribution").get() as any;
  const matched = db()
    .prepare(
      "SELECT COUNT(*) AS c FROM attribution a JOIN orders o ON o.order_number = a.order_number"
    )
    .get() as any;

  return {
    ordersLastSync: state.orders_last_sync ?? null,
    attributionLastSync: state.attribution_last_sync ?? null,
    orderCount: orders.c ?? 0,
    firstOrder: orders.min ?? null,
    lastOrder: orders.max ?? null,
    attributionCount: attribution.c ?? 0,
    attributionMatched: matched.c ?? 0,
  };
}
