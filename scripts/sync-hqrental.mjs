#!/usr/bin/env node
/**
 * 把 HQ Rental Software (CaagCRM) 的預約同步到本地 SQLite。
 *
 *   node scripts/sync-hqrental.mjs        # 全量同步（覆蓋）
 *
 * 為什麼要同步而不是即時查？
 * 實測這個 API：每頁 100 筆、約 9.4MB，且**產生一頁就要 ~25 秒**（伺服器端很慢），
 * 全量 25 頁 ≈ 235MB / 10+ 分鐘。而且 per_page / 日期 / fields 這些參數它一律忽略，
 * 沒辦法在 API 端縮小。所以跟 meepShop 一樣：先鏡像到本地，開頁面時只查 SQLite。
 *
 * 同步時把每筆壓成分析要用的精簡欄位（見 hqrental-db.mjs 的 reservations 表）。
 */

import fs from "node:fs";
import path from "node:path";
import { openDb, setState } from "./hqrental-db.mjs";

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

const BASE = (process.env.HQRENTAL_BASE_URL || "").replace(/\/+$/, "");
const TENANT = process.env.HQRENTAL_TENANT_TOKEN;
const USER = process.env.HQRENTAL_USER_TOKEN;
if (!BASE || !TENANT || !USER) {
  console.error("❌ .env.local 缺少 HQRENTAL_BASE_URL / HQRENTAL_TENANT_TOKEN / HQRENTAL_USER_TOKEN");
  process.exit(1);
}
const AUTH = "Basic " + Buffer.from(`${TENANT}:${USER}`).toString("base64");
const CONCURRENCY = 4; // 每頁 ~25s，並行 4 條把牆鐘時間壓到約 1/4

/* ------------------------------------------------------------------ */
/*  取數                                                               */
/* ------------------------------------------------------------------ */

async function fetchPage(page, attempt = 0) {
  const url = `${BASE}/car-rental/reservations?page=${page}`;
  try {
    const res = await fetch(url, {
      headers: { Authorization: AUTH, Accept: "application/json" },
    });
    const text = await res.text();
    const json = JSON.parse(text);
    if (json && json.success === false) {
      const msg = json.errors?.error_message ?? json.message ?? "unknown";
      throw new Error(`API 錯誤：${msg}`);
    }
    return json;
  } catch (e) {
    if (attempt < 3) {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      return fetchPage(page, attempt + 1);
    }
    throw e;
  }
}

function toDate(v) {
  if (!v) return null;
  const d = new Date(String(v).replace(" ", "T"));
  if (isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// 對齊 src/lib/hqrental.ts 的欄位對應。
function normalize(r) {
  const pickup = toDate(r.pick_up_date ?? r.initial_pick_up_date);
  const ret = toDate(r.return_date ?? r.initial_return_date);
  let days = Number(r.total_days);
  if (!Number.isFinite(days) || days <= 0) {
    days = pickup && ret
      ? Math.max(1, Math.round((new Date(ret) - new Date(pickup)) / 86400000))
      : 1;
  }
  return {
    id: String(r.id ?? r.uuid ?? r.prefixed_id ?? ""),
    // 建立日用 created_at 的 UTC 日期（實測與後台「本月」逐筆吻合）
    created_date: r.created_at ? String(r.created_at).slice(0, 10) : null,
    pickup_date: pickup,
    return_date: ret,
    days,
    revenue: Number(r.total_price) || 0, // 營收用 Total Price（不是 total_revenue 的淨額）
    currency: String(r.currency ?? "").toLowerCase(),
    region: String(r.pick_up_location_label || r.pick_up_location?.name || "（未指定據點）"),
    status: String(r.status ?? ""),
    customer_id: r.customer_id != null ? String(r.customer_id) : null,
    // 生日在 customer.birthdate（含 birthdate_year/month/day，優先取整串 YYYY-MM-DD）
    birthdate: r.customer?.birthdate
      ? String(r.customer.birthdate).slice(0, 10)
      : r.customer?.birthdate_year
        ? `${r.customer.birthdate_year}-${String(r.customer.birthdate_month ?? 1).padStart(2, "0")}-${String(r.customer.birthdate_day ?? 1).padStart(2, "0")}`
        : null,
    updated_at: r.updated_at ?? null,
  };
}

/* ------------------------------------------------------------------ */
/*  同步主流程                                                         */
/* ------------------------------------------------------------------ */

async function run() {
  const t0 = Date.now();
  console.log("→ 抓第 1 頁以取得總頁數…");
  const first = await fetchPage(1);
  const lastPage = Number(first.last_page ?? 1);
  const total = Number(first.total ?? (first.data?.length ?? 0));
  console.log(`  共 ${total} 筆、${lastPage} 頁，開始同步（並行 ${CONCURRENCY}）…`);

  const all = [...(first.data ?? [])];

  // 頁 2..lastPage，分批並行
  const pages = [];
  for (let p = 2; p <= lastPage; p++) pages.push(p);
  for (let i = 0; i < pages.length; i += CONCURRENCY) {
    const batch = pages.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map((p) => fetchPage(p)));
    for (const j of results) all.push(...(j.data ?? []));
    console.log(`  已抓 ${all.length}/${total} 筆  (+${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  }

  const rows = all.map(normalize).filter((r) => r.id);

  const db = openDb();
  const insert = db.prepare(`
    INSERT INTO reservations
      (id, created_date, pickup_date, return_date, days, revenue, currency, region, status, customer_id, birthdate, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      created_date=excluded.created_date, pickup_date=excluded.pickup_date, return_date=excluded.return_date,
      days=excluded.days, revenue=excluded.revenue, currency=excluded.currency, region=excluded.region,
      status=excluded.status, customer_id=excluded.customer_id, birthdate=excluded.birthdate,
      updated_at=excluded.updated_at
  `);
  db.exec("BEGIN");
  for (const r of rows) {
    insert.run(
      r.id, r.created_date, r.pickup_date, r.return_date, r.days, r.revenue,
      r.currency, r.region, r.status, r.customer_id, r.birthdate, r.updated_at
    );
  }
  db.exec("COMMIT");
  setState(db, "reservations_last_sync", new Date().toISOString());
  db.close();

  console.log(`✅ 完成：寫入 ${rows.length} 筆，耗時 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

run().catch((e) => {
  console.error("❌ 同步失敗：", e.message);
  process.exit(1);
});
