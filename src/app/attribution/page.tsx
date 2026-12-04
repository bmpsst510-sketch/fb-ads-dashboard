"use client";

import { useEffect, useMemo, useState } from "react";
import { fmtMoney, fmtNum, fmtPct, fmtDec, presetRange } from "@/lib/format";
import SyncButton, { type MeepSyncStatus } from "@/components/SyncButton";

/**
 * 這頁固定用「官網新」廣告帳號，**不跟隨**頂部的帳號切換器。
 *
 * 原因：這頁拿廣告花費去除 meepShop 的「全店」實際營收來算真實 ROAS。
 * 分母是整間店的營收，分子就必須是帶動這間店的主力帳號花費；
 * 換成其他帳號（測試帳號、別的專案）算出來的數字沒有意義，只會誤導。
 *
 * 要換帳號就改這裡。id 可用 /api/accounts 查。
 */
const AD_ACCOUNT = { id: "act_9177740032347247", name: "官網新" };

/**
 * 廣告 × 實際成交
 *
 * 這頁能存在，是因為 GA4 的 transactionId 剛好等於 meepShop 的 orderNumber。
 * 所以可以把 GA4 的來源／媒介／廣告活動，掛到 meepShop 的真實訂單與商品明細上，
 * 回答「這檔廣告到底賣出了什麼」——FB 後台、GA4、meepShop 後台各自都答不出來。
 */

type ChannelRow = {
  key: string;
  source: string;
  medium: string;
  campaign: string;
  revenue: number;
  orders: number;
  units: number;
  aov: number;
};

type ChannelProduct = {
  title: string;
  sku: string | null;
  revenue: number;
  quantity: number;
  orders: number;
};

type ChannelBrand = {
  brand: string;
  revenue: number;
  quantity: number;
  orders: number;
};

/** 右側面板看「賣了什麼」的兩種顆粒度：單一商品，或收斂到車廠品牌。 */
type DrillMode = "product" | "brand";

type DailyRow = { date: string; revenue: number; orders: number };

type Status = {
  orderCount: number;
  attributionCount: number;
  attributionMatched: number;
  attributionLastSync: string | null;
  ordersLastSync: string | null;
};

type GroupBy = "sourceMedium" | "source" | "campaign";

export default function AttributionPage() {
  const [range, setRange] = useState(() => presetRange("30d"));
  const [preset, setPreset] = useState("30d");
  const [groupBy, setGroupBy] = useState<GroupBy>("sourceMedium");

  const [channels, setChannels] = useState<ChannelRow[] | null>(null);
  const [daily, setDaily] = useState<DailyRow[] | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [metaSpend, setMetaSpend] = useState<number | null>(null);
  const [metaByCampaign, setMetaByCampaign] = useState<Map<string, number>>(new Map());

  const [selected, setSelected] = useState<ChannelRow | null>(null);
  const [drill, setDrill] = useState<ChannelProduct[] | null>(null);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillMode, setDrillMode] = useState<DrillMode>("product");
  const [brands, setBrands] = useState<ChannelBrand[] | null>(null);
  const [brandsLoading, setBrandsLoading] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 按「更新資料」同步完成後 +1，觸發下面的 load 重新抓資料
  const [syncNonce, setSyncNonce] = useState(0);

  function handleSynced(fresh: MeepSyncStatus) {
    setStatus(fresh);
    setSyncNonce((n) => n + 1);
  }

  /* ---------------- load ---------------- */
  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      setSelected(null);
      setDrill(null);

      const base = `since=${range.since}&until=${range.until}`;
      try {
        const [ch, dy, st, meta] = await Promise.all([
          fetch(`/api/meepshop?view=channels&groupBy=${groupBy}&${base}`).then((r) => r.json()),
          fetch(`/api/meepshop?view=daily&${base}`).then((r) => r.json()),
          fetch(`/api/meepshop?view=status&${base}`).then((r) => r.json()),
          fetch(`/api/insights?${base}&level=campaign&account_id=${AD_ACCOUNT.id}`).then((r) =>
            r.json()
          ),
        ]);
        if (cancelled) return;
        for (const r of [ch, dy, st]) if (r.error) throw new Error(r.error);

        setChannels(ch.rows);
        setDaily(dy.rows);
        setStatus(st);

        if (meta.error) {
          // 廣告資料失敗不該讓整頁掛掉（token 過期是常態）
          setMetaSpend(null);
          setMetaByCampaign(new Map());
        } else {
          const rows: any[] = meta.data ?? [];
          setMetaSpend(rows.reduce((s, r) => s + (Number(r.spend) || 0), 0));
          const m = new Map<string, number>();
          for (const r of rows) {
            if (!r.campaign_name) continue;
            m.set(r.campaign_name, (m.get(r.campaign_name) ?? 0) + (Number(r.spend) || 0));
          }
          setMetaByCampaign(m);
        }
      } catch (e: any) {
        if (!cancelled) setError(e.message || "載入失敗");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [range, groupBy, syncNonce]);

  /* ---------------- drill down ---------------- */
  async function openDrill(row: ChannelRow) {
    setSelected(row);
    setDrill(null);
    setDrillLoading(true);
    const p = new URLSearchParams({
      view: "channelProducts",
      since: range.since,
      until: range.until,
      limit: "40",
    });
    if (groupBy === "campaign") p.set("campaign", row.campaign);
    else if (groupBy === "source") p.set("source", row.source);
    else { p.set("source", row.source); p.set("medium", row.medium); }

    try {
      const json = await fetch(`/api/meepshop?${p}`).then((r) => r.json());
      setDrill(json.rows ?? []);
    } catch {
      setDrill([]);
    } finally {
      setDrillLoading(false);
    }
  }

  /* 品牌分佈：沒選通路就看全店，選了就看那個通路帶進來的 */
  useEffect(() => {
    if (drillMode !== "brand") return;
    let cancelled = false;

    async function load() {
      setBrandsLoading(true);
      const p = new URLSearchParams({
        view: "channelBrands",
        since: range.since,
        until: range.until,
      });
      if (selected) {
        if (groupBy === "campaign") p.set("campaign", selected.campaign);
        else if (groupBy === "source") p.set("source", selected.source);
        else { p.set("source", selected.source); p.set("medium", selected.medium); }
      }
      try {
        const json = await fetch(`/api/meepshop?${p}`).then((r) => r.json());
        if (!cancelled) setBrands(json.rows ?? []);
      } catch {
        if (!cancelled) setBrands([]);
      } finally {
        if (!cancelled) setBrandsLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [drillMode, selected, groupBy, range.since, range.until, syncNonce]);

  /* ---------------- derived ---------------- */
  const totals = useMemo(() => {
    const actualRevenue = daily?.reduce((s, r) => s + r.revenue, 0) ?? 0;
    const actualOrders = daily?.reduce((s, r) => s + r.orders, 0) ?? 0;
    const attributedRevenue = channels?.reduce((s, r) => s + r.revenue, 0) ?? 0;
    const attributedOrders = channels?.reduce((s, r) => s + r.orders, 0) ?? 0;
    return {
      actualRevenue,
      actualOrders,
      attributedRevenue,
      attributedOrders,
      coverage: actualOrders > 0 ? (attributedOrders / actualOrders) * 100 : 0,
      trueRoas: metaSpend && metaSpend > 0 ? actualRevenue / metaSpend : null,
    };
  }, [daily, channels, metaSpend]);

  const maxRevenue = Math.max(...(channels ?? []).map((c) => c.revenue), 1);

  // 資料超過 24 小時沒同步就提醒該按更新
  const staleHours = status?.ordersLastSync
    ? (Date.now() - new Date(status.ordersLastSync).getTime()) / 36e5
    : null;
  const stale = staleHours != null && staleHours > 24;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
    <div className="max-w-7xl mx-auto px-6 py-8">
      {/* header */}
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <h1 className="text-xl font-semibold">Focus手機支架後台</h1>
        <span
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-800 bg-slate-900 text-xs text-slate-400"
          title="這頁固定使用此廣告帳號，不受頂部帳號切換器影響"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
            strokeLinecap="round" strokeLinejoin="round" className="w-3 h-3 text-slate-500">
            <rect x="4" y="10" width="16" height="10" rx="2" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3" />
          </svg>
          廣告帳號
          <span className="text-slate-200">{AD_ACCOUNT.name}</span>
        </span>
        <div className="ml-auto flex items-center gap-2">
          {["7d", "14d", "30d"].map((p) => (
            <button
              key={p}
              onClick={() => { setPreset(p); setRange(presetRange(p)); }}
              className={`px-3 py-1.5 text-sm rounded-lg border transition ${
                preset === p
                  ? "border-sky-500 bg-sky-500/15 text-sky-300"
                  : "border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-600"
              }`}
            >
              {p === "7d" ? "近 7 天" : p === "14d" ? "近 14 天" : "近 30 天"}
            </button>
          ))}
          <input
            type="date" value={range.since}
            onChange={(e) => { setPreset(""); setRange((r) => ({ ...r, since: e.target.value })); }}
            className="px-2 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
          />
          <span className="text-slate-600">→</span>
          <input
            type="date" value={range.until}
            onChange={(e) => { setPreset(""); setRange((r) => ({ ...r, until: e.target.value })); }}
            className="px-2 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
          />
        </div>
      </div>

      {/* 資料狀態列 + 更新按鈕（從中控台首頁移來） */}
      <div className="mb-5 p-4 rounded-xl border border-slate-800 bg-slate-900/40 flex flex-wrap items-center gap-x-8 gap-y-3">
        <Stat label="訂單資料" value={status ? `${fmtNum(status.orderCount)} 筆` : "—"} />
        <Stat
          label="最後同步"
          value={
            status?.ordersLastSync
              ? new Date(status.ordersLastSync).toLocaleString("zh-TW", {
                  month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
                })
              : "—"
          }
          tone={stale ? "warn" : "ok"}
          hint={stale ? `${Math.floor(staleHours!)} 小時前，建議更新` : undefined}
        />
        <Stat label="已歸因訂單" value={status ? `${fmtNum(status.attributionMatched)} 筆` : "—"} />
        <div className="ml-auto">
          <SyncButton onSynced={handleSynced} />
        </div>
      </div>

      <p className="text-xs text-slate-500 mb-5 leading-relaxed max-w-3xl">
        營收與商品明細來自 <span className="text-slate-400">meepShop 實際訂單</span>；來源／廣告活動來自{" "}
        <span className="text-slate-400">GA4 的 last-click session 歸因</span>（用 transactionId ↔ orderNumber 對接）。
        Meta 後台用的是 view-through + 7 天點擊歸因，本質不同，
        <span className="text-slate-400">兩邊數字不會一致也不該一致</span> —— 這頁的用途是看「錢實際變成哪些商品」，不是拿來對帳。
      </p>

      {error && (
        <div className="mb-5 p-4 rounded-lg border border-rose-800 bg-rose-950/40 text-rose-300 text-sm">
          ⚠ {error}
          {error.includes("meepshop.db") && (
            <div className="mt-2 text-slate-400">
              請先執行
              <code className="mx-1 px-2 py-0.5 rounded bg-slate-900 font-mono text-xs">npm run sync:meepshop:full</code>
              與
              <code className="mx-1 px-2 py-0.5 rounded bg-slate-900 font-mono text-xs">npm run sync:attribution</code>
            </div>
          )}
        </div>
      )}

      {/* KPI */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mb-6">
        <Kpi label="實際營收（meepShop）" value={fmtMoney(totals.actualRevenue)} sub={`${fmtNum(totals.actualOrders)} 筆訂單`} />
        <Kpi label="Meta 廣告花費" value={metaSpend == null ? "—" : fmtMoney(metaSpend)} sub={metaSpend == null ? "廣告資料未載入" : undefined} />
        <Kpi
          label="真實 ROAS"
          value={totals.trueRoas == null ? "—" : fmtDec(totals.trueRoas, 2)}
          sub="全店營收 ÷ 廣告花費"
          accent
        />
        <Kpi label="已歸因營收" value={fmtMoney(totals.attributedRevenue)} sub={`占實際 ${fmtPct(totals.actualRevenue > 0 ? (totals.attributedRevenue / totals.actualRevenue) * 100 : 0)}`} />
        <Kpi
          label="歸因覆蓋率"
          value={fmtPct(totals.coverage)}
          sub={`${fmtNum(totals.attributedOrders)} / ${fmtNum(totals.actualOrders)} 筆訂單`}
        />
      </div>

      {status && status.attributionCount === 0 && (
        <div className="mb-6 p-4 rounded-lg border border-amber-800 bg-amber-950/30 text-amber-200 text-sm">
          尚未同步 GA4 歸因資料。執行
          <code className="mx-1 px-2 py-0.5 rounded bg-slate-900 font-mono text-xs">npm run sync:attribution</code>
          之後這頁才有來源資料。
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-5">
        {/* 來源表 */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden">
          <div className="flex items-center gap-3 p-4 border-b border-slate-800">
            <h2 className="font-semibold text-slate-200">
              {groupBy === "campaign" ? "廣告活動" : groupBy === "source" ? "來源" : "來源 / 媒介"}
            </h2>
            <div className="ml-auto flex rounded-lg border border-slate-800 overflow-hidden">
              {([
                ["sourceMedium", "來源/媒介"],
                ["source", "來源"],
                ["campaign", "廣告活動"],
              ] as const).map(([g, label]) => (
                <button
                  key={g}
                  onClick={() => setGroupBy(g)}
                  className={`px-3 py-1.5 text-xs ${
                    groupBy === g ? "bg-sky-500/20 text-sky-300" : "bg-slate-900 text-slate-400"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-[560px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-900">
                <tr className="text-slate-400 border-b border-slate-800">
                  <th className="px-3 py-2.5 text-left font-medium">{groupBy === "campaign" ? "活動" : "來源"}</th>
                  <th className="px-3 py-2.5 text-right font-medium">營收</th>
                  <th className="px-3 py-2.5 text-right font-medium">訂單</th>
                  <th className="px-3 py-2.5 text-right font-medium">客單價</th>
                  {groupBy === "campaign" && (
                    <th className="px-3 py-2.5 text-right font-medium">ROAS</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr><td colSpan={5} className="px-3 py-8 text-center text-slate-500">載入中…</td></tr>
                )}
                {!loading && (channels ?? []).length === 0 && (
                  <tr><td colSpan={5} className="px-3 py-8 text-center text-slate-500">沒有歸因資料</td></tr>
                )}
                {!loading && (channels ?? []).map((c) => {
                  const spend = groupBy === "campaign" ? metaByCampaign.get(c.campaign) : undefined;
                  const roas = spend && spend > 0 ? c.revenue / spend : null;
                  const active = selected?.key === c.key;
                  return (
                    <tr
                      key={c.key}
                      onClick={() => openDrill(c)}
                      className={`border-b border-slate-800/60 cursor-pointer transition ${
                        active ? "bg-sky-500/10" : "hover:bg-slate-800/30"
                      }`}
                    >
                      <td className="px-3 py-2 relative">
                        <div
                          className="absolute inset-y-0 left-0 bg-sky-500/10"
                          style={{ width: `${(c.revenue / maxRevenue) * 100}%` }}
                        />
                        <span className="relative max-w-[220px] truncate block" title={c.key}>
                          {c.key || "(未知)"}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(c.revenue)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtNum(c.orders)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-400">{fmtMoney(c.aov)}</td>
                      {groupBy === "campaign" && (
                        <td className="px-3 py-2 text-right tabular-nums">
                          {roas == null ? (
                            <span className="text-slate-600" title="這個活動名稱在 Meta 廣告帳號中找不到對應花費（utm_campaign 與活動名稱不一致時會這樣）">—</span>
                          ) : (
                            <span className={roas >= 3 ? "text-emerald-400" : roas >= 1 ? "text-slate-200" : "text-rose-400"}>
                              {fmtDec(roas, 2)}
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* 商品下鑽 */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden">
          <div className="p-4 border-b border-slate-800">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-semibold text-slate-200">
                  {drillMode === "brand"
                    ? selected
                      ? `「${selected.key}」賣出的車廠品牌`
                      : "各車廠品牌銷售"
                    : selected
                      ? `「${selected.key}」實際賣出的商品`
                      : "實際賣出的商品"}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  {drillMode === "brand"
                    ? selected
                      ? "母體為已歸因訂單，加總會小於實際營收"
                      : "全部訂單的商品明細，不含運費（與實際營收差約 0.3%）"
                    : selected
                      ? "來自 meepShop 訂單明細"
                      : "← 點左邊任一列來查看"}
                </p>
              </div>
              {/* 商品 / 品牌 切換 */}
              <div className="flex gap-1 bg-slate-900 rounded-lg p-1 shrink-0">
                {([["product", "商品"], ["brand", "品牌"]] as const).map(([m, label]) => (
                  <button
                    key={m}
                    onClick={() => setDrillMode(m)}
                    className={`px-3 py-1 text-xs rounded-md transition ${
                      drillMode === m
                        ? "bg-sky-500/20 text-sky-300"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="max-h-[560px] overflow-y-auto">
            {drillMode === "brand" ? (
              <BrandTable rows={brands} loading={brandsLoading} />
            ) : (
            <>
            {drillLoading && <div className="px-3 py-8 text-center text-slate-500 text-sm">載入中…</div>}
            {!drillLoading && !selected && (
              <div className="px-3 py-16 text-center text-slate-600 text-sm">尚未選擇</div>
            )}
            {!drillLoading && selected && drill && drill.length === 0 && (
              <div className="px-3 py-16 text-center text-slate-600 text-sm">這個來源沒有商品明細</div>
            )}
            {!drillLoading && drill && drill.length > 0 && (
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-900">
                  <tr className="text-slate-400 border-b border-slate-800">
                    <th className="px-3 py-2.5 text-left font-medium">商品</th>
                    <th className="px-3 py-2.5 text-right font-medium">營收</th>
                    <th className="px-3 py-2.5 text-right font-medium">件數</th>
                  </tr>
                </thead>
                <tbody>
                  {drill.map((p, i) => (
                    <tr key={`${p.title}-${i}`} className="border-b border-slate-800/60 hover:bg-slate-800/30">
                      <td className="px-3 py-2">
                        <div className="flex flex-col">
                          <span className="max-w-[260px] truncate" title={p.title}>{p.title}</span>
                          {p.sku && <span className="text-[10px] text-slate-600 font-mono">{p.sku}</span>}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(p.revenue)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-400">{fmtNum(p.quantity)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            </>
            )}
          </div>
        </div>
      </div>
    </div>
    </div>
  );
}

/**
 * 品牌分佈表。
 *
 * 加了占比長條 —— 這張表的重點是「誰占多少」而不是絕對金額，
 * 純數字要靠心算比較，長條一眼就看得出 Toyota 吃掉三分之一。
 */
function BrandTable({ rows, loading }: { rows: ChannelBrand[] | null; loading: boolean }) {
  if (loading) {
    return <div className="px-3 py-8 text-center text-slate-500 text-sm">載入中…</div>;
  }
  if (!rows || rows.length === 0) {
    return <div className="px-3 py-16 text-center text-slate-600 text-sm">這個範圍沒有銷售資料</div>;
  }

  const total = rows.reduce((s, r) => s + r.revenue, 0);
  const max = rows[0]?.revenue ?? 0;

  return (
    <table className="w-full text-sm">
      <thead className="sticky top-0 bg-slate-900">
        <tr className="text-slate-400 border-b border-slate-800">
          <th className="px-3 py-2.5 text-left font-medium">品牌</th>
          <th className="px-3 py-2.5 text-right font-medium">營收</th>
          <th className="px-3 py-2.5 text-right font-medium">占比</th>
          <th className="px-3 py-2.5 text-right font-medium">件數</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((b) => {
          const share = total > 0 ? (b.revenue / total) * 100 : 0;
          return (
            <tr key={b.brand} className="border-b border-slate-800/60 hover:bg-slate-800/30">
              <td className="px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="w-28 shrink-0 truncate" title={b.brand}>{b.brand}</span>
                  <div className="h-1.5 flex-1 min-w-0 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-sky-500/70 rounded-full"
                      style={{ width: `${max > 0 ? (b.revenue / max) * 100 : 0}%` }}
                    />
                  </div>
                </div>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(b.revenue)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-400">
                {share.toFixed(1)}%
              </td>
              <td className="px-3 py-2 text-right tabular-nums text-slate-400">{fmtNum(b.quantity)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Stat({
  label, value, tone = "ok", hint,
}: { label: string; value: string; tone?: "ok" | "warn"; hint?: string }) {
  return (
    <div className="flex items-baseline gap-2 text-sm" title={hint}>
      <span className="text-xs text-slate-500">{label}</span>
      <span className={`tabular-nums ${tone === "warn" ? "text-amber-300" : "text-slate-200"}`}>
        {value}
      </span>
      {tone === "warn" && <span className="text-amber-400 text-xs">●</span>}
    </div>
  );
}

function Kpi({
  label, value, sub, accent,
}: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div
      className={`p-3 rounded-xl border bg-slate-900/40 ${
        accent ? "border-sky-800 shadow-[0_0_20px_rgba(14,165,233,0.12)]" : "border-slate-800"
      }`}
    >
      <div className="text-xs text-slate-500 mb-1">{label}</div>
      <div className={`text-lg font-semibold tabular-nums ${accent ? "text-sky-300" : "text-slate-100"}`}>
        {value}
      </div>
      {sub && <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">{sub}</div>}
    </div>
  );
}
