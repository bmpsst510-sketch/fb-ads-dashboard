"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { fmtMoney, fmtNum, fmtPct, fmtDec, presetRange } from "@/lib/format";
import {
  matchCreative,
  opportunityScore,
  creativeTypeOf,
  lintCreatives,
  CREATIVE_TYPES,
  type AdRow,
  type CreativeType,
  type LintKind,
} from "@/lib/creative";
import { brandsMentionedIn } from "@/lib/brands";

/**
 * 廣告素材分析 —— 「哪個車系該補廣告素材」
 *
 * 三邊資料交叉：
 *   meepShop 訂單明細（車系營收，這是需求）
 *   × GA4 歸因（這筆營收從哪個通路來的，Meta 有沒有參與）
 *   × Meta 素材層花費（現在的素材在講哪些車系）
 *
 * 要找的訊號是：**營收大、但 Meta 佔比低、而且沒有專屬素材在講它**。
 * 這代表需求已經自己長出來（自然搜尋／社群分享／直接輸入網址），
 * 廣告卻沒有接住它 —— 補一支素材的邊際效益最高。
 *
 * 跟 /attribution 一樣固定用「官網新」帳號：分母（meepShop 營收）是整間店，
 * 分子就必須是帶動這間店的主力帳號。換帳號算出來的數字沒有意義。
 */
const AD_ACCOUNT = { id: "act_9177740032347247", name: "官網新" };

type Channel = "Meta 付費" | "Google 付費" | "社群自然" | "搜尋自然" | "直接/其他" | "未歸因";

type GapRow = {
  key: string;
  brand: string;
  model: string;
  revenue: number;
  quantity: number;
  orders: number;
  aov: number;
  byChannel: Record<Channel, number>;
  metaShare: number;
  paidShare: number;
  unmetRevenue: number;
};

/** 表格上的每一列 = 車系資料 + 素材資料 */
type Row = GapRow & {
  creativeSpend: number;
  creativeCount: number;
  creativeRoas: number | null;
  ads: AdRow[];
  score: number;
};

type SortKey = "score" | "revenue" | "unmetRevenue" | "metaShare" | "aov" | "creativeSpend" | "orders";

/** 類型展開後列出的素材：廣告資料 + 它是不是車系專屬 */
type TypedAd = AdRow & { carSpecific: boolean };

const CHANNEL_COLORS: Record<Channel, string> = {
  "Meta 付費": "bg-sky-500",
  "Google 付費": "bg-violet-500",
  社群自然: "bg-emerald-500",
  搜尋自然: "bg-amber-500",
  "直接/其他": "bg-slate-500",
  未歸因: "bg-slate-700",
};
const CHANNELS: Channel[] = [
  "Meta 付費",
  "Google 付費",
  "社群自然",
  "搜尋自然",
  "直接/其他",
  "未歸因",
];

const LINT_STYLE: Record<LintKind, string> = {
  品牌衝突: "border-rose-800 bg-rose-950/50 text-rose-300",
  疑似錯字: "border-amber-800 bg-amber-950/50 text-amber-300",
  版本殘留: "border-slate-700 bg-slate-800/50 text-slate-400",
  跨組合重複: "border-violet-800 bg-violet-950/50 text-violet-300",
  殭屍素材: "border-slate-700 bg-slate-800/50 text-slate-500",
};

const PRESETS: [string, string][] = [
  ["30d", "近 30 天"],
  ["60d", "近 60 天"],
  ["90d", "近 90 天"],
];

export default function CreativeGapPage() {
  const [range, setRange] = useState(() => presetRange("60d"));
  const [preset, setPreset] = useState("60d");
  const [minRevenue, setMinRevenue] = useState(20000);
  const [onlyNoCreative, setOnlyNoCreative] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("score");

  const [gap, setGap] = useState<GapRow[] | null>(null);
  const [ads, setAds] = useState<AdRow[] | null>(null);
  const [adsError, setAdsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [expandedType, setExpandedType] = useState<CreativeType | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* ---------------- load ---------------- */
  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      setSelected(null);

      const base = `since=${range.since}&until=${range.until}`;
      try {
        const [g, a] = await Promise.all([
          fetch(`/api/meepshop?view=modelGap&minRevenue=${minRevenue}&${base}`).then((r) => r.json()),
          fetch(`/api/insights?${base}&level=ad&account_id=${AD_ACCOUNT.id}`).then((r) => r.json()),
        ]);
        if (cancelled) return;
        if (g.error) throw new Error(g.error);
        setGap(g.rows);

        // 廣告資料失敗不該讓整頁掛掉（token 過期是常態），只是少了素材那幾欄
        if (a.error) {
          setAds(null);
          setAdsError(a.error);
        } else {
          setAds(a.data ?? []);
          setAdsError(null);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "載入失敗");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [range, minRevenue]);

  /* ---------------- derived ---------------- */
  const match = useMemo(() => {
    if (!gap || !ads) return null;
    return matchCreative(
      ads,
      gap.map((r) => ({ key: r.key, model: r.model }))
    );
  }, [gap, ads]);

  const rows: Row[] = useMemo(() => {
    if (!gap) return [];
    const maxRevenue = Math.max(...gap.map((r) => r.revenue), 1);
    return gap.map((r) => {
      const hits = match?.byModel.get(r.key) ?? [];
      const creativeSpend = hits.reduce((s, a) => s + a.spend, 0);
      const value = hits.reduce((s, a) => s + (a.purchaseValue ?? 0), 0);
      return {
        ...r,
        ads: hits,
        creativeSpend,
        creativeCount: hits.length,
        creativeRoas: creativeSpend > 0 ? value / creativeSpend : null,
        score: opportunityScore(r.revenue, r.metaShare, maxRevenue),
      };
    });
  }, [gap, match]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = rows.filter((r) => {
      if (onlyNoCreative && r.creativeCount > 0) return false;
      if (q && !r.key.toLowerCase().includes(q)) return false;
      return true;
    });
    const dir = (a: number, b: number) => b - a;
    return out.sort((a, b) => dir(a[sort] as number, b[sort] as number));
  }, [rows, query, onlyNoCreative, sort]);

  /** 素材訴求類型的花費分布 —— 回答「不分車系的那筆錢跑去哪了」 */
  const byType = useMemo(() => {
    if (!ads || !match) return null;
    const carSpecific = new Set<AdRow>();
    for (const list of match.byModel.values()) for (const a of list) carSpecific.add(a);

    type TypeAcc = { spend: number; count: number; value: number; carSpend: number; ads: TypedAd[] };
    const blankType = (): TypeAcc => ({ spend: 0, count: 0, value: 0, carSpend: 0, ads: [] });

    const acc = new Map<CreativeType, TypeAcc>();
    let total = 0;
    for (const ad of ads) {
      total += ad.spend;
      const t = creativeTypeOf(ad);
      const e = acc.get(t) ?? blankType();
      e.spend += ad.spend;
      e.count += 1;
      e.value += (ad.roas ?? 0) * ad.spend; // 花費加權，避免小額素材的極端 ROAS 拉歪平均
      const isCar = carSpecific.has(ad);
      if (isCar) e.carSpend += ad.spend;
      e.ads.push({ ...ad, carSpecific: isCar });
      acc.set(t, e);
    }
    return {
      total,
      rows: CREATIVE_TYPES.map((t) => ({ type: t, ...(acc.get(t) ?? blankType()) }))
        .filter((r) => r.count > 0)
        .map((r) => ({ ...r, ads: [...r.ads].sort((a, b) => b.spend - a.spend) }))
        .sort((a, b) => b.spend - a.spend),
    };
  }, [ads, match]);

  /** 命名健檢 */
  const lint = useMemo(() => {
    if (!ads || !gap) return null;
    // key 保留原始大小寫，健檢訊息要照著顯示（`CX-5` 不是 `cx-5`）
    const modelBrand = new Map(gap.map((r) => [r.model, r.brand]));
    const findings = lintCreatives(ads, modelBrand, brandsMentionedIn);
    const byKind = new Map<LintKind, typeof findings>();
    for (const f of findings) {
      const list = byKind.get(f.kind);
      if (list) list.push(f);
      else byKind.set(f.kind, [f]);
    }
    return { findings, byKind };
  }, [ads, gap]);

  const totals = useMemo(() => {
    const noCreative = rows.filter((r) => r.creativeCount === 0);
    return {
      models: rows.length,
      totalSpend: match?.totalSpend ?? 0,
      matchedSpend: match?.matchedSpend ?? 0,
      coverage: match && match.totalSpend > 0 ? (match.matchedSpend / match.totalSpend) * 100 : 0,
      noCreativeCount: noCreative.length,
      noCreativeRevenue: noCreative.reduce((s, r) => s + r.revenue, 0),
      top: [...rows].sort((a, b) => b.score - a.score)[0] ?? null,
    };
  }, [rows, match]);

  const sel = visible.find((r) => r.key === selected) ?? rows.find((r) => r.key === selected) ?? null;
  const maxScore = Math.max(...visible.map((r) => r.score), 1);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="max-w-7xl mx-auto px-6 py-8">
        {/* header */}
        <div className="flex flex-wrap items-center gap-3 mb-2">
          <h1 className="text-xl font-semibold">廣告素材分析</h1>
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
            {PRESETS.map(([p, label]) => (
              <button
                key={p}
                onClick={() => {
                  setPreset(p);
                  setRange(presetRange(p));
                }}
                className={`px-3 py-1.5 text-sm rounded-lg border transition ${
                  preset === p
                    ? "border-sky-500 bg-sky-500/15 text-sky-300"
                    : "border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-600"
                }`}
              >
                {label}
              </button>
            ))}
            <input
              type="date"
              value={range.since}
              onChange={(e) => {
                setPreset("");
                setRange((r) => ({ ...r, since: e.target.value }));
              }}
              className="px-2 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
            />
            <span className="text-slate-600">→</span>
            <input
              type="date"
              value={range.until}
              onChange={(e) => {
                setPreset("");
                setRange((r) => ({ ...r, until: e.target.value }));
              }}
              className="px-2 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
            />
          </div>
        </div>

        <p className="text-xs text-slate-500 mb-5 leading-relaxed max-w-4xl">
          找的是「<span className="text-slate-400">營收大、Meta 佔比低、又沒有專屬素材在講它</span>」的車系 ——
          需求已經自己長出來（自然搜尋／社群分享／直接進站），廣告卻沒接住。
          車系來自 meepShop 商品標籤，通路來自 GA4 last-click 歸因，素材花費來自 Meta 素材層。
          <span className="text-slate-400">素材對應是用名稱字串比對</span>，
          命名沒寫車系的素材會落在下方「未對應」區 —— 那不代表它沒帶到該車系，只代表名稱上看不出來。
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

        {adsError && (
          <div className="mb-5 p-3 rounded-lg border border-amber-800 bg-amber-950/30 text-amber-200 text-sm">
            廣告資料載入失敗（素材花費、ROAS 那幾欄會是空的）：{adsError}
            <span className="text-amber-400/70">　通常是 FB token 過期，到 Graph API Explorer 換新的再改 .env.local</span>
          </div>
        )}

        {/* KPI */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mb-6">
          <Kpi label="Meta 廣告花費" value={totals.totalSpend ? fmtMoney(totals.totalSpend) : "—"} sub="期間全帳號" />
          <Kpi
            label="車系專屬素材花費"
            value={totals.matchedSpend ? fmtMoney(totals.matchedSpend) : "—"}
            sub={totals.totalSpend ? `佔總花費 ${fmtPct(totals.coverage)}` : undefined}
            accent
          />
          <Kpi label="有營收的車系" value={fmtNum(totals.models)} sub={`營收門檻 ${fmtMoney(minRevenue)} 以上`} />
          <Kpi
            label="零專屬素材的車系"
            value={fmtNum(totals.noCreativeCount)}
            sub={`合計營收 ${fmtMoney(totals.noCreativeRevenue)}`}
            warn={totals.noCreativeCount > 0}
          />
          <Kpi
            label="機會分數最高"
            value={totals.top?.key ?? "—"}
            sub={totals.top ? `分數 ${fmtDec(totals.top.score, 1)}` : undefined}
            small
          />
        </div>

        {/* controls */}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜尋車系或品牌…"
            className="px-3 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-200 placeholder:text-slate-600 w-56"
          />
          <button
            onClick={() => setOnlyNoCreative((v) => !v)}
            className={`px-3 py-1.5 text-sm rounded-lg border transition ${
              onlyNoCreative
                ? "border-rose-600 bg-rose-500/15 text-rose-300"
                : "border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-600"
            }`}
          >
            只看零素材車系
          </button>
          <select
            value={minRevenue}
            onChange={(e) => setMinRevenue(Number(e.target.value))}
            className="px-2 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
          >
            {[0, 10000, 20000, 50000, 100000].map((v) => (
              <option key={v} value={v}>
                營收門檻 {v === 0 ? "不限" : fmtMoney(v)}
              </option>
            ))}
          </select>
          <span className="ml-auto text-xs text-slate-500">{visible.length} 個車系</span>
        </div>

        <div className="grid lg:grid-cols-[1.55fr_1fr] gap-5">
          {/* 主表 */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden">
            <div className="overflow-x-auto max-h-[640px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-900 z-10">
                  <tr className="text-slate-400 border-b border-slate-800">
                    <Th>車系</Th>
                    <Th right sortKey="revenue" sort={sort} setSort={setSort}>營收</Th>
                    <Th right sortKey="aov" sort={sort} setSort={setSort}>客單價</Th>
                    <Th right sortKey="metaShare" sort={sort} setSort={setSort}>Meta 佔比</Th>
                    <Th right sortKey="unmetRevenue" sort={sort} setSort={setSort} title="已歸因營收扣掉 Meta 帶進來的那塊">
                      Meta 未涵蓋
                    </Th>
                    <Th right sortKey="creativeSpend" sort={sort} setSort={setSort}>專屬素材</Th>
                    <Th right sortKey="score" sort={sort} setSort={setSort} title="(營收 ÷ 最大車系營收) × (1 − Meta 佔比)">
                      機會分數
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {loading && (
                    <tr>
                      <td colSpan={7} className="px-3 py-10 text-center text-slate-500">載入中…</td>
                    </tr>
                  )}
                  {!loading && visible.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-10 text-center text-slate-500">沒有符合條件的車系</td>
                    </tr>
                  )}
                  {!loading &&
                    visible.map((r) => (
                      <tr
                        key={r.key}
                        onClick={() => setSelected(r.key)}
                        className={`border-b border-slate-800/60 cursor-pointer transition ${
                          selected === r.key ? "bg-sky-500/10" : "hover:bg-slate-800/30"
                        }`}
                      >
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <span className="truncate max-w-[190px]" title={r.key}>
                              <span className="text-slate-500">{r.brand}</span>
                              <span className="text-slate-600 mx-1">/</span>
                              <span className="text-slate-100">{r.model}</span>
                            </span>
                            {r.creativeCount === 0 && ads && (
                              <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] border border-rose-800 bg-rose-950/50 text-rose-300">
                                無素材
                              </span>
                            )}
                          </div>
                          <ChannelBar row={r} />
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(r.revenue)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-400">{fmtMoney(r.aov)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          <span className={r.metaShare < 25 ? "text-rose-400" : r.metaShare < 40 ? "text-amber-400" : "text-slate-300"}>
                            {fmtPct(r.metaShare)}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-300">{fmtMoney(r.unmetRevenue)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {!ads ? (
                            <span className="text-slate-600">—</span>
                          ) : r.creativeCount === 0 ? (
                            <span className="text-rose-400">無</span>
                          ) : (
                            <div className="flex flex-col items-end whitespace-nowrap">
                              <span className="text-slate-200">{fmtMoney(r.creativeSpend)}</span>
                              <span className="text-[10px] text-slate-500">
                                {r.creativeCount} 支
                                {r.creativeRoas != null && ` · ROAS ${fmtDec(r.creativeRoas, 2)}`}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums relative">
                          <div
                            className="absolute inset-y-1 right-1 rounded bg-sky-500/15"
                            style={{ width: `${(r.score / maxScore) * 70}%` }}
                          />
                          <span className="relative font-semibold text-sky-300">{fmtDec(r.score, 1)}</span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* 右欄：選中車系的細節 */}
          <div className="space-y-5">
            <div className="rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden">
              <div className="p-4 border-b border-slate-800">
                <h2 className="font-semibold text-slate-200">
                  {sel ? `${sel.key} 的通路組成` : "通路組成"}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  {sel ? "營收是從哪些通路進來的" : "← 點左邊任一列"}
                </p>
              </div>
              {sel ? (
                <div className="p-4 space-y-2">
                  {CHANNELS.map((c) => {
                    const v = sel.byChannel[c] ?? 0;
                    const pct = sel.revenue > 0 ? (v / sel.revenue) * 100 : 0;
                    if (v <= 0) return null;
                    return (
                      <div key={c} className="flex items-center gap-3 text-sm">
                        <span className={`w-2 h-2 rounded-full ${CHANNEL_COLORS[c]}`} />
                        <span className="text-slate-400 w-20">{c}</span>
                        <div className="flex-1 h-1.5 rounded bg-slate-800 overflow-hidden">
                          <div className={`h-full ${CHANNEL_COLORS[c]}`} style={{ width: `${pct}%` }} />
                        </div>
                        <span className="tabular-nums text-slate-300 w-24 text-right">{fmtMoney(v)}</span>
                        <span className="tabular-nums text-slate-500 w-12 text-right text-xs">{pct.toFixed(0)}%</span>
                      </div>
                    );
                  })}
                  <div className="pt-3 mt-1 border-t border-slate-800 grid grid-cols-3 gap-2 text-center">
                    <Mini label="訂單" value={fmtNum(sel.orders)} />
                    <Mini label="件數" value={fmtNum(sel.quantity)} />
                    <Mini label="付費佔比" value={fmtPct(sel.paidShare)} />
                  </div>
                </div>
              ) : (
                <div className="px-3 py-16 text-center text-slate-600 text-sm">尚未選擇</div>
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden">
              <div className="p-4 border-b border-slate-800">
                <h2 className="font-semibold text-slate-200">
                  {sel ? `講「${sel.model}」的素材` : "對應的素材"}
                </h2>
                <p className="text-xs text-slate-500 mt-1">名稱中出現這個車系的素材</p>
              </div>
              <div className="max-h-[300px] overflow-y-auto">
                {!sel && <div className="px-3 py-12 text-center text-slate-600 text-sm">尚未選擇</div>}
                {sel && sel.ads.length === 0 && (
                  <div className="px-4 py-10 text-center text-sm">
                    <div className="text-rose-300 mb-1">沒有任何素材的名稱提到這個車系</div>
                    <div className="text-slate-500 text-xs">
                      這個車系期間帶進 {fmtMoney(sel.revenue)}，但廣告完全沒有在講它
                    </div>
                  </div>
                )}
                {sel && sel.ads.length > 0 && (
                  <table className="w-full text-sm">
                    <tbody>
                      {[...sel.ads]
                        .sort((a, b) => b.spend - a.spend)
                        .map((a, i) => (
                          <tr key={`${a.ad_name}-${i}`} className="border-b border-slate-800/60">
                            <td className="px-3 py-2">
                              <div className="truncate max-w-[220px] text-slate-200" title={a.ad_name}>
                                {a.ad_name || "(未命名)"}
                              </div>
                              <div className="text-[10px] text-slate-600 truncate max-w-[220px]" title={a.campaign_name}>
                                {a.campaign_name}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-slate-300">{fmtMoney(a.spend)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {a.roas ? (
                                <span className={a.roas >= 3 ? "text-emerald-400" : a.roas >= 1.5 ? "text-slate-200" : "text-rose-400"}>
                                  {fmtDec(a.roas, 2)}
                                </span>
                              ) : (
                                <span className="text-slate-600">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 未對應素材 —— 誠實揭露比對的限制 */}
        {match && match.unmatched.length > 0 && (
          <div className="mt-5 rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden">
            <div className="p-4 border-b border-slate-800">
              <h2 className="font-semibold text-slate-200">名稱看不出車系的素材</h2>
              <p className="text-xs text-slate-500 mt-1">
                合計 {fmtMoney(match.totalSpend - match.matchedSpend)}（
                {fmtPct(match.totalSpend > 0 ? ((match.totalSpend - match.matchedSpend) / match.totalSpend) * 100 : 0)}
                ）—— KOL、通用商品、broadpack 這類本來就不綁車系的素材會在這裡。
                它們還是會賣出各車系的商品，只是無法從名稱歸給誰。
              </p>
            </div>
            <div className="max-h-[260px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-900">
                  <tr className="text-slate-400 border-b border-slate-800">
                    <th className="px-3 py-2 text-left font-medium">素材</th>
                    <th className="px-3 py-2 text-right font-medium">花費</th>
                    <th className="px-3 py-2 text-right font-medium">ROAS</th>
                  </tr>
                </thead>
                <tbody>
                  {[...match.unmatched]
                    .sort((a, b) => b.spend - a.spend)
                    .slice(0, 30)
                    .map((a, i) => (
                      <tr key={`${a.ad_name}-${i}`} className="border-b border-slate-800/60">
                        <td className="px-3 py-2">
                          <div className="truncate max-w-[420px] text-slate-300" title={a.ad_name}>
                            {a.ad_name || "(未命名)"}
                          </div>
                          <div className="text-[10px] text-slate-600">{a.campaign_name}</div>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-300">{fmtMoney(a.spend)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {a.roas ? (
                            <span className={a.roas >= 3 ? "text-emerald-400" : a.roas >= 1.5 ? "text-slate-200" : "text-rose-400"}>
                              {fmtDec(a.roas, 2)}
                            </span>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 素材類型分布 */}
        {byType && (
          <div className="mt-5 rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden">
            <div className="p-4 border-b border-slate-800">
              <h2 className="font-semibold text-slate-200">素材類型分布</h2>
              <p className="text-xs text-slate-500 mt-1 max-w-4xl leading-relaxed">
                訴求類型跟車系是<span className="text-slate-400">兩條獨立的軸</span> ——
                一支素材可以同時是「Corolla Cross 的素材」與「車主見證這種訴求」。
                ROAS 是<span className="text-slate-400">用花費加權</span>算的，避免只花幾十塊的素材用極端 ROAS 拉歪平均。
                <span className="text-slate-400">點任一列可展開該類型的素材清單。</span>
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-slate-400 border-b border-slate-800">
                    <th className="px-3 py-2.5 text-left font-medium">類型</th>
                    <th className="px-3 py-2.5 text-right font-medium">花費</th>
                    <th className="px-3 py-2.5 text-right font-medium">佔比</th>
                    <th className="px-3 py-2.5 text-right font-medium">支數</th>
                    <th className="px-3 py-2.5 text-right font-medium">加權 ROAS</th>
                    <th className="px-3 py-2.5 text-right font-medium" title="這個類型裡，名稱有寫到車系的花費">
                      其中車系專屬
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {byType.rows.map((r) => {
                    const roas = r.spend > 0 ? r.value / r.spend : 0;
                    const open = expandedType === r.type;
                    return (
                      <Fragment key={r.type}>
                        <tr
                          onClick={() => setExpandedType(open ? null : r.type)}
                          className={`border-b border-slate-800/60 cursor-pointer transition ${
                            open ? "bg-violet-500/10" : "hover:bg-slate-800/30"
                          }`}
                        >
                          <td className="px-3 py-2 relative">
                            <div
                              className="absolute inset-y-0 left-0 bg-violet-500/10"
                              style={{ width: `${(r.spend / byType.total) * 100}%` }}
                            />
                            <span className="relative flex items-center gap-1.5 text-slate-200">
                              <span
                                className={`text-[10px] text-slate-500 transition-transform ${open ? "rotate-90" : ""}`}
                              >
                                ▶
                              </span>
                              {r.type}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(r.spend)}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-400">
                            {fmtPct((r.spend / byType.total) * 100)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-400">{r.count}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            <span className={roas >= 3 ? "text-emerald-400" : roas >= 1.5 ? "text-slate-200" : "text-rose-400"}>
                              {roas > 0 ? fmtDec(roas, 2) : "—"}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {r.carSpend > 0 ? (
                              <span className="text-slate-300">{fmtMoney(r.carSpend)}</span>
                            ) : (
                              <span className="text-slate-600">—</span>
                            )}
                          </td>
                        </tr>

                        {open && (
                          <tr className="border-b border-slate-800">
                            <td colSpan={6} className="p-0">
                              <div className="bg-slate-950/60 px-3 py-2 max-h-[320px] overflow-y-auto">
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="text-slate-500">
                                      <th className="px-2 py-1.5 text-left font-medium">素材</th>
                                      <th className="px-2 py-1.5 text-right font-medium">花費</th>
                                      <th className="px-2 py-1.5 text-right font-medium">佔本類型</th>
                                      <th className="px-2 py-1.5 text-right font-medium">ROAS</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {r.ads.map((a, i) => (
                                      <tr key={`${a.ad_name}-${i}`} className="border-t border-slate-800/50">
                                        <td className="px-2 py-1.5">
                                          <div className="flex items-center gap-1.5">
                                            <span className="text-slate-300 truncate max-w-[340px]" title={a.ad_name}>
                                              {a.ad_name || "(未命名)"}
                                            </span>
                                            {a.carSpecific && (
                                              <span className="shrink-0 px-1 py-0.5 rounded text-[9px] border border-sky-800 bg-sky-950/50 text-sky-300">
                                                車系專屬
                                              </span>
                                            )}
                                          </div>
                                          <div
                                            className="text-[10px] text-slate-600 truncate max-w-[340px]"
                                            title={`${a.campaign_name ?? ""}${a.adset_name ? ` / ${a.adset_name}` : ""}`}
                                          >
                                            {a.campaign_name}
                                            {a.adset_name ? ` / ${a.adset_name}` : ""}
                                          </div>
                                        </td>
                                        <td className="px-2 py-1.5 text-right tabular-nums text-slate-300 whitespace-nowrap">
                                          {fmtMoney(a.spend)}
                                        </td>
                                        <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">
                                          {r.spend > 0 ? fmtPct((a.spend / r.spend) * 100) : "—"}
                                        </td>
                                        <td className="px-2 py-1.5 text-right tabular-nums">
                                          {a.roas ? (
                                            <span className={a.roas >= 3 ? "text-emerald-400" : a.roas >= 1.5 ? "text-slate-200" : "text-rose-400"}>
                                              {fmtDec(a.roas, 2)}
                                            </span>
                                          ) : (
                                            <span className="text-slate-600">—</span>
                                          )}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 命名健檢 */}
        {lint && lint.findings.length > 0 && (
          <div className="mt-5 rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden">
            <div className="p-4 border-b border-slate-800">
              <h2 className="font-semibold text-slate-200">命名健檢</h2>
              <p className="text-xs text-slate-500 mt-1 max-w-4xl leading-relaxed">
                只報<span className="text-slate-400">名稱本身看得出來</span>的問題，
                不去猜「這支沒寫車系的素材其實在講哪台車」——
                實測 89% 的素材連廣告組合名稱都推不出車系，因為它們本來就不是車系素材。硬猜只會產生看起來很像、
                但其實是亂編的建議。
              </p>
            </div>
            <div className="max-h-[420px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-900">
                  <tr className="text-slate-400 border-b border-slate-800">
                    <th className="px-3 py-2 text-left font-medium">問題</th>
                    <th className="px-3 py-2 text-left font-medium">素材</th>
                    <th className="px-3 py-2 text-right font-medium">花費</th>
                    <th className="px-3 py-2 text-left font-medium">建議</th>
                  </tr>
                </thead>
                <tbody>
                  {lint.findings.map((f, i) => (
                    <tr key={`${f.kind}-${f.adName}-${i}`} className="border-b border-slate-800/60 align-top">
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] border ${LINT_STYLE[f.kind]}`}>
                          {f.kind}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <div className="text-slate-200 max-w-[280px] truncate" title={f.adName}>{f.adName}</div>
                        <div className="text-[11px] text-slate-500">{f.detail}</div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-300 whitespace-nowrap">
                        {fmtMoney(f.spend)}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-slate-400 max-w-[300px]">{f.suggestion}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <p className="mt-5 text-xs text-slate-600 leading-relaxed max-w-4xl">
          註：一個商品可以掛多個車系標籤，一支素材也可能命中多個車系 ——
          所以車系營收與素材花費<span className="text-slate-500">加總會大於總數</span>，這是刻意的。
          這頁問的是「每個車系的池子有多大、有沒有素材在講它」，不是拿來跟總營收或總預算對帳。
        </p>
      </div>
    </div>
  );
}

/* ---------------- 小元件 ---------------- */

function ChannelBar({ row }: { row: Row }) {
  return (
    <div className="mt-1 flex h-1 rounded overflow-hidden bg-slate-800/60 max-w-[220px]">
      {CHANNELS.map((c) => {
        const v = row.byChannel[c] ?? 0;
        if (v <= 0) return null;
        return (
          <div
            key={c}
            className={CHANNEL_COLORS[c]}
            style={{ width: `${(v / row.revenue) * 100}%` }}
            title={`${c} ${fmtMoney(v)}`}
          />
        );
      })}
    </div>
  );
}

function Th({
  children, right, sortKey, sort, setSort, title,
}: {
  children: React.ReactNode;
  right?: boolean;
  sortKey?: SortKey;
  sort?: SortKey;
  setSort?: (k: SortKey) => void;
  title?: string;
}) {
  const active = sortKey && sort === sortKey;
  return (
    <th
      title={title}
      onClick={sortKey && setSort ? () => setSort(sortKey) : undefined}
      className={`px-3 py-2.5 font-medium whitespace-nowrap ${right ? "text-right" : "text-left"} ${
        sortKey ? "cursor-pointer select-none hover:text-slate-200" : ""
      } ${active ? "text-sky-300" : ""}`}
    >
      {children}
      {active && <span className="ml-1 text-[10px]">▼</span>}
    </th>
  );
}

function Kpi({
  label, value, sub, accent, warn, small,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
  warn?: boolean;
  small?: boolean;
}) {
  return (
    <div
      className={`p-3 rounded-xl border bg-slate-900/40 ${
        accent
          ? "border-sky-800 shadow-[0_0_20px_rgba(14,165,233,0.12)]"
          : warn
            ? "border-rose-900"
            : "border-slate-800"
      }`}
    >
      <div className="text-xs text-slate-500 mb-1">{label}</div>
      <div
        className={`font-semibold tabular-nums truncate ${small ? "text-sm" : "text-lg"} ${
          accent ? "text-sky-300" : warn ? "text-rose-300" : "text-slate-100"
        }`}
        title={value}
      >
        {value}
      </div>
      {sub && <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">{sub}</div>}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="text-sm text-slate-200 tabular-nums">{value}</div>
    </div>
  );
}
