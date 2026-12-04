"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { fmtMoney, fmtNum, fmtPct, fmtDec, presetRange, iso } from "@/lib/format";
import { useSelectedAccount } from "@/lib/use-account";
import { useSelectedGA4Property } from "@/lib/use-ga4-account";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

type BlendedRow = {
  date: string;
  // Meta
  metaSpend: number;
  metaImpressions: number;
  metaClicks: number;
  metaCtr: number;
  metaCpc: number;
  metaCpm: number;
  metaPurchases: number;
  metaPurchaseValue: number;
  metaRoas: number;
  metaCpa: number;
  // GA4
  ga4Sessions: number;
  ga4Users: number;
  ga4Conversions: number;
  ga4Revenue: number;
  ga4Purchases: number;
  ga4PurchaseRevenue: number;
  ga4AddToCarts: number;
  ga4Checkouts: number;
  ga4Transactions: number;
  // meepShop（實際成交，來自本地鏡像）
  meepRevenue: number;
  meepOrders: number;
  meepUnits: number;
  meepAov: number;
  // Blended (computed)
  blendedRoas: number;
  blendedCpa: number;
  blendedCostPerSession: number;
  trueRoas: number;
  ga4GapPct: number;
};

/** 三處（merge / rollup）共用，加新欄位時只改這裡。 */
function emptyRow(date: string): BlendedRow {
  return {
    date,
    metaSpend: 0, metaImpressions: 0, metaClicks: 0,
    metaCtr: 0, metaCpc: 0, metaCpm: 0,
    metaPurchases: 0, metaPurchaseValue: 0, metaRoas: 0, metaCpa: 0,
    ga4Sessions: 0, ga4Users: 0, ga4Conversions: 0,
    ga4Revenue: 0, ga4Purchases: 0, ga4PurchaseRevenue: 0,
    ga4AddToCarts: 0, ga4Checkouts: 0, ga4Transactions: 0,
    meepRevenue: 0, meepOrders: 0, meepUnits: 0, meepAov: 0,
    blendedRoas: 0, blendedCpa: 0, blendedCostPerSession: 0,
    trueRoas: 0, ga4GapPct: 0,
  };
}

/** merge / rollup 共用的衍生指標計算。 */
function deriveBlended(e: BlendedRow) {
  if (e.metaImpressions > 0) {
    e.metaCtr = (e.metaClicks / e.metaImpressions) * 100;
    e.metaCpm = (e.metaSpend / e.metaImpressions) * 1000;
  }
  if (e.metaClicks > 0) e.metaCpc = e.metaSpend / e.metaClicks;
  if (e.metaSpend > 0) {
    e.metaRoas = e.metaPurchaseValue / e.metaSpend;
    e.blendedRoas = e.ga4Revenue / e.metaSpend;
    e.trueRoas = e.meepRevenue / e.metaSpend;
  }
  if (e.ga4Conversions > 0) e.blendedCpa = e.metaSpend / e.ga4Conversions;
  if (e.metaPurchases > 0) e.metaCpa = e.metaSpend / e.metaPurchases;
  if (e.ga4Sessions > 0) e.blendedCostPerSession = e.metaSpend / e.ga4Sessions;
  if (e.meepOrders > 0) e.meepAov = e.meepRevenue / e.meepOrders;
  // GA4 回報的購買收益跟後台實際差多少（正 = GA4 高報）
  if (e.meepRevenue > 0) {
    e.ga4GapPct = ((e.ga4PurchaseRevenue - e.meepRevenue) / e.meepRevenue) * 100;
  }
}

type MetricDef = {
  key: string;
  label: string;
  fmt: (n: number) => string;
  dir: "up" | "down";
  source: "meta" | "ga4" | "blended" | "meep";
};

type Granularity = "day" | "week" | "month";

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const PRESETS: { key: string; label: string }[] = [
  { key: "yesterday", label: "昨日" },
  { key: "7d", label: "近 7 天" },
  { key: "14d", label: "近 14 天" },
  { key: "30d", label: "近 30 天" },
];

const METRICS: MetricDef[] = [
  // meepShop（實際成交，唯一的真實數字）
  { key: "meepRevenue", label: "實際營收", fmt: fmtMoney, dir: "up", source: "meep" },
  { key: "meepOrders", label: "實際訂單", fmt: fmtNum, dir: "up", source: "meep" },
  { key: "meepUnits", label: "實際件數", fmt: fmtNum, dir: "up", source: "meep" },
  { key: "meepAov", label: "實際客單價", fmt: fmtMoney, dir: "up", source: "meep" },
  { key: "trueRoas", label: "真實 ROAS", fmt: fmtDec, dir: "up", source: "meep" },
  { key: "ga4GapPct", label: "GA4 高報幅度", fmt: fmtPct, dir: "down", source: "meep" },
  // Blended
  { key: "blendedRoas", label: "綜合 ROAS", fmt: fmtDec, dir: "up", source: "blended" },
  { key: "blendedCpa", label: "綜合 CPA", fmt: fmtMoney, dir: "down", source: "blended" },
  { key: "blendedCostPerSession", label: "每次工作階段成本", fmt: fmtMoney, dir: "down", source: "blended" },
  // Meta
  { key: "metaSpend", label: "Meta 花費", fmt: fmtMoney, dir: "up", source: "meta" },
  { key: "metaImpressions", label: "Meta 曝光", fmt: fmtNum, dir: "up", source: "meta" },
  { key: "metaClicks", label: "Meta 點擊", fmt: fmtNum, dir: "up", source: "meta" },
  { key: "metaCtr", label: "Meta CTR", fmt: fmtPct, dir: "up", source: "meta" },
  { key: "metaCpc", label: "Meta CPC", fmt: fmtMoney, dir: "down", source: "meta" },
  { key: "metaCpm", label: "Meta CPM", fmt: fmtMoney, dir: "down", source: "meta" },
  { key: "metaPurchases", label: "Meta 購買", fmt: fmtNum, dir: "up", source: "meta" },
  { key: "metaPurchaseValue", label: "Meta 購買值", fmt: fmtMoney, dir: "up", source: "meta" },
  { key: "metaRoas", label: "Meta ROAS", fmt: fmtDec, dir: "up", source: "meta" },
  { key: "metaCpa", label: "Meta CPA", fmt: fmtMoney, dir: "down", source: "meta" },
  // GA4
  { key: "ga4Sessions", label: "GA4 工作階段", fmt: fmtNum, dir: "up", source: "ga4" },
  { key: "ga4Users", label: "GA4 使用者", fmt: fmtNum, dir: "up", source: "ga4" },
  { key: "ga4Conversions", label: "GA4 轉換", fmt: fmtNum, dir: "up", source: "ga4" },
  { key: "ga4Revenue", label: "GA4 收益", fmt: fmtMoney, dir: "up", source: "ga4" },
  { key: "ga4Purchases", label: "GA4 購買", fmt: fmtNum, dir: "up", source: "ga4" },
  { key: "ga4PurchaseRevenue", label: "GA4 購買收益", fmt: fmtMoney, dir: "up", source: "ga4" },
  { key: "ga4AddToCarts", label: "GA4 加入購物車", fmt: fmtNum, dir: "up", source: "ga4" },
  { key: "ga4Checkouts", label: "GA4 結帳", fmt: fmtNum, dir: "up", source: "ga4" },
  { key: "ga4Transactions", label: "GA4 交易", fmt: fmtNum, dir: "up", source: "ga4" },
];

const DEFAULT_KPI_KEYS = [
  "metaSpend",
  "meepRevenue",
  "trueRoas",
  "meepOrders",
  "ga4GapPct",
  "ga4Revenue",
  "blendedRoas",
  "blendedCpa",
  "ga4Sessions",
  "ga4Users",
  "ga4Conversions",
  "metaPurchases",
  "ga4Purchases",
  "blendedCostPerSession",
];

const DEFAULT_CHART_METRICS = ["metaSpend", "meepRevenue"];

const SERIES_COLORS = [
  "#38bdf8",
  "#f472b6",
  "#fb923c",
  "#34d399",
  "#a78bfa",
  "#fbbf24",
  "#f87171",
  "#22d3ee",
];

const SOURCE_COLORS: Record<string, string> = {
  meta: "text-blue-400",
  ga4: "text-orange-400",
  blended: "text-emerald-400",
  meep: "text-violet-400",
};

const SOURCE_BADGE_COLORS: Record<string, string> = {
  meta: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  ga4: "bg-orange-500/15 text-orange-400 border-orange-500/30",
  blended: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  meep: "bg-violet-500/15 text-violet-400 border-violet-500/30",
};

/* ------------------------------------------------------------------ */
/*  Page component                                                     */
/* ------------------------------------------------------------------ */

export default function BlendedPage() {
  const { accountId } = useSelectedAccount();
  const { propertyId: ga4PropertyId } = useSelectedGA4Property();

  // ---- Date range ----
  const [preset, setPreset] = useState<string>("7d");
  const [range, setRange] = useState(presetRange("7d"));
  const [customSince, setCustomSince] = useState(range.since);
  const [customUntil, setCustomUntil] = useState(range.until);

  // ---- Comparison ----
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [compareMode, setCompareMode] = useState<"previous" | "custom">("previous");
  const [cmpCustomSince, setCmpCustomSince] = useState("");
  const [cmpCustomUntil, setCmpCustomUntil] = useState("");

  const compareRange = useMemo(() => {
    if (compareMode === "custom" && cmpCustomSince && cmpCustomUntil) {
      return { since: cmpCustomSince, until: cmpCustomUntil };
    }
    return previousRange(range);
  }, [compareMode, cmpCustomSince, cmpCustomUntil, range]);

  // ---- Data ----
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blendedData, setBlendedData] = useState<BlendedRow[]>([]);
  const [compareData, setCompareData] = useState<BlendedRow[]>([]);

  // ---- KPI ----
  const [visibleKpis, setVisibleKpis] = useState<string[]>(DEFAULT_KPI_KEYS);

  // ---- Chart ----
  const [chartMetrics, setChartMetrics] = useState<string[]>(DEFAULT_CHART_METRICS);
  const [axisMap, setAxisMap] = useState<Record<string, "left" | "right">>({ ga4Revenue: "right" });
  const [mainGran, setMainGran] = useState<Granularity>("day");

  // ---- Table ----
  const [visibleCols, setVisibleCols] = useState<string[]>([
    "metaSpend",
    "ga4Revenue",
    "blendedRoas",
    "blendedCpa",
    "ga4Sessions",
    "ga4Users",
    "metaImpressions",
    "metaClicks",
    "ga4Conversions",
    "ga4Purchases",
    "metaPurchases",
    "blendedCostPerSession",
  ]);

  useEffect(() => {
    if (preset !== "custom") {
      const r = presetRange(preset);
      setRange(r);
      setCustomSince(r.since);
      setCustomUntil(r.until);
    }
  }, [preset]);

  const applyCustom = () => {
    if (!customSince || !customUntil) return;
    setPreset("custom");
    setRange({ since: customSince, until: customUntil });
  };

  // ---- Fetch both APIs and merge ----
  useEffect(() => {
    let cancelled = false;

    async function loadRange(r: { since: string; until: string }): Promise<BlendedRow[]> {
      const metaParams = new URLSearchParams({
        since: r.since,
        until: r.until,
        level: "account",
        time_increment: "1",
      });
      if (accountId) metaParams.set("account_id", accountId);

      const ga4Params = new URLSearchParams({
        since: r.since,
        until: r.until,
        date_granularity: "1",
      });
      if (ga4PropertyId) ga4Params.set("property_id", ga4PropertyId);

      const meepParams = new URLSearchParams({
        view: "daily",
        since: r.since,
        until: r.until,
      });

      const [metaRes, ga4Res, meepRes] = await Promise.all([
        fetch(`/api/insights?${metaParams}`).then((r) => r.json()),
        fetch(`/api/ga4?${ga4Params}`).then((r) => r.json()),
        fetch(`/api/meepshop?${meepParams}`).then((r) => r.json()),
      ]);

      if (metaRes.error) throw new Error(`Meta: ${metaRes.error}`);
      if (ga4Res.error) throw new Error(`GA4: ${ga4Res.error}`);
      // meepShop 鏡像沒同步時不該讓整頁掛掉，其他兩個來源仍然有用
      if (meepRes.error) console.warn("meepShop:", meepRes.error);

      return mergeByDate(metaRes.data || [], ga4Res.data || [], meepRes.rows || []);
    }

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const promises: Promise<BlendedRow[]>[] = [loadRange(range)];
        if (compareEnabled) promises.push(loadRange(compareRange));

        const results = await Promise.all(promises);
        if (cancelled) return;

        setBlendedData(results[0]);
        setCompareData(compareEnabled && results[1] ? results[1] : []);
      } catch (e: any) {
        if (!cancelled) setError(e.message || "Unknown error");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [range.since, range.until, accountId, ga4PropertyId, compareEnabled, compareRange.since, compareRange.until]);

  // ---- Derived data ----
  const totals = useMemo(() => aggregateBlended(blendedData), [blendedData]);
  const compareTotals = useMemo(
    () => (compareEnabled && compareData.length ? aggregateBlended(compareData) : null),
    [compareEnabled, compareData]
  );

  const mainRolled = useMemo(() => rollupBlended(blendedData, mainGran), [blendedData, mainGran]);
  const cmpRolled = useMemo(
    () => (compareEnabled ? rollupBlended(compareData, mainGran) : []),
    [compareEnabled, compareData, mainGran]
  );

  const mainChartData = useMemo(() => {
    if (!compareEnabled || !cmpRolled.length) return mainRolled;
    return mainRolled.map((row, i) => {
      const merged: any = { ...row };
      const cmp = cmpRolled[i];
      if (cmp) {
        for (const m of METRICS) merged[`cmp_${m.key}`] = (cmp as any)[m.key] || 0;
      }
      return merged;
    });
  }, [mainRolled, cmpRolled, compareEnabled]);

  const mainSeries = useMemo(() => {
    const items: {
      key: string;
      label: string;
      color: string;
      fmt: (n: number) => string;
      axis: "left" | "right";
      dashed?: boolean;
    }[] = [];
    chartMetrics.forEach((k, i) => {
      const m = METRICS.find((x) => x.key === k)!;
      const color = SERIES_COLORS[i % SERIES_COLORS.length];
      const axis = axisMap[k] || "left";
      items.push({ key: k, label: m.label, color, fmt: m.fmt, axis });
      if (compareEnabled) {
        items.push({
          key: `cmp_${k}`,
          label: `${m.label} (比較)`,
          color,
          fmt: m.fmt,
          axis,
          dashed: true,
        });
      }
    });
    return items;
  }, [chartMetrics, axisMap, compareEnabled]);

  // ---- Render ----
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="max-w-7xl mx-auto px-6 py-8">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              綜合分析
              <span className="ml-3 text-sm font-normal text-slate-500">Meta + GA4</span>
            </h1>
            <p className="text-sm text-slate-400 mt-1 font-mono">
              {range.since} → {range.until}
              {compareEnabled && (
                <span className="text-violet-400 ml-3">
                  vs {compareRange.since} → {compareRange.until}
                </span>
              )}
            </p>
          </div>
          <div className="flex gap-2 flex-wrap items-center">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                onClick={() => setPreset(p.key)}
                className={`px-3 py-1.5 rounded-lg text-sm border transition ${
                  preset === p.key
                    ? "bg-sky-500/20 text-sky-300 border-sky-500/50"
                    : "bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600"
                }`}
              >
                {p.label}
              </button>
            ))}
            <div
              className={`flex items-center gap-1 px-2 py-1 rounded-lg border ${
                preset === "custom"
                  ? "bg-sky-500/20 border-sky-500/50"
                  : "bg-slate-900 border-slate-800"
              }`}
            >
              <input
                type="date"
                value={customSince}
                onChange={(e) => setCustomSince(e.target.value)}
                className="bg-transparent text-sm text-slate-200 outline-none [color-scheme:dark]"
              />
              <span className="text-slate-500">→</span>
              <input
                type="date"
                value={customUntil}
                onChange={(e) => setCustomUntil(e.target.value)}
                className="bg-transparent text-sm text-slate-200 outline-none [color-scheme:dark]"
              />
              <button
                onClick={applyCustom}
                className="ml-1 px-2 py-0.5 rounded text-xs bg-sky-500 text-slate-950 font-medium hover:bg-sky-400"
              >
                套用
              </button>
            </div>
            <button
              onClick={() => setRange({ ...range })}
              className="px-3 py-1.5 rounded-lg text-sm border bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600"
              title="重新整理"
            >
              ↻
            </button>
          </div>
        </header>

        {/* Compare toggle */}
        <div className="flex items-center gap-3 mb-6 flex-wrap">
          <button
            onClick={() => setCompareEnabled((v) => !v)}
            className={`px-4 py-1.5 rounded-lg text-sm border transition ${
              compareEnabled
                ? "bg-violet-500/20 text-violet-300 border-violet-500/50"
                : "bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-600"
            }`}
          >
            {compareEnabled ? "比較: ON" : "比較"}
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
                    value={cmpCustomSince}
                    onChange={(e) => setCmpCustomSince(e.target.value)}
                    className="bg-transparent text-sm text-slate-200 outline-none [color-scheme:dark]"
                  />
                  <span className="text-slate-500">→</span>
                  <input
                    type="date"
                    value={cmpCustomUntil}
                    onChange={(e) => setCmpCustomUntil(e.target.value)}
                    className="bg-transparent text-sm text-slate-200 outline-none [color-scheme:dark]"
                  />
                </div>
              )}
              <span className="text-xs text-violet-400 font-mono">
                {compareRange.since} → {compareRange.until}
              </span>
            </>
          )}
        </div>

        {loading && (
          <div className="text-sm text-slate-500 py-10 text-center">載入 Meta + GA4 資料中…</div>
        )}

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-950/50 border border-red-900 text-sm text-red-300 whitespace-pre-wrap break-all">
            {error}
          </div>
        )}

        {/* Source legend */}
        <div className="flex gap-3 mb-4">
          {(["meta", "ga4", "blended"] as const).map((s) => (
            <span key={s} className={`px-2 py-0.5 rounded text-xs border ${SOURCE_BADGE_COLORS[s]}`}>
              {s === "meta" ? "Meta 廣告" : s === "ga4" ? "GA4 分析" : "綜合指標"}
            </span>
          ))}
        </div>

        {/* KPI Cards */}
        {!loading && (
          <section className="mb-6">
            <div className="flex items-center justify-between mb-3">
              <div className="text-[11px] uppercase tracking-wider text-slate-500">KPI 卡片</div>
              <MultiPicker
                label="卡片"
                options={METRICS.map((m) => ({ key: m.key, label: m.label }))}
                value={visibleKpis}
                onChange={(v) => setVisibleKpis(v.length ? v : ["blendedRoas"])}
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {METRICS.filter((m) => visibleKpis.includes(m.key)).map((m) => {
                const cur = (totals as any)[m.key] as number;
                const cmp = compareTotals ? ((compareTotals as any)[m.key] as number) : null;
                const delta = cmp !== null && cmp !== 0 ? ((cur - cmp) / cmp) * 100 : null;
                return (
                  <Kpi
                    key={m.key}
                    metric={m}
                    value={cur}
                    delta={delta}
                    compareValue={compareEnabled ? cmp : null}
                  />
                );
              })}
            </div>
          </section>
        )}

        {/* Main trend chart */}
        {!loading && (
          <section className="bg-slate-900/60 backdrop-blur rounded-xl border border-slate-800 p-5 mb-6">
            <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
              <h2 className="font-semibold text-slate-200">時間趨勢</h2>
              <div className="flex gap-2 flex-wrap">
                <GranularityToggle value={mainGran} onChange={setMainGran} />
                <MultiPicker
                  label="指標"
                  options={METRICS.map((m) => ({ key: m.key, label: m.label }))}
                  value={chartMetrics}
                  onChange={(v) => setChartMetrics(v.length ? v : ["metaSpend"])}
                />
              </div>
            </div>
            {chartMetrics.length > 1 && (
              <div className="flex gap-2 flex-wrap mb-3">
                <span className="text-[11px] uppercase tracking-wider text-slate-500 self-center">
                  Y 軸
                </span>
                {chartMetrics.map((k) => {
                  const m = METRICS.find((x) => x.key === k)!;
                  const side = axisMap[k] || "left";
                  return (
                    <button
                      key={k}
                      onClick={() =>
                        setAxisMap((prev) => ({
                          ...prev,
                          [k]: prev[k] === "right" ? "left" : "right",
                        }))
                      }
                      className={`px-2 py-1 rounded text-xs border transition ${
                        side === "right"
                          ? "bg-violet-500/20 text-violet-300 border-violet-500/40"
                          : "bg-slate-800 text-slate-300 border-slate-700"
                      }`}
                    >
                      {m.label}: {side === "left" ? "左" : "右"}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="h-80">
              <DualAxisChart data={mainChartData} xKey="date" series={mainSeries} />
            </div>
          </section>
        )}

        {/* Daily table */}
        {!loading && blendedData.length > 0 && (
          <section className="bg-slate-900/60 backdrop-blur rounded-xl border border-slate-800 p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold text-slate-200">每日明細</h2>
              <MultiPicker
                label="欄位"
                options={METRICS.map((m) => ({ key: m.key, label: m.label }))}
                value={visibleCols}
                onChange={(v) => setVisibleCols(v.length ? v : ["metaSpend"])}
              />
            </div>
            <DailyTable rows={blendedData} visibleCols={visibleCols} />
          </section>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Merge Meta + GA4 by date                                           */
/* ------------------------------------------------------------------ */

function mergeByDate(metaRows: any[], ga4Rows: any[], meepRows: any[] = []): BlendedRow[] {
  const dateMap = new Map<string, BlendedRow>();

  const ensureRow = (d: string): BlendedRow => {
    if (!dateMap.has(d)) dateMap.set(d, emptyRow(d));
    return dateMap.get(d)!;
  };

  for (const r of metaRows) {
    const d = r.date_start;
    if (!d) continue;
    const row = ensureRow(d);
    row.metaSpend += r.spend || 0;
    row.metaImpressions += r.impressions || 0;
    row.metaClicks += r.clicks || 0;
    row.metaPurchases += r.purchases || 0;
    row.metaPurchaseValue += r.purchaseValue || 0;
  }

  for (const r of ga4Rows) {
    const d = r.date;
    if (!d) continue;
    const row = ensureRow(d);
    row.ga4Sessions += r.sessions || 0;
    row.ga4Users += r.totalUsers || 0;
    row.ga4Conversions += r.conversions || 0;
    row.ga4Revenue += r.totalRevenue || 0;
    row.ga4Purchases += r.ecommercePurchases || 0;
    row.ga4PurchaseRevenue += r.purchaseRevenue || 0;
    row.ga4AddToCarts += r.addToCarts || 0;
    row.ga4Checkouts += r.checkouts || 0;
    row.ga4Transactions += r.transactions || 0;
  }

  for (const r of meepRows) {
    const d = r.date;
    if (!d) continue;
    const row = ensureRow(d);
    row.meepRevenue += r.revenue || 0;
    row.meepOrders += r.orders || 0;
    row.meepUnits += r.units || 0;
  }

  const rows = [...dateMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const row of rows) deriveBlended(row);
  return rows;
}

/* ------------------------------------------------------------------ */
/*  Aggregate                                                          */
/* ------------------------------------------------------------------ */

function aggregateBlended(rows: BlendedRow[]) {
  const t = rows.reduce(
    (a, r) => {
      a.metaSpend += r.metaSpend;
      a.metaImpressions += r.metaImpressions;
      a.metaClicks += r.metaClicks;
      a.metaPurchases += r.metaPurchases;
      a.metaPurchaseValue += r.metaPurchaseValue;
      a.ga4Sessions += r.ga4Sessions;
      a.ga4Users += r.ga4Users;
      a.ga4Conversions += r.ga4Conversions;
      a.ga4Revenue += r.ga4Revenue;
      a.ga4Purchases += r.ga4Purchases;
      a.ga4PurchaseRevenue += r.ga4PurchaseRevenue;
      a.ga4AddToCarts += r.ga4AddToCarts;
      a.ga4Checkouts += r.ga4Checkouts;
      a.ga4Transactions += r.ga4Transactions;
      a.meepRevenue += r.meepRevenue;
      a.meepOrders += r.meepOrders;
      a.meepUnits += r.meepUnits;
      return a;
    },
    {
      metaSpend: 0, metaImpressions: 0, metaClicks: 0,
      metaPurchases: 0, metaPurchaseValue: 0,
      ga4Sessions: 0, ga4Users: 0, ga4Conversions: 0,
      ga4Revenue: 0, ga4Purchases: 0, ga4PurchaseRevenue: 0,
      ga4AddToCarts: 0, ga4Checkouts: 0, ga4Transactions: 0,
      meepRevenue: 0, meepOrders: 0, meepUnits: 0,
    }
  );

  const metaCtr = t.metaImpressions ? (t.metaClicks / t.metaImpressions) * 100 : 0;
  const metaCpc = t.metaClicks ? t.metaSpend / t.metaClicks : 0;
  const metaCpm = t.metaImpressions ? (t.metaSpend / t.metaImpressions) * 1000 : 0;
  const metaRoas = t.metaSpend ? t.metaPurchaseValue / t.metaSpend : 0;
  const metaCpa = t.metaPurchases ? t.metaSpend / t.metaPurchases : 0;
  const blendedRoas = t.metaSpend ? t.ga4Revenue / t.metaSpend : 0;
  const blendedCpa = t.ga4Conversions ? t.metaSpend / t.ga4Conversions : 0;
  const blendedCostPerSession = t.ga4Sessions ? t.metaSpend / t.ga4Sessions : 0;
  const trueRoas = t.metaSpend ? t.meepRevenue / t.metaSpend : 0;
  const meepAov = t.meepOrders ? t.meepRevenue / t.meepOrders : 0;
  const ga4GapPct = t.meepRevenue
    ? ((t.ga4PurchaseRevenue - t.meepRevenue) / t.meepRevenue) * 100
    : 0;

  return {
    ...t,
    metaCtr,
    metaCpc,
    metaCpm,
    metaRoas,
    metaCpa,
    blendedRoas,
    blendedCpa,
    blendedCostPerSession,
    trueRoas,
    meepAov,
    ga4GapPct,
  };
}

/* ------------------------------------------------------------------ */
/*  Rollup by granularity                                              */
/* ------------------------------------------------------------------ */

function rollupBlended(rows: BlendedRow[], g: Granularity): BlendedRow[] {
  if (g === "day") return rows;
  const byBucket = new Map<string, BlendedRow>();
  for (const r of rows) {
    const k = bucketDate(r.date, g);
    if (!k) continue;
    let e = byBucket.get(k);
    if (!e) {
      e = emptyRow(k);
      byBucket.set(k, e);
    }
    e.metaSpend += r.metaSpend;
    e.metaImpressions += r.metaImpressions;
    e.metaClicks += r.metaClicks;
    e.metaPurchases += r.metaPurchases;
    e.metaPurchaseValue += r.metaPurchaseValue;
    e.ga4Sessions += r.ga4Sessions;
    e.ga4Users += r.ga4Users;
    e.ga4Conversions += r.ga4Conversions;
    e.ga4Revenue += r.ga4Revenue;
    e.ga4Purchases += r.ga4Purchases;
    e.ga4PurchaseRevenue += r.ga4PurchaseRevenue;
    e.ga4AddToCarts += r.ga4AddToCarts;
    e.ga4Checkouts += r.ga4Checkouts;
    e.ga4Transactions += r.ga4Transactions;
    e.meepRevenue += r.meepRevenue;
    e.meepOrders += r.meepOrders;
    e.meepUnits += r.meepUnits;
  }

  const out = [...byBucket.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const e of out) deriveBlended(e);
  return out;
}

/* ------------------------------------------------------------------ */
/*  DualAxisChart                                                      */
/* ------------------------------------------------------------------ */

function DualAxisChart({
  data,
  xKey,
  series,
}: {
  data: any[];
  xKey: string;
  series: {
    key: string;
    label: string;
    color: string;
    fmt: (n: number) => string;
    axis: "left" | "right";
    dashed?: boolean;
  }[];
}) {
  const idPrefix = useStableId();
  const hasRight = series.some((s) => s.axis === "right");
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data}>
        <defs>
          {series.map((s, i) => (
            <linearGradient key={s.key} id={`${idPrefix}-${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={s.color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
        <XAxis dataKey={xKey} fontSize={11} stroke="#64748b" />
        <YAxis yAxisId="left" fontSize={11} stroke="#64748b" tickFormatter={compactFmt} />
        {hasRight && (
          <YAxis yAxisId="right" orientation="right" fontSize={11} stroke="#a78bfa" tickFormatter={compactFmt} />
        )}
        <Tooltip
          contentStyle={{
            background: "#0f172a",
            border: "1px solid #334155",
            borderRadius: 8,
            boxShadow: "0 4px 20px rgba(0,0,0,0.5)",
          }}
          labelStyle={{ color: "#cbd5e1" }}
          formatter={(v: any, _n: any, entry: any) => {
            const s = series.find((x) => x.key === entry?.dataKey);
            return s ? s.fmt(Number(v) || 0) : v;
          }}
        />
        <Legend wrapperStyle={{ color: "#cbd5e1", fontSize: 12 }} />
        {series.map((s, i) => (
          <Area
            key={s.key}
            type="monotone"
            dataKey={s.key}
            name={s.label}
            yAxisId={s.axis || "left"}
            stroke={s.color}
            strokeWidth={s.dashed ? 1.5 : 2.5}
            strokeDasharray={s.dashed ? "6 3" : undefined}
            fill={s.dashed ? "none" : `url(#${idPrefix}-${i})`}
            dot={
              s.dashed
                ? false
                : { r: 3, fill: "#0f172a", stroke: s.color, strokeWidth: 2 }
            }
            activeDot={
              s.dashed
                ? { r: 4, fill: s.color, stroke: "#0f172a", strokeWidth: 1 }
                : { r: 6, fill: s.color, stroke: "#0f172a", strokeWidth: 2 }
            }
            fillOpacity={s.dashed ? 0 : 1}
          />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}

/* ------------------------------------------------------------------ */
/*  Kpi                                                                */
/* ------------------------------------------------------------------ */

function Kpi({
  metric,
  value,
  delta,
  compareValue,
}: {
  metric: MetricDef;
  value: number;
  delta: number | null;
  compareValue?: number | null;
}) {
  const goodWhenPositive = metric.dir === "up";
  const isGood = delta !== null && (goodWhenPositive ? delta >= 0 : delta <= 0);
  const color = delta === null ? "text-slate-500" : isGood ? "text-emerald-400" : "text-rose-400";
  const arrow = delta === null ? "" : delta >= 0 ? "▲" : "▼";
  const srcColor = SOURCE_COLORS[metric.source];
  return (
    <div className="bg-slate-900 rounded-xl border border-slate-800 p-4 hover:border-slate-700 transition">
      <div className="flex items-center gap-1.5">
        <div className="text-[11px] uppercase tracking-wider text-slate-500">{metric.label}</div>
        <span className={`text-[9px] ${srcColor}`}>
          {metric.source === "meta" ? "M" : metric.source === "ga4" ? "G" : "B"}
        </span>
      </div>
      <div className="text-xl font-semibold mt-1 tabular-nums text-slate-100">
        {metric.fmt(value || 0)}
      </div>
      {compareValue != null && (
        <div className="text-xs text-violet-400 tabular-nums">vs {metric.fmt(compareValue || 0)}</div>
      )}
      <div className={`text-xs mt-1 tabular-nums ${color}`}>
        {delta === null ? "—" : `${arrow} ${Math.abs(delta).toFixed(1)}%`}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  MultiPicker                                                        */
/* ------------------------------------------------------------------ */

function MultiPicker({
  label,
  options,
  value,
  onChange,
  searchable,
  width,
}: {
  label: string;
  options: { key: string; label: string }[];
  value: string[];
  onChange: (v: string[]) => void;
  searchable?: boolean;
  width?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fn = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", fn);
    return () => document.removeEventListener("mousedown", fn);
  }, []);
  const toggle = (k: string) => {
    if (value.includes(k)) onChange(value.filter((x) => x !== k));
    else onChange([...value, k]);
  };
  const filtered = q ? options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) : options;
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="px-3 py-1.5 rounded-lg text-sm border bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600"
      >
        {label} ({value.length}) ▾
      </button>
      {open && (
        <div
          className={`absolute right-0 mt-2 bg-slate-900 border border-slate-700 rounded-lg shadow-xl z-10 p-2 max-h-96 overflow-hidden flex flex-col ${
            width || "w-64"
          }`}
        >
          {searchable && (
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜尋…"
              className="mb-2 px-2 py-1.5 text-sm bg-slate-950 border border-slate-800 rounded text-slate-200 outline-none focus:border-sky-600"
            />
          )}
          <div className="flex justify-between mb-2 px-1">
            <button
              className="text-xs text-sky-400 hover:text-sky-300"
              onClick={() => onChange(filtered.map((o) => o.key))}
            >
              {q ? "選取搜尋結果" : "全選"}
            </button>
            <button className="text-xs text-slate-400 hover:text-slate-200" onClick={() => onChange([])}>
              清除
            </button>
          </div>
          <div className="overflow-y-auto flex-1">
            {filtered.map((o) => (
              <label
                key={o.key}
                className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-slate-800 cursor-pointer text-sm"
              >
                <input
                  type="checkbox"
                  checked={value.includes(o.key)}
                  onChange={() => toggle(o.key)}
                  className="accent-sky-500 shrink-0"
                />
                <span className="text-slate-200 truncate" title={o.label}>
                  {o.label}
                </span>
              </label>
            ))}
            {!filtered.length && (
              <div className="text-xs text-slate-500 py-3 text-center">無結果</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  DailyTable                                                         */
/* ------------------------------------------------------------------ */

function DailyTable({
  rows,
  visibleCols,
}: {
  rows: BlendedRow[];
  visibleCols: string[];
}) {
  const [sortKey, setSortKey] = useState<string>("date");
  const [desc, setDesc] = useState(true);
  const cols = METRICS.filter((m) => visibleCols.includes(m.key));

  const stats = useMemo(() => {
    const s: Record<string, { min: number; max: number }> = {};
    for (const m of cols) {
      const vals = rows.map((r) => (r as any)[m.key] as number).filter((v) => v > 0);
      if (!vals.length) {
        s[m.key] = { min: 0, max: 0 };
        continue;
      }
      const sorted = [...vals].sort((a, b) => a - b);
      s[m.key] = { min: sorted[0], max: sorted[sorted.length - 1] };
    }
    return s;
  }, [rows, cols]);

  const sorted = useMemo(() => {
    const copy = [...rows];
    copy.sort((a: any, b: any) => {
      const av = a[sortKey] ?? 0;
      const bv = b[sortKey] ?? 0;
      if (typeof av === "string") return desc ? bv.localeCompare(av) : av.localeCompare(bv);
      return desc ? bv - av : av - bv;
    });
    return copy;
  }, [rows, sortKey, desc]);

  const renderHeader = (key: string, label: string, align: "left" | "right" = "right") => (
    <th
      key={key}
      onClick={() => {
        if (sortKey === key) setDesc(!desc);
        else {
          setSortKey(key);
          setDesc(true);
        }
      }}
      className={`px-3 py-2.5 text-[11px] font-medium uppercase tracking-wider text-slate-500 cursor-pointer select-none whitespace-nowrap hover:text-slate-300 ${
        align === "right" ? "text-right" : "text-left"
      }`}
    >
      {label} {sortKey === key ? (desc ? "↓" : "↑") : ""}
    </th>
  );

  if (!rows.length) {
    return <div className="text-sm text-slate-500 py-10 text-center">此範圍無資料</div>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-slate-800">
            {renderHeader("date", "日期", "left")}
            {cols.map((c) => renderHeader(c.key, c.label))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.date} className="border-b border-slate-900 hover:bg-slate-800/40">
              <td className="px-3 py-2.5 text-slate-200 font-mono text-xs">{r.date}</td>
              {cols.map((c) => {
                const v = ((r as any)[c.key] as number) || 0;
                const color = colorFor(v, stats[c.key], c.dir);
                return (
                  <td key={c.key} className={`px-3 py-2.5 text-right tabular-nums whitespace-nowrap ${color}`}>
                    {c.fmt(v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  GranularityToggle                                                  */
/* ------------------------------------------------------------------ */

function GranularityToggle({ value, onChange }: { value: Granularity; onChange: (v: Granularity) => void }) {
  const options: { k: Granularity; l: string }[] = [
    { k: "day", l: "日" },
    { k: "week", l: "週" },
    { k: "month", l: "月" },
  ];
  return (
    <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900 p-0.5">
      {options.map((o) => (
        <button
          key={o.k}
          onClick={() => onChange(o.k)}
          className={`px-3 py-1 text-sm rounded-md transition ${
            value === o.k ? "bg-sky-500/20 text-sky-300" : "text-slate-400 hover:text-slate-200"
          }`}
        >
          {o.l}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Utility functions                                                  */
/* ------------------------------------------------------------------ */

function useStableId() {
  const r = useRef<string | null>(null);
  if (r.current === null) r.current = "g" + Math.random().toString(36).slice(2, 9);
  return r.current;
}

function colorFor(v: number, s: { min: number; max: number } | undefined, dir: "up" | "down") {
  if (!s || s.max === s.min || v === 0) return "text-slate-300";
  const norm = (v - s.min) / (s.max - s.min);
  const goodness = dir === "up" ? norm : 1 - norm;
  if (goodness >= 0.66) return "text-emerald-400 font-medium";
  if (goodness <= 0.33) return "text-rose-400";
  return "text-slate-200";
}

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

function bucketDate(dateStr: string, g: Granularity): string {
  if (!dateStr) return "";
  if (g === "day") return dateStr;
  if (g === "month") return dateStr.slice(0, 7);
  const d = new Date(dateStr + "T00:00:00");
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return iso(d);
}

function compactFmt(v: number): string {
  if (Math.abs(v) >= 1_000_000) return (v / 1_000_000).toFixed(1) + "M";
  if (Math.abs(v) >= 1_000) return (v / 1_000).toFixed(1) + "K";
  return String(v);
}
