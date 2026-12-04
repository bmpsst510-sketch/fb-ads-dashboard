/**
 * Meta Ads：拉 Skyhorse 帳號上「Alaska 相關」campaign 的每月花費。
 *
 * 帳號 act_1096200495023692（skyhorseads, TWD, Asia/Taipei）。
 * 「Alaska 相關」= campaign 名稱符合 ALASKA_RE 的那幾支，目前有 5 支。
 *
 * Insights API 已經有 time_increment=monthly，直接用，不用自己切月。
 * TWD 直接用，比較 Bokun USD 時由 UI 端把 USD×匯率換算，匯率寫在這裡好集中管理。
 */

const V = process.env.FB_API_VERSION || "v21.0";
const TOKEN = process.env.FB_ACCESS_TOKEN;
const SKYHORSE_ACCOUNT = "act_1096200495023692";

// 這 5 個關鍵字抓得到帳號上目前所有 Alaska 相關 campaign（含中英文混用的素材）。
// 新增 campaign 時若命名裡沒帶這些字，要麼在這裡加關鍵字、要麼強制命名規則。
const ALASKA_RE = /alaska|阿拉斯加|極光|冰川|雪國/i;

/** 估匯率：Bokun USD 轉成跟 Meta TWD 可比。可用 env 覆寫。 */
export const USD_TO_TWD = Number(process.env.USD_TO_TWD_RATE) || 30;

async function fb<T>(path: string, params: Record<string, string>): Promise<T> {
  if (!TOKEN) throw new Error("缺少 FB_ACCESS_TOKEN");
  const url = new URL(`https://graph.facebook.com/${V}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("access_token", TOKEN);
  const res = await fetch(url, { cache: "no-store" });
  const json = await res.json();
  if (!res.ok) {
    const msg = json?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Meta API: ${msg}`);
  }
  return json as T;
}

type CampaignRow = { id: string; name: string };
type CampaignsResp = { data: CampaignRow[]; paging?: { next?: string } };

/** 翻頁拉整帳號所有 campaign，filter 關鍵字。帳號目前 25 支，一頁就夠但還是防一下。 */
async function fetchAlaskaCampaignIds(): Promise<string[]> {
  const ids: string[] = [];
  let endpoint = `${SKYHORSE_ACCOUNT}/campaigns`;
  let params: Record<string, string> = { fields: "id,name", limit: "200" };
  for (let page = 0; page < 10; page++) {
    const res = await fb<CampaignsResp>(endpoint, params);
    for (const c of res.data || []) if (ALASKA_RE.test(c.name)) ids.push(c.id);
    if (!res.paging?.next) break;
    const u = new URL(res.paging.next);
    endpoint = u.pathname.replace(/^\/[^/]+\//, "");
    params = {};
    u.searchParams.forEach((v, k) => { if (k !== "access_token") params[k] = v; });
  }
  return ids;
}

type InsightsRow = {
  campaign_id: string;
  campaign_name: string;
  spend: string;
  impressions?: string;
  clicks?: string;
  date_start: string;
  date_stop: string;
};
type InsightsResp = { data: InsightsRow[] };

export type MonthlyAdSpend = {
  ym: string;           // YYYY-MM
  spendTwd: number;     // TWD
  impressions: number;
  clicks: number;
};

/**
 * 每月花費（TWD）。since / until 都是 YYYY-MM。
 * 回傳只含有花費的月份；UI 端要把空月份補 0。
 */
export async function alaskaMonthlySpend(sinceYm: string, untilYm: string): Promise<{
  campaignIds: string[];
  rows: MonthlyAdSpend[];
}> {
  const campaignIds = await fetchAlaskaCampaignIds();
  if (campaignIds.length === 0) return { campaignIds, rows: [] };

  // untilYm → 當月最後一天
  const [uy, um] = untilYm.split("-").map(Number);
  const lastDay = new Date(uy, um, 0).getDate();
  const until = `${untilYm}-${String(lastDay).padStart(2, "0")}`;
  const since = `${sinceYm}-01`;

  const res = await fb<InsightsResp>(`${SKYHORSE_ACCOUNT}/insights`, {
    level: "campaign",
    fields: "campaign_id,campaign_name,spend,impressions,clicks",
    time_range: JSON.stringify({ since, until }),
    time_increment: "monthly",
    filtering: JSON.stringify([{ field: "campaign.id", operator: "IN", value: campaignIds }]),
    limit: "500",
  });

  const byMonth = new Map<string, MonthlyAdSpend>();
  for (const r of res.data || []) {
    const ym = r.date_start?.slice(0, 7);
    if (!ym) continue;
    const cur = byMonth.get(ym) ?? { ym, spendTwd: 0, impressions: 0, clicks: 0 };
    cur.spendTwd += Number(r.spend || 0);
    cur.impressions += Number(r.impressions || 0);
    cur.clicks += Number(r.clicks || 0);
    byMonth.set(ym, cur);
  }
  return {
    campaignIds,
    rows: [...byMonth.values()].sort((a, b) => a.ym.localeCompare(b.ym)),
  };
}
