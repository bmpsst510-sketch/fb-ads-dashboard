#!/usr/bin/env node
/**
 * 把 GA4 的「每筆交易來源」同步到本地，跟 meepShop 訂單對接。
 *
 *   node scripts/sync-attribution.mjs              # 近 90 天
 *   node scripts/sync-attribution.mjs --days 400
 *
 * 為什麼做得到？
 * 實測 GA4 的 transactionId 就等於 meepShop 的 orderNumber（例：WBGLPPEAE）。
 * 所以可以把 GA4 的 source / medium / campaign 掛到每一筆真實訂單上，
 * 得到「這檔廣告實際賣出了哪些商品」——這是三個後台各自都看不到的。
 *
 * 注意：GA4 是 last-click session 歸因，跟 Meta 的 view-through 歸因本質不同，
 * 兩邊數字不會、也不該完全一致。詳見 /blended 頁面上的說明。
 */

import fs from "node:fs";
import path from "node:path";
import { OAuth2Client } from "google-auth-library";
import { openDb, setState } from "./meepshop-db.mjs";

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

const PROPERTY_ID = process.env.GA4_PROPERTY_ID;
const PAGE = 100_000; // GA4 runReport 單次上限

const auth = new OAuth2Client(
  process.env.GA4_CLIENT_ID,
  process.env.GA4_CLIENT_SECRET
);
auth.setCredentials({ refresh_token: process.env.GA4_REFRESH_TOKEN });

async function runReport(body) {
  const { token } = await auth.getAccessToken();
  const res = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/properties/${PROPERTY_ID}:runReport`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }
  );
  const json = await res.json();
  if (json.error) throw new Error(`GA4: ${json.error.message}`);
  return json;
}

async function main() {
  const args = process.argv.slice(2);
  const days = args.includes("--days")
    ? Number(args[args.indexOf("--days") + 1])
    : 90;

  const db = openDb();
  const upsert = db.prepare(`
    INSERT INTO attribution (order_number, date, source, medium, campaign, ga4_revenue)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT(order_number) DO UPDATE SET
      date=excluded.date, source=excluded.source, medium=excluded.medium,
      campaign=excluded.campaign, ga4_revenue=excluded.ga4_revenue
  `);

  console.log(`\n🔗 GA4 訂單歸因同步（近 ${days} 天）\n`);

  let offset = 0;
  let total = 0;

  for (;;) {
    const json = await runReport({
      dateRanges: [{ startDate: `${days}daysAgo`, endDate: "today" }],
      dimensions: [
        { name: "transactionId" },
        { name: "date" },
        { name: "sessionSource" },
        { name: "sessionMedium" },
        { name: "sessionCampaignName" },
      ],
      metrics: [{ name: "purchaseRevenue" }],
      limit: PAGE,
      offset,
    });

    const rows = json.rows ?? [];
    if (!rows.length) break;

    db.exec("BEGIN");
    for (const r of rows) {
      const [txId, date, source, medium, campaign] = r.dimensionValues.map((d) => d.value);
      if (!txId || txId === "(not set)") continue;
      const raw = date || "";
      upsert.run(
        txId,
        raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : null,
        source, medium, campaign,
        parseFloat(r.metricValues[0]?.value || "0") || 0
      );
      total++;
    }
    db.exec("COMMIT");

    process.stdout.write(`\r   ${total} 筆交易來源   `);
    offset += rows.length;
    if (offset >= (json.rowCount ?? 0)) break;
  }

  setState(db, "attribution_last_sync", new Date().toISOString());

  // 對得起來多少？這是資料品質的關鍵指標
  const matched = db
    .prepare(
      "SELECT COUNT(*) AS c FROM attribution a JOIN orders o ON o.order_number = a.order_number"
    )
    .get();
  const attrTotal = db.prepare("SELECT COUNT(*) AS c FROM attribution").get();

  console.log(
    `\n\n✅ 完成：${attrTotal.c} 筆 GA4 交易，其中 ${matched.c} 筆對到 meepShop 訂單` +
      (attrTotal.c ? `（${((matched.c / attrTotal.c) * 100).toFixed(1)}%）` : "")
  );
  console.log("   對不到的通常是：GA4 記錄到但後來取消的單、或訂單同步範圍外的日期\n");

  db.close();
}

main().catch((e) => {
  console.error("\n❌ 歸因同步失敗：", e.message);
  process.exit(1);
});
