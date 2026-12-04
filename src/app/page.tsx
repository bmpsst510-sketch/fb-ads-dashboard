"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CATEGORIES, TOOL_COUNT, type Accent, type Category, type Tool } from "@/lib/hub";
import HubIcon from "@/components/HubIcon";

/* ------------------------------------------------------------------ */
/*  Accent 顏色表                                                      */
/*  Tailwind 不能組字串產生 class，所以這裡全部寫死字面值。             */
/* ------------------------------------------------------------------ */

const ACCENT: Record<Accent, { text: string; bg: string; border: string; badge: string; glow: string }> = {
  sky: {
    text: "text-sky-300", bg: "bg-sky-500/10", border: "hover:border-sky-500/60",
    badge: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    glow: "hover:shadow-[0_0_28px_-6px_rgba(14,165,233,0.45)]",
  },
  violet: {
    text: "text-violet-300", bg: "bg-violet-500/10", border: "hover:border-violet-500/60",
    badge: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    glow: "hover:shadow-[0_0_28px_-6px_rgba(139,92,246,0.45)]",
  },
  emerald: {
    text: "text-emerald-300", bg: "bg-emerald-500/10", border: "hover:border-emerald-500/60",
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    glow: "hover:shadow-[0_0_28px_-6px_rgba(16,185,129,0.45)]",
  },
  amber: {
    text: "text-amber-300", bg: "bg-amber-500/10", border: "hover:border-amber-500/60",
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    glow: "hover:shadow-[0_0_28px_-6px_rgba(245,158,11,0.45)]",
  },
  rose: {
    text: "text-rose-300", bg: "bg-rose-500/10", border: "hover:border-rose-500/60",
    badge: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    glow: "hover:shadow-[0_0_28px_-6px_rgba(244,63,94,0.45)]",
  },
  cyan: {
    text: "text-cyan-300", bg: "bg-cyan-500/10", border: "hover:border-cyan-500/60",
    badge: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
    glow: "hover:shadow-[0_0_28px_-6px_rgba(6,182,212,0.45)]",
  },
};

/* ------------------------------------------------------------------ */

export default function HubPage() {
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  /* 搜尋時忽略分類，直接跨分類列出所有命中的工具 */
  const searchHits = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const hits: { tool: Tool; cat: Category }[] = [];
    for (const cat of CATEGORIES) {
      for (const tool of cat.tools) {
        if (
          tool.name.toLowerCase().includes(q) ||
          (tool.desc ?? "").toLowerCase().includes(q) ||
          cat.name.toLowerCase().includes(q)
        ) {
          hits.push({ tool, cat });
        }
      }
    }
    return hits;
  }, [search]);

  const current = CATEGORIES.find((c) => c.key === selected) ?? null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="max-w-7xl mx-auto px-6 py-8">
        <Header />

        {/* ---- 搜尋 ---- */}
        <div className="mt-8 mb-6 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <svg
              viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
              className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" strokeLinecap="round" />
            </svg>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜尋工具…"
              className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-sm
                         text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-slate-600"
            />
          </div>
          {(current || searchHits) && (
            <button
              onClick={() => { setSelected(null); setSearch(""); }}
              className="px-3 py-2 text-sm rounded-xl border border-slate-800 bg-slate-900
                         text-slate-400 hover:text-slate-200 hover:border-slate-600 transition"
            >
              ← 回到分類
            </button>
          )}
        </div>

        {/* ---- 內容 ---- */}
        {searchHits ? (
          <SearchResults hits={searchHits} />
        ) : current ? (
          <CategoryDetail category={current} />
        ) : (
          <CategoryGrid onSelect={setSelected} />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Header：標題 + 即時時鐘 + 資料狀態                                  */
/* ------------------------------------------------------------------ */

function Header() {
  const [now, setNow] = useState<Date | null>(null);

  // 伺服器端不渲染時間，避免 hydration 對不上
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 to-slate-900/40 p-6">
      <div className="flex flex-wrap items-start gap-6">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">營運中控中心</h1>
          <div className="mt-1 text-[11px] tracking-[0.2em] text-slate-500 font-mono uppercase">
            Operations Control Center
          </div>
        </div>

        <div className="ml-auto text-right tabular-nums">
          {now ? (
            <>
              <div className="text-sm text-slate-400">
                {now.toLocaleDateString("zh-TW", {
                  year: "numeric", month: "2-digit", day: "2-digit", weekday: "short",
                })}
              </div>
              <div className="text-2xl font-semibold font-mono text-slate-200">
                {now.toLocaleTimeString("zh-TW", { hour12: false })}
              </div>
            </>
          ) : (
            <div className="h-[52px] w-32 rounded-lg bg-slate-800/50 animate-pulse" />
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  分類格                                                             */
/* ------------------------------------------------------------------ */

function CategoryGrid({ onSelect }: { onSelect: (key: string) => void }) {
  return (
    <>
      <div className="mb-4">
        <div className="text-xs text-slate-500 mb-1">選擇分類</div>
        <div className="text-lg font-semibold">
          共 {CATEGORIES.length} 個分類，{TOOL_COUNT} 個工具
        </div>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {CATEGORIES.map((cat) => {
          const a = ACCENT[cat.accent];
          return (
            <button
              key={cat.key}
              onClick={() => onSelect(cat.key)}
              className={`group text-left p-5 rounded-2xl border border-slate-800 bg-slate-900/40
                          transition duration-200 ${a.border} ${a.glow} hover:bg-slate-900/70`}
            >
              <div className="flex items-start gap-4">
                <div className={`shrink-0 w-12 h-12 rounded-xl grid place-items-center ${a.bg} ${a.text}`}>
                  <HubIcon name={cat.icon} className="w-6 h-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-100 truncate">{cat.name}</span>
                    <span
                      className={`ml-auto shrink-0 px-2 py-0.5 rounded-full border text-[11px] tabular-nums ${a.badge}`}
                    >
                      {cat.tools.length}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-500 leading-relaxed">{cat.desc}</div>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  分類明細                                                           */
/* ------------------------------------------------------------------ */

function CategoryDetail({ category }: { category: Category }) {
  const a = ACCENT[category.accent];
  return (
    <>
      <div className="flex items-center gap-4 mb-5">
        <div className={`shrink-0 w-12 h-12 rounded-xl grid place-items-center ${a.bg} ${a.text}`}>
          <HubIcon name={category.icon} className="w-6 h-6" />
        </div>
        <div>
          <div className="text-lg font-semibold">{category.name}</div>
          <div className="text-xs text-slate-500">{category.desc}</div>
        </div>
        <span className={`ml-auto px-2.5 py-1 rounded-full border text-xs tabular-nums ${a.badge}`}>
          {category.tools.length} 個工具
        </span>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {category.tools.map((tool) => (
          <ToolCard key={tool.href + tool.name} tool={tool} accent={category.accent} />
        ))}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  搜尋結果                                                           */
/* ------------------------------------------------------------------ */

function SearchResults({ hits }: { hits: { tool: Tool; cat: Category }[] }) {
  if (hits.length === 0) {
    return (
      <div className="py-20 text-center text-slate-600">找不到符合的工具</div>
    );
  }
  return (
    <>
      <div className="mb-4 text-sm text-slate-500">找到 {hits.length} 個工具</div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {hits.map(({ tool, cat }) => (
          <ToolCard key={cat.key + tool.href + tool.name} tool={tool} accent={cat.accent} categoryName={cat.name} />
        ))}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  工具卡片                                                           */
/* ------------------------------------------------------------------ */

function ToolCard({
  tool, accent, categoryName,
}: { tool: Tool; accent: Accent; categoryName?: string }) {
  const a = ACCENT[accent];

  const inner = (
    <>
      <div className="flex items-start gap-2">
        <span className="font-medium text-slate-100 leading-snug">{tool.name}</span>
        {tool.external && (
          <svg
            viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
            strokeLinecap="round" strokeLinejoin="round"
            className="ml-auto shrink-0 w-3.5 h-3.5 text-slate-600 group-hover:text-slate-400 transition"
          >
            <path d="M14 4h6v6" />
            <path d="M20 4 10 14" />
            <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
          </svg>
        )}
        {tool.soon && (
          <span className="ml-auto shrink-0 px-1.5 py-0.5 rounded text-[10px] border border-slate-700 text-slate-500">
            規劃中
          </span>
        )}
      </div>
      {tool.desc && (
        <div className="mt-1.5 text-xs text-slate-500 leading-relaxed">{tool.desc}</div>
      )}
      {categoryName && (
        <div className={`mt-3 inline-block px-2 py-0.5 rounded-full border text-[10px] ${a.badge}`}>
          {categoryName}
        </div>
      )}
    </>
  );

  const cls = `group block p-4 rounded-2xl border border-slate-800 bg-slate-900/40 transition duration-200
               ${a.border} ${a.glow} hover:bg-slate-900/70`;

  if (tool.soon) {
    return <div className={`${cls} opacity-40 pointer-events-none`}>{inner}</div>;
  }

  if (tool.external) {
    return (
      <a href={tool.href} target="_blank" rel="noopener noreferrer" className={cls}>
        {inner}
      </a>
    );
  }

  return (
    <Link href={tool.href} className={cls}>
      {inner}
    </Link>
  );
}
