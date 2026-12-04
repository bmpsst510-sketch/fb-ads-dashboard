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
import type { AccountSummary } from "@/lib/use-account";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

type Row = {
  date_start?: string;
  campaign_id?: string;
  campaign_name?: string;
  adset_id?: string;
  adset_name?: string;
  ad_id?: string;
  ad_name?: string;
  publisher_platform?: string;
  platform_position?: string;
  impression_device?: string;
  device_platform?: string;
  age?: string;
  gender?: string;
  country?: string;
  region?: string;
  user_segment_key?: string;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  cpc: number;
  cpm: number;
  purchases: number;
  purchaseValue: number;
  addToCart: number;
  roas: number;
  cpa: number;
  messagingConversations: number;
  messagingFirstReply: number;
  costPerMsgConv: number;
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
  { key: "spend", label: "花費", fmt: fmtMoney, dir: "up" },
  { key: "impressions", label: "曝光", fmt: fmtNum, dir: "up" },
  { key: "clicks", label: "點擊", fmt: fmtNum, dir: "up" },
  { key: "ctr", label: "CTR", fmt: fmtPct, dir: "up" },
  { key: "cpc", label: "CPC", fmt: fmtMoney, dir: "down" },
  { key: "cpm", label: "CPM", fmt: fmtMoney, dir: "down" },
  { key: "addToCart", label: "加入購物車", fmt: fmtNum, dir: "up" },
  { key: "purchases", label: "購買", fmt: fmtNum, dir: "up" },
  { key: "purchaseValue", label: "購買價值", fmt: fmtMoney, dir: "up" },
  { key: "roas", label: "ROAS", fmt: (n) => fmtDec(n, 2), dir: "up" },
  { key: "cpa", label: "CPA", fmt: fmtMoney, dir: "down" },
  { key: "messagingConversations", label: "對話數", fmt: fmtNum, dir: "up" },
  { key: "messagingFirstReply", label: "首次回覆", fmt: fmtNum, dir: "up" },
  { key: "costPerMsgConv", label: "每次對話成本", fmt: fmtMoney, dir: "down" },
];

const DEFAULT_KPI_KEYS = [
  "spend",
  "clicks",
  "ctr",
  "messagingConversations",
  "messagingFirstReply",
  "costPerMsgConv",
];

const DEFAULT_COLS = [
  "spend",
  "impressions",
  "clicks",
  "ctr",
  "cpc",
  "cpm",
  "purchases",
  "purchaseValue",
  "roas",
  "cpa",
  "messagingConversations",
  "messagingFirstReply",
  "costPerMsgConv",
];

type DimensionDef = {
  key: string;
  label: string;
  level: "account" | "campaign" | "adset" | "ad";
  breakdowns?: string;
  getKey: (r: Row) => string;
  getName: (r: Row) => string;
};

const DIMENSIONS: DimensionDef[] = [
  {
    key: "campaign",
    label: "廣告活動",
    level: "campaign",
    getKey: (r) => r.campaign_id || "",
    getName: (r) => r.campaign_name || "-",
  },
  {
    key: "adset",
    label: "廣告組合",
    level: "adset",
    getKey: (r) => r.adset_id || "",
    getName: (r) => r.adset_name || "-",
  },
  {
    key: "ad",
    label: "廣告",
    level: "ad",
    getKey: (r) => r.ad_id || "",
    getName: (r) => r.ad_name || "-",
  },
  {
    key: "audience_segment",
    label: "受眾分類",
    level: "account",
    breakdowns: "user_segment_key",
    getKey: (r) => r.user_segment_key || "",
    getName: (r) => segmentLabel(r.user_segment_key),
  },
  {
    key: "placement",
    label: "版位",
    level: "account",
    breakdowns: "publisher_platform,platform_position",
    getKey: (r) => `${r.publisher_platform}|${r.platform_position}`,
    getName: (r) =>
      `${r.publisher_platform || "-"} / ${r.platform_position || "-"}`,
  },
  {
    key: "publisher_platform",
    label: "平台",
    level: "account",
    breakdowns: "publisher_platform",
    getKey: (r) => r.publisher_platform || "",
    getName: (r) => r.publisher_platform || "-",
  },
  {
    key: "device",
    label: "裝置",
    level: "account",
    breakdowns: "impression_device",
    getKey: (r) => r.impression_device || "",
    getName: (r) => r.impression_device || "-",
  },
  {
    key: "age",
    label: "年齡",
    level: "account",
    breakdowns: "age",
    getKey: (r) => r.age || "",
    getName: (r) => r.age || "-",
  },
  {
    key: "gender",
    label: "性別",
    level: "account",
    breakdowns: "gender",
    getKey: (r) => r.gender || "",
    getName: (r) => r.gender || "-",
  },
  {
    key: "country",
    label: "國家",
    level: "account",
    breakdowns: "country",
    getKey: (r) => r.country || "",
    getName: (r) => r.country || "-",
  },
  {
    key: "region",
    label: "地區",
    level: "account",
    breakdowns: "region",
    getKey: (r) => r.region || "",
    getName: (r) => r.region || "-",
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

export default function Feature2() {
  // ---- Local account picker (independent from TopNav) ----
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [accountHydrated, setAccountHydrated] = useState(false);
  const [acctLoading, setAcctLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/accounts");
        const json = await res.json();
        if (cancelled) return;
        const list: AccountSummary[] = json.data || [];
        setAccounts(list);
        if (list.length > 0) setAccountId(list[0].id);
      } catch {}
      if (!cancelled) {
        setAcctLoading(false);
        setAccountHydrated(true);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  // ---- Date range ----
  const [preset, setPreset] = useState<string>("7d");
  const [range, setRange] = useState(presetRange("7d"));
  const [customSince, setCustomSince] = useState(range.since);
  const [customUntil, setCustomUntil] = useState(range.until);

  // ---- Comparison ----
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [compareMode, setCompareMode] = useState<"previous" | "custom">(
    "previous"
  );
  const [cmpCustomSince, setCmpCustomSince] = useState("");
  const [cmpCustomUntil, setCmpCustomUntil] = useState("");
  const [compareTS, setCompareTS] = useState<Row[]>([]);

  const compareRange = useMemo(() => {
    if (compareMode === "custom" && cmpCustomSince && cmpCustomUntil) {
      return { since: cmpCustomSince, until: cmpCustomUntil };
    }
    return previousRange(range);
  }, [compareMode, cmpCustomSince, cmpCustomUntil, range]);

  // ---- Data ----
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timeSeries, setTimeSeries] = useState<Row[]>([]);
  const [dimRows, setDimRows] = useState<Row[]>([]);
  const [dimTS, setDimTS] = useState<Row[]>([]);

  // ---- KPI ----
  const [visibleKpis, setVisibleKpis] = useState<string[]>(DEFAULT_KPI_KEYS);

  // ---- Chart ----
  const [chartMetrics, setChartMetrics] = useState<string[]>(["spend"]);
  const [axisMap, setAxisMap] = useState<Record<string, "left" | "right">>({});
  const [mainGran, setMainGran] = useState<Granularity>("day");

  // ---- Dimension ----
  const [dimensionKey, setDimensionKey] = useState<string>("campaign");
  const dimension = DIMENSIONS.find((d) => d.key === dimensionKey)!;
  const [visibleCols, setVisibleCols] = useState<string[]>(DEFAULT_COLS);
  const [dimMetric, setDimMetric] = useState<string>("spend");
  const [topN, setTopN] = useState<number>(5);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [dimGran, setDimGran] = useState<Granularity>("day");
  const [dimAxisMap, setDimAxisMap] = useState<Record<string, "left" | "right">>(
    {}
  );

  // ---- Filters ----
  const [filterNames, setFilterNames] = useState<string[]>([]);
  const [filterMetricKey, setFilterMetricKey] = useState("spend");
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
    if (!accountHydrated) return;
    async function load() {
      setError(null);
      try {
        const q = (extra: Record<string, string>, r = range) => {
          const sp = new URLSearchParams({
            since: r.since,
            until: r.until,
            ...extra,
          });
          if (accountId) sp.set("account_id", accountId);
          return `/api/insights?${sp.toString()}`;
        };
        const promises: Promise<any>[] = [
          fetch(q({ level: "account", time_increment: "1" })).then((r) =>
            r.json()
          ),
        ];
        if (compareEnabled) {
          promises.push(
            fetch(
              q({ level: "account", time_increment: "1" }, compareRange)
            ).then((r) => r.json())
          );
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
  }, [
    range.since,
    range.until,
    accountId,
    accountHydrated,
    compareEnabled,
    compareRange.since,
    compareRange.until,
  ]);

  // ---- Fetch dimension ----
  useEffect(() => {
    if (!accountHydrated) return;
    async function load() {
      setLoading(true);
      try {
        const q = (extra: Record<string, string>) => {
          const sp = new URLSearchParams({
            since: dimRange.since,
            until: dimRange.until,
            ...extra,
          });
          if (accountId) sp.set("account_id", accountId);
          return `/api/insights?${sp.toString()}`;
        };
        const base: Record<string, string> = { level: dimension.level };
        if (dimension.breakdowns) base.breakdowns = dimension.breakdowns;
        const [agg, tsd] = await Promise.all([
          fetch(q(base)).then((r) => r.json()),
          fetch(q({ ...base, time_increment: "1" })).then((r) => r.json()),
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
  }, [dimensionKey, dimRange.since, dimRange.until, accountId, accountHydrated]);

  // ---- Derived data ----
  const totals = useMemo(() => aggregate(timeSeries), [timeSeries]);
  const compareTotals = useMemo(
    () => (compareEnabled && compareTS.length ? aggregate(compareTS) : null),
    [compareEnabled, compareTS]
  );

  // All unique dimension names (unfiltered, for the name picker)
  const allDimNames = useMemo(() => {
    const s = new Set<string>();
    for (const r of dimRows) {
      const n = dimension.getName(r);
      if (n && n !== "-") s.add(n);
    }
    return [...s].sort();
  }, [dimRows, dimension]);

  // Reset name filter when dimension changes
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
        rows = rows.filter(
          (r) => ((r as any)[filterMetricKey] as number) >= min
        );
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
    return [...t.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([k]) => k);
  }, [filteredDimRows, dimension, dimMetric]);

  const effectiveKeys =
    selectedKeys.length > 0 ? selectedKeys : allNames.slice(0, topN);

  const { pivoted, seriesKeys } = useMemo(
    () => pivotByKeys(filteredDimTS, dimension.getName, dimMetric, effectiveKeys),
    [filteredDimTS, dimension, dimMetric, effectiveKeys]
  );

  // Granularity rollups
  const mainRolled = useMemo(
    () => rollupTimeSeries(timeSeries, mainGran),
    [timeSeries, mainGran]
  );
  const cmpRolled = useMemo(
    () => (compareEnabled ? rollupTimeSeries(compareTS, mainGran) : []),
    [compareEnabled, compareTS, mainGran]
  );

  // Merge current + compare for overlay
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

  // Build chart series with axis + comparison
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
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight">功能2</h1>
              <select
                value={accountId || ""}
                onChange={(e) => setAccountId(e.target.value || null)}
                disabled={acctLoading}
                className="text-sm bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 text-slate-200 max-w-[260px] disabled:opacity-50"
              >
                {acctLoading && <option value="">載入帳號中…</option>}
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.id})
                  </option>
                ))}
                {!acctLoading && accounts.length === 0 && (
                  <option value="">無可用帳號</option>
                )}
              </select>
            </div>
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
              onChange={(v) => setVisibleKpis(v.length ? v : ["spend"])}
            />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {METRICS.filter((m) => visibleKpis.includes(m.key)).map((m) => {
              const cur = (totals as any)[m.key] as number;
              const cmp = compareTotals
                ? ((compareTotals as any)[m.key] as number)
                : null;
              const delta =
                cmp !== null && cmp !== 0
                  ? ((cur - cmp) / cmp) * 100
                  : null;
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
                onChange={(v) => setChartMetrics(v.length ? v : ["spend"])}
              />
            </div>
          </div>
          {/* Axis assignment chips */}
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
            <DualAxisChart
              data={mainChartData}
              xKey="date_start"
              series={mainSeries}
            />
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
                className="ml-1 px-2 py-0.5 rounded text-xs bg-amber-500 text-slate-950 font-medium hover:bg-amber-400"
              >
                套用
              </button>
            </div>
            {dimRangeOverride ? (
              <>
                <span className="text-xs text-amber-400">獨立於全站日期</span>
                <button
                  onClick={resetDimRange}
                  className="px-2 py-1 rounded text-xs bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
                >
                  同步全站
                </button>
              </>
            ) : (
              <span className="text-xs text-slate-500">跟隨全站日期</span>
            )}
          </div>

          {/* Dimension chips */}
          <div className="mb-5">
            <div className="text-[11px] uppercase tracking-wider text-slate-500 mb-2">
              分析維度
            </div>
            <div className="flex gap-2 flex-wrap">
              {DIMENSIONS.map((d, i) => {
                const active = dimensionKey === d.key;
                const color = SERIES_COLORS[i % SERIES_COLORS.length];
                return (
                  <button
                    key={d.key}
                    onClick={() => setDimensionKey(d.key)}
                    style={
                      active
                        ? {
                            backgroundColor: `${color}22`,
                            borderColor: `${color}99`,
                            color,
                            boxShadow: `0 0 14px ${color}55`,
                          }
                        : undefined
                    }
                    className={`px-4 py-1.5 rounded-full text-sm border transition ${
                      active
                        ? "font-medium"
                        : "bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600"
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Dimension trend chart */}
          <div className="mb-5">
            <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
              <div className="text-sm text-slate-400">
                <span className="text-slate-200">{dimension.label}</span> 依{" "}
                <span className="text-slate-200">
                  {METRICS.find((m) => m.key === dimMetric)?.label}
                </span>{" "}
                時間走勢
                {selectedKeys.length > 0 ? (
                  <span className="text-sky-400 ml-2">
                    （自選 {selectedKeys.length} 項）
                  </span>
                ) : (
                  <span className="text-slate-500 ml-2">
                    （預設 Top {topN}）
                  </span>
                )}
              </div>
              <div className="flex gap-2 flex-wrap">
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
                  onChange={(e) => setTopN(Number(e.target.value))}
                  disabled={selectedKeys.length > 0}
                  className="text-sm bg-slate-900 border border-slate-800 rounded-lg px-2 py-1.5 text-slate-200 disabled:opacity-40"
                >
                  {[3, 5, 8, 10].map((n) => (
                    <option key={n} value={n}>
                      Top {n}
                    </option>
                  ))}
                </select>
                <MultiPicker
                  label="項目"
                  options={allNames.map((n) => ({ key: n, label: n }))}
                  value={selectedKeys}
                  onChange={setSelectedKeys}
                  searchable
                  width="w-80"
                />
                {selectedKeys.length > 0 && (
                  <button
                    onClick={() => setSelectedKeys([])}
                    className="px-2 py-1.5 rounded-lg text-xs bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
                    title="恢復預設 Top N"
                  >
                    重置
                  </button>
                )}
                <GranularityToggle value={dimGran} onChange={setDimGran} />
              </div>
            </div>
            {/* Dim chart axis chips */}
            {seriesKeys.length > 1 && (
              <div className="flex gap-2 flex-wrap mb-3">
                <span className="text-[11px] uppercase tracking-wider text-slate-500 self-center">
                  Y 軸
                </span>
                {seriesKeys.map((k) => {
                  const side = dimAxisMap[k] || "left";
                  return (
                    <button
                      key={k}
                      onClick={() =>
                        setDimAxisMap((prev) => ({
                          ...prev,
                          [k]: prev[k] === "right" ? "left" : "right",
                        }))
                      }
                      className={`px-2 py-1 rounded text-xs border transition max-w-[200px] truncate ${
                        side === "right"
                          ? "bg-violet-500/20 text-violet-300 border-violet-500/40"
                          : "bg-slate-800 text-slate-300 border-slate-700"
                      }`}
                    >
                      {truncate(k, 20)}: {side === "left" ? "左" : "右"}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="h-72">
              <DualAxisChart
                data={dimChartData}
                xKey="date"
                series={seriesKeys.map((k, i) => ({
                  key: k,
                  label: truncate(k, 28),
                  color: SERIES_COLORS[i % SERIES_COLORS.length],
                  fmt: METRICS.find((m) => m.key === dimMetric)!.fmt,
                  axis: dimAxisMap[k] || "left",
                }))}
              />
            </div>
          </div>

          {/* Column picker + Table */}
          <div className="flex items-center justify-between mb-3">
            <div className="text-sm text-slate-400">
              {loading ? "載入中…" : `${filteredDimRows.length} 筆 ${dimension.label}`}
              <span className="ml-2 text-xs text-slate-500 font-mono">
                {dimRange.since} → {dimRange.until}
              </span>
            </div>
            <MultiPicker
              label="欄位"
              options={METRICS.map((m) => ({ key: m.key, label: m.label }))}
              value={visibleCols}
              onChange={setVisibleCols}
            />
          </div>
          <Table
            rows={filteredDimRows}
            dimension={dimension}
            visibleCols={visibleCols}
          />
        </section>

        <footer className="text-xs text-slate-600 text-center py-4 font-mono">
          功能2
        </footer>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  DualAxisChart                                                      */
/* ------------------------------------------------------------------ */

type ChartSeries = {
  key: string;
  label: string;
  color: string;
  fmt: (n: number) => string;
  axis?: "left" | "right";
  dashed?: boolean;
};

function DualAxisChart({
  data,
  xKey,
  series,
}: {
  data: any[];
  xKey: string;
  series: ChartSeries[];
}) {
  if (!data.length || !series.length) {
    return (
      <div className="h-full flex items-center justify-center text-sm text-slate-500">
        無資料
      </div>
    );
  }
  const idPrefix = useStableId();
  const hasRight = series.some((s) => s.axis === "right");

  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart
        data={data}
        margin={{ top: 10, right: hasRight ? 10 : 10, left: 0, bottom: 0 }}
      >
        <defs>
          {series.map((s, i) => (
            <linearGradient
              key={i}
              id={`${idPrefix}-${i}`}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop
                offset="0%"
                stopColor={s.color}
                stopOpacity={s.dashed ? 0.1 : 0.4}
              />
              <stop offset="100%" stopColor={s.color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
        <XAxis dataKey={xKey} fontSize={11} stroke="#64748b" />
        <YAxis
          yAxisId="left"
          fontSize={11}
          stroke="#64748b"
          tickFormatter={(v) => compactFmt(v)}
        />
        {hasRight && (
          <YAxis
            yAxisId="right"
            orientation="right"
            fontSize={11}
            stroke="#a78bfa"
            tickFormatter={(v) => compactFmt(v)}
          />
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
                : {
                    r: 3,
                    fill: "#0f172a",
                    stroke: s.color,
                    strokeWidth: 2,
                  }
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
  const isGood =
    delta !== null && (goodWhenPositive ? delta >= 0 : delta <= 0);
  const color =
    delta === null
      ? "text-slate-500"
      : isGood
      ? "text-emerald-400"
      : "text-rose-400";
  const arrow = delta === null ? "" : delta >= 0 ? "▲" : "▼";
  return (
    <div className="bg-slate-900 rounded-xl border border-slate-800 p-4 hover:border-slate-700 transition">
      <div className="text-[11px] uppercase tracking-wider text-slate-500">
        {metric.label}
      </div>
      <div className="text-xl font-semibold mt-1 tabular-nums text-slate-100">
        {metric.fmt(value || 0)}
      </div>
      {compareValue != null && (
        <div className="text-xs text-violet-400 tabular-nums">
          vs {metric.fmt(compareValue || 0)}
        </div>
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
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", fn);
    return () => document.removeEventListener("mousedown", fn);
  }, []);
  const toggle = (k: string) => {
    if (value.includes(k)) onChange(value.filter((x) => x !== k));
    else onChange([...value, k]);
  };
  const filtered = q
    ? options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase()))
    : options;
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
            <button
              className="text-xs text-slate-400 hover:text-slate-200"
              onClick={() => onChange([])}
            >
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
              <div className="text-xs text-slate-500 py-3 text-center">
                無結果
              </div>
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
  rows: Row[];
  dimension: DimensionDef;
  visibleCols: string[];
}) {
  const [sortKey, setSortKey] = useState<string>("spend");
  const [desc, setDesc] = useState(true);
  const cols = METRICS.filter((m) => visibleCols.includes(m.key));

  const stats = useMemo(() => {
    const s: Record<string, { min: number; max: number }> = {};
    for (const m of cols) {
      const vals = rows
        .map((r) => (r as any)[m.key] as number)
        .filter((v) => v > 0);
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
      if (typeof av === "string")
        return desc ? bv.localeCompare(av) : av.localeCompare(bv);
      return desc ? bv - av : av - bv;
    });
    return copy;
  }, [rows, sortKey, desc]);

  const renderHeader = (
    key: string,
    label: string,
    align: "left" | "right" = "right"
  ) => (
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
    return (
      <div className="text-sm text-slate-500 py-10 text-center">
        此範圍無資料
      </div>
    );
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
            <tr
              key={i}
              className="border-b border-slate-900 hover:bg-slate-800/40"
            >
              <td
                className="px-3 py-2.5 max-w-[280px] truncate text-slate-200"
                title={dimension.getName(r)}
              >
                {dimension.getName(r)}
              </td>
              {cols.map((c) => {
                const v = ((r as any)[c.key] as number) || 0;
                const color = colorFor(v, stats[c.key], c.dir);
                return (
                  <td
                    key={c.key}
                    className={`px-3 py-2.5 text-right tabular-nums whitespace-nowrap ${color}`}
                  >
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

function GranularityToggle({
  value,
  onChange,
}: {
  value: Granularity;
  onChange: (v: Granularity) => void;
}) {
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
            value === o.k
              ? "bg-sky-500/20 text-sky-300"
              : "text-slate-400 hover:text-slate-200"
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
  if (r.current === null)
    r.current = "g" + Math.random().toString(36).slice(2, 9);
  return r.current;
}

function colorFor(
  v: number,
  s: { min: number; max: number } | undefined,
  dir: "up" | "down"
) {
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
  const days =
    Math.round((until.getTime() - since.getTime()) / 86400000) + 1;
  const prevUntil = new Date(since);
  prevUntil.setDate(prevUntil.getDate() - 1);
  const prevSince = new Date(prevUntil);
  prevSince.setDate(prevSince.getDate() - (days - 1));
  return { since: iso(prevSince), until: iso(prevUntil) };
}

function aggregate(rows: Row[]) {
  const t = rows.reduce(
    (a, r) => {
      a.spend += r.spend || 0;
      a.impressions += r.impressions || 0;
      a.clicks += r.clicks || 0;
      a.purchases += r.purchases || 0;
      a.purchaseValue += r.purchaseValue || 0;
      a.addToCart += r.addToCart || 0;
      a.messagingConversations += r.messagingConversations || 0;
      a.messagingFirstReply += r.messagingFirstReply || 0;
      return a;
    },
    {
      spend: 0,
      impressions: 0,
      clicks: 0,
      purchases: 0,
      purchaseValue: 0,
      addToCart: 0,
      messagingConversations: 0,
      messagingFirstReply: 0,
    }
  );
  const ctr = t.impressions ? (t.clicks / t.impressions) * 100 : 0;
  const cpc = t.clicks ? t.spend / t.clicks : 0;
  const cpm = t.impressions ? (t.spend / t.impressions) * 1000 : 0;
  const roas = t.spend ? t.purchaseValue / t.spend : 0;
  const cpa = t.purchases ? t.spend / t.purchases : 0;
  const costPerMsgConv = t.messagingConversations
    ? t.spend / t.messagingConversations
    : 0;
  return { ...t, ctr, cpc, cpm, roas, cpa, costPerMsgConv };
}

function pivotByKeys(
  rows: Row[],
  nameFn: (r: Row) => string,
  metric: string,
  keys: string[]
) {
  if (!rows.length || !keys.length)
    return { pivoted: [] as any[], seriesKeys: keys };
  const keySet = new Set(keys);
  const byDate = new Map<string, any>();
  for (const r of rows) {
    const k = nameFn(r);
    if (!keySet.has(k)) continue;
    const d = r.date_start || "";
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

function rollupTimeSeries(rows: Row[], g: Granularity): any[] {
  if (g === "day") return rows;
  const byBucket = new Map<string, any>();
  for (const r of rows) {
    const k = bucketDate(r.date_start || "", g);
    if (!k) continue;
    let e = byBucket.get(k);
    if (!e) {
      e = {
        date_start: k,
        spend: 0,
        impressions: 0,
        clicks: 0,
        purchases: 0,
        purchaseValue: 0,
        addToCart: 0,
        messagingConversations: 0,
        messagingFirstReply: 0,
      };
      byBucket.set(k, e);
    }
    e.spend += r.spend || 0;
    e.impressions += r.impressions || 0;
    e.clicks += r.clicks || 0;
    e.purchases += r.purchases || 0;
    e.purchaseValue += r.purchaseValue || 0;
    e.addToCart += r.addToCart || 0;
    e.messagingConversations += r.messagingConversations || 0;
    e.messagingFirstReply += r.messagingFirstReply || 0;
  }
  const out = [...byBucket.values()].sort((a, b) =>
    a.date_start.localeCompare(b.date_start)
  );
  for (const e of out) {
    e.ctr = e.impressions ? (e.clicks / e.impressions) * 100 : 0;
    e.cpc = e.clicks ? e.spend / e.clicks : 0;
    e.cpm = e.impressions ? (e.spend / e.impressions) * 1000 : 0;
    e.roas = e.spend ? e.purchaseValue / e.spend : 0;
    e.cpa = e.purchases ? e.spend / e.purchases : 0;
    e.costPerMsgConv = e.messagingConversations
      ? e.spend / e.messagingConversations
      : 0;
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

function segmentLabel(k: string | undefined): string {
  switch (k) {
    case "prospecting":
      return "新受眾 (New audience)";
    case "engaged":
      return "互動受眾 (Engaged audience)";
    case "existing":
      return "既有客戶 (Existing customers)";
    case "unknown":
      return "未分類";
    default:
      return k || "-";
  }
}
