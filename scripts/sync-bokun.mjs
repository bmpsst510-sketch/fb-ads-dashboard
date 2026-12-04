#!/usr/bin/env node
/**
 * 把 Bokun 的 bookings 同步到本地 SQLite。
 *
 *   node scripts/sync-bokun.mjs                # 近 3 年全量重建（預設）
 *   node scripts/sync-bokun.mjs --years 5      # 近 N 年
 *
 * 為什麼直接全量：實測整個帳號 3 年才 76 筆訂單，一次拉完幾秒鐘。
 * 沒必要做增量的複雜度。以後量大再改。
 *
 * Bokun REST API 驗證（HMAC-SHA1）：
 *   header X-Bokun-Date       = "yyyy-MM-dd HH:mm:ss"（UTC）
 *   header X-Bokun-AccessKey  = access key
 *   header X-Bokun-Signature  = base64( HMAC-SHA1( secret, date + accessKey + method + path ) )
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, setState } from "./bokun-db.mjs";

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

const HOST = (process.env.BOKUN_HOST || "https://api.bokun.io").replace(/\/+$/, "");
const ACCESS_KEY = process.env.BOKUN_ACCESS_KEY;
const SECRET_KEY = process.env.BOKUN_SECRET_KEY;
if (!ACCESS_KEY || !SECRET_KEY) {
  console.error("❌ .env.local 缺少 BOKUN_ACCESS_KEY / BOKUN_SECRET_KEY");
  process.exit(1);
}

const args = process.argv.slice(2);
const yearsFlag = args.indexOf("--years");
const YEARS = yearsFlag >= 0 ? Number(args[yearsFlag + 1]) || 3 : 3;

// 實測 Bokun booking-search **一頁最多只給 50 筆，任何 pageSize/page/start 參數都被忽略**。
// 唯一能超過 50 的辦法：切時間區間，讓每段的 totalHits < 50。半年一段夠用；若某段
// 還 > 50 就自動遞迴細切成月／週。
const HARD_CAP = 50;

/* ------------------------------------------------------------------ */
/*  Bokun signed request                                               */
/* ------------------------------------------------------------------ */

function bokunDate() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function sign(method, path, date) {
  return crypto
    .createHmac("sha1", SECRET_KEY)
    .update(date + ACCESS_KEY + method + path, "utf8")
    .digest("base64");
}

async function call(method, path, body, attempt = 0) {
  const date = bokunDate();
  try {
    const res = await fetch(HOST + path, {
      method,
      headers: {
        "X-Bokun-Date": date,
        "X-Bokun-AccessKey": ACCESS_KEY,
        "X-Bokun-Signature": sign(method, path, date),
        "Content-Type": "application/json;charset=UTF-8",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${json?.errorCode || text.slice(0, 200)}`);
    }
    return json;
  } catch (e) {
    if (attempt < 3) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      return call(method, path, body, attempt + 1);
    }
    throw e;
  }
}

/* ------------------------------------------------------------------ */
/*  Normalize                                                          */
/* ------------------------------------------------------------------ */

function toDate(ms) {
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

// invoice 那三種金額欄位命名都是 xxxAsMoney: { amount, currency }，抽出來成純數字。
function moneyAmt(m) {
  if (!m) return 0;
  if (typeof m === "number") return m;
  return Number(m.amount) || 0;
}

function normalizeBooking(b) {
  const inv = b.customerInvoice || {};
  const productInvoices = inv.productInvoices || [];
  const pbs = b.productBookings || [];

  return {
    row: {
      id: String(b.id),
      confirmation_code: b.confirmationCode || null,
      created_date: toDate(b.creationDate),
      created_ts: Number(b.creationDate) || null,
      currency: b.currency || inv.currency || null,
      sales_segment: b.salesSegment || null,
      channel_type: b.channel?.channelType || null,
      channel_title: b.channel?.title || null,
      payment_status: b.paymentStatus || null,
      amount_total: moneyAmt(inv.totalAsMoney),
      amount_due: moneyAmt(inv.totalDueAsMoney),
      amount_paid: moneyAmt(b.paidAmountAsMoney),
      customer_id: b.customer?.id != null ? String(b.customer.id) : null,
      customer_country: b.customer?.nationality || null,
      customer_email: b.customer?.email || null,
      num_products: pbs.length,
    },
    products: pbs.map((pb) => {
      // 對應這支 productBooking 的 invoice 那一列（用 productBookingId 對）
      const pi = productInvoices.find((x) => String(x.productBookingId) === String(pb.id));
      const lineItems = pi?.lineItems || [];
      const numPeople = lineItems.reduce((sum, li) => sum + (Number(li.people) || 0), 0);
      return {
        id: String(pb.id),
        booking_id: String(b.id),
        product_id: pb.productId != null ? String(pb.productId) : pi?.product?.id != null ? String(pi.product.id) : null,
        product_title: pb.title || pi?.product?.title || pi?.title || null,
        product_category: pi?.productCategory || pb.productCategory || null,
        start_date: toDate(pb.startDate ?? pi?.timestamp),
        start_ts: Number(pb.startDate ?? pi?.timestamp) || null,
        amount_total: moneyAmt(pi?.totalAsMoney),
        amount_due: moneyAmt(pi?.totalDueAsMoney),
        num_people: numPeople,
        status: pb.status || null,
      };
    }),
  };
}

/* ------------------------------------------------------------------ */
/*  Fetch all bookings                                                 */
/* ------------------------------------------------------------------ */

function isoDay(d) { return d.toISOString().slice(0, 10); }

async function fetchRange(from, to) {
  // 用 startDate（tour 開始日）當切片維度 —— 各個活動有明確開始日、比 creationDate 更均勻分佈。
  const path = "/booking.json/booking-search?currency=USD";
  const res = await call("POST", path, {
    bookingRole: "SELLER",
    startDateRange: { from: isoDay(from), includeLower: true, to: isoDay(to), includeUpper: true },
  });
  return { items: res?.items || [], totalHits: Number(res?.totalHits ?? 0) };
}

/** 遞迴切段：每段 < HARD_CAP 才拿；超過就對半切。最細切到「單日」，仍 > 50 就吞掉超出部分並警告。 */
async function collect(from, to, seen, all, depth = 0) {
  const { items, totalHits } = await fetchRange(from, to);
  const spanDays = Math.max(1, Math.round((to - from) / 86400000));
  const indent = "  ".repeat(depth + 1);

  // 剛好卡 50 可能是被 cap 截掉還有剩，>= 就切保險。
  if (totalHits >= HARD_CAP && spanDays > 1) {
    // 對半切
    const mid = new Date(from.getTime() + (to.getTime() - from.getTime()) / 2);
    // includeUpper=true 兩邊都會包端點，中間切分成 [from, mid] 與 [mid+1day, to] 避免邊界重疊。
    const midEnd = new Date(mid);
    midEnd.setUTCHours(0, 0, 0, 0);
    const midStart = new Date(midEnd.getTime() + 86400000);
    console.log(`${indent}[${isoDay(from)}→${isoDay(to)}] hits=${totalHits} > ${HARD_CAP}，對半切…`);
    await collect(from, midEnd, seen, all, depth + 1);
    await collect(midStart, to, seen, all, depth + 1);
    return;
  }

  let added = 0;
  for (const it of items) {
    const id = String(it.id);
    if (seen.has(id)) continue;
    seen.add(id);
    all.push(it);
    added++;
  }
  console.log(`${indent}[${isoDay(from)}→${isoDay(to)}] hits=${totalHits}, 取 ${items.length}, 新增 ${added}`);
  if (totalHits > items.length && spanDays === 1) {
    console.warn(`${indent}⚠ 單日仍有 ${totalHits} 筆超過 cap ${HARD_CAP}，會漏掉 ${totalHits - items.length} 筆`);
  }
}

async function fetchAllBookings() {
  const now = new Date();
  const past = new Date(now.getTime() - YEARS * 365 * 24 * 60 * 60 * 1000);
  const seen = new Set();
  const all = [];
  // 起手用半年一段。startDateRange 是 tour 開始日，涵蓋範圍要往未來多推
  // 一些（客人在幾個月前就訂好未來出發的行程）—— 往未來多推 2 年保守。
  const future = new Date(now.getTime() + 2 * 365 * 24 * 60 * 60 * 1000);
  const HALF_YEAR = 183 * 86400000;
  let segStart = past;
  while (segStart < future) {
    const segEnd = new Date(Math.min(segStart.getTime() + HALF_YEAR - 86400000, future.getTime()));
    await collect(segStart, segEnd, seen, all);
    segStart = new Date(segEnd.getTime() + 86400000);
  }
  return all;
}

/* ------------------------------------------------------------------ */
/*  Main                                                               */
/* ------------------------------------------------------------------ */

async function run() {
  const t0 = Date.now();
  console.log(`→ 從 Bokun 拉近 ${YEARS} 年 bookings（SELLER，按半年切段）…`);
  const raw = await fetchAllBookings();
  console.log(`  拿到 ${raw.length} 筆，normalize 中…`);

  const normalized = raw.map(normalizeBooking);

  const db = openDb();
  // 全量重建 —— 資料量小，且 upsert 兩張表 sync 邊界複雜（產品刪除偵測），
  // 全量重寫最省事。
  db.exec("BEGIN");
  db.exec("DELETE FROM booking_products");
  db.exec("DELETE FROM bookings");

  const insBooking = db.prepare(`
    INSERT INTO bookings (id, confirmation_code, created_date, created_ts, currency,
      sales_segment, channel_type, channel_title, payment_status,
      amount_total, amount_due, amount_paid, customer_id, customer_country, customer_email, num_products)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insProduct = db.prepare(`
    INSERT INTO booking_products (id, booking_id, product_id, product_title, product_category,
      start_date, start_ts, amount_total, amount_due, num_people, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  let bookingCount = 0, productCount = 0;
  for (const { row, products } of normalized) {
    insBooking.run(
      row.id, row.confirmation_code, row.created_date, row.created_ts, row.currency,
      row.sales_segment, row.channel_type, row.channel_title, row.payment_status,
      row.amount_total, row.amount_due, row.amount_paid,
      row.customer_id, row.customer_country, row.customer_email, row.num_products
    );
    bookingCount++;
    for (const p of products) {
      insProduct.run(
        p.id, p.booking_id, p.product_id, p.product_title, p.product_category,
        p.start_date, p.start_ts, p.amount_total, p.amount_due, p.num_people, p.status
      );
      productCount++;
    }
  }
  db.exec("COMMIT");
  setState(db, "last_sync", new Date().toISOString());
  setState(db, "years_covered", String(YEARS));
  db.close();

  console.log(`✅ 完成：${bookingCount} bookings, ${productCount} product bookings，耗時 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

run().catch((e) => {
  console.error("❌ 同步失敗：", e.message);
  process.exit(1);
});
