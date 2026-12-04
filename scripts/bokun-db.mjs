import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export const DB_PATH = path.join(process.cwd(), "data", "bokun.db");

/** Open (and if needed create) the local Bokun mirror. */
export function openDb() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new DatabaseSync(DB_PATH);

  // WAL lets the dashboard read while a sync is still writing.
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");

  db.exec(`
    -- 一筆 booking = 一次結帳（一位客人在一個時點下的預約）。
    -- Bokun 一筆 booking 可以含多個產品 (productBookings)，另存到 booking_products。
    -- 金額 Bokun 給三種：invoice.total（商品原價）、invoice.totalDue（含手續費該付）、
    -- paidAmount（實收）。全部存下來，查詢層再挑要哪個當「營收」。
    CREATE TABLE IF NOT EXISTS bookings (
      id                TEXT PRIMARY KEY,
      confirmation_code TEXT,
      created_date      TEXT,     -- YYYY-MM-DD（UTC，來自 creationDate ms）← 用來當「訂單日」
      created_ts        INTEGER,  -- ms epoch，備用
      currency          TEXT,
      sales_segment     TEXT,     -- DIRECT_OFFLINE / DIRECT_ONLINE / DIRECT_ONLINE_PAYMENT_LINK
      channel_type      TEXT,     -- BACKEND / OTHER / PAYMENT_LINK / ...（來源歸因用）
      channel_title     TEXT,     -- Backend / Default Channel / Payment links
      payment_status    TEXT,     -- FREE / PAID_IN_FULL / ...
      amount_total      REAL NOT NULL DEFAULT 0,  -- customerInvoice.total（原價，可能有折扣所以偶爾 ≠ due）
      amount_due        REAL NOT NULL DEFAULT 0,  -- customerInvoice.totalDue（含手續費，客人應付／已付）
      amount_paid       REAL NOT NULL DEFAULT 0,  -- paidAmount（實際入帳）
      customer_id       TEXT,
      customer_country  TEXT,     -- nationality（給「來自哪國」用）
      customer_email    TEXT,
      num_products      INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_bkg_created ON bookings(created_date);
    CREATE INDEX IF NOT EXISTS idx_bkg_channel ON bookings(channel_type);
    CREATE INDEX IF NOT EXISTS idx_bkg_segment ON bookings(sales_segment);

    -- 一支產品明細 = 客人這筆訂單裡買的一個 tour；一筆 booking 可能有多筆。
    -- 產品排行用這個表 aggregate；訂單去重時仍用 booking_id set 避免重複計數。
    CREATE TABLE IF NOT EXISTS booking_products (
      id                TEXT PRIMARY KEY,      -- productBookingId
      booking_id        TEXT NOT NULL,
      product_id        TEXT,
      product_title     TEXT,
      product_category  TEXT,                  -- ACTIVITIES / ...
      start_date        TEXT,                  -- YYYY-MM-DD（活動實際日期）
      start_ts          INTEGER,
      amount_total      REAL NOT NULL DEFAULT 0,  -- productInvoice.total
      amount_due        REAL NOT NULL DEFAULT 0,  -- productInvoice.totalDue
      num_people        INTEGER NOT NULL DEFAULT 0,
      status            TEXT,                  -- CONFIRMED / CANCELLED / REJECTED / ARRIVED
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_bp_booking ON booking_products(booking_id);
    CREATE INDEX IF NOT EXISTS idx_bp_product ON booking_products(product_id);
    CREATE INDEX IF NOT EXISTS idx_bp_status  ON booking_products(status);
    CREATE INDEX IF NOT EXISTS idx_bp_start   ON booking_products(start_date);

    CREATE TABLE IF NOT EXISTS sync_state (
      key   TEXT PRIMARY KEY,
      value TEXT
    );
  `);

  return db;
}

export function getState(db, key) {
  const row = db.prepare("SELECT value FROM sync_state WHERE key = ?").get(key);
  return row?.value ?? null;
}

export function setState(db, key, value) {
  db.prepare(
    "INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(key, String(value));
}
