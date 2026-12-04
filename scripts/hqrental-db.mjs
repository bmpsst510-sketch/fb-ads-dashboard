import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export const DB_PATH = path.join(process.cwd(), "data", "hqrental.db");

/** Open (and if needed create) the local HQ Rental mirror. */
export function openDb() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new DatabaseSync(DB_PATH);

  // WAL lets the dashboard read while a sync is still writing.
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");

  db.exec(`
    -- 只存分析要用的精簡欄位（原始一筆預約 ~94KB，全量 235MB，不整包留）。
    -- 刻意「不」存 type（一般/長期）：那是用 days 跟門檻算出來的，門檻可隨時調，
    -- 存 days 就好，換門檻不用重新同步。
    CREATE TABLE IF NOT EXISTS reservations (
      id           TEXT PRIMARY KEY,
      created_date TEXT,          -- YYYY-MM-DD（訂單建立日，UTC）← 後台「本月」是用這個
      pickup_date  TEXT,          -- YYYY-MM-DD（取車日）
      return_date  TEXT,
      days         INTEGER NOT NULL,
      revenue      REAL NOT NULL, -- total_price（Total Price，非 total_revenue 淨額）
      currency     TEXT,
      region       TEXT,          -- pick_up_location_label
      status       TEXT,
      customer_id  TEXT,
      birthdate    TEXT,          -- YYYY-MM-DD（客戶生日），可能為 null；用來算年齡層
      updated_at   TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_res_created ON reservations(created_date);
    CREATE INDEX IF NOT EXISTS idx_res_pickup  ON reservations(pickup_date);
    CREATE INDEX IF NOT EXISTS idx_res_status  ON reservations(status);
    CREATE INDEX IF NOT EXISTS idx_res_region  ON reservations(region);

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
