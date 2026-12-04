"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { fmtNum, fmtDec, fmtPct, presetRange, iso } from "@/lib/format";

/** 圖表時間粒度。與 feature1/blended 慣例一致。 */
type Granularity = "day" | "week" | "month";

/** 把 YYYY-MM-DD 轉成該粒度的桶 key。週用 ISO 週（週一為起）。 */
function bucketDate(dateStr: string, g: Granularity): string {
  if (!dateStr) return "";
  if (g === "day") return dateStr;
  if (g === "month") return dateStr.slice(0, 7);
  // week
  const d = new Date(dateStr + "T00:00:00");
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

/** 上一期：跟目前區間同長度、緊接在前面。與 feature1/blended/GA4 慣例一致。 */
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

/** 漲跌百分比。基期為 0 就顯示 —— 避免 Infinity。 */
function deltaPct(cur: number, prev: number): number | null {
  if (!prev) return null;
  return ((cur - prev) / prev) * 100;
}

// HQ 這個帳號用 USD（跟店內 meepShop 的 TWD 不同），所以不能用共用的 fmtMoney（寫死 TWD）。
// 依資料回傳的幣別動態格式化。
function makeMoney(currency: string) {
  const cur = (currency || "usd").toUpperCase();
  let nf: Intl.NumberFormat;
  try {
    nf = new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 });
  } catch {
    nf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
  }
  return (n: number) => nf.format(n || 0);
}

/* ------------------------------------------------------------------ */
/*  Types（對齊 src/lib/hqrental.ts）                                   */
/* ------------------------------------------------------------------ */

type Bucket = {
  revenue: number;
  orders: number;
  totalDays: number;
  avgDays: number;
  aov: number;
  customers: number;
};

type DailyPoint = {
  date: string;
  shortRevenue: number;
  longRevenue: number;
  shortOrders: number;
  longOrders: number;
  spend?: number; // FB 花費（USD，已排除 Alaska、已換算）
};

type SyncInfo = {
  lastSync: string | null;
  count: number;
  firstPickup: string | null;
  lastPickup: string | null;
};

type FbBlock = {
  spendUsd: number;
  spendTwd: number;
  excludedCampaigns: number;
  excludedTwd: number;
  usdToTwd: number;
  roas: number;
};

type RegionRow = {
  region: string;
  shortRevenue: number;
  shortOrders: number;
  longRevenue: number;
  longOrders: number;
  totalRevenue: number;
  totalOrders: number;
};

type AgeGroupRow = {
  group: "<25" | "25-34" | "35-44" | "45-54" | "55-64" | "65+" | "未知";
  shortRevenue: number;
  shortOrders: number;
  longRevenue: number;
  longOrders: number;
  totalRevenue: number;
  totalOrders: number;
  customers: number;
};

type Analysis = {
  thresholdDays: number;
  currency: string;
  short: Bucket;
  long: Bucket;
  daily: DailyPoint[];
  regions: RegionRow[];
  ageGroups: AgeGroupRow[];
  totalReservations: number;
  fb: FbBlock | null;
  fbError: string | null;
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

/* ------------------------------------------------------------------ */
/*  色彩系統 —— 兩個租賃類型各一個色，貫穿卡片/圖表/表格                    */
/*  一般租車 = sky（量大、日常）  長期租車 = violet（高價、也對應「銷售分析」分類色） */
/* ------------------------------------------------------------------ */

type Series = {
  hex: string; // 給 recharts 用
  dot: string;
  text: string;
  strongText: string;
  badge: string;
  bar: string; // 卡片頂端漸層條
  tint: string; // 卡片底色微光
  ring: string; // 卡片邊框
  glow: string;
  gradId: string;
};

const SERIES: { short: Series; long: Series } = {
  short: {
    hex: "#38bdf8",
    dot: "bg-sky-400",
    text: "text-sky-300",
    strongText: "text-sky-200",
    badge: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    bar: "from-sky-400 to-cyan-400",
    tint: "from-sky-500/[0.08]",
    ring: "border-sky-500/25",
    glow: "shadow-[0_0_45px_-14px_rgba(56,189,248,0.55)]",
    gradId: "gShort",
  },
  long: {
    hex: "#a78bfa",
    dot: "bg-violet-400",
    text: "text-violet-300",
    strongText: "text-violet-200",
    badge: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    bar: "from-violet-400 to-fuchsia-400",
    tint: "from-violet-500/[0.08]",
    ring: "border-violet-500/25",
    glow: "shadow-[0_0_45px_-14px_rgba(167,139,250,0.55)]",
    gradId: "gLong",
  },
};

/* ------------------------------------------------------------------ */
/*  Page                                                              */
/* ------------------------------------------------------------------ */

export default function HqRentalPage() {
  const [range, setRange] = useState(() => presetRange("30d"));
  const [preset, setPreset] = useState("30d");
  const [data, setData] = useState<Analysis | null>(null);
  const [compare, setCompare] = useState<Analysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncInfo, setSyncInfo] = useState<SyncInfo | null>(null);

  // 「更新資料」按鈕：開一條 SSE 收 sync-hqrental.mjs 的即時進度
  const [syncing, setSyncing] = useState(false);
  const [syncLog, setSyncLog] = useState<string[]>([]);
  const [refetchTick, setRefetchTick] = useState(0);

  // 圖表：粒度 + 系列開關
  const [gran, setGran] = useState<Granularity>("day");
  const [showShort, setShowShort] = useState(true);
  const [showLong, setShowLong] = useState(true);
  const [showSpend, setShowSpend] = useState(true);

  // 比較模式
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [compareMode, setCompareMode] = useState<"previous" | "custom">("previous");
  const [cmpCustom, setCmpCustom] = useState<{ since: string; until: string }>(
    () => previousRange(presetRange("30d"))
  );

  const compareRange = useMemo(
    () => (compareMode === "custom" ? cmpCustom : previousRange(range)),
    [compareMode, cmpCustom, range]
  );

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({ since: range.since, until: range.until });
        if (compareEnabled) {
          qs.set("compareSince", compareRange.since);
          qs.set("compareUntil", compareRange.until);
        }
        const res = await fetch(`/api/hqrental?${qs.toString()}`);
        const json = await res.json();
        if (cancelled) return;
        if (json.error) throw new Error(json.error);
        setData(json.data);
        setCompare(json.compare ?? null);
        setSyncInfo(json.sync ?? null);
      } catch (e: any) {
        if (!cancelled) setError(e.message || "載入失敗");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [range, compareEnabled, compareRange.since, compareRange.until, refetchTick]);

  function startSync() {
    if (syncing) return;
    setSyncing(true);
    setSyncLog([]);
    const es = new EventSource("/api/hqrental/sync");
    es.addEventListener("message", (e) => {
      setSyncLog((lines) => [...lines.slice(-40), e.data]); // 只留最後 40 行
    });
    es.addEventListener("error", (e: any) => {
      // SSE 內建的 error 事件（連線問題）跟我們主動 send("error", ...) 會混在一起
      // 只有 e.data 有值的才是我們自己送的錯誤訊息
      if (e?.data) setSyncLog((lines) => [...lines, `⚠ ${e.data}`]);
    });
    es.addEventListener("done", (e: any) => {
      const code = Number(e.data);
      setSyncLog((lines) => [...lines, code === 0 ? "✅ 同步完成，重新載入資料…" : `❌ 同步失敗 (exit ${code})`]);
      es.close();
      setSyncing(false);
      if (code === 0) setRefetchTick((n) => n + 1); // 觸發主資料重抓
    });
  }

  const money = useMemo(() => makeMoney(data?.currency ?? "usd"), [data?.currency]);

  const total = useMemo(() => {
    if (!data) return null;
    const revenue = data.short.revenue + data.long.revenue;
    const orders = data.short.orders + data.long.orders;
    return {
      revenue,
      orders,
      longRevShare: revenue > 0 ? (data.long.revenue / revenue) * 100 : 0,
      longOrderShare: orders > 0 ? (data.long.orders / orders) * 100 : 0,
    };
  }, [data]);

  // 依粒度把 daily 桶起來給趨勢圖用。day 就直接回傳 daily。
  const chartData = useMemo(() => {
    if (!data) return [];
    if (gran === "day") return data.daily;
    const byBucket = new Map<string, DailyPoint>();
    for (const d of data.daily) {
      const key = bucketDate(d.date, gran);
      const e = byBucket.get(key) ?? {
        date: key,
        shortRevenue: 0,
        longRevenue: 0,
        shortOrders: 0,
        longOrders: 0,
        spend: 0,
      };
      e.shortRevenue += d.shortRevenue;
      e.longRevenue += d.longRevenue;
      e.shortOrders += d.shortOrders;
      e.longOrders += d.longOrders;
      e.spend = (e.spend ?? 0) + (d.spend ?? 0);
      byBucket.set(key, e);
    }
    return [...byBucket.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [data, gran]);

  const compareTotal = useMemo(() => {
    if (!compare) return null;
    const revenue = compare.short.revenue + compare.long.revenue;
    const orders = compare.short.orders + compare.long.orders;
    return {
      revenue,
      orders,
      longRevShare: revenue > 0 ? (compare.long.revenue / revenue) * 100 : 0,
      longOrderShare: orders > 0 ? (compare.long.orders / orders) * 100 : 0,
    };
  }, [compare]);

  function applyPreset(key: string) {
    setPreset(key);
    setRange(presetRange(key));
  }

  // 手動改日期：清掉快捷高亮（preset=""），並確保 since ≤ until 不會顛倒。
  function setCustomDate(which: "since" | "until", value: string) {
    if (!value) return;
    setPreset("");
    setRange((r) => {
      const next = { ...r, [which]: value };
      if (next.since > next.until) {
        // 顛倒時把另一端跟上，避免空區間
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
            <h1 className="text-xl font-semibold bg-gradient-to-r from-sky-300 via-slate-100 to-violet-300 bg-clip-text text-transparent">
              HQ RentalSoft 租賃分析
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              <span className={SERIES.short.text}>一般租車</span>
              <span className="text-slate-600"> vs </span>
              <span className={SERIES.long.text}>長期租車</span>
              <span className="text-slate-500"> —— 營收、訂單、地區差別</span>
              {data && (
                <span className="text-slate-600"> · 租期 ≥ {data.thresholdDays} 天算長期</span>
              )}
            </p>
            {/* 資料新鮮度 + 更新按鈕 */}
            <div className="mt-2 flex items-center gap-2 flex-wrap text-xs text-slate-500">
              <span>
                資料:
                {" "}
                {syncInfo?.lastSync
                  ? new Date(syncInfo.lastSync).toLocaleString("zh-TW")
                  : "尚未同步"}
                {syncInfo?.count ? ` · ${fmtNum(syncInfo.count)} 筆` : ""}
              </span>
              <button
                onClick={startSync}
                disabled={syncing}
                className={`px-2.5 py-1 rounded-md border text-xs transition inline-flex items-center gap-1.5 ${
                  syncing
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-300 cursor-wait"
                    : "border-slate-800 bg-slate-900 text-slate-300 hover:border-sky-500/60 hover:text-sky-300"
                }`}
                title="重新從 HQ Rental API 拉最新資料（約 2 分半）"
              >
                <span className={syncing ? "animate-spin inline-block" : "inline-block"}>
                  {syncing ? "⟳" : "↻"}
                </span>
                {syncing ? "同步中…" : "更新資料"}
              </button>
            </div>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                onClick={() => applyPreset(p.key)}
                className={`px-3 py-1.5 rounded-lg text-sm border transition ${
                  preset === p.key
                    ? "border-sky-500/70 bg-sky-500/15 text-sky-200 shadow-[0_0_20px_-8px_rgba(56,189,248,0.6)]"
                    : "border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-slate-200"
                }`}
              >
                {p.label}
              </button>
            ))}

            {/* 自訂區間 —— 選了日期就取消上面的快捷高亮 */}
            <div
              className={`flex items-center gap-1.5 ml-1 pl-2 border-l border-slate-800 rounded-lg ${
                preset === "" ? "ring-1 ring-sky-500/40" : ""
              }`}
            >
              <input
                type="date"
                value={range.since}
                max={range.until}
                onChange={(e) => setCustomDate("since", e.target.value)}
                className="px-2 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-300
                           hover:border-slate-600 focus:outline-none focus:border-sky-500/60 [color-scheme:dark]"
              />
              <span className="text-slate-600 text-xs">→</span>
              <input
                type="date"
                value={range.until}
                min={range.since}
                onChange={(e) => setCustomDate("until", e.target.value)}
                className="px-2 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-300
                           hover:border-slate-600 focus:outline-none focus:border-sky-500/60 [color-scheme:dark]"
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
                ? "bg-violet-500/20 text-violet-300 border-violet-500/50"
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
                    ? "bg-violet-500/15 text-violet-300 border-violet-500/40"
                    : "bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-600"
                }`}
              >
                上一期
              </button>
              <button
                onClick={() => setCompareMode("custom")}
                className={`px-3 py-1.5 rounded-lg text-sm border transition ${
                  compareMode === "custom"
                    ? "bg-violet-500/15 text-violet-300 border-violet-500/40"
                    : "bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-600"
                }`}
              >
                自訂
              </button>
              {compareMode === "custom" && (
                <div className="flex items-center gap-1 px-2 py-1 rounded-lg border bg-violet-500/10 border-violet-500/40">
                  <input
                    type="date"
                    value={cmpCustom.since}
                    max={cmpCustom.until}
                    onChange={(e) =>
                      setCmpCustom((r) => ({ ...r, since: e.target.value || r.since }))
                    }
                    className="bg-transparent text-sm text-slate-200 outline-none [color-scheme:dark]"
                  />
                  <span className="text-slate-500">→</span>
                  <input
                    type="date"
                    value={cmpCustom.until}
                    min={cmpCustom.since}
                    onChange={(e) =>
                      setCmpCustom((r) => ({ ...r, until: e.target.value || r.until }))
                    }
                    className="bg-transparent text-sm text-slate-200 outline-none [color-scheme:dark]"
                  />
                </div>
              )}
              <span className="text-xs text-violet-400/80 font-mono">
                對照：{compareRange.since} → {compareRange.until}
              </span>
            </>
          )}
        </div>

        {/* 同步進度：即時 log。同步結束成功會自動清掉；失敗保留讓用戶看得到訊息 */}
        {(syncing || syncLog.length > 0) && (
          <div className="mb-5 rounded-xl border border-slate-800 bg-slate-950/60 overflow-hidden">
            <div className="px-4 py-2 border-b border-slate-800 text-xs text-slate-400 flex items-center gap-2">
              <span className={syncing ? "text-amber-400 animate-pulse" : "text-emerald-400"}>●</span>
              <span>{syncing ? "同步進行中" : "同步結束"}</span>
              {!syncing && (
                <button
                  onClick={() => setSyncLog([])}
                  className="ml-auto text-slate-500 hover:text-slate-300"
                >
                  收起
                </button>
              )}
            </div>
            <div className="px-4 py-2 max-h-40 overflow-y-auto font-mono text-xs text-slate-300 leading-relaxed">
              {syncLog.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-900 bg-rose-950/40 text-rose-300 px-4 py-3 text-sm mb-5">
            <div className="font-medium">載入失敗</div>
            <div className="mt-1 text-rose-400/90 font-mono text-xs break-all">{error}</div>
            <div className="mt-2 text-rose-300/80">
              若是找不到 DB，請先執行 <code>npm run sync:hqrental</code>；
              若是 401，請確認 <code>.env.local</code> 的 HQ 連線設定。
            </div>
          </div>
        )}

        {loading && !data && (
          <div className="text-slate-400 text-sm py-20 text-center">載入中…</div>
        )}

        {data && (
          <>
            {/* 一般 vs 長期 對照卡 */}
            <div className="grid md:grid-cols-2 gap-4 mb-5">
              <BucketCard
                title="一般租車"
                sub={`租期 < ${data.thresholdDays} 天`}
                series={SERIES.short}
                bucket={data.short}
                prev={compare?.short ?? null}
                revShare={total ? 100 - total.longRevShare : 0}
                money={money}
              />
              <BucketCard
                title="長期租車"
                sub={`租期 ≥ ${data.thresholdDays} 天`}
                series={SERIES.long}
                bucket={data.long}
                prev={compare?.long ?? null}
                revShare={total ? total.longRevShare : 0}
                money={money}
              />
            </div>

            {/* 合計列 */}
            {total && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                <Kpi
                  label="總營收"
                  value={money(total.revenue)}
                  accent="slate"
                  delta={compareTotal ? deltaPct(total.revenue, compareTotal.revenue) : null}
                  prev={compareTotal ? money(compareTotal.revenue) : null}
                />
                <Kpi
                  label="總訂單"
                  value={fmtNum(total.orders)}
                  accent="slate"
                  delta={compareTotal ? deltaPct(total.orders, compareTotal.orders) : null}
                  prev={compareTotal ? fmtNum(compareTotal.orders) : null}
                />
                <Kpi
                  label="長期營收占比"
                  value={fmtPct(total.longRevShare)}
                  accent="violet"
                  // 占比是「絕對值差」比「相對值差」更容易讀
                  delta={compareTotal ? total.longRevShare - compareTotal.longRevShare : null}
                  deltaFormat="pp"
                  prev={compareTotal ? fmtPct(compareTotal.longRevShare) : null}
                />
                <Kpi
                  label="長期訂單占比"
                  value={fmtPct(total.longOrderShare)}
                  accent="violet"
                  delta={compareTotal ? total.longOrderShare - compareTotal.longOrderShare : null}
                  deltaFormat="pp"
                  prev={compareTotal ? fmtPct(compareTotal.longOrderShare) : null}
                />
              </div>
            )}

            {/* FB 花費 / ROAS —— 只在 FB 帳號有資料時才顯示這一列 */}
            {data.fb && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                <Kpi
                  label="FB 花費 (USD)"
                  value={money(data.fb.spendUsd)}
                  accent="amber"
                  delta={compare?.fb ? deltaPct(data.fb.spendUsd, compare.fb.spendUsd) : null}
                  prev={compare?.fb ? money(compare.fb.spendUsd) : null}
                />
                <Kpi
                  label="FB 花費 (TWD)"
                  value={new Intl.NumberFormat("zh-TW", { style: "currency", currency: "TWD", maximumFractionDigits: 0 }).format(data.fb.spendTwd)}
                  accent="amber"
                />
                <Kpi
                  label="ROAS"
                  value={data.fb.roas > 0 ? `${fmtDec(data.fb.roas, 2)}x` : "—"}
                  accent="amber"
                  delta={compare?.fb && compare.fb.roas > 0 ? deltaPct(data.fb.roas, compare.fb.roas) : null}
                  prev={compare?.fb && compare.fb.roas > 0 ? `${fmtDec(compare.fb.roas, 2)}x` : null}
                />
                <div className="rounded-xl border border-slate-800 border-l-2 border-l-slate-700 bg-slate-900/40 px-4 py-3">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500">帳號 · 匯率 · 排除</div>
                  <div className="text-xs text-slate-300 mt-1 leading-relaxed">
                    <div className="font-mono">act_1096200495023692</div>
                    <div>
                      1 USD = <span className="text-slate-100 tabular-nums">{data.fb.usdToTwd}</span> TWD
                    </div>
                    <div title={`排除的 TWD：${fmtNum(data.fb.excludedTwd)}`}>
                      排除 <span className="text-slate-100">{data.fb.excludedCampaigns}</span> 個 Alaska 活動
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* FB 抓取失敗提示（例如 token 過期） */}
            {data.fbError && !data.fb && (
              <div className="rounded-xl border border-amber-900/60 bg-amber-950/30 text-amber-300 px-4 py-3 text-sm mb-6">
                FB 花費載入失敗：<span className="font-mono text-xs">{data.fbError}</span>
                <div className="mt-1 text-amber-400/70 text-xs">
                  通常是 FB token 過期，去 Graph API Explorer 換一組後改 <code>.env.local</code> 的 <code>FB_ACCESS_TOKEN</code>。
                </div>
              </div>
            )}

            {/* 營收趨勢：粒度 + 系列可切換 */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5 mb-6">
              <div className="flex items-center gap-3 flex-wrap mb-4">
                <h2 className="text-sm font-medium text-slate-300">
                  營收趨勢（依建立日）
                </h2>
                <div className="ml-auto flex items-center gap-2 flex-wrap">
                  {/* 粒度：日/週/月 */}
                  <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900 p-0.5">
                    {(["day", "week", "month"] as const).map((g) => (
                      <button
                        key={g}
                        onClick={() => setGran(g)}
                        className={`px-3 py-1 text-xs rounded-md transition ${
                          gran === g
                            ? "bg-sky-500/20 text-sky-300"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {g === "day" ? "日" : g === "week" ? "週" : "月"}
                      </button>
                    ))}
                  </div>
                  {/* 系列開關 */}
                  <SeriesChip label="一般租車" color={SERIES.short.hex} on={showShort} onToggle={() => setShowShort((v) => !v)} />
                  <SeriesChip label="長期租車" color={SERIES.long.hex} on={showLong} onToggle={() => setShowLong((v) => !v)} />
                  {data.fb && (
                    <SeriesChip label="FB 花費" color="#f59e0b" on={showSpend} onToggle={() => setShowSpend((v) => !v)} />
                  )}
                </div>
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
                    <defs>
                      <linearGradient id={SERIES.short.gradId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={SERIES.short.hex} stopOpacity={0.5} />
                        <stop offset="95%" stopColor={SERIES.short.hex} stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id={SERIES.long.gradId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={SERIES.long.hex} stopOpacity={0.5} />
                        <stop offset="95%" stopColor={SERIES.long.hex} stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                    <XAxis dataKey="date" tick={{ fill: "#64748b", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "#1e293b" }} />
                    {/* 有任何租車系列開著 → 顯示左軸；全部關掉就藏起來，讓右軸 FB 佔滿 */}
                    {(showShort || showLong) && (
                      <YAxis
                        yAxisId="left"
                        tick={{ fill: "#64748b", fontSize: 11 }}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => fmtNum(v)}
                        width={64}
                      />
                    )}
                    {/* 右軸：FB 花費。跟營收數量級不同，共軸會壓成一條線 */}
                    {data.fb && showSpend && (
                      <YAxis
                        yAxisId="right"
                        orientation="right"
                        tick={{ fill: "#f59e0b", fontSize: 11 }}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => fmtNum(v)}
                        width={56}
                      />
                    )}
                    <Tooltip
                      contentStyle={{
                        background: "#0f172a",
                        border: "1px solid #334155",
                        borderRadius: 12,
                        color: "#e2e8f0",
                      }}
                      formatter={(v: any, name: any) => [money(Number(v)), name]}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {showShort && (
                      <Area
                        yAxisId="left"
                        type="monotone"
                        dataKey="shortRevenue"
                        name="一般租車"
                        stroke={SERIES.short.hex}
                        strokeWidth={2}
                        fill={`url(#${SERIES.short.gradId})`}
                      />
                    )}
                    {showLong && (
                      <Area
                        yAxisId="left"
                        type="monotone"
                        dataKey="longRevenue"
                        name="長期租車"
                        stroke={SERIES.long.hex}
                        strokeWidth={2}
                        fill={`url(#${SERIES.long.gradId})`}
                      />
                    )}
                    {data.fb && showSpend && (
                      <Line
                        yAxisId="right"
                        type="monotone"
                        dataKey="spend"
                        name="FB 花費"
                        stroke="#f59e0b"
                        strokeWidth={2}
                        dot={false}
                        activeDot={{ r: 4 }}
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* 地區差別 */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5">
              <div className="flex items-center gap-3 mb-4">
                <h2 className="text-sm font-medium text-slate-300">地區（取車據點）差別</h2>
                <div className="flex items-center gap-3 text-[11px] text-slate-500">
                  <span className="flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-sm ${SERIES.short.dot}`} />一般
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-sm ${SERIES.long.dot}`} />長期
                  </span>
                </div>
              </div>
              {data.regions.length === 0 ? (
                <div className="text-slate-500 text-sm py-8 text-center">此區間無資料</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-800">
                        <th className="text-left font-medium py-2 pr-4">據點</th>
                        <th className={`text-right font-medium py-2 px-3 ${SERIES.short.text}`}>一般營收</th>
                        <th className="text-right font-medium py-2 px-3">一般單</th>
                        <th className={`text-right font-medium py-2 px-3 ${SERIES.long.text}`}>長期營收</th>
                        <th className="text-right font-medium py-2 px-3">長期單</th>
                        <th className="text-left font-medium py-2 px-3 w-40">長期營收占比</th>
                        <th className="text-right font-medium py-2 pl-3">合計營收</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.regions.map((r) => {
                        const share =
                          r.totalRevenue > 0 ? (r.longRevenue / r.totalRevenue) * 100 : 0;
                        return (
                          <tr
                            key={r.region}
                            className="border-b border-slate-800/60 hover:bg-slate-800/30"
                          >
                            <td className="py-2 pr-4 text-slate-200">{r.region}</td>
                            <td className="py-2 px-3 text-right text-slate-300 tabular-nums">
                              {money(r.shortRevenue)}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-500 tabular-nums">
                              {fmtNum(r.shortOrders)}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-300 tabular-nums">
                              {money(r.longRevenue)}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-500 tabular-nums">
                              {fmtNum(r.longOrders)}
                            </td>
                            <td className="py-2 px-3">
                              <ShareBar share={share} />
                            </td>
                            <td className="py-2 pl-3 text-right text-slate-100 font-medium tabular-nums">
                              {money(r.totalRevenue)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* 年齡層分布：以取車日當時的年齡分組 */}
            <section className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5 mt-6">
              <div className="flex items-center gap-3 mb-4 flex-wrap">
                <h2 className="text-sm font-medium text-slate-300">年齡層分布</h2>
                <span className="text-[11px] text-slate-500">依取車日當時的年齡</span>
                <div className="flex items-center gap-3 text-[11px] text-slate-500 ml-auto">
                  <span className="flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-sm ${SERIES.short.dot}`} />一般
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-sm ${SERIES.long.dot}`} />長期
                  </span>
                </div>
              </div>
              <AgeGroupChart rows={data.ageGroups} money={money} />
            </section>

            <p className="text-xs text-slate-600 mt-4">
              共 {fmtNum(data.totalReservations)} 筆計入營收的預約（已排除取消／未成立）。
            </p>
          </>
        )}
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  小元件                                                            */
/* ------------------------------------------------------------------ */

function BucketCard({
  title,
  sub,
  series,
  bucket,
  prev,
  revShare,
  money,
}: {
  title: string;
  sub: string;
  series: Series;
  bucket: Bucket;
  prev: Bucket | null;
  revShare: number;
  money: (n: number) => string;
}) {
  return (
    <div
      className={`relative overflow-hidden rounded-2xl border ${series.ring} ${series.glow}
        bg-gradient-to-b ${series.tint} to-slate-900/40`}
    >
      {/* 頂端漸層強調條 */}
      <div className={`h-1 w-full bg-gradient-to-r ${series.bar}`} />
      <div className="p-5">
        <div className="flex items-center gap-2 mb-4">
          <span className={`inline-block w-2.5 h-2.5 rounded-full ${series.dot}`} />
          <h2 className="text-sm font-medium text-slate-100">{title}</h2>
          <span className="text-[11px] text-slate-500">{sub}</span>
          <span
            className={`ml-auto text-[11px] px-2 py-0.5 rounded-full border tabular-nums ${series.badge}`}
          >
            營收 {fmtPct(revShare)}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Stat
            label="營收"
            value={money(bucket.revenue)}
            className={`text-lg font-semibold ${series.strongText}`}
            delta={prev ? deltaPct(bucket.revenue, prev.revenue) : null}
            prev={prev ? money(prev.revenue) : null}
          />
          <Stat
            label="訂單數"
            value={fmtNum(bucket.orders)}
            className="text-lg font-semibold text-slate-100"
            delta={prev ? deltaPct(bucket.orders, prev.orders) : null}
            prev={prev ? fmtNum(prev.orders) : null}
          />
          <Stat label="平均客單" value={money(bucket.aov)} />
          <Stat label="平均租期" value={`${fmtDec(bucket.avgDays, 1)} 天`} />
          <Stat label="客戶數" value={fmtNum(bucket.customers)} />
          <Stat label="總租期天數" value={fmtNum(bucket.totalDays)} />
        </div>
      </div>
    </div>
  );
}

/** 圖表系列開關按鈕。用該系列的顏色當作 pill 底色，看得出對應到哪條線。 */
function SeriesChip({
  label,
  color,
  on,
  onToggle,
}: {
  label: string;
  color: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      onClick={onToggle}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs border transition ${
        on
          ? "bg-slate-800/60 text-slate-100 border-slate-700"
          : "bg-slate-900 text-slate-500 border-slate-800 hover:text-slate-300"
      }`}
      title={on ? "點一下隱藏" : "點一下顯示"}
    >
      <span
        className="inline-block w-2.5 h-2.5 rounded-sm"
        style={{ background: color, opacity: on ? 1 : 0.25 }}
      />
      {label}
    </button>
  );
}

function Stat({
  label,
  value,
  className,
  delta,
  prev,
}: {
  label: string;
  value: string;
  className?: string;
  delta?: number | null;
  prev?: string | null;
}) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`tabular-nums ${className ?? "text-slate-300"}`}>{value}</div>
      {delta != null && <Delta value={delta} prev={prev} />}
    </div>
  );
}

const KPI_ACCENT: Record<"slate" | "violet" | "sky" | "amber", string> = {
  slate: "border-l-slate-700",
  sky: "border-l-sky-500/70",
  violet: "border-l-violet-500/70",
  amber: "border-l-amber-500/70",
};

function Kpi({
  label,
  value,
  accent = "slate",
  delta,
  prev,
  deltaFormat = "pct",
}: {
  label: string;
  value: string;
  accent?: "slate" | "violet" | "sky" | "amber";
  delta?: number | null;
  prev?: string | null;
  /** pct = 相對變化%，pp = 百分點差（給占比欄用） */
  deltaFormat?: "pct" | "pp";
}) {
  return (
    <div
      className={`rounded-xl border border-slate-800 border-l-2 ${KPI_ACCENT[accent]} bg-slate-900/40 px-4 py-3`}
    >
      <div className="text-[11px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className="text-lg text-slate-100 font-semibold tabular-nums mt-0.5">{value}</div>
      {delta != null && <Delta value={delta} prev={prev} format={deltaFormat} />}
    </div>
  );
}

/** 漲跌小標：綠上、紅下、灰持平。滑鼠 hover 顯示對照期實際值。 */
function Delta({
  value,
  prev,
  format = "pct",
}: {
  value: number;
  prev?: string | null;
  format?: "pct" | "pp";
}) {
  const up = value > 0;
  const down = value < 0;
  const color = up ? "text-emerald-400" : down ? "text-rose-400" : "text-slate-500";
  const arrow = up ? "▲" : down ? "▼" : "–";
  const abs = Math.abs(value);
  const label = format === "pp"
    ? `${fmtDec(abs, 1)}pp`   // 百分點
    : `${fmtDec(abs, 1)}%`;   // 相對變化
  return (
    <div
      className={`text-[11px] tabular-nums mt-0.5 ${color}`}
      title={prev != null ? `對照期：${prev}` : undefined}
    >
      {arrow} {label}
    </div>
  );
}

/** 長期營收占比：一條 sky→violet 的軌道 + 數字，一眼看出這個據點偏長期還偏一般。 */
function ShareBar({ share }: { share: number }) {
  const pct = Math.max(0, Math.min(100, share));
  return (
    <div className="flex items-center gap-2">
      <div className="relative h-1.5 flex-1 rounded-full bg-sky-500/20 overflow-hidden">
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-400"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-xs tabular-nums text-slate-400 w-12 text-right">{fmtPct(share)}</span>
    </div>
  );
}

/**
 * 年齡層分布：橫向堆疊條 —— 每個年齡層一列，一般(sky) + 長期(violet) 疊在一起，
 * 條長是「該年齡層總營收 / 所有年齡層最大營收」的相對比例。右側顯示訂單、營收、客戶數。
 * 空的年齡層直接不畫，避免整排 0。
 */
function AgeGroupChart({
  rows,
  money,
}: {
  rows: AgeGroupRow[];
  money: (n: number) => string;
}) {
  const visible = rows.filter((r) => r.totalOrders > 0);
  if (visible.length === 0) {
    return <div className="text-slate-500 text-sm py-6 text-center">此區間無資料</div>;
  }
  const maxRev = Math.max(...visible.map((r) => r.totalRevenue), 1);
  const grandRev = visible.reduce((s, r) => s + r.totalRevenue, 0);
  const grandOrders = visible.reduce((s, r) => s + r.totalOrders, 0);

  return (
    <div className="space-y-2.5">
      {visible.map((r) => {
        const width = (r.totalRevenue / maxRev) * 100;
        const shortPortion = r.totalRevenue > 0 ? (r.shortRevenue / r.totalRevenue) * 100 : 0;
        const revShare = grandRev > 0 ? (r.totalRevenue / grandRev) * 100 : 0;
        const ordShare = grandOrders > 0 ? (r.totalOrders / grandOrders) * 100 : 0;
        return (
          <div key={r.group} className="grid grid-cols-[64px_1fr_auto] items-center gap-3">
            {/* 年齡標籤 */}
            <div className="text-sm text-slate-300 tabular-nums text-right pr-1">
              {r.group}
              <div className="text-[10px] text-slate-500">
                {fmtNum(r.totalOrders)} 單 · {fmtPct(ordShare)}
              </div>
            </div>

            {/* 條 —— 相對於最大營收的長度，內部用 sky+violet 堆疊 */}
            <div
              className="relative h-6 rounded-md bg-slate-800/40 overflow-hidden"
              title={`一般 ${money(r.shortRevenue)}（${fmtNum(r.shortOrders)} 單）　長期 ${money(r.longRevenue)}（${fmtNum(r.longOrders)} 單）`}
            >
              <div
                className="absolute inset-y-0 left-0 flex"
                style={{ width: `${width}%` }}
              >
                <div
                  className="h-full bg-sky-500/70"
                  style={{ width: `${shortPortion}%` }}
                />
                <div
                  className="h-full bg-violet-500/70"
                  style={{ width: `${100 - shortPortion}%` }}
                />
              </div>
            </div>

            {/* 右側數字 */}
            <div className="text-right text-sm text-slate-200 tabular-nums w-40">
              {money(r.totalRevenue)}
              <div className="text-[10px] text-slate-500">
                占營收 {fmtPct(revShare)} · {fmtNum(r.customers)} 客
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
