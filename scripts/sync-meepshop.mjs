#!/usr/bin/env node
/**
 * 把 meepShop Open API 的訂單／商品／款式同步到本地 SQLite。
 *
 *   node scripts/sync-meepshop.mjs            # 增量（只補上次同步之後有異動的）
 *   node scripts/sync-meepshop.mjs --full     # 全量回補（約 7 分鐘）
 *   node scripts/sync-meepshop.mjs --since 2026-01-01
 *
 * 為什麼要同步而不是即時查？
 * meepShop 用「查詢複雜度」限流：單次上限 500 點、每 60 秒 6000 點。
 * 撈一頁訂單（含商品明細）就要 400 點 → 一分鐘只能打 15 次。
 * 全店 46,000+ 筆訂單不可能在開頁面時即時撈，所以先鏡像到本地。
 *
 * 另外實測：不帶日期條件的查詢要 46 秒，帶單月條件只要 6 秒。
 * 所以一律按月切片，並行跑，速度差一個數量級。
 */

import fs from "node:fs";
import path from "node:path";
import { openDb, getState, setState } from "./meepshop-db.mjs";

/* ------------------------------------------------------------------ */
/*  設定                                                               */
/* ------------------------------------------------------------------ */

const PAGE_SIZE = 500; // 實測上限沒撞到，且成本固定 250 點與筆數無關
const POINT_BUDGET = 6000; // 每 60 秒
const WINDOW_MS = 60_000;
const SAFETY = 0.85; // 只用 85% 額度，留餘裕給重試
const CONCURRENCY = 6;

const COST = { orders: 400, products: 150, variants: 200 };

/* ------------------------------------------------------------------ */
/*  env                                                                */
/* ------------------------------------------------------------------ */

function loadEnv() {
  const file = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(file)) throw new Error(".env.local 不存在");
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    const k = t.slice(0, i).trim();
    if (!process.env[k]) process.env[k] = t.slice(i + 1).trim();
  }
}

loadEnv();

const ENDPOINT =
  process.env.MEEPSHOP_ENDPOINT || "https://open-api.meepshop.com/graphql";
const API_KEY = process.env.MEEPSHOP_API_KEY;
if (!API_KEY) {
  console.error("❌ .env.local 缺少 MEEPSHOP_API_KEY");
  process.exit(1);
}

/* ------------------------------------------------------------------ */
/*  限流：滑動視窗 token bucket                                         */
/* ------------------------------------------------------------------ */

const spent = []; // { at, cost }

function spentInWindow() {
  const cutoff = Date.now() - WINDOW_MS;
  while (spent.length && spent[0].at < cutoff) spent.shift();
  return spent.reduce((s, e) => s + e.cost, 0);
}

async function reserve(cost) {
  for (;;) {
    if (spentInWindow() + cost <= POINT_BUDGET * SAFETY) {
      spent.push({ at: Date.now(), cost });
      return;
    }
    // 等最舊的那筆滑出視窗
    const wait = Math.max(250, spent[0].at + WINDOW_MS - Date.now() + 50);
    await new Promise((r) => setTimeout(r, wait));
  }
}

/* ------------------------------------------------------------------ */
/*  GraphQL                                                            */
/* ------------------------------------------------------------------ */

let requestCount = 0;

async function gql(query, cost, variables = {}, attempt = 0) {
  await reserve(cost);
  requestCount++;

  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify({ query, variables }),
    });
  } catch (e) {
    if (attempt < 4) {
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
      return gql(query, cost, variables, attempt + 1);
    }
    throw e;
  }

  if (res.status === 429 || res.status >= 500) {
    if (attempt < 4) {
      const retryAfter = Number(res.headers.get("retry-after")) || 0;
      const wait = retryAfter * 1000 || 3000 * 2 ** attempt;
      await new Promise((r) => setTimeout(r, wait));
      return gql(query, cost, variables, attempt + 1);
    }
    throw new Error(`meepShop API ${res.status}: ${await res.text()}`);
  }

  // 401/403 回的是純文字，不是 JSON；直接解析會變成看不懂的
  // 「Unexpected token 'U'」，把金鑰失效這件事講明白。
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `meepShop API 金鑰未授權（${res.status}）——` +
        `請到 meepShop 後台重新產生金鑰，更新 .env.local 的 MEEPSHOP_API_KEY`
    );
  }

  const json = await res.json();
  if (json.errors) {
    const msg = json.errors.map((e) => e.message).join("; ");
    // 複雜度超限也走重試（等額度回補）
    if (/complexity|rate limit/i.test(msg) && attempt < 4) {
      await new Promise((r) => setTimeout(r, 5000 * 2 ** attempt));
      return gql(query, cost, variables, attempt + 1);
    }
    throw new Error(`GraphQL: ${msg}`);
  }
  return json.data;
}

/* ------------------------------------------------------------------ */
/*  簡易並行池                                                          */
/* ------------------------------------------------------------------ */

async function pool(items, limit, worker) {
  const results = [];
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

/* ------------------------------------------------------------------ */
/*  查詢字串                                                            */
/* ------------------------------------------------------------------ */

const ORDER_FIELDS = `
  orderNumber createdAt updatedAt paidAt
  status paymentStatus shipmentStatus
  totalPrice originalTotalPrice shippingFee
  discountCode rewardPointUsed
  shopper { id email }
  discountAllocation { title targetType discountPrice }
  lineItems {
    id sku title type quantity
    unitPrice originalUnitPrice totalPrice originalTotalPrice
    product { id title tags }
    variant { id }
  }
`;

const ORDERS_QUERY = `
  query Orders($first: PositiveInt!, $after: String, $q: OrderQueryTermsInput) {
    orders(first: $first, after: $after, query: $q) {
      total
      edges { cursor node { ${ORDER_FIELDS} } }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

function ordersVars({ after, start, end, updatedStart }) {
  const q = {};
  if (start || end) q.createdAt = { ...(start && { start }), ...(end && { end }) };
  if (updatedStart) q.updatedAt = { start: updatedStart };
  return {
    first: PAGE_SIZE,
    after: after ?? null,
    q: Object.keys(q).length ? q : null,
  };
}

/* ------------------------------------------------------------------ */
/*  寫入                                                                */
/* ------------------------------------------------------------------ */

function makeWriters(db) {
  const upsertOrder = db.prepare(`
    INSERT INTO orders (order_number, created_at, paid_at, status, payment_status,
      shipment_status, total_price, original_total_price, shipping_fee,
      discount_code, reward_point_used, shopper_id, shopper_email, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(order_number) DO UPDATE SET
      created_at=excluded.created_at, paid_at=excluded.paid_at,
      status=excluded.status, payment_status=excluded.payment_status,
      shipment_status=excluded.shipment_status, total_price=excluded.total_price,
      original_total_price=excluded.original_total_price,
      shipping_fee=excluded.shipping_fee, discount_code=excluded.discount_code,
      reward_point_used=excluded.reward_point_used, shopper_id=excluded.shopper_id,
      shopper_email=excluded.shopper_email, updated_at=excluded.updated_at
  `);

  const delItems = db.prepare("DELETE FROM line_items WHERE order_number = ?");
  const insItem = db.prepare(`
    INSERT INTO line_items (id, order_number, order_created_at, sku, title, type,
      quantity, unit_price, original_unit_price, total_price, original_total_price,
      product_id, product_title, product_tags, variant_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET
      quantity=excluded.quantity, total_price=excluded.total_price,
      original_total_price=excluded.original_total_price
  `);

  const delDiscounts = db.prepare("DELETE FROM order_discounts WHERE order_number = ?");
  const insDiscount = db.prepare(
    "INSERT INTO order_discounts (order_number, title, target_type, discount_price) VALUES (?,?,?,?)"
  );

  return function writeOrders(nodes) {
    db.exec("BEGIN");
    try {
      for (const o of nodes) {
        upsertOrder.run(
          o.orderNumber, o.createdAt, o.paidAt ?? null, o.status,
          o.paymentStatus, o.shipmentStatus, o.totalPrice,
          o.originalTotalPrice, o.shippingFee, o.discountCode ?? null,
          o.rewardPointUsed ?? null, o.shopper?.id ?? null,
          o.shopper?.email ?? null, o.updatedAt
        );

        // 明細整組換掉，避免退貨/改單後留下孤兒列
        delItems.run(o.orderNumber);
        for (const li of o.lineItems ?? []) {
          insItem.run(
            li.id, o.orderNumber, o.createdAt, li.sku ?? null, li.title,
            li.type, li.quantity, li.unitPrice, li.originalUnitPrice,
            li.totalPrice, li.originalTotalPrice,
            li.product?.id ?? null, li.product?.title ?? null,
            li.product?.tags ? JSON.stringify(li.product.tags) : null,
            li.variant?.id ?? null
          );
        }

        delDiscounts.run(o.orderNumber);
        for (const d of o.discountAllocation ?? []) {
          insDiscount.run(o.orderNumber, d.title ?? null, d.targetType ?? null, d.discountPrice);
        }
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
}

/* ------------------------------------------------------------------ */
/*  找出最早一筆訂單（二分搜尋，避免掃 120 個空月份）                     */
/* ------------------------------------------------------------------ */

async function findEarliestOrderDate() {
  let lo = new Date("2014-01-01T00:00:00.000Z").getTime();
  let hi = Date.now();

  const totalBefore = async (ts) => {
    const d = await gql(
      `query Probe($q: OrderQueryTermsInput) { orders(first: 1, query: $q) { total } }`,
      COST.orders,
      { q: { createdAt: { end: new Date(ts).toISOString() } } }
    );
    return d.orders.total;
  };

  if ((await totalBefore(lo)) > 0) return new Date(lo);

  // 找出「訂單數 > 0」的最早時間點，精度到天
  while (hi - lo > 864e5) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if ((await totalBefore(mid)) > 0) hi = mid;
    else lo = mid;
  }
  return new Date(lo);
}

function monthPartitions(from, to) {
  const parts = [];
  const cur = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() + 1, 1));
  while (cur < end) {
    const next = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 1));
    parts.push([cur.toISOString(), next.toISOString()]);
    cur.setUTCMonth(cur.getUTCMonth() + 1);
  }
  return parts;
}

/* ------------------------------------------------------------------ */
/*  訂單同步                                                            */
/* ------------------------------------------------------------------ */

async function syncOrdersFull(db, writeOrders, fromDate) {
  const earliest = fromDate ?? (await findEarliestOrderDate());
  console.log(`   最早訂單：${earliest.toISOString().slice(0, 10)}`);

  const parts = monthPartitions(earliest, new Date());
  console.log(`   切成 ${parts.length} 個月份分片，並行度 ${CONCURRENCY}\n`);

  let done = 0;
  let grandTotal = 0;

  await pool(parts, CONCURRENCY, async ([start, end]) => {
    let after = null;
    let n = 0;
    for (;;) {
      const data = await gql(ORDERS_QUERY, COST.orders, ordersVars({ after, start, end }));
      const conn = data.orders;
      const nodes = conn.edges.map((e) => e.node);
      if (nodes.length) writeOrders(nodes);
      n += nodes.length;
      if (!conn.pageInfo.hasNextPage) break;
      after = conn.pageInfo.endCursor;
    }
    done++;
    grandTotal += n;
    process.stdout.write(
      `\r   ${String(done).padStart(3)}/${parts.length} 分片 · ${grandTotal} 筆訂單 · ${requestCount} 次請求   `
    );
    return n;
  });

  console.log("");
  return grandTotal;
}

async function syncOrdersIncremental(db, writeOrders, since) {
  console.log(`   抓取 ${since} 之後有異動的訂單…`);
  let after = null;
  let n = 0;
  for (;;) {
    const data = await gql(ORDERS_QUERY, COST.orders, ordersVars({ after, updatedStart: since }));
    const conn = data.orders;
    const nodes = conn.edges.map((e) => e.node);
    if (nodes.length) writeOrders(nodes);
    n += nodes.length;
    process.stdout.write(`\r   ${n} / ${conn.total} 筆   `);
    if (!conn.pageInfo.hasNextPage) break;
    after = conn.pageInfo.endCursor;
  }
  console.log("");
  return n;
}

/* ------------------------------------------------------------------ */
/*  商品／款式同步                                                      */
/* ------------------------------------------------------------------ */

async function syncCatalog(db) {
  const upProduct = db.prepare(`
    INSERT INTO products (id, title, status, tags, created_at, updated_at)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title, status=excluded.status,
      tags=excluded.tags, updated_at=excluded.updated_at
  `);
  const upVariant = db.prepare(`
    INSERT INTO variants (id, product_id, sku, status, list_price, suggested_price,
      retail_price, stock, barcode, vendor_sku, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET sku=excluded.sku, status=excluded.status,
      list_price=excluded.list_price, suggested_price=excluded.suggested_price,
      retail_price=excluded.retail_price, stock=excluded.stock,
      barcode=excluded.barcode, vendor_sku=excluded.vendor_sku,
      updated_at=excluded.updated_at
  `);

  let after = null;
  let nP = 0;
  for (;;) {
    const d = await gql(
      `query Products($first: PositiveInt!, $after: String) {
        products(first: $first, after: $after) {
          edges { node { id title status tags createdAt updatedAt } }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      COST.products,
      { first: PAGE_SIZE, after }
    );
    db.exec("BEGIN");
    for (const { node: p } of d.products.edges) {
      upProduct.run(p.id, p.title ?? null, p.status, p.tags ? JSON.stringify(p.tags) : null, p.createdAt, p.updatedAt);
      nP++;
    }
    db.exec("COMMIT");
    if (!d.products.pageInfo.hasNextPage) break;
    after = d.products.pageInfo.endCursor;
  }

  after = null;
  let nV = 0;
  for (;;) {
    const d = await gql(
      `query Variants($first: PositiveInt!, $after: String) {
        variants(first: $first, after: $after) {
          edges { node { id sku status listPrice suggestedPrice retailPrice stock
            barcode vendorSku updatedAt product { id } } }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      COST.variants,
      { first: PAGE_SIZE, after }
    );
    db.exec("BEGIN");
    for (const { node: v } of d.variants.edges) {
      upVariant.run(v.id, v.product?.id ?? null, v.sku ?? null, v.status,
        v.listPrice, v.suggestedPrice, v.retailPrice, v.stock,
        v.barcode ?? null, v.vendorSku ?? null, v.updatedAt);
      nV++;
    }
    db.exec("COMMIT");
    if (!d.variants.pageInfo.hasNextPage) break;
    after = d.variants.pageInfo.endCursor;
  }

  return { products: nP, variants: nV };
}

/* ------------------------------------------------------------------ */
/*  main                                                               */
/* ------------------------------------------------------------------ */

async function main() {
  const args = process.argv.slice(2);
  const full = args.includes("--full");
  const sinceArg = args[args.indexOf("--since") + 1];
  const since = args.includes("--since") ? sinceArg : null;

  const db = openDb();
  const writeOrders = makeWriters(db);
  const t0 = Date.now();

  console.log("\n🔄 meepShop 同步開始\n");

  console.log("📦 商品與款式…");
  const cat = await syncCatalog(db);
  console.log(`   ${cat.products} 個商品 · ${cat.variants} 個款式\n`);

  const lastSync = getState(db, "orders_last_sync");
  let n;

  if (full || !lastSync) {
    console.log("🧾 訂單（全量回補）");
    n = await syncOrdersFull(db, writeOrders, since ? new Date(since) : null);
  } else {
    console.log("🧾 訂單（增量）");
    // 往回多抓 1 天，避免時區/邊界漏單
    const from = new Date(new Date(lastSync).getTime() - 864e5).toISOString();
    n = await syncOrdersIncremental(db, writeOrders, since ?? from);
  }

  setState(db, "orders_last_sync", new Date().toISOString());
  setState(db, "catalog_last_sync", new Date().toISOString());

  const totals = db.prepare("SELECT COUNT(*) AS c FROM orders").get();
  const items = db.prepare("SELECT COUNT(*) AS c FROM line_items").get();

  console.log(
    `\n✅ 完成：本次寫入 ${n} 筆訂單 · 資料庫共 ${totals.c} 筆訂單 / ${items.c} 筆明細`
  );
  console.log(
    `   耗時 ${((Date.now() - t0) / 1000).toFixed(0)} 秒 · ${requestCount} 次 API 請求\n`
  );

  db.close();
}

main().catch((e) => {
  console.error("\n❌ 同步失敗：", e.message);
  process.exit(1);
});
