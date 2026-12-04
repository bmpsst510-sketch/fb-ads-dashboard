"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { fmtMoney, fmtNum, fmtPct, fmtDec, presetRange, iso } from "@/lib/format";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

type ProductRow = {
  productId: string | null;
  title: string;
  sku: string | null;
  tags: string[];
  revenue: number;
  originalRevenue: number;
  discount: number;
  discountRate: number;
  quantity: number;
  orders: number;
  buyers: number;
  asp: number;
  revenuePerOrder: number;
  variantCount: number;
  outOfStock: number;
  minStock: number | null;
  retailPrice: number | null;
  repeatBuyers: number;
  repeatRate: number;
  productCount?: number;
};

type GroupBy = "product" | "sku" | "brand";

type DiscountRow = {
  title: string;
  targetType: string;
  uses: number;
  amount: number;
};

type TagRow = {
  tag: string;
  revenue: number;
  quantity: number;
  orders: number;
  productCount: number;
};

type DailyRow = {
  date: string;
  revenue: number;
  orders: number;
  units: number;
  buyers: number;
  aov: number;
  discount: number;
};

type SyncStatus = {
  ordersLastSync: string | null;
  orderCount: number;
  firstOrder: string | null;
  lastOrder: string | null;
};

/* ------------------------------------------------------------------ */
/*  Columns                                                            */
/* ------------------------------------------------------------------ */

type Col = {
  key: keyof ProductRow;
  label: string;
  fmt: (v: any, r: ProductRow) => string;
  /** 熱度顏色方向：高的好 = up */
  dir?: "up" | "down";
  align?: "left" | "right";
};

const COLS: Col[] = [
  { key: "title", label: "商品", fmt: (v) => String(v), align: "left" },
  { key: "sku", label: "SKU", fmt: (v) => v ?? "—", align: "left" },
  { key: "revenue", label: "營收", fmt: (v) => fmtMoney(v), dir: "up" },
  { key: "quantity", label: "銷量", fmt: (v) => fmtNum(v), dir: "up" },
  { key: "orders", label: "訂單數", fmt: (v) => fmtNum(v), dir: "up" },
  { key: "buyers", label: "買家數", fmt: (v) => fmtNum(v), dir: "up" },
  { key: "asp", label: "平均售價", fmt: (v) => fmtMoney(v) },
  { key: "revenuePerOrder", label: "每單貢獻", fmt: (v) => fmtMoney(v), dir: "up" },
  { key: "repeatRate", label: "回購率", fmt: (v) => fmtPct(v), dir: "up" },
  { key: "variantCount", label: "款式數", fmt: (v) => fmtNum(v) },
  { key: "outOfStock", label: "缺貨款式", fmt: (v) => fmtNum(v), dir: "down" },
  { key: "minStock", label: "最低庫存", fmt: (v) => (v == null ? "—" : fmtNum(v)), dir: "up" },
  { key: "retailPrice", label: "定價", fmt: (v) => (v == null ? "—" : fmtMoney(v)) },
  // 明細層級折扣在這間店幾乎沒用到（57,400 筆只有 91 筆有），預設不顯示。
  // 真正的折扣在訂單層級（免運門檻），看上方「折扣活動」區塊。
  { key: "discount", label: "明細折扣", fmt: (v) => fmtMoney(v), dir: "down" },
  { key: "discountRate", label: "明細折扣率", fmt: (v) => fmtPct(v), dir: "down" },
];

const DEFAULT_COLS = new Set([
  "title", "sku", "revenue", "quantity", "orders", "asp", "repeatRate", "variantCount", "outOfStock", "minStock",
]);

/**
 * 依品牌時換一組欄位：SKU 與庫存在品牌層級沒有意義，
 * 改成看商品數、買家數、每單貢獻這些能比較品牌強弱的指標。
 */
const BRAND_COLS: Col[] = [
  { key: "title", label: "品牌", fmt: (v) => String(v), align: "left" },
  { key: "productCount", label: "商品數", fmt: (v) => fmtNum(v ?? 0) },
  { key: "revenue", label: "營收", fmt: (v) => fmtMoney(v), dir: "up" },
  { key: "quantity", label: "銷量", fmt: (v) => fmtNum(v), dir: "up" },
  { key: "orders", label: "訂單數", fmt: (v) => fmtNum(v), dir: "up" },
  { key: "buyers", label: "買家數", fmt: (v) => fmtNum(v), dir: "up" },
  { key: "asp", label: "平均售價", fmt: (v) => fmtMoney(v) },
  { key: "revenuePerOrder", label: "每單貢獻", fmt: (v) => fmtMoney(v), dir: "up" },
  { key: "repeatRate", label: "回購率", fmt: (v) => fmtPct(v), dir: "up" },
];

/* ------------------------------------------------------------------ */
/*  Page                                                              */
/* ------------------------------------------------------------------ */

export default function ProductsPage() {
  const [range, setRange] = useState(() => presetRange("30d"));
  const [preset, setPreset] = useState("30d");
  const [groupBy, setGroupBy] = useState<GroupBy>("product");
  const [includeCanceled, setIncludeCanceled] = useState(false);

  const [rows, setRows] = useState<ProductRow[] | null>(null);
  const [tags, setTags] = useState<TagRow[] | null>(null);
  const [daily, setDaily] = useState<DailyRow[] | null>(null);
  const [discounts, setDiscounts] = useState<DiscountRow[] | null>(null);
  const [status, setStatus] = useState<SyncStatus | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sortKey, setSortKey] = useState<keyof ProductRow>("revenue");
  const [sortDesc, setSortDesc] = useState(true);
  const [search, setSearch] = useState("");
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [visibleCols, setVisibleCols] = useState<Set<string>>(new Set(DEFAULT_COLS));
  const [colPickerOpen, setColPickerOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      const qs = (view: string, extra = "") =>
        `/api/meepshop?view=${view}&since=${range.since}&until=${range.until}` +
        `&includeCanceled=${includeCanceled ? 1 : 0}${extra}`;
      try {
        const [p, t, d, dc, s] = await Promise.all([
          fetch(qs("products", `&groupBy=${groupBy}`)).then((r) => r.json()),
          fetch(qs("tags")).then((r) => r.json()),
          fetch(qs("daily")).then((r) => r.json()),
          fetch(qs("discounts")).then((r) => r.json()),
          fetch(qs("status")).then((r) => r.json()),
        ]);
        if (cancelled) return;
        for (const r of [p, t, d, dc, s]) if (r.error) throw new Error(r.error);
        setRows(p.rows);
        setTags(t.rows);
        setDaily(d.rows);
        setDiscounts(dc.rows);
        setStatus(s);
      } catch (e: any) {
        if (!cancelled) setError(e.message || "載入失敗");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [range, groupBy, includeCanceled]);

  /* --- KPI --- */
  const kpi = useMemo(() => {
    if (!rows) return null;
    const revenue = rows.reduce((s, r) => s + r.revenue, 0);
    const quantity = rows.reduce((s, r) => s + r.quantity, 0);
    // 折扣看訂單層級（免運門檻／折價券），明細層級這間店幾乎沒在用
    const discount = daily?.reduce((s, r) => s + r.discount, 0) ?? 0;
    const orders = daily?.reduce((s, r) => s + r.orders, 0) ?? 0;
    const skusSold = rows.filter((r) => r.quantity > 0).length;
    const lowStock = rows.filter((r) => r.outOfStock > 0).length;

    // 前 20% 商品貢獻多少營收（帕累托）
    const sorted = [...rows].sort((a, b) => b.revenue - a.revenue);
    const top20n = Math.max(1, Math.ceil(sorted.length * 0.2));
    const top20rev = sorted.slice(0, top20n).reduce((s, r) => s + r.revenue, 0);

    return {
      revenue, quantity, orders, discount, skusSold, lowStock,
      // 折扣占「折扣前營收」的比例
      discountRate: revenue + discount > 0 ? (discount / (revenue + discount)) * 100 : 0,
      aov: orders > 0 ? revenue / orders : 0,
      pareto: revenue > 0 ? (top20rev / revenue) * 100 : 0,
      top20n,
    };
  }, [rows, daily]);

  /* --- 表格資料 --- */
  const tableRows = useMemo(() => {
    if (!rows) return [];
    let out = rows;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      out = out.filter(
        (r) =>
          r.title.toLowerCase().includes(q) ||
          (r.sku ?? "").toLowerCase().includes(q) ||
          r.tags.some((t) => t.toLowerCase().includes(q))
      );
    }
    if (tagFilter) out = out.filter((r) => r.tags.includes(tagFilter));
    return [...out].sort((a, b) => {
      const av = a[sortKey] as any;
      const bv = b[sortKey] as any;
      if (typeof av === "string" || typeof bv === "string") {
        return sortDesc
          ? String(bv ?? "").localeCompare(String(av ?? ""))
          : String(av ?? "").localeCompare(String(bv ?? ""));
      }
      return sortDesc ? (bv ?? 0) - (av ?? 0) : (av ?? 0) - (bv ?? 0);
    });
  }, [rows, search, tagFilter, sortKey, sortDesc]);

  /* --- 熱度顏色（沿用 FB 頁的做法） --- */
  const heat = useMemo(() => {
    const m = new Map<string, { min: number; max: number }>();
    for (const c of COLS) {
      if (!c.dir) continue;
      const vals = tableRows.map((r) => Number(r[c.key]) || 0);
      m.set(c.key as string, { min: Math.min(...vals, 0), max: Math.max(...vals, 0) });
    }
    return m;
  }, [tableRows]);

  function heatStyle(col: Col, value: number) {
    if (!col.dir) return undefined;
    const h = heat.get(col.key as string);
    if (!h || h.max === h.min) return undefined;
    const t = (value - h.min) / (h.max - h.min);
    const good = col.dir === "up" ? t : 1 - t;
    const alpha = 0.04 + Math.abs(good - 0.5) * 2 * 0.22;
    return {
      backgroundColor:
        good >= 0.5
          ? `rgba(34,197,94,${alpha.toFixed(3)})`
          : `rgba(244,63,94,${alpha.toFixed(3)})`,
    };
  }

  const isBrand = groupBy === "brand";
  const cols = isBrand ? BRAND_COLS : COLS.filter((c) => visibleCols.has(c.key as string));

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
    <div className="max-w-7xl mx-auto px-6 py-8">
      {/* ---------- Header ---------- */}
      <div className="flex flex-wrap items-center gap-3 mb-5">
        <h1 className="text-xl font-semibold">商品成效</h1>
        {status && (
          <span className="text-xs text-slate-500">
            資料庫 {fmtNum(status.orderCount)} 筆訂單 · 最後同步{" "}
            {status.ordersLastSync
              ? new Date(status.ordersLastSync).toLocaleString("zh-TW")
              : "—"}
          </span>
        )}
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
            type="date"
            value={range.since}
            onChange={(e) => { setPreset(""); setRange((r) => ({ ...r, since: e.target.value })); }}
            className="px-2 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
          />
          <span className="text-slate-600">→</span>
          <input
            type="date"
            value={range.until}
            onChange={(e) => { setPreset(""); setRange((r) => ({ ...r, until: e.target.value })); }}
            className="px-2 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-300"
          />
        </div>
      </div>

      {error && (
        <div className="mb-5 p-4 rounded-lg border border-rose-800 bg-rose-950/40 text-rose-300 text-sm">
          ⚠ {error}
          {error.includes("meepshop.db") && (
            <div className="mt-2 text-slate-400">
              請先在終端機執行：
              <code className="ml-2 px-2 py-0.5 rounded bg-slate-900 font-mono text-xs">
                npm run sync:meepshop:full
              </code>
            </div>
          )}
        </div>
      )}

      {/* ---------- KPI ---------- */}
      {kpi && (
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 mb-6">
          <Kpi label="營收" value={fmtMoney(kpi.revenue)} />
          <Kpi label="銷售件數" value={fmtNum(kpi.quantity)} />
          <Kpi label="訂單數" value={fmtNum(kpi.orders)} />
          <Kpi label="客單價" value={fmtMoney(kpi.aov)} />
          <Kpi label="折扣支出" value={fmtMoney(kpi.discount)} sub={`占折前營收 ${fmtPct(kpi.discountRate)}`} />
          <Kpi
            label={isBrand ? "有銷售品牌" : "有銷售品項"}
            value={fmtNum(kpi.skusSold)}
            sub={!isBrand && kpi.lowStock > 0 ? `${kpi.lowStock} 項有缺貨款式` : undefined}
          />
          <Kpi
            label={isBrand ? "前 20% 品牌占比" : "前 20% 商品占比"}
            value={fmtPct(kpi.pareto)}
            sub={`前 ${kpi.top20n} 名`}
          />
        </div>
      )}

      {/* ---------- 折扣活動 ---------- */}
      {discounts && discounts.length > 0 && (
        <div className="mb-6 p-4 rounded-xl border border-slate-800 bg-slate-900/40">
          <div className="flex items-baseline gap-3 mb-3">
            <div className="text-sm text-slate-400">折扣活動</div>
            <div className="text-xs text-slate-600">
              訂單層級。商品明細上幾乎沒有折扣，你的讓利主要發生在這裡
            </div>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {discounts.slice(0, 6).map((d) => (
              <div
                key={`${d.title}-${d.targetType}`}
                className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-slate-800 bg-slate-900/60"
              >
                <div className="min-w-0">
                  <div className="text-sm truncate" title={d.title}>{d.title}</div>
                  <div className="text-[10px] text-slate-600">
                    {fmtNum(d.uses)} 次 · {d.targetType === "ORDER" ? "整單" : "商品"}
                  </div>
                </div>
                <div className="text-sm tabular-nums text-amber-300 shrink-0">
                  {fmtMoney(d.amount)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ---------- 趨勢 ---------- */}
      {daily && daily.length > 0 && (
        <div className="mb-6 p-4 rounded-xl border border-slate-800 bg-slate-900/40">
          <div className="text-sm text-slate-400 mb-3">每日營收</div>
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={daily}>
              <defs>
                <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0ea5e9" stopOpacity={0.5} />
                  <stop offset="100%" stopColor="#0ea5e9" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="date" stroke="#475569" fontSize={11} tickMargin={8} />
              <YAxis stroke="#475569" fontSize={11} tickFormatter={(v) => fmtNum(v)} />
              <Tooltip
                contentStyle={{ background: "#0f172a", border: "1px solid #334155", borderRadius: 8 }}
                formatter={(v: any) => fmtMoney(Number(v))}
              />
              <Area
                type="monotone"
                dataKey="revenue"
                stroke="#0ea5e9"
                strokeWidth={2}
                fill="url(#revGrad)"
                dot={false}
                name="營收"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* ---------- 標籤（車系）---------- */}
      {tags && tags.length > 0 && (
        <div className="mb-6 p-4 rounded-xl border border-slate-800 bg-slate-900/40">
          <div className="flex items-center gap-3 mb-3">
            <div className="text-sm text-slate-400">商品標籤營收</div>
            <div className="text-xs text-slate-600">
              一個商品可有多個標籤，加總會大於總營收
            </div>
            {tagFilter && (
              <button
                onClick={() => setTagFilter(null)}
                className="ml-auto text-xs px-2 py-1 rounded border border-amber-700 bg-amber-500/10 text-amber-300"
              >
                已篩選：{tagFilter} ✕
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {tags.slice(0, 24).map((t) => {
              const active = tagFilter === t.tag;
              return (
                <button
                  key={t.tag}
                  onClick={() => {
                    // 品牌模式下標籤篩選沒有作用，點了就切回依商品再套用
                    if (isBrand) setGroupBy("product");
                    setTagFilter(active ? null : t.tag);
                  }}
                  className={`px-3 py-1.5 rounded-lg border text-xs transition ${
                    active
                      ? "border-sky-500 bg-sky-500/20 text-sky-200 shadow-[0_0_12px_rgba(14,165,233,0.35)]"
                      : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600"
                  }`}
                >
                  <span>{t.tag}</span>
                  <span className="ml-2 text-slate-500">{fmtMoney(t.revenue)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ---------- 表格 ---------- */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/40 overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 p-4 border-b border-slate-800">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜尋商品 / SKU / 標籤…"
            className="px-3 py-1.5 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-200 placeholder:text-slate-600 w-64"
          />
          <div className="flex rounded-lg border border-slate-800 overflow-hidden">
            {([
              ["product", "依商品"],
              ["sku", "依 SKU"],
              ["brand", "依品牌"],
            ] as const).map(([g, label]) => (
              <button
                key={g}
                onClick={() => {
                  setGroupBy(g);
                  // 換分組後欄位組會變，舊的排序欄位可能不存在；標籤篩選在品牌層級也無效
                  setSortKey("revenue");
                  setSortDesc(true);
                  if (g === "brand") setTagFilter(null);
                }}
                className={`px-3 py-1.5 text-sm ${
                  groupBy === g ? "bg-sky-500/20 text-sky-300" : "bg-slate-900 text-slate-400"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-400">
            <input
              type="checkbox"
              checked={includeCanceled}
              onChange={(e) => setIncludeCanceled(e.target.checked)}
              className="accent-sky-500"
            />
            含取消／退貨
          </label>

          <div className="relative ml-auto">
            {/* 品牌模式用固定欄位組，沒有可選的欄位 */}
            <button
              onClick={() => setColPickerOpen((o) => !o)}
              disabled={isBrand}
              className="px-3 py-1.5 text-sm rounded-lg border border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600 disabled:opacity-40 disabled:hover:border-slate-800"
            >
              欄位 ▾
            </button>
            {colPickerOpen && !isBrand && (
              <div className="absolute right-0 mt-2 w-56 p-2 rounded-lg border border-slate-700 bg-slate-900 shadow-xl z-30">
                {COLS.map((c) => (
                  <label
                    key={c.key as string}
                    className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-slate-800 text-sm cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={visibleCols.has(c.key as string)}
                      onChange={(e) => {
                        const next = new Set(visibleCols);
                        e.target.checked ? next.add(c.key as string) : next.delete(c.key as string);
                        setVisibleCols(next);
                      }}
                      className="accent-sky-500"
                    />
                    {c.label}
                  </label>
                ))}
              </div>
            )}
          </div>
          <span className="text-xs text-slate-500">{tableRows.length} 筆</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-slate-400 border-b border-slate-800">
                {cols.map((c) => (
                  <th
                    key={c.key as string}
                    onClick={() => {
                      if (sortKey === c.key) setSortDesc((d) => !d);
                      else { setSortKey(c.key); setSortDesc(true); }
                    }}
                    className={`px-3 py-2.5 font-medium cursor-pointer select-none whitespace-nowrap hover:text-slate-200 ${
                      c.align === "left" ? "text-left" : "text-right"
                    }`}
                  >
                    {c.label}
                    {sortKey === c.key && (
                      <span className="ml-1 text-sky-400">{sortDesc ? "▾" : "▴"}</span>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={cols.length} className="px-3 py-8 text-center text-slate-500">
                    載入中…
                  </td>
                </tr>
              )}
              {!loading && tableRows.length === 0 && (
                <tr>
                  <td colSpan={cols.length} className="px-3 py-8 text-center text-slate-500">
                    這個區間沒有資料
                  </td>
                </tr>
              )}
              {!loading &&
                tableRows.map((r, i) => (
                  <tr key={`${r.productId ?? r.title}-${i}`} className="border-b border-slate-800/60 hover:bg-slate-800/30">
                    {cols.map((c) => {
                      const raw = r[c.key];
                      const isNum = typeof raw === "number";
                      return (
                        <td
                          key={c.key as string}
                          style={isNum ? heatStyle(c, raw as number) : undefined}
                          className={`px-3 py-2 whitespace-nowrap ${
                            c.align === "left" ? "text-left" : "text-right tabular-nums"
                          }`}
                        >
                          {c.key === "title" ? (
                            <div className="flex flex-col">
                              <span className="max-w-[280px] truncate" title={r.title}>{r.title}</span>
                              {r.tags.length > 0 && (
                                <span className="text-[10px] text-slate-600 truncate max-w-[280px]">
                                  {r.tags.join(" · ")}
                                </span>
                              )}
                            </div>
                          ) : (
                            c.fmt(raw, r)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="p-3 rounded-xl border border-slate-800 bg-slate-900/40">
      <div className="text-xs text-slate-500 mb-1">{label}</div>
      <div className="text-lg font-semibold text-slate-100 tabular-nums">{value}</div>
      {sub && <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">{sub}</div>}
    </div>
  );
}
