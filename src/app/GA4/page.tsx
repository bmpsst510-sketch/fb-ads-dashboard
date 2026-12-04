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
import { useSelectedGA4Property } from "@/lib/use-ga4-account";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

type GA4Row = {
  date?: string;
  sessionSource?: string;
  sessionMedium?: string;
  sessionCampaignName?: string;
  sessionDefaultChannelGroup?: string;
  sourceMedium?: string;
  conversions: number;
  totalRevenue: number;
  ecommercePurchases: number;
  purchaseRevenue: number;
  sessionConversionRate: number;
  sessions: number;
  totalUsers: number;
  addToCarts: number;
  checkouts: number;
  transactions: number;
  averagePurchaseRevenue: number;
};

type MetricDef = {
  key: string;
  label: string;
  fmt: (n: number) => string;
  dir: "up" | "down";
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
  { key: "conversions", label: "轉換次數", fmt: fmtNum, dir: "up" },
  { key: "totalRevenue", label: "總收益", fmt: fmtMoney, dir: "up" },
  { key: "ecommercePurchases", label: "購買次數", fmt: fmtNum, dir: "up" },
  { key: "purchaseRevenue", label: "購買收益", fmt: fmtMoney, dir: "up" },
  { key: "sessionConversionRate", label: "轉換率", fmt: fmtPct, dir: "up" },
  { key: "sessions", label: "工作階段", fmt: fmtNum, dir: "up" },
  { key: "totalUsers", label: "使用者", fmt: fmtNum, dir: "up" },
  { key: "addToCarts", label: "加入購物車", fmt: fmtNum, dir: "up" },
  { key: "checkouts", label: "結帳", fmt: fmtNum, dir: "up" },
  { key: "transactions", label: "交易", fmt: fmtNum, dir: "up" },
  { key: "averagePurchaseRevenue", label: "平均購買金額", fmt: fmtMoney, dir: "up" },
];

const DEFAULT_KPI_KEYS = [
  "conversions",
  "totalRevenue",
  "ecommercePurchases",
  "purchaseRevenue",
  "sessionConversionRate",
  "sessions",
  "totalUsers",
];

const DEFAULT_COLS = [
  "conversions",
  "totalRevenue",
  "ecommercePurchases",
  "purchaseRevenue",
  "sessionConversionRate",
  "sessions",
  "totalUsers",
  "addToCarts",
  "checkouts",
  "transactions",
  "averagePurchaseRevenue",
];

type DimensionDef = {
  key: string;
  label: string;
  dimensions: string[];
  getKey: (r: GA4Row) => string;
  getName: (r: GA4Row) => string;
};

const DIMENSIONS: DimensionDef[] = [
  {
    key: "source_medium",
    label: "來源/媒介",
    dimensions: ["sessionSource", "sessionMedium"],
    getKey: (r) => `${r.sessionSource || ""}|${r.sessionMedium || ""}`,
    getName: (r) => `${r.sessionSource || "(direct)"} / ${r.sessionMedium || "(none)"}`,
  },
  {
    key: "campaign",
    label: "廣告活動",
    dimensions: ["sessionCampaignName"],
    getKey: (r) => r.sessionCampaignName || "",
    getName: (r) => r.sessionCampaignName || "(not set)",
  },
  {
    key: "channel",
    label: "預設頻道",
    dimensions: ["sessionDefaultChannelGroup"],
    getKey: (r) => r.sessionDefaultChannelGroup || "",
    getName: (r) => r.sessionDefaultChannelGroup || "(not set)",
  },
];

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

/* ------------------------------------------------------------------ */
/*  Page component                                                     */
/* ------------------------------------------------------------------ */

export default function GA4Page() {
  // ---- GA4 property ----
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
  const [compareTS, setCompareTS] = useState<GA4Row[]>([]);

  const compareRange = useMemo(() => {
    if (compareMode === "custom" && cmpCustomSince && cmpCustomUntil) {
      return { since: cmpCustomSince, until: cmpCustomUntil };
    }
    return previousRange(range);
  }, [compareMode, cmpCustomSince, cmpCustomUntil, range]);

  // ---- Data ----
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timeSeries, setTimeSeries] = useState<GA4Row[]>([]);
  const [dimRows, setDimRows] = useState<GA4Row[]>([]);
  const [dimTS, setDimTS] = useState<GA4Row[]>([]);

  // ---- KPI ----
  const [visibleKpis, setVisibleKpis] = useState<string[]>(DEFAULT_KPI_KEYS);

  // ---- Chart ----
  const [chartMetrics, setChartMetrics] = useState<string[]>(["conversions", "totalRevenue"]);
  const [axisMap, setAxisMap] = useState<Record<string, "left" | "right">>({ totalRevenue: "right" });
  const [mainGran, setMainGran] = useState<Granularity>("day");

  // ---- Dimension ----
  const [dimensionKey, setDimensionKey] = useState<string>("source_medium");
  const dimension = DIMENSIONS.find((d) => d.key === dimensionKey)!;
  const [visibleCols, setVisibleCols] = useState<string[]>(DEFAULT_COLS);
  const [dimMetric, setDimMetric] = useState<string>("conversions");
  const [topN, setTopN] = useState<number>(5);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [dimGran, setDimGran] = useState<Granularity>("day");
  const [dimAxisMap, setDimAxisMap] = useState<Record<string, "left" | "right">>({});

  // ---- Filters ----
  const [filterNames, setFilterNames] = useState<string[]>([]);
  const [filterMetricKey, setFilterMetricKey] = useState("conversions");
  const [filterMinValue, setFilterMinValue] = useState("");
  const [filterEnabled, setFilterEnabled] = useState(false);

  // Per-dimension date range
  const [dimRange, setDimRange] = useState(range);
  const [dimRangeOverride, setDimRangeOverride] = useState(false);
  const [dimSinceInput, setDimSinceInput] = useState(range.since);
  const [dimUntilInput, setDimUntilInput] = useState(range.until);

  useEffect(() => {
    if (!dimRangeOverride) {
      setDimRange(range);
      setDimSinceInput(range.since);
      setDimUntilInput(range.until);
    }
  }, [range.since, range.until, dimRangeOverride]);

  const applyDimRange = () => {
    if (!dimSinceInput || !dimUntilInput) return;
    setDimRange({ since: dimSinceInput, until: dimUntilInput });
    setDimRangeOverride(true);
  };
  const resetDimRange = () => {
    setDimRangeOverride(false);
    setDimRange(range);
    setDimSinceInput(range.since);
    setDimUntilInput(range.until);
  };

  useEffect(() => {
    setSelectedKeys([]);
  }, [dimensionKey]);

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

  // ---- Fetch overview + comparison ----
  useEffect(() => {
    async function load() {
      setError(null);
      try {
        const q = (r = range) => {
          const sp = new URLSearchParams({
            since: r.since,
            until: r.until,
            date_granularity: "1",
          });
          if (ga4PropertyId) sp.set("property_id", ga4PropertyId);
          return `/api/ga4?${sp.toString()}`;
        };
        const promises: Promise<any>[] = [fetch(q()).then((r) => r.json())];
        if (compareEnabled) {
          promises.push(fetch(q(compareRange)).then((r) => r.json()));
        }
        const results = await Promise.all(promises);
        if (results[0].error) throw new Error(results[0].error);
        setTimeSeries(results[0].data || []);
        if (compareEnabled && results[1]) {
          if (results[1].error) throw new Error(results[1].error);
          setCompareTS(results[1].data || []);
        } else {
          setCompareTS([]);
        }
      } catch (e: any) {
        setError(e.message || "Unknown error");
      }
    }
    load();
  }, [range.since, range.until, compareEnabled, compareRange.since, compareRange.until, ga4PropertyId]);

  // ---- Fetch dimension ----
  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const q = (extra: Record<string, string>) => {
          const sp = new URLSearchParams({
            since: dimRange.since,
            until: dimRange.until,
            ...extra,
          });
          if (ga4PropertyId) sp.set("property_id", ga4PropertyId);
          return `/api/ga4?${sp.toString()}`;
        };
        const dims = dimension.dimensions.join(",");
        const [agg, tsd] = await Promise.all([
          fetch(q({ dimensions: dims })).then((r) => r.json()),
          fetch(q({ dimensions: dims, date_granularity: "1" })).then((r) => r.json()),
        ]);
        if (agg.error) throw new Error(agg.error);
        if (tsd.error) throw new Error(tsd.error);
        setDimRows(agg.data || []);
        setDimTS(tsd.data || []);
      } catch (e: any) {
        setError(e.message || "Unknown error");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [dimensionKey, dimRange.since, dimRange.until, ga4PropertyId]);

  // ---- Derived data ----
  const totals = useMemo(() => aggregate(timeSeries), [timeSeries]);
  const compareTotals = useMemo(
    () => (compareEnabled && compareTS.length ? aggregate(compareTS) : null),
    [compareEnabled, compareTS]
  );

  const allDimNames = useMemo(() => {
    const s = new Set<string>();
    for (const r of dimRows) {
      const n = dimension.getName(r);
      if (n && n !== "(not set)") s.add(n);
    }
    return [...s].sort();
  }, [dimRows, dimension]);

  useEffect(() => {
    setFilterNames([]);
  }, [dimensionKey]);

  // ---- Filter dimension rows ----
  const filteredDimRows = useMemo(() => {
    let rows = dimRows;
    if (filterNames.length > 0) {
      const allowed = new Set(filterNames);
      rows = rows.filter((r) => allowed.has(dimension.getName(r)));
    }
    if (filterEnabled && filterMinValue !== "") {
      const min = Number(filterMinValue);
      if (!isNaN(min)) {
        rows = rows.filter((r) => ((r as any)[filterMetricKey] as number) >= min);
      }
    }
    return rows;
  }, [dimRows, dimension, filterNames, filterEnabled, filterMetricKey, filterMinValue]);

  const filteredDimTS = useMemo(() => {
    if (filterNames.length === 0 && !filterEnabled) return dimTS;
    const allowedNames = new Set(filteredDimRows.map((r) => dimension.getName(r)));
    return dimTS.filter((r) => allowedNames.has(dimension.getName(r)));
  }, [dimTS, filteredDimRows, dimension, filterNames, filterEnabled]);

  const allNames = useMemo(() => {
    const t = new Map<string, number>();
    for (const r of filteredDimRows) {
      const k = dimension.getName(r);
      if (!k) continue;
      t.set(k, (t.get(k) || 0) + (((r as any)[dimMetric] as number) || 0));
    }
    return [...t.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  }, [filteredDimRows, dimension, dimMetric]);

  const effectiveKeys = selectedKeys.length > 0 ? selectedKeys : allNames.slice(0, topN);

  const { pivoted, seriesKeys } = useMemo(
    () => pivotByKeys(filteredDimTS, dimension.getName, dimMetric, effectiveKeys),
    [filteredDimTS, dimension, dimMetric, effectiveKeys]
  );

  // Granularity rollups
  const mainRolled = useMemo(() => rollupTimeSeries(timeSeries, mainGran), [timeSeries, mainGran]);
  const cmpRolled = useMemo(
    () => (compareEnabled ? rollupTimeSeries(compareTS, mainGran) : []),
    [compareEnabled, compareTS, mainGran]
  );

  const mainChartData = useMemo(() => {
    if (!compareEnabled || !cmpRolled.length) return mainRolled;
    return mainRolled.map((row, i) => {
      const merged: any = { ...row };
      const cmp = cmpRolled[i];
      if (cmp) {
        for (const m of METRICS) {
          merged[`cmp_${m.key}`] = (cmp as any)[m.key] || 0;
        }
      }
      return merged;
    });
  }, [mainRolled, cmpRolled, compareEnabled]);

  const dimChartData = useMemo(
    () => rollupPivoted(pivoted, seriesKeys, dimGran),
    [pivoted, seriesKeys, dimGran]
  );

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
            <h1 className="text-2xl font-bold tracking-tight">GA4 轉換分析</h1>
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

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-950/50 border border-red-900 text-sm text-red-300 whitespace-pre-wrap break-all">
            {error}
          </div>
        )}

        {/* KPI Cards */}
        <section className="mb-6">
          <div className="flex items-center justify-between mb-3">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">
              KPI 卡片
            </div>
            <MultiPicker
              label="卡片"
              options={METRICS.map((m) => ({ key: m.key, label: m.label }))}
              value={visibleKpis}
              onChange={(v) => setVisibleKpis(v.length ? v : ["conversions"])}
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

        {/* Main trend chart */}
        <section className="bg-slate-900/60 backdrop-blur rounded-xl border border-slate-800 p-5 mb-6">
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <h2 className="font-semibold text-slate-200">時間趨勢</h2>
            <div className="flex gap-2 flex-wrap">
              <GranularityToggle value={mainGran} onChange={setMainGran} />
              <MultiPicker
                label="指標"
                options={METRICS.map((m) => ({ key: m.key, label: m.label }))}
                value={chartMetrics}
                onChange={(v) => setChartMetrics(v.length ? v : ["conversions"])}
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

        {/* Dimension section */}
        <section className="bg-slate-900/60 backdrop-blur rounded-xl border border-slate-800 p-5 mb-6">
          <h2 className="font-semibold text-slate-200 text-lg mb-4">分析維度</h2>

          {/* Filters */}
          <div className="mb-4 flex items-center gap-3 flex-wrap">
            <MultiPicker
              label={filterNames.length > 0 ? `已選 ${filterNames.length} 項` : "篩選名稱"}
              options={allDimNames.map((n) => ({ key: n, label: n }))}
              value={filterNames}
              onChange={setFilterNames}
              searchable
              width="w-80"
            />
            <div className="flex items-center gap-2">
              <button
                onClick={() => setFilterEnabled((v) => !v)}
                className={`px-3 py-1.5 rounded-lg text-sm border transition ${
                  filterEnabled
                    ? "bg-amber-500/20 text-amber-300 border-amber-500/50"
                    : "bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-600"
                }`}
              >
                門檻篩選
              </button>
              {filterEnabled && (
                <>
                  <select
                    value={filterMetricKey}
                    onChange={(e) => setFilterMetricKey(e.target.value)}
                    className="text-sm bg-slate-900 border border-slate-800 rounded-lg px-2 py-1.5 text-slate-200"
                  >
                    {METRICS.map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-slate-500">≥</span>
                  <input
                    type="number"
                    value={filterMinValue}
                    onChange={(e) => setFilterMinValue(e.target.value)}
                    placeholder="最小值"
                    className="px-2 py-1.5 text-sm bg-slate-900 border border-slate-800 rounded-lg text-slate-200 outline-none focus:border-amber-600 w-28 placeholder:text-slate-600"
                  />
                </>
              )}
            </div>
            {(filterNames.length > 0 || (filterEnabled && filterMinValue)) && (
              <span className="text-xs text-slate-500">
                {filteredDimRows.length} / {dimRows.length} 筆
              </span>
            )}
          </div>

          {/* Dimension date range */}
          <div className="mb-4 flex items-center gap-2 flex-wrap">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">
              維度日期
            </div>
            <div
              className={`flex items-center gap-1 px-2 py-1 rounded-lg border ${
                dimRangeOverride
                  ? "bg-amber-500/10 border-amber-500/40"
                  : "bg-slate-900 border-slate-800"
              }`}
            >
              <input
                type="date"
                value={dimSinceInput}
                onChange={(e) => setDimSinceInput(e.target.value)}
                className="bg-transparent text-sm text-slate-200 outline-none [color-scheme:dark]"
              />
              <span className="text-slate-500">→</span>
              <input
                type="date"
                value={dimUntilInput}
                onChange={(e) => setDimUntilInput(e.target.value)}
                className="bg-transparent text-sm text-slate-200 outline-none [color-scheme:dark]"
              />
              <button
                onClick={applyDimRange}
                className="ml-1 px-2 py-0.5 rounded text-xs bg-sky-500 text-slate-950 font-medium hover:bg-sky-400"
              >
                套用
              </button>
              {dimRangeOverride && (
                <button
                  onClick={resetDimRange}
                  className="ml-1 px-2 py-0.5 rounded text-xs bg-slate-700 text-slate-200 hover:bg-slate-600"
                >
                  重設
                </button>
              )}
            </div>
          </div>

          {/* Dimension chips */}
          <div className="flex gap-2 flex-wrap mb-4">
            {DIMENSIONS.map((d) => {
              const active = d.key === dimensionKey;
              return (
                <button
                  key={d.key}
                  onClick={() => setDimensionKey(d.key)}
                  className={`px-3 py-1.5 rounded-full text-sm border transition ${
                    active
                      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/50 shadow-[0_0_12px_rgba(52,211,153,0.25)]"
                      : "bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-600"
                  }`}
                >
                  {d.label}
                </button>
              );
            })}
          </div>

          {loading && (
            <div className="text-sm text-slate-500 py-6 text-center">載入中…</div>
          )}

          {/* Dimension chart controls */}
          {!loading && (
            <>
              <div className="flex items-center gap-3 mb-3 flex-wrap">
                <select
                  value={dimMetric}
                  onChange={(e) => setDimMetric(e.target.value)}
                  className="text-sm bg-slate-900 border border-slate-800 rounded-lg px-2 py-1.5 text-slate-200"
                >
                  {METRICS.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <select
                  value={topN}
                  onChange={(e) => {
                    setTopN(Number(e.target.value));
                    setSelectedKeys([]);
                  }}
                  className="text-sm bg-slate-900 border border-slate-800 rounded-lg px-2 py-1.5 text-slate-200"
                >
                  {[3, 5, 10, 15, 20].map((n) => (
                    <option key={n} value={n}>
                      Top {n}
                    </option>
                  ))}
                </select>
                <MultiPicker
                  label={selectedKeys.length > 0 ? `已選 ${selectedKeys.length} 項` : "自選項目"}
                  options={allNames.map((n) => ({ key: n, label: n }))}
                  value={selectedKeys}
                  onChange={setSelectedKeys}
                  searchable
                  width="w-80"
                />
                {selectedKeys.length > 0 && (
                  <button
                    onClick={() => setSelectedKeys([])}
                    className="text-xs text-slate-400 hover:text-slate-200"
                  >
                    重置
                  </button>
                )}
                <GranularityToggle value={dimGran} onChange={setDimGran} />
              </div>

              {/* Dimension chart */}
              <div className="h-72 mb-6">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={dimChartData}>
                    <defs>
                      {seriesKeys.map((k, i) => (
                        <linearGradient key={k} id={`dimGrad-${i}`} x1="0" y1="0" x2="0" y2="1">
                          <stop
                            offset="0%"
                            stopColor={SERIES_COLORS[i % SERIES_COLORS.length]}
                            stopOpacity={0.35}
                          />
                          <stop
                            offset="100%"
                            stopColor={SERIES_COLORS[i % SERIES_COLORS.length]}
                            stopOpacity={0}
                          />
                        </linearGradient>
                      ))}
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="date" fontSize={11} stroke="#64748b" />
                    <YAxis fontSize={11} stroke="#64748b" tickFormatter={compactFmt} />
                    <Tooltip
                      contentStyle={{
                        background: "#0f172a",
                        border: "1px solid #334155",
                        borderRadius: 8,
                        boxShadow: "0 4px 20px rgba(0,0,0,0.5)",
                      }}
                      labelStyle={{ color: "#cbd5e1" }}
                      formatter={(v: any) => {
                        const m = METRICS.find((x) => x.key === dimMetric);
                        return m ? m.fmt(Number(v) || 0) : v;
                      }}
                    />
                    <Legend wrapperStyle={{ color: "#cbd5e1", fontSize: 12 }} />
                    {seriesKeys.map((k, i) => (
                      <Area
                        key={k}
                        type="monotone"
                        dataKey={k}
                        name={truncate(k, 30)}
                        stroke={SERIES_COLORS[i % SERIES_COLORS.length]}
                        strokeWidth={2.5}
                        fill={`url(#dimGrad-${i})`}
                        dot={{ r: 3, fill: "#0f172a", stroke: SERIES_COLORS[i % SERIES_COLORS.length], strokeWidth: 2 }}
                        activeDot={{ r: 6, fill: SERIES_COLORS[i % SERIES_COLORS.length], stroke: "#0f172a", strokeWidth: 2 }}
                      />
                    ))}
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Table */}
              <div className="flex items-center justify-between mb-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  明細表
                </div>
                <MultiPicker
                  label="欄位"
                  options={METRICS.map((m) => ({ key: m.key, label: m.label }))}
                  value={visibleCols}
                  onChange={(v) => setVisibleCols(v.length ? v : ["conversions"])}
                />
              </div>
              <Table rows={filteredDimRows} dimension={dimension} visibleCols={visibleCols} />
            </>
          )}
        </section>
      </div>
    </div>
  );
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
  return (
    <div className="bg-slate-900 rounded-xl border border-slate-800 p-4 hover:border-slate-700 transition">
      <div className="text-[11px] uppercase tracking-wider text-slate-500">{metric.label}</div>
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
/*  Table                                                              */
/* ------------------------------------------------------------------ */

function Table({
  rows,
  dimension,
  visibleCols,
}: {
  rows: GA4Row[];
  dimension: DimensionDef;
  visibleCols: string[];
}) {
  const [sortKey, setSortKey] = useState<string>("conversions");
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
            {renderHeader("_name", dimension.label, "left")}
            {cols.map((c) => renderHeader(c.key, c.label))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r, i) => (
            <tr key={i} className="border-b border-slate-900 hover:bg-slate-800/40">
              <td className="px-3 py-2.5 max-w-[280px] truncate text-slate-200" title={dimension.getName(r)}>
                {dimension.getName(r)}
              </td>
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

function aggregate(rows: GA4Row[]) {
  const t = rows.reduce(
    (a, r) => {
      a.conversions += r.conversions || 0;
      a.totalRevenue += r.totalRevenue || 0;
      a.ecommercePurchases += r.ecommercePurchases || 0;
      a.purchaseRevenue += r.purchaseRevenue || 0;
      a.sessions += r.sessions || 0;
      a.totalUsers += r.totalUsers || 0;
      a.addToCarts += r.addToCarts || 0;
      a.checkouts += r.checkouts || 0;
      a.transactions += r.transactions || 0;
      return a;
    },
    {
      conversions: 0,
      totalRevenue: 0,
      ecommercePurchases: 0,
      purchaseRevenue: 0,
      sessions: 0,
      totalUsers: 0,
      addToCarts: 0,
      checkouts: 0,
      transactions: 0,
    }
  );
  const sessionConversionRate = t.sessions ? (t.conversions / t.sessions) * 100 : 0;
  const averagePurchaseRevenue = t.ecommercePurchases ? t.purchaseRevenue / t.ecommercePurchases : 0;
  return { ...t, sessionConversionRate, averagePurchaseRevenue };
}

function pivotByKeys(rows: GA4Row[], nameFn: (r: GA4Row) => string, metric: string, keys: string[]) {
  if (!rows.length || !keys.length) return { pivoted: [] as any[], seriesKeys: keys };
  const keySet = new Set(keys);
  const byDate = new Map<string, any>();
  for (const r of rows) {
    const k = nameFn(r);
    if (!keySet.has(k)) continue;
    const d = r.date || "";
    if (!byDate.has(d)) byDate.set(d, { date: d });
    const row = byDate.get(d);
    row[k] = (row[k] || 0) + (((r as any)[metric] as number) || 0);
  }
  const pivoted = [...byDate.values()]
    .map((row) => {
      for (const k of keys) if (row[k] == null) row[k] = 0;
      return row;
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  return { pivoted, seriesKeys: keys };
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

function rollupTimeSeries(rows: GA4Row[], g: Granularity): any[] {
  if (g === "day") return rows;
  const byBucket = new Map<string, any>();
  for (const r of rows) {
    const k = bucketDate(r.date || "", g);
    if (!k) continue;
    let e = byBucket.get(k);
    if (!e) {
      e = {
        date: k,
        conversions: 0,
        totalRevenue: 0,
        ecommercePurchases: 0,
        purchaseRevenue: 0,
        sessions: 0,
        totalUsers: 0,
        addToCarts: 0,
        checkouts: 0,
        transactions: 0,
      };
      byBucket.set(k, e);
    }
    e.conversions += r.conversions || 0;
    e.totalRevenue += r.totalRevenue || 0;
    e.ecommercePurchases += r.ecommercePurchases || 0;
    e.purchaseRevenue += r.purchaseRevenue || 0;
    e.sessions += r.sessions || 0;
    e.totalUsers += r.totalUsers || 0;
    e.addToCarts += r.addToCarts || 0;
    e.checkouts += r.checkouts || 0;
    e.transactions += r.transactions || 0;
  }
  const out = [...byBucket.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const e of out) {
    e.sessionConversionRate = e.sessions ? (e.conversions / e.sessions) * 100 : 0;
    e.averagePurchaseRevenue = e.ecommercePurchases ? e.purchaseRevenue / e.ecommercePurchases : 0;
  }
  return out;
}

function rollupPivoted(data: any[], keys: string[], g: Granularity): any[] {
  if (g === "day" || !data.length) return data;
  const byBucket = new Map<string, any>();
  for (const row of data) {
    const k = bucketDate(row.date, g);
    if (!k) continue;
    let e = byBucket.get(k);
    if (!e) {
      e = { date: k };
      for (const s of keys) e[s] = 0;
      byBucket.set(k, e);
    }
    for (const s of keys) e[s] += row[s] || 0;
  }
  return [...byBucket.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function compactFmt(v: number): string {
  if (Math.abs(v) >= 1_000_000) return (v / 1_000_000).toFixed(1) + "M";
  if (Math.abs(v) >= 1_000) return (v / 1_000).toFixed(1) + "K";
  return String(v);
}

function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
