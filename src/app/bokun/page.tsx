"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
  ComposedChart, Bar, Line,
} from "recharts";
import { fmtNum, fmtPct, presetRange, iso } from "@/lib/format";
import { useShareMode } from "@/components/ShareMode";

/** 上一期：跟目前區間同長度、緊接在前面。與其他頁一致。 */
function previousRange(r: { since: string; until: string }) {
  const since = new Date(r.since);
  const until = new Date(r.until);
  const days = Math.round((until.getTime() - since.getTime()) / 86400000) + 1;
  const prevUntil = new Date(since);
  prevUntil.setDate(prevUntil.getDate() - 1);
  const prevSince = new Date(prevUntil);
  prevSince.setDate(prevSince.getDate() - (days - 1));
  return { since: iso(prevSince), until: iso(prevUntil) };
}

function deltaPct(cur: number, prev: number): number | null {
  if (!prev) return null;
  return ((cur - prev) / prev) * 100;
}

// Bokun 帳號目前是 USD，但仍動態化 —— 之後如果 Bokun 多幣別會直接生效。
function makeMoney(currency: string) {
  const cur = (currency || "USD").toUpperCase();
  try {
    const nf = new Intl.NumberFormat("en-US", {
      style: "currency", currency: cur, maximumFractionDigits: 0,
    });
    return (n: number) => nf.format(n || 0);
  } catch {
    const nf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
    return (n: number) => nf.format(n || 0);
  }
}

/* ---------- 型別（對齊 src/lib/bokun.ts） ---------- */

type KPI = {
  bookings: number; revenue: number; paidAmount: number; people: number;
  aov: number; cancelled: number;
};
type DailyPoint = { date: string; bookings: number; revenue: number };
type ProductRow = {
  productId: string; title: string; bookings: number; revenue: number;
  people: number; share: number;
};
type ChannelRow = {
  channel: string; channelType: string; bookings: number; revenue: number; share: number;
};
type Analysis = {
  currency: string; kpi: KPI;
  daily: DailyPoint[]; products: ProductRow[]; channels: ChannelRow[];
};
type SyncInfo = {
  lastSync: string | null; count: number;
  firstBooking: string | null; lastBooking: string | null;
};

type MonthlyRow = {
  ym: string;
  bookingCount: number;
  bookingAmountUsd: number;
  bookingAmountTwd: number;
  revenueCount: number;
  revenueAmountUsd: number;
  revenueAmountTwd: number;
  spendTwd: number;
  impressions: number;
  clicks: number;
  roas: number | null;
};
type MonthlyResp = {
  rows: MonthlyRow[];
  fxRate: number;
  adsAccountId: string;
  alaskaCampaignIds: string[];
  adsError: string | null;
};

const PRESETS = [
  { key: "7d", label: "近 7 天" },
  { key: "14d", label: "近 14 天" },
  { key: "30d", label: "近 30 天" },
  { key: "60d", label: "近 60 天" },
  { key: "90d", label: "近 90 天" },
  { key: "thisMonth", label: "本月" },
  { key: "lastMonth", label: "上個月" },
];

// Bokun 主色：emerald（旅遊／自然）+ amber（訂單量）
const REV_HEX = "#34d399"; // emerald-400
const BKG_HEX = "#fbbf24"; // amber-400

export default function BokunPage() {
  const shareMode = useShareMode();
  // Bokun 資料涵蓋 2025-12 起、且很多是未來出發的行程 —— 預設拉「近 90 天」更容易看到內容
  const [range, setRange] = useState(() => presetRange("90d"));
  const [preset, setPreset] = useState("90d");
  const [data, setData] = useState<Analysis | null>(null);
  const [compare, setCompare] = useState<Analysis | null>(null);
  const [sync, setSync] = useState<SyncInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [compareEnabled, setCompareEnabled] = useState(false);
  const [compareMode, setCompareMode] = useState<"previous" | "custom">("previous");
  const [cmpCustom, setCmpCustom] = useState<{ since: string; until: string }>(
    () => previousRange(presetRange("90d"))
  );

  // 同步按鈕狀態
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  // 月度對比（下單 vs 營收 vs Alaska 廣告花費）—— 跟日期 picker 無關，固定 2026+2027
  const [monthly, setMonthly] = useState<MonthlyResp | null>(null);
  const [monthlyLoading, setMonthlyLoading] = useState(false);
  const [monthlyError, setMonthlyError] = useState<string | null>(null);

  const compareRange = useMemo(
    () => (compareMode === "custom" ? cmpCustom : previousRange(range)),
    [compareMode, cmpCustom, range]
  );

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({ since: range.since, until: range.until });
        if (compareEnabled) {
          qs.set("compareSince", compareRange.since);
          qs.set("compareUntil", compareRange.until);
        }
        const res = await fetch(`/api/bokun?${qs.toString()}`, { signal });
        const json = await res.json();
        if (signal?.aborted) return;
        if (json.error) throw new Error(json.error);
        setData(json.data);
        setCompare(json.compare ?? null);
        setSync(json.sync ?? null);
      } catch (e) {
        if (signal?.aborted) return;
        setError(e instanceof Error ? e.message : "載入失敗");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [range.since, range.until, compareEnabled, compareRange.since, compareRange.until]
  );

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  // 月度對比：掛載時抓一次；同步成功後也會重抓（在 runSync 裡）
  const loadMonthly = useCallback(async () => {
    setMonthlyLoading(true);
    setMonthlyError(null);
    try {
      const res = await fetch("/api/bokun/monthly?since=2026-01&until=2027-12");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMonthly(json);
    } catch (e) {
      setMonthlyError(e instanceof Error ? e.message : "載入失敗");
    } finally {
      setMonthlyLoading(false);
    }
  }, []);

  useEffect(() => { loadMonthly(); }, [loadMonthly]);

  // 觸發同步 → 完成後自動重新載入資料
  async function runSync() {
    setSyncing(true);
    setSyncMsg("同步中… 從 Bokun 拉最新資料（約 15 秒）");
    try {
      const res = await fetch("/api/bokun/sync", { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || json.stderr || `HTTP ${res.status}`);
      }
      setSyncMsg(`✓ 同步完成（${((json.elapsedMs || 0) / 1000).toFixed(1)}s）`);
      await Promise.all([load(), loadMonthly()]);
      // 3 秒後淡出成功訊息，錯誤訊息就留著讓人看到
      setTimeout(() => setSyncMsg(null), 3000);
    } catch (e) {
      setSyncMsg(`✗ 同步失敗：${e instanceof Error ? e.message : "unknown"}`);
    } finally {
      setSyncing(false);
    }
  }

  const money = useMemo(() => makeMoney(data?.currency ?? "USD"), [data?.currency]);

  function applyPreset(key: string) {
    setPreset(key);
    setRange(presetRange(key));
  }
  function setCustomDate(which: "since" | "until", value: string) {
    if (!value) return;
    setPreset("");
    setRange((r) => {
      const next = { ...r, [which]: value };
      if (next.since > next.until) {
        if (which === "since") next.until = value;
        else next.since = value;
      }
      return next;
    });
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <main className="max-w-7xl mx-auto px-6 py-6">
        {/* 標題列 */}
        <div className="flex items-start justify-between gap-4 flex-wrap mb-5">
          <div>
            <h1 className="text-xl font-semibold bg-gradient-to-r from-emerald-300 via-slate-100 to-amber-300 bg-clip-text text-transparent">
              Bokun 旅遊分析
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              阿拉斯加行程訂單 · 每日趨勢 / 產品排行 / 來源歸因
              {sync?.lastSync && (
                <span className="text-slate-600 ml-2">
                  · {shareMode ? "資料時間" : "資料同步"}：{new Date(sync.lastSync).toLocaleString("zh-TW", { hour12: false })}
                  （共 {fmtNum(sync.count)} 筆訂單）
                </span>
              )}
            </p>
            {shareMode ? (
              <p className="mt-2 text-xs text-slate-500">
                數字大約每小時自動向 Bokun 更新。
              </p>
            ) : (
            <div className="mt-2 flex items-center gap-2 flex-wrap">
              <button
                onClick={runSync}
                disabled={syncing}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs border transition ${
                  syncing
                    ? "bg-slate-800/60 border-slate-700 text-slate-400 cursor-wait"
                    : "bg-emerald-500/10 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20"
                }`}
              >
                <span className={syncing ? "animate-spin inline-block" : "inline-block"}>
                  {syncing ? "⟳" : "↻"}
                </span>
                {syncing ? "同步中…" : "更新資料"}
              </button>
              {syncMsg && (
                <span
                  className={`text-xs ${
                    syncMsg.startsWith("✗")
                      ? "text-rose-400"
                      : syncMsg.startsWith("✓")
                        ? "text-emerald-400"
                        : "text-slate-400"
                  }`}
                >
                  {syncMsg}
                </span>
              )}
            </div>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                onClick={() => applyPreset(p.key)}
                className={`px-3 py-1.5 rounded-lg text-sm border transition ${
                  preset === p.key
                    ? "border-emerald-500/70 bg-emerald-500/15 text-emerald-200 shadow-[0_0_20px_-8px_rgba(52,211,153,0.6)]"
                    : "border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-slate-200"
                }`}
              >
                {p.label}
              </button>
            ))}
            <div className={`flex items-center gap-1.5 ml-1 pl-2 border-l border-slate-800 rounded-lg ${
              preset === "" ? "ring-1 ring-emerald-500/40" : ""
            }`}>
              <input
                type="date"
                value={range.since}
                max={range.until}
                onChange={(e) => setCustomDate("since", e.target.value)}
                className="px-2 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-300
                           hover:border-slate-600 focus:outline-none focus:border-emerald-500/60 [color-scheme:dark]"
              />
              <span className="text-slate-600 text-xs">→</span>
              <input
                type="date"
                value={range.until}
                min={range.since}
                onChange={(e) => setCustomDate("until", e.target.value)}
                className="px-2 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-300
                           hover:border-slate-600 focus:outline-none focus:border-emerald-500/60 [color-scheme:dark]"
              />
            </div>
          </div>
        </div>

        {/* 比較模式 */}
        <div className="flex items-center gap-2 mb-5 flex-wrap">
          <button
            onClick={() => setCompareEnabled((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-sm border transition ${
              compareEnabled
                ? "bg-amber-500/20 text-amber-300 border-amber-500/50"
                : "bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-600"
            }`}
          >
            {compareEnabled ? "比較：ON" : "比較"}
          </button>
          {compareEnabled && (
            <>
              <button
                onClick={() => setCompareMode("previous")}
                className={`px-3 py-1.5 rounded-lg text-sm border transition ${
                  compareMode === "previous"
                    ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                    : "bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-600"
                }`}
              >上一期</button>
              <button
                onClick={() => setCompareMode("custom")}
                className={`px-3 py-1.5 rounded-lg text-sm border transition ${
                  compareMode === "custom"
                    ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                    : "bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-600"
                }`}
              >自訂</button>
              {compareMode === "custom" && (
                <div className="flex items-center gap-1 px-2 py-1 rounded-lg border bg-amber-500/10 border-amber-500/40">
                  <input
                    type="date" value={cmpCustom.since} max={cmpCustom.until}
                    onChange={(e) => setCmpCustom((r) => ({ ...r, since: e.target.value || r.since }))}
                    className="bg-transparent text-sm text-slate-200 outline-none [color-scheme:dark]"
                  />
                  <span className="text-slate-500">→</span>
                  <input
                    type="date" value={cmpCustom.until} min={cmpCustom.since}
                    onChange={(e) => setCmpCustom((r) => ({ ...r, until: e.target.value || r.until }))}
                    className="bg-transparent text-sm text-slate-200 outline-none [color-scheme:dark]"
                  />
                </div>
              )}
              <span className="text-xs text-amber-400/80 font-mono">
                對照：{compareRange.since} → {compareRange.until}
              </span>
            </>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-rose-900 bg-rose-950/40 text-rose-300 px-4 py-3 text-sm mb-5">
            <div className="font-medium">載入失敗</div>
            <div className="mt-1 text-rose-400/90 font-mono text-xs break-all">{error}</div>
            {shareMode ? (
              <div className="mt-2 text-rose-300/80">請稍後再試一次。若一直失敗，把這個畫面轉給網站主人。</div>
            ) : (
              <div className="mt-2 text-rose-300/80">
                若是找不到 DB，請先執行 <code>npm run sync:bokun</code>；
                若是 401/簽章錯誤，確認 <code>.env.local</code> 的 BOKUN_ACCESS_KEY / BOKUN_SECRET_KEY。
              </div>
            )}
          </div>
        )}

        {loading && !data && (
          <div className="text-slate-400 text-sm py-20 text-center">載入中…</div>
        )}

        {data && (
          <>
            {/* KPI 列 */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
              <Kpi
                label="訂單數"
                value={fmtNum(data.kpi.bookings)}
                delta={compare ? deltaPct(data.kpi.bookings, compare.kpi.bookings) : null}
                prev={compare ? fmtNum(compare.kpi.bookings) : null}
                accent="emerald"
              />
              <Kpi
                label="營收"
                value={money(data.kpi.revenue)}
                delta={compare ? deltaPct(data.kpi.revenue, compare.kpi.revenue) : null}
                prev={compare ? money(compare.kpi.revenue) : null}
                accent="emerald"
              />
              <Kpi
                label="實收金額"
                sub="含手續費、折抵後"
                value={money(data.kpi.paidAmount)}
                delta={compare ? deltaPct(data.kpi.paidAmount, compare.kpi.paidAmount) : null}
                prev={compare ? money(compare.kpi.paidAmount) : null}
                accent="amber"
              />
              <Kpi
                label="平均客單價"
                value={money(data.kpi.aov)}
                delta={compare ? deltaPct(data.kpi.aov, compare.kpi.aov) : null}
                prev={compare ? money(compare.kpi.aov) : null}
                accent="slate"
              />
              <Kpi
                label="總人數"
                sub={data.kpi.cancelled > 0 ? `含 ${data.kpi.cancelled} 筆取消單` : "取消單不計入"}
                value={fmtNum(data.kpi.people)}
                delta={compare ? deltaPct(data.kpi.people, compare.kpi.people) : null}
                prev={compare ? fmtNum(compare.kpi.people) : null}
                accent="slate"
              />
            </div>

            {/* 每日趨勢：訂單 + 營收 雙 Y 軸 */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5 mb-6">
              <h2 className="text-sm font-medium text-slate-300 mb-4">
                每日趨勢（依訂單建立日）
              </h2>
              {data.daily.length === 0 ? (
                <div className="text-slate-500 text-sm py-16 text-center">此區間無訂單</div>
              ) : (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.daily} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
                      <defs>
                        <linearGradient id="gRev" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={REV_HEX} stopOpacity={0.5} />
                          <stop offset="95%" stopColor={REV_HEX} stopOpacity={0.02} />
                        </linearGradient>
                        <linearGradient id="gBkg" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={BKG_HEX} stopOpacity={0.5} />
                          <stop offset="95%" stopColor={BKG_HEX} stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                      <XAxis dataKey="date" tick={{ fill: "#64748b", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "#1e293b" }} />
                      <YAxis
                        yAxisId="rev"
                        tick={{ fill: "#34d399", fontSize: 11 }} tickLine={false} axisLine={false}
                        tickFormatter={(v) => money(v)}
                        width={72}
                      />
                      <YAxis
                        yAxisId="bkg" orientation="right"
                        tick={{ fill: "#fbbf24", fontSize: 11 }} tickLine={false} axisLine={false}
                        tickFormatter={(v) => fmtNum(v)}
                        width={40}
                      />
                      <Tooltip
                        contentStyle={{
                          background: "#0f172a", border: "1px solid #334155",
                          borderRadius: 12, color: "#e2e8f0",
                        }}
                        formatter={(v, name) => {
                          const n = typeof v === "number" ? v : Number(v) || 0;
                          const label = String(name ?? "");
                          return label === "營收" ? [money(n), label] : [fmtNum(n), label];
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Area
                        yAxisId="rev" type="monotone" dataKey="revenue" name="營收"
                        stroke={REV_HEX} strokeWidth={2} fill="url(#gRev)"
                      />
                      <Area
                        yAxisId="bkg" type="monotone" dataKey="bookings" name="訂單數"
                        stroke={BKG_HEX} strokeWidth={2} fill="url(#gBkg)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>

            {/* 產品排行 */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5 mb-6">
              <h2 className="text-sm font-medium text-slate-300 mb-4">產品排行（依營收）</h2>
              {data.products.length === 0 ? (
                <div className="text-slate-500 text-sm py-8 text-center">此區間無資料</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-800">
                        <th className="text-left font-medium py-2 pr-4">產品</th>
                        <th className="text-right font-medium py-2 px-3">訂單</th>
                        <th className="text-right font-medium py-2 px-3">人數</th>
                        <th className="text-right font-medium py-2 px-3">營收</th>
                        <th className="text-left font-medium py-2 pl-3 w-56">佔比</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.products.map((p) => (
                        <tr key={p.productId} className="border-b border-slate-800/60 hover:bg-slate-800/30">
                          <td className="py-2 pr-4 text-slate-200 max-w-xl truncate" title={p.title}>
                            {p.title}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-300 tabular-nums">{fmtNum(p.bookings)}</td>
                          <td className="py-2 px-3 text-right text-slate-400 tabular-nums">{fmtNum(p.people)}</td>
                          <td className="py-2 px-3 text-right text-emerald-300 font-medium tabular-nums">
                            {money(p.revenue)}
                          </td>
                          <td className="py-2 pl-3">
                            <ShareBar share={p.share} accent="emerald" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* 來源歸因 */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5">
              <h2 className="text-sm font-medium text-slate-300 mb-4">
                來源歸因（訂單通路）
              </h2>
              {data.channels.length === 0 ? (
                <div className="text-slate-500 text-sm py-8 text-center">此區間無資料</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-800">
                        <th className="text-left font-medium py-2 pr-4">通路</th>
                        <th className="text-left font-medium py-2 px-3">類型</th>
                        <th className="text-right font-medium py-2 px-3">訂單</th>
                        <th className="text-right font-medium py-2 px-3">營收</th>
                        <th className="text-left font-medium py-2 pl-3 w-56">佔比</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.channels.map((c) => (
                        <tr key={c.channel} className="border-b border-slate-800/60 hover:bg-slate-800/30">
                          <td className="py-2 pr-4 text-slate-200">{c.channel}</td>
                          <td className="py-2 px-3">
                            <ChannelBadge type={c.channelType} />
                          </td>
                          <td className="py-2 px-3 text-right text-slate-300 tabular-nums">{fmtNum(c.bookings)}</td>
                          <td className="py-2 px-3 text-right text-emerald-300 font-medium tabular-nums">
                            {money(c.revenue)}
                          </td>
                          <td className="py-2 pl-3">
                            <ShareBar share={c.share} accent="amber" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <MonthlyCompareSection
              data={monthly}
              loading={monthlyLoading}
              error={monthlyError}
            />
          </>
        )}
      </main>
    </div>
  );
}

/* ---------------- 每月下單 vs 營收 vs Alaska 廣告花費 ---------------- */

/**
 * 跟日期 picker 無關，固定看 2026-01 ~ 2027-12 的月度對比。
 * - 空月份（三邊都 0）會濾掉以免表格太長
 * - 廣告花費 TWD、Bokun 金額 USD，兩邊都換算成 TWD 顯示才可比
 * - ROAS = 當月下單 TWD / 當月廣告花費 TWD；當月無新單時顯示「—」而不是 0（避免誤導）
 */
function MonthlyCompareSection({
  data, loading, error,
}: {
  data: MonthlyResp | null;
  loading: boolean;
  error: string | null;
}) {
  const rows = useMemo(() => {
    if (!data) return [];
    return data.rows.filter((r) => r.bookingCount > 0 || r.revenueCount > 0 || r.spendTwd > 0);
  }, [data]);

  const totals = useMemo(() => {
    const t = rows.reduce(
      (s, r) => ({
        booking: s.booking + r.bookingAmountTwd,
        revenue: s.revenue + r.revenueAmountTwd,
        spend: s.spend + r.spendTwd,
        bookingUsd: s.bookingUsd + r.bookingAmountUsd,
        revenueUsd: s.revenueUsd + r.revenueAmountUsd,
      }),
      { booking: 0, revenue: 0, spend: 0, bookingUsd: 0, revenueUsd: 0 }
    );
    return { ...t, roas: t.spend > 0 ? t.booking / t.spend : null };
  }, [rows]);

  // Chart 顯示完整時間軸（包含三邊都 0 的月份），讓淡旺季一眼就看得出來；
  // 表格則濾掉空月份避免過長。
  const chartData = useMemo(
    () =>
      (data?.rows ?? []).map((r) => ({
        ym: r.ym,
        下單: Math.round(r.bookingAmountTwd),
        營收: Math.round(r.revenueAmountTwd),
        廣告花費: Math.round(r.spendTwd),
        ROAS: r.roas,
      })),
    [data]
  );

  const fmtTwd = (n: number) => `NT$${Math.round(n || 0).toLocaleString()}`;
  const fmtK = (n: number) =>
    Math.abs(n) >= 1000000
      ? `${(n / 1000000).toFixed(1)}M`
      : Math.abs(n) >= 1000
        ? `${(n / 1000).toFixed(0)}K`
        : String(n);

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5 mt-6">
      <div className="flex items-start justify-between flex-wrap gap-2 mb-4">
        <div>
          <h2 className="text-sm font-medium text-slate-300">
            每月下單 vs 營收 vs Alaska 廣告花費（2026 – 2027）
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            下單＝訂單建立的那個月 · 營收＝行程出發的那個月 · 廣告花費＝Meta
            <span className="font-mono text-slate-400 mx-1">skyhorseads</span>
            帳號上名稱含 Alaska / 阿拉斯加 / 極光 / 冰川 / 雪國 的 campaigns
          </p>
          {data && (
            <p className="text-[11px] text-slate-600 mt-1">
              換算匯率 USD → TWD 用
              <span className="font-mono text-slate-400 mx-1">{data.fxRate}</span>
              · Alaska campaigns = {data.alaskaCampaignIds.length} 支
              {data.adsError && (
                <span className="text-amber-400 ml-2">
                  ⚠ 廣告資料載入失敗：{data.adsError}（Bokun 數字仍可信）
                </span>
              )}
            </p>
          )}
        </div>
      </div>

      {loading && !data && (
        <div className="text-slate-500 text-sm py-12 text-center">載入中…</div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-900 bg-rose-950/40 text-rose-300 px-3 py-2 text-xs mb-4">
          {error}
        </div>
      )}

      {data && rows.length > 0 && (
        <>
          <div className="h-80 mb-5">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis
                  dataKey="ym"
                  tick={{ fill: "#64748b", fontSize: 11 }}
                  tickLine={false}
                  axisLine={{ stroke: "#1e293b" }}
                />
                <YAxis
                  yAxisId="money"
                  tick={{ fill: "#64748b", fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => fmtK(v)}
                  width={56}
                />
                <YAxis
                  yAxisId="roas"
                  orientation="right"
                  tick={{ fill: "#a78bfa", fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `${v}x`}
                  width={40}
                />
                <Tooltip
                  contentStyle={{
                    background: "#0f172a",
                    border: "1px solid #334155",
                    borderRadius: 12,
                    color: "#e2e8f0",
                  }}
                  formatter={(v, name) => {
                    const label = String(name ?? "");
                    if (label === "ROAS") {
                      const n = typeof v === "number" ? v : Number(v);
                      return [v == null || Number.isNaN(n) ? "—" : `${n.toFixed(1)}x`, label];
                    }
                    const n = typeof v === "number" ? v : Number(v) || 0;
                    return [fmtTwd(n), label];
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {/* 廣告花費刻意不畫在 chart 上：跟下單金額差 ~50 倍，同 Y 軸會被壓成一條線。
                    ROAS 已經隱含了廣告效率，花費的絕對數字看表格就好。 */}
                <Bar yAxisId="money" dataKey="下單" fill="#34d399" />
                <Bar yAxisId="money" dataKey="營收" fill="#60a5fa" />
                <Line
                  yAxisId="roas"
                  type="monotone"
                  dataKey="ROAS"
                  stroke="#a78bfa"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800">
                  <th className="text-left font-medium py-2 pr-4">月份</th>
                  <th className="text-right font-medium py-2 px-2">下單<br/><span className="text-[10px] text-slate-600">件 / TWD</span></th>
                  <th className="text-right font-medium py-2 px-2">營收<br/><span className="text-[10px] text-slate-600">件 / TWD</span></th>
                  <th className="text-right font-medium py-2 px-2">Alaska 廣告<br/><span className="text-[10px] text-slate-600">TWD</span></th>
                  <th className="text-right font-medium py-2 pl-2">ROAS<br/><span className="text-[10px] text-slate-600">下單÷花費</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.ym} className="border-b border-slate-800/60 hover:bg-slate-800/30">
                    <td className="py-2 pr-4 text-slate-200 tabular-nums">{r.ym}</td>
                    <td className="py-2 px-2 text-right tabular-nums">
                      {r.bookingCount > 0 ? (
                        <>
                          <span className="text-slate-400">{r.bookingCount}</span>
                          <span className="text-emerald-300 font-medium ml-2">
                            {fmtTwd(r.bookingAmountTwd)}
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-700">—</span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums">
                      {r.revenueCount > 0 ? (
                        <>
                          <span className="text-slate-400">{r.revenueCount}</span>
                          <span className="text-sky-300 font-medium ml-2">
                            {fmtTwd(r.revenueAmountTwd)}
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-700">—</span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-right tabular-nums">
                      {r.spendTwd > 0 ? (
                        <span className="text-amber-300 font-medium">{fmtTwd(r.spendTwd)}</span>
                      ) : (
                        <span className="text-slate-700">—</span>
                      )}
                    </td>
                    <td className="py-2 pl-2 text-right tabular-nums">
                      {r.roas != null ? (
                        <span className={r.roas >= 10 ? "text-emerald-300 font-medium" : "text-slate-300"}>
                          {r.roas.toFixed(1)}x
                        </span>
                      ) : (
                        <span className="text-slate-700" title="當月沒有新下單，無法計算 ROAS">—</span>
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-700 bg-slate-900/60 font-medium">
                  <td className="py-2 pr-4 text-slate-200">合計</td>
                  <td className="py-2 px-2 text-right tabular-nums text-emerald-300">
                    {fmtTwd(totals.booking)}
                    <div className="text-[10px] text-slate-500">${totals.bookingUsd.toLocaleString()} USD</div>
                  </td>
                  <td className="py-2 px-2 text-right tabular-nums text-sky-300">
                    {fmtTwd(totals.revenue)}
                    <div className="text-[10px] text-slate-500">${totals.revenueUsd.toLocaleString()} USD</div>
                  </td>
                  <td className="py-2 px-2 text-right tabular-nums text-amber-300">{fmtTwd(totals.spend)}</td>
                  <td className="py-2 pl-2 text-right tabular-nums text-violet-300">
                    {totals.roas != null ? `${totals.roas.toFixed(1)}x` : "—"}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <p className="text-[11px] text-slate-600 mt-3 leading-relaxed">
            💡 ROAS 高（通常 10x+）代表這段區間 Meta 廣告花費 ≪ 下單金額 —— 不代表廣告「帶來」這些單，
            因為 Meta 只是其中一個引流來源（還有搜尋、口碑、既有客戶）。要驗真實貢獻需做 lift test。
            「當月沒有新下單」會顯示 — 而不是 0，避免看起來像廣告浪費。
          </p>
        </>
      )}
    </section>
  );
}

/* ---------------- 子元件 ---------------- */

function Kpi({
  label, sub, value, delta, prev, accent,
}: {
  label: string;
  sub?: string;
  value: string;
  delta: number | null;
  prev: string | null;
  accent: "emerald" | "amber" | "slate";
}) {
  const accentText =
    accent === "emerald" ? "text-emerald-300" :
    accent === "amber" ? "text-amber-300" : "text-slate-200";
  const border =
    accent === "emerald" ? "border-emerald-500/25" :
    accent === "amber" ? "border-amber-500/25" : "border-slate-800";

  const positive = delta != null && delta >= 0;
  const deltaColor = delta == null ? "text-slate-500" : positive ? "text-emerald-400" : "text-rose-400";
  const arrow = delta == null ? "" : positive ? "▲" : "▼";

  return (
    <div className={`rounded-xl border ${border} bg-slate-900/40 px-4 py-3`}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-2xl font-semibold mt-1 tabular-nums ${accentText}`}>{value}</div>
      {sub && <div className="text-[11px] text-slate-500 mt-0.5">{sub}</div>}
      {prev != null && (
        <div className={`text-[11px] mt-1.5 ${deltaColor}`}>
          {arrow} {delta != null ? Math.abs(delta).toFixed(1) + "%" : "—"}
          <span className="text-slate-600 ml-1.5">vs {prev}</span>
        </div>
      )}
    </div>
  );
}

function ShareBar({ share, accent }: { share: number; accent: "emerald" | "amber" }) {
  const color = accent === "emerald" ? "bg-emerald-500/60" : "bg-amber-500/60";
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
        <div className={`h-full ${color}`} style={{ width: `${Math.min(100, Math.max(0, share))}%` }} />
      </div>
      <span className="text-xs text-slate-400 tabular-nums w-12 text-right">{fmtPct(share)}</span>
    </div>
  );
}

function ChannelBadge({ type }: { type: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    BACKEND: { label: "後台建單", cls: "bg-slate-700/50 text-slate-300 border-slate-600/50" },
    OTHER: { label: "線上訂購", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
    PAYMENT_LINK: { label: "付款連結", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
  };
  const conf = map[type] ?? { label: type, cls: "bg-slate-800 text-slate-400 border-slate-700" };
  return (
    <span className={`inline-block px-2 py-0.5 rounded text-[11px] border ${conf.cls}`}>
      {conf.label}
    </span>
  );
}
