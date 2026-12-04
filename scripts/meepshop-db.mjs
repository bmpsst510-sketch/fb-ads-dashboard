import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export const DB_PATH = path.join(process.cwd(), "data", "meepshop.db");

/** Open (and if needed create) the local meepShop mirror. */
export function openDb() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new DatabaseSync(DB_PATH);

  // WAL lets the dashboard read while a sync is still writing.
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
      order_number         TEXT PRIMARY KEY,
      created_at           TEXT NOT NULL,
      paid_at              TEXT,
      status               TEXT NOT NULL,
      payment_status       TEXT NOT NULL,
      shipment_status      TEXT NOT NULL,
      total_price          REAL NOT NULL,
      original_total_price REAL NOT NULL,
      shipping_fee         REAL NOT NULL,
      discount_code        TEXT,
      reward_point_used    REAL,
      shopper_id           TEXT,
      shopper_email        TEXT,
      updated_at           TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
    CREATE INDEX IF NOT EXISTS idx_orders_status  ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_orders_shopper ON orders(shopper_id);

    CREATE TABLE IF NOT EXISTS line_items (
      id                   TEXT PRIMARY KEY,
      order_number         TEXT NOT NULL,
      order_created_at     TEXT NOT NULL,
      sku                  TEXT,
      title                TEXT NOT NULL,
      type                 TEXT NOT NULL,
      quantity             INTEGER NOT NULL,
      unit_price           REAL NOT NULL,
      original_unit_price  REAL NOT NULL,
      total_price          REAL NOT NULL,
      original_total_price REAL NOT NULL,
      product_id           TEXT,
      product_title        TEXT,
      product_tags         TEXT,
      variant_id           TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_li_order   ON line_items(order_number);
    CREATE INDEX IF NOT EXISTS idx_li_product ON line_items(product_id);
    CREATE INDEX IF NOT EXISTS idx_li_created ON line_items(order_created_at);
    CREATE INDEX IF NOT EXISTS idx_li_sku     ON line_items(sku);

    CREATE TABLE IF NOT EXISTS order_discounts (
      order_number   TEXT NOT NULL,
      title          TEXT,
      target_type    TEXT,
      discount_price REAL NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_od_order ON order_discounts(order_number);

    CREATE TABLE IF NOT EXISTS products (
      id         TEXT PRIMARY KEY,
      title      TEXT,
      status     TEXT,
      tags       TEXT,
      created_at TEXT,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS variants (
      id              TEXT PRIMARY KEY,
      product_id      TEXT,
      sku             TEXT,
      status          TEXT,
      list_price      REAL,
      suggested_price REAL,
      retail_price    REAL,
      stock           INTEGER,
      barcode         TEXT,
      vendor_sku      TEXT,
      updated_at      TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_variants_product ON variants(product_id);
    CREATE INDEX IF NOT EXISTS idx_variants_sku     ON variants(sku);

    -- GA4 source/medium/campaign joined by transactionId == meepShop orderNumber
    CREATE TABLE IF NOT EXISTS attribution (
      order_number TEXT PRIMARY KEY,
      date         TEXT,
      source       TEXT,
      medium       TEXT,
      campaign     TEXT,
      ga4_revenue  REAL
    );

    CREATE INDEX IF NOT EXISTS idx_attr_date     ON attribution(date);
    CREATE INDEX IF NOT EXISTS idx_attr_campaign ON attribution(campaign);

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
