/**
 * 中控台的工具清單 —— 要增減工具就改這個檔案，只有這裡。
 *
 * 加一個工具：找到對應分類的 tools 陣列，加一筆
 *   { name: "顯示名稱", desc: "一句話說明", href: "/路徑 或 https://網址" }
 *   外部網址記得加 external: true（會在新分頁開啟，卡片右上有斜箭頭）
 *
 * 加一個分類：在 CATEGORIES 加一筆，accent 從 Accent 型別挑一個顏色，
 * icon 從 src/components/HubIcon.tsx 的 ICONS 挑一個名字（沒有的話去那邊加）。
 */

export type Accent = "sky" | "violet" | "emerald" | "amber" | "rose" | "cyan";

export type Tool = {
  name: string;
  desc?: string;
  href: string;
  external?: boolean;
  /** 標記還沒做完的工具，卡片會變暗且不可點 */
  soon?: boolean;
};

export type Category = {
  key: string;
  name: string;
  desc: string;
  accent: Accent;
  icon: string;
  tools: Tool[];
};

export const CATEGORIES: Category[] = [
  {
    key: "ads",
    name: "廣告成效",
    desc: "Meta 廣告數據與樞紐分析",
    accent: "sky",
    icon: "megaphone",
    tools: [
      { name: "功能1", desc: "廣告成效總覽：KPI、趨勢、維度分析", href: "/feature1" },
      { name: "功能2", desc: "同上，但有獨立的廣告帳號選擇器", href: "/feature2" },
      { name: "自訂分析", desc: "自己拉維度與指標的樞紐工作台", href: "/custom" },
      { name: "廣告素材分析", desc: "哪個車系有需求卻沒有廣告素材在講它", href: "/creative-gap" },
    ],
  },
  {
    key: "sales",
    name: "銷售分析",
    desc: "meepShop 實際訂單與商品成效",
    accent: "violet",
    icon: "bag",
    tools: [
      { name: "商品成效", desc: "營收排行、車系標籤、回購率", href: "/products" },
      { name: "Focus手機支架後台", desc: "每筆訂單的真實來源與實際賣出的商品、真實 ROAS、資料更新", href: "/attribution" },
      { name: "HQ 租賃分析", desc: "一般 vs 長期租車：營收、訂單、地區差別", href: "/hq-rental" },
      { name: "Bokun 旅遊分析", desc: "阿拉斯加行程：每日訂單、營收、產品排行、來源歸因", href: "/bokun" },
    ],
  },
  {
    key: "traffic",
    name: "流量與綜合",
    desc: "GA4 行為數據與跨來源混合",
    accent: "emerald",
    icon: "chart",
    tools: [
      { name: "GA4 轉換分析", desc: "工作階段、轉換、來源媒介", href: "/GA4" },
      { name: "綜合分析", desc: "Meta 花費 × GA4 行為 × meepShop 實際營收", href: "/blended" },
    ],
  },
  {
    key: "backend",
    name: "外部後台",
    desc: "每天要開的官方管理介面",
    accent: "amber",
    icon: "building",
    tools: [
      { name: "meepShop 後台", desc: "訂單、商品、會員管理", href: "https://admin.meepshop.tw/", external: true },
      { name: "Meta 廣告管理員", desc: "建立與調整廣告", href: "https://adsmanager.facebook.com/", external: true },
      { name: "Meta Business Suite", desc: "粉專、訊息、商業帳號", href: "https://business.facebook.com/", external: true },
      { name: "Google Analytics", desc: "GA4 官方介面", href: "https://analytics.google.com/", external: true },
      { name: "Bokun 後台", desc: "阿拉斯加行程訂單管理", href: "https://next.bokun.io/", external: true },
    ],
  },
  {
    key: "dev",
    name: "開發與維運",
    desc: "串接、除錯、換 token 用",
    accent: "cyan",
    icon: "code",
    tools: [
      {
        name: "Graph API Explorer",
        desc: "FB token 過期時來這裡換新的",
        href: "https://developers.facebook.com/tools/explorer/",
        external: true,
      },
      {
        name: "meepShop API Schema",
        desc: "Open API 的欄位總表",
        href: "https://studio.apollographql.com/public/open-api/variant/production/schema/reference",
        external: true,
      },
      {
        name: "meepShop API Explorer",
        desc: "線上試打 GraphQL 查詢",
        href: "https://studio.apollographql.com/public/open-api/variant/production/explorer",
        external: true,
      },
    ],
  },
];

export const TOOL_COUNT = CATEGORIES.reduce((n, c) => n + c.tools.length, 0);
