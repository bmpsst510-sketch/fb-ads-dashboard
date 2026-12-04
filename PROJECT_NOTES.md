# Facebook Ads Dashboard — 專案筆記

> 這份筆記給**新對話的 Claude** 讀的。用戶透過 vibe coding 方式跟 Claude 一起打造這個 dashboard，開新對話時請先讀這份文件來快速進入狀況。

---

## 📍 專案基本資訊

- **位置**：`~/Claudeforyoung/fb-ads-dashboard/`（= `/Users/bmpsst510/Claudeforyoung/fb-ads-dashboard/`）
- **用戶作業系統**：macOS（Apple Silicon）
- **Node 版本**：v25.9.0（透過 Homebrew 安裝）
- **Dev server**：`npm run dev` → http://localhost:3000
- **語言**：回應請用**繁體中文**

## 🛠 技術棧

- **Next.js 16.2.3**（App Router, Turbopack, TypeScript, `src/` dir）
  - ⚠️ 這是 Next.js 16，不是訓練資料中常見的 13/14。有疑慮請看 `node_modules/next/dist/docs/` 的最新文件（專案根目錄的 `AGENTS.md` 也有提醒）
- **Tailwind CSS v4**
- **Recharts**（AreaChart 為主，不要用 LineChart，我們用漸層面積風格）
- **date-fns, clsx** 已安裝但用得不多

## 🔑 環境變數（`.env.local`，已 gitignore）

```
FB_AD_ACCOUNT_ID=act_9177740032347247
FB_ACCESS_TOKEN=<用戶自己的 token, 短期 token 會過期>
FB_API_VERSION=v21.0
```

⚠️ **Token 可能隨時過期**。如果用戶回報 API 400/401/190，通常是 token 過期 → 請他到 [Graph API Explorer](https://developers.facebook.com/tools/explorer/) 換新的再改 `.env.local`。

```
GA4_PROPERTY_ID=386848667
GA4_CLIENT_ID=<OAuth Client ID>
GA4_CLIENT_SECRET=<OAuth Client Secret>
GA4_REFRESH_TOKEN=<OAuth Refresh Token>
```

GA4 使用 OAuth 2.0 Desktop flow（非 Service Account）。若 refresh token 失效，執行 `node scripts/get-ga4-token.mjs` 重新授權。

```
MEEPSHOP_API_KEY=<meepShop 後台 > 設定 > 擴充功能 > 開放 API 取得>
MEEPSHOP_ENDPOINT=https://open-api.meepshop.com/graphql
```

⚠️ meepShop 認證一定要加 `Bearer`（`Authorization: Bearer <key>`）。官方 README 範例寫成 `authorization: {api_key}` 是**錯的**，那樣會 401。

```
BOKUN_ACCESS_KEY=<Bokun Extranet → Settings → API keys>
BOKUN_SECRET_KEY=<同上>
# BOKUN_HOST=https://api.bokun.io   # 預設值，通常不用改
# USD_TO_TWD_RATE=30                 # Bokun USD → Meta TWD 換算匯率，預設 30（給 /bokun 月度對比用）
```

⚠️ Bokun REST API 重點（皆已對過真實回應，2026-07，阿拉斯加旅遊 Sky Horse 帳號）：
- 驗證是 **HMAC-SHA1 簽章**：header 帶 `X-Bokun-Date`（yyyy-MM-dd HH:mm:ss UTC）、`X-Bokun-AccessKey`、`X-Bokun-Signature`（base64(HMAC-SHA1(secret, date+accessKey+method+path))）。詳見 `scripts/sync-bokun.mjs`。
- **一頁硬 cap 50 筆**：不管送什麼 `pageSize` / `page` / `start` 都被忽略。要拿完只能切時間區間，每段 hits < 50 才拿得到；`sync-bokun.mjs` 用「半年一段、超過就對半切」的遞迴切法自動處理。
- **實測資料量**：整個帳號含未來出發的行程約 111 筆訂單（3 年），全量同步 ~15 秒。跟 HQ Rental / meepShop 一樣**先同步到 SQLite 再查**，開頁面只查本地。要更新資料就跑 `npm run sync:bokun`。
- 幣別是 **USD**；前端用資料回傳的 currency 動態格式化（HQ Rental 同款）。
- **關鍵欄位**：`creationDate`（訂單建立日，ms epoch）、`channel.channelType`＋`channel.title`（來源歸因）、`salesSegment`（DIRECT_OFFLINE / DIRECT_ONLINE / DIRECT_ONLINE_PAYMENT_LINK）、`customerInvoice.totalDueAsMoney.amount`（該支付金額，當「營收」）、`customerInvoice.totalAsMoney`（原價）、`paidAmountAsMoney`（實收）、`productBookings[].status`（CONFIRMED / CANCELLED / REJECTED / ARRIVED）、`productBookings[].startDate`（活動出發日）。
- **判定「有效訂單」**：`productBookings` 至少一支狀態為 CONFIRMED 或 ARRIVED；全數 CANCELLED / REJECTED 才算取消。`isCountable()` 在 `src/lib/bokun.ts`。
- 一筆 booking 可含多支 productBooking（多天不同行程），所以有兩張表：`bookings` 與 `booking_products`。產品排行用 `booking_products` group by product_id；訂單去重用 booking_id set 避免多產品被算兩次。
- **分享給朋友**：不要在本機 `.env.local` 設 `SHARE_MODE`。公開部署只開 `/bokun`、要用私密連結，步驟與環境變數在 repo 根目錄 `SHARE.md`。

```
HQRENTAL_BASE_URL=<HQ 開通 API 時給的區域網址，例如 https://api-america-3.caagcrm.com/api>
HQRENTAL_TENANT_TOKEN=<後台 Settings → Integrations>
HQRENTAL_USER_TOKEN=<後台 Settings → Users 產生>
HQRENTAL_LONGTERM_MIN_DAYS=30   # 租期 ≥ 幾天算長期
```

⚠️ HQ Rental (CaagCRM) 重點（皆已對過真實回應，2026-07，shard=america-3）：
- 驗證是 **HTTP Basic**：`Authorization: Basic base64(tenant_token:user_token)`。官方文件 https://api-docs.hqrentalsoftware.com/ 。
- **Base URL 的路徑段要跟區域一致**：america-3 是 `https://api-america-3.caagcrm.com/api-america-3`（不是 `/api`）。區域不對會回 `{"message":"tenant_not_exists"}`。
- **驗證/邏輯失敗時 HTTP 仍是 200**，錯誤在 body（`success:false` + `errors.error_message`）。
- **這個 API 很慢**：每頁 100 筆 ~9.4MB、產生一頁 ~25 秒、全量 25 頁 ~235MB / 10+ 分鐘；`per_page`/日期/`fields` 參數一律被忽略。→ 跟 meepShop 一樣**先同步到 SQLite**，開頁面只查本地。要更新資料就跑 `npm run sync:hqrental`。
- 幣別是 **USD**（不是店內 meepShop 的 TWD）；前端依 `currency` 動態格式化。
- 關鍵欄位：**營收用 `total_price`（Total Price，非 `total_revenue` 淨額）**、`created_at`(建立日)、`pick_up_date`/`return_date`、`total_days`(租期)、`pick_up_location_label`(據點)、`status`、`customer_id`。一般/長期用 `total_days ≥ HQRENTAL_LONGTERM_MIN_DAYS`(目前 14) 判斷（HQ 自己的 `reservation_type` 全是 short，不能用）。改欄位在 `scripts/sync-hqrental.mjs` 的 `normalize()`，改完要重跑 `npm run sync:hqrental`；改門檻只改 `.env.local` 不用重跑。
- **⚠️ 跟後台對帳的關鍵（實測逐筆吻合，2026-07）**：後台「本月」= **訂單建立日 `created_at`（UTC 日期）** 落在該月、且**只算 `open`/`rental`/`completed`（排除 `pending` 與 `cancelled`）**。所以 dashboard 一律用 `created_date`（存 `created_at` 前 10 碼）篩，並在 `isCountable()` 排除 pending+cancelled。**不要改回用取車日 `pick_up_date`**（那會把未來月份出車的預付單算進本月，跟後台差很多：某月取車 152 筆 vs 建立 54 筆）。驗證基準：2026-07 建立、排除 pending+cancelled = 54 筆 / Total Price $152,346.07 / Total Revenue $138,500.97。

## 📁 重要檔案

| 檔案 | 作用 |
|---|---|
| `src/app/page.tsx` | **中控台首頁**（分類→工具啟動台 + 資料狀態列） |
| `src/lib/hub.ts` | **中控台的工具清單**（要增減工具只改這個檔案） |
| `src/components/HubIcon.tsx` | 中控台分類圖示（stroke SVG） |
| `src/app/api/insights/route.ts` | Next.js API route，代理 FB API（避免 token 外流） |
| `src/lib/fb.ts` | FB Marketing API 封裝：**自動分段 (chunking)、重試、合併、normalize** |
| `src/lib/format.ts` | 金額、百分比、日期範圍 preset helpers |
| `src/app/layout.tsx` | 深色主題 root |
| `src/app/GA4/page.tsx` | **GA4 轉換分析頁面**（轉換指標 KPI、趨勢圖、維度分析） |
| `src/app/api/ga4/route.ts` | GA4 API route，代理 GA4 Data API |
| `src/app/api/ga4-accounts/route.ts` | GA4 資源列表 API（Analytics Admin API） |
| `src/lib/ga4.ts` | GA4 Data API 封裝（OAuth + REST fetch） |
| `src/lib/use-ga4-account.ts` | GA4 資源切換 hook（localStorage 同步） |
| `scripts/get-ga4-token.mjs` | 一次性 OAuth 授權腳本（取得 refresh token） |
| `src/app/products/page.tsx` | **商品成效頁面**（營收排行、標籤/車系、折扣、回購、庫存） |
| `src/app/attribution/page.tsx` | **Focus手機支架後台**（原「廣告×成交」；來源→實際賣出的商品、真實 ROAS、資料狀態列＋更新按鈕） |
| `src/app/api/meepshop/sync/route.ts` | 「更新資料」按鈕後端（子行程跑 sync-meepshop.mjs 增量） |
| `src/components/SyncButton.tsx` | 「更新資料」按鈕元件（可放任何頁面） |
| `src/app/creative-gap/page.tsx` | **廣告素材分析頁面**（哪個車系有需求卻沒素材在講它） |
| `src/app/hq-rental/page.tsx` | **HQ 租賃分析頁面**（一般 vs 長期租車：營收/訂單/地區） |
| `src/app/api/hqrental/route.ts` | HQ 租賃查詢 API（讀本地 SQLite，**不打** HQ API） |
| `src/lib/hqrental.ts` | 本地鏡像查詢層（一般/長期分拆、地區、每日、幣別） |
| `scripts/sync-hqrental.mjs` | 把 HQ 預約同步到 `data/hqrental.db`（`npm run sync:hqrental`） |
| `scripts/hqrental-db.mjs` | HQ 本地 SQLite schema（reservations 精簡表 + sync_state） |
| `src/app/bokun/page.tsx` | **Bokun 旅遊分析頁面**（阿拉斯加行程：每日訂單、營收、產品排行、來源歸因） |
| `src/app/api/bokun/route.ts` | Bokun 查詢 API（讀本地 SQLite，**不打** Bokun API） |
| `src/lib/bokun.ts` | Bokun 本地鏡像查詢層（KPI、每日趨勢、產品排行、來源歸因；有效訂單判定） |
| `scripts/sync-bokun.mjs` | 把 Bokun bookings 同步到 `data/bokun.db`（`npm run sync:bokun`） |
| `scripts/bokun-db.mjs` | Bokun 本地 SQLite schema（bookings + booking_products + sync_state） |
| `src/app/api/bokun/monthly/route.ts` | **每月對比 API**：Bokun 下單/營收 + Meta Alaska 廣告花費（固定 2026-01 ~ 2027-12） |
| `src/lib/meta-alaska-ads.ts` | 拉 Meta `act_1096200495023692`（skyhorseads）上 Alaska 相關 campaign 的月花費；關鍵字 `alaska\|阿拉斯加\|極光\|冰川\|雪國` |
| `src/app/api/meepshop/route.ts` | meepShop 查詢 API（讀本地 SQLite，**不打** meepShop API） |
| `src/lib/meepshop.ts` | 本地鏡像查詢層（商品成效、標籤、每日營收、來源歸因、車系×通路） |
| `src/lib/brands.ts` | **車廠品牌對照表 + 車系抽取**（分組規則都在這，要加品牌改這裡） |
| `src/lib/creative.ts` | **素材名稱 → 車系比對**（縮寫別名表、機會分數） |
| `scripts/meepshop-db.mjs` | SQLite schema 定義（`node:sqlite` 內建，零外部套件） |
| `scripts/sync-meepshop.mjs` | meepShop → 本地 SQLite 同步（全量／增量） |
| `scripts/sync-attribution.mjs` | GA4 每筆交易來源 → 本地 SQLite |
| `data/meepshop.db` | 本地鏡像（已 gitignore，可用同步指令重建） |
| `.env.local` | FB + GA4 + meepShop 憑證（勿 commit, 勿 zip） |

## ⚙️ 架構特色

### 1. FB API chunking（重要！）
FB Marketing API 對資料量有保護機制（error code 1 / "reduce the amount of data"）。`src/lib/fb.ts` 會依照 level + breakdowns + timeIncrement 自動把長日期切塊並行請求，非 time_increment 的結果還會合併去重並重算衍生指標（CTR/CPC/CPM/ROAS/CPA）。修改這邊要小心別破壞合併邏輯。

### 2. 維度系統（DIMENSIONS）
`src/app/page.tsx` 裡有 `DIMENSIONS` 陣列，目前支援：
campaign / adset / ad / placement / publisher_platform / device / age / gender / country / region

每個維度定義 `level`、`breakdowns`、`getKey`、`getName`。要加新維度（例如 hourly_stats、dma）只要加一項並在 `fb.ts` 的 `normalize()` 加對應欄位即可。

### 3. 雙重日期範圍
- **全站日期**（header）：影響 KPI + 總趨勢圖
- **維度日期**（dimension 區塊內）：獨立可覆寫，用琥珀色邊框表示已覆寫

### 4. meepShop 是「先同步、後查詢」，跟 FB/GA4 不一樣（重要！）

FB 與 GA4 是**即時打 API**；meepShop **不行**，原因是它用查詢複雜度限流：

- 單次查詢上限 **500 點**，每 60 秒 **6,000 點**
- 撈一頁訂單（含商品明細）= 400 點 → 一分鐘只能打 15 次
- 這間店有 **46,000+ 筆訂單**，即時查不可能

所以 `scripts/sync-meepshop.mjs` 先把資料鏡像到 `data/meepshop.db`，頁面只查本地（瞬間）。

實測到的兩個關鍵行為：

1. **`first` 可以開到 500，而且成本固定 250 點跟筆數無關** → 一律用大分頁
2. **不帶日期條件的查詢要 46 秒，帶單月條件只要 6 秒** → 一律按月切片並行

同步腳本因此按月切成分片、並行 6 條、用滑動視窗 token bucket 限流。全量約 7 分鐘。

⚠️ 查詢一律用 **GraphQL variables**，不要字串拼接（曾因此踩到 `Unterminated string`）。

### 5. GA4 transactionId == meepShop orderNumber（歸因的關鍵）

實測發現 GA4 的 `transactionId` 就是 meepShop 的 `orderNumber`（例：`WBGLPPEAE`），
比對率約 88%（差的是時區邊界與取消單）。

這讓 `/attribution` 頁面可以做到「**這檔廣告實際賣出了哪些商品**」——
FB 後台、GA4、meepShop 後台三邊各自都答不出來的問題。

⚠️ 但要誠實看待：GA4 是 **last-click session 歸因**，Meta 是 **view-through + 7 天點擊**。
兩邊本質不同，數字不會也不該一致。這頁是用來看「錢變成哪些商品」，**不是拿來對帳**。

**`/attribution` 的廣告帳號寫死在「官網新」（`act_9177740032347247`），不跟隨頂部切換器。**
因為這頁的真實 ROAS 是「meepShop 全店營收 ÷ 廣告花費」，分母是整間店，
分子就必須是主力官網帳號；換帳號算出來的數字沒有意義。
要換就改 `src/app/attribution/page.tsx` 最上面的 `AD_ACCOUNT` 常數（id 可用 `/api/accounts` 查）。
該頁的 TopNav 也刻意不顯示帳號切換器，避免以為換得動。

**這頁已改名為「Focus手機支架後台」**（TopNav 標籤、hub.ts 工具名、頁面 h1 都改了，路由仍是 `/attribution`）。
資料狀態列（訂單資料／最後同步／已歸因訂單）與「更新資料」按鈕原本在中控台首頁，
已依用戶要求**移到這頁**；首頁現在只剩標題＋時鐘。

**「更新資料」按鈕**：`POST /api/meepshop/sync` → 用子行程跑 `scripts/sync-meepshop.mjs` 增量同步（約 15 秒），
成功後把最新狀態回拋、並觸發該頁資料重載。後端有 module 級旗標防止同時觸發兩次。
第一次建鏡像（全量）仍要用 CLI `npm run sync:meepshop:full`。

### 7. node:sqlite 在 Turbopack 裡要用 process.getBuiltinModule()

`import { DatabaseSync } from "node:sqlite"` 在 Next 16.2.3 + Turbopack 會失敗：

| 寫法 | 錯誤 |
|---|---|
| `import ... from "node:sqlite"` | `Failed to load external module node:sqlite: ReferenceError: require is not defined` |
| `createRequire(import.meta.url)("node:sqlite")` | `Unsupported external type Url for commonjs reference` |
| **`process.getBuiltinModule("node:sqlite")`** | ✅ 正常 |

`process.getBuiltinModule()`（Node 22.3+）直接取內建模組、不經模組解析，打包器攔不到。
型別另外用 `import type { DatabaseSync as DatabaseSyncType } from "node:sqlite"` 取得。

另外 `@types/node` 必須 **≥ 24** 才有 `node:sqlite` 的型別（原本是 ^20）。

### 8. 中控台首頁（`/`）

原本 `/` 會直接轉到 `/feature1`，現在改成**中控台啟動台**：

- 頂部：即時時鐘 + **資料狀態列**（訂單筆數、最後同步時間、已歸因訂單數）。
  最後同步超過 24 小時會變琥珀色提醒 —— 中控台的重點是一眼知道資料新不新
- 中間：搜尋框（跨分類搜尋工具，會顯示來源分類標籤）
- 下方：分類卡片格 → 點進去看該分類的工具

**要增減工具就改 `src/lib/hub.ts`，只有那一個檔案。** 分類顏色（`accent`）
與圖示（`icon`）都是從固定清單挑，因為 Tailwind 不能動態組 class，
顏色對應表寫死在 `page.tsx` 的 `ACCENT`，圖示在 `HubIcon.tsx` 的 `ICONS`。

### 9. 「依品牌」分組是怎麼來的

meepShop **沒有品牌欄位**，品牌混在商品標籤裡，而且寫法很亂：
`toyota`/`Toyota`、`FORD`/`Ford`、`福斯` 與 `VW`、`現代` 與 `Hyundai`、`馬自達` 與 `mazda`。
`src/lib/brands.ts` 用別名表把這些收斂成 28 個品牌。

比對規則：標籤**完全等於**別名，或以**別名 + 空白**開頭
（後者是為了吃到 `Toyota 鑰匙套`、`VW 鑰匙套` 這類複合標籤）。
別名依長度由長到短比對，避免 `mini` 搶走 `mini cooper`。

⚠️ **品牌分組不能在 SQL 做**（品牌藏在 JSON 陣列裡），所以 `brandPerformance()`
是拉出「商品 × 訂單」明細後在 JS 收斂。**訂單數與買家數必須用 Set 去重**，
不能把各商品的數字相加 —— 一張訂單買同品牌兩個商品會被算成兩筆。
（實測：商品分組加總 1,998 單，品牌去重後 1,868 單。營收與銷量兩邊則完全相等，可用來對帳。）

**「通用配件」不是錯誤**：F2/F3 MagSafe 手機架、車充、加購區這些商品本來就不綁車型，
約占 10.7% 營收。標成「未分類」會讓人以為漏對，所以刻意叫「通用配件」。

### 10. 已知的店家資料狀況（不是 bug）

- **有重複商品**：「【真25W】F3 MagSafe 磁吸無線充(Qi2.2版)」在後台有**兩筆商品記錄**
  （`15efb545…` 建於 2026-04-08、`320ff32d…` 建於 2026-04-20），同名同 SKU（D074）且都上架中。
  依商品分組會拆成兩列；切「**依 SKU**」會合併。要根治得去後台下架其中一筆。
- **折扣幾乎都在訂單層級**：57,400 筆明細只有 91 筆有明細折扣（0.16%），
  真正的讓利是「消費滿600/688 全店免運」。所以商品表的「明細折扣率」預設不顯示，
  KPI 的「折扣支出」讀的是 `order_discounts`。
- **庫存不做加總**：有商品帶 48 個款式、且很多款式庫存填 `999`（等同不限量），
  加總沒有意義。表格改顯示「款式數 / 缺貨款式 / 最低庫存」。（用戶表示庫存先不用在意）
- **標籤有錯字**：`foocus 專用手機架周邊`（11 個商品）應該是 `focus 專用手機架周邊`（42 個）。
  不影響品牌分組（兩者都歸「通用配件」），但會讓標籤營收榜被拆成兩條。
- **`◯◯ 專用手機架周邊` 是通用配件桶，不是車系**：名字會騙人。掛在
  `focus 專用手機架周邊` 底下的是 F3 MagSafe 無線充、車充、延長桿、金屬球頭這些
  **不綁車型**的商品，光六七月就 50 萬營收。當成 Ford Focus 會讓 Focus 憑空多三倍營收。
  `brands.ts` 的 `GENERIC_BUCKET_TAG` 就是擋這個的。

### 11. 「廣告素材分析」頁是怎麼算的（`/creative-gap`）

回答「哪個車系該補廣告素材」。三邊資料交叉：
meepShop 車系營收（需求）× GA4 通路歸因（Meta 有沒有參與）× Meta 素材層花費（現在在講什麼）。

**車系怎麼來的**：跟品牌一樣藏在標籤裡，`brands.ts` 的 `modelsOf()` 用**排除法**——
扣掉品牌別名（`toyota`）、品類（`螢幕保護貼`）、通用桶（`◯◯ 專用手機架周邊`），
剩下的就是車系。用排除法是因為店家會一直長出新車型（Custin、CX-90、Yaris Cross
都是後來才有的），寫死一張車系表就得一直維護。`RAV4 保護貼` 這種「車系+品類」會剝掉字尾。

**分組 key 是「車系」不是「品牌/車系」**：同一台 Focus 可能有些商品漏掛品牌標籤而落到
「通用配件」，用品牌當 key 會拆成兩列，「有沒有素材」就判斷錯。品牌標籤取營收最高的
**非通用**品牌。

**素材比對只看 `ad_name`，不看廣告組合／活動名稱**（`creative.ts`）。
一開始三個都看，結果廣告組合 `260601｜BoardPack07｜Toyota CC` 把裡面四支 **Altis**
素材全算成 Corolla Cross 的。這頁問的是「有沒有素材在講這台車」——那寫在素材名稱上，
不是它被放在哪一組。

**比對用「詞」不用「包含」**（`tokenize` + `joinWindows` + `nameHasToken`）。
名稱在**分隔符與中英交界**都切開，再把連續的詞黏回去比對：

- `0601｜Toyota 10位CC車主` → `0601/toyota/10/位/cc/車主`，`cc` 命中 Corolla Cross
- `C-HR 01` → `c/hr/01`，黏成 `chr` 才對得上 C-HR
- 詞尾可以接數字（`corllacross01` 命中 `corllacross`），但**不能接字母**

最後那條線是關鍵：原本用「包含」比對時，`KOL｜Chris美食趣` 裡的 `Chr` 被當成車系
C-HR 命中，KOL 素材因此被算進車系素材（$2,190）。改成詞比對後就擋掉了。

### 12. 「建議命名」為什麼沒做（實測結論）

曾想過「自動推測未對應素材在講哪台車，給建議名稱」。**實測後放棄**：
拿 94 支素材去它們的廣告組合與活動名稱找線索，**可救回 0 元（0.0%）**。
那幾個名稱有車系的廣告組合（`BoardPack07｜Toyota CC`、`BoardPack10-RAV4`…）
裡面的素材本來就已經寫了車系，早被對應到了。

剩下 89% 是 `F3｜輪播`、`KOL｜葛琳娜愛分享`、`好評價圖` 這種——
**它們不是命名沒寫好，是本來就不是車系素材**。硬猜只會產生看起來很像、
實際是亂編的建議。所以改做兩件做得到的事：**素材類型分布** 與 **命名健檢**。

### 13. 素材類型分布與命名健檢

**類型分布**：訴求類型（KOL／車主見證／好評／廠商供片／商品功能／再行銷）跟車系是
**兩條獨立的軸**，因為 `0601｜Toyota 10位CC車主` 同時是「CC 的素材」與「車主見證」。
若把車系當成一種類型，就看不到「車主見證 ROAS 4.60 是全帳戶最高」這個可複製的發現。
ROAS 一律**用花費加權**，否則只花幾十塊的殭屍素材會用極端值拉歪平均。

**命名健檢**五條規則，全部都在真實資料上驗過有命中：
品牌衝突（`Ford CX5 01` —— CX-5 是 Mazda 的）、疑似錯字（`corlla` vs `corolla`，
Levenshtein 距離 1）、版本殘留（`- Copy`／`複本`／`winner`，28 筆）、
跨組合重複（同名素材散在多組，成效被拆開，13 筆）、殭屍素材（花費 < 500，19 筆）。

**機會分數** = `(該車系營收 ÷ 最大車系營收) × (1 − Meta 佔比)`。
刻意做得可以口算——這是拿來吵預算的數字，加權係數愈多愈沒人信。它排順序，不預測營收。

⚠️ 一個商品可掛多個車系、一支素材可命中多個車系，所以**車系營收與素材花費加總會大於總數**。
這是刻意的，這頁不是拿來對帳的。

### 6. 控制項清單（vibe coding 過程累積的）
- 日期 preset 按鈕 + 全站自訂日期 + 維度自訂日期
- KPI 卡片 10 張，每張有 vs 上期的 %（依指標方向判定紅綠）
- 主趨勢圖：多選指標（MultiPicker）
- 維度 chip 切換（10 個），有發光效果
- 維度 Top N 趨勢圖：指標下拉 + Top N 下拉 + **自選項目 MultiPicker（可搜尋）** + 重置
- 表格：可排序、**熱度顏色**（依指標方向 up/down 綠紅配色）、欄位 MultiPicker

## 🏷 Git 版本

```bash
git log --oneline
# 1b3435b Build FB Ads dashboard with filters, dimensions and trends  ← tag: v1.0-stable
# 410d026 Initial commit from Create Next App
```

**Tags**
- `v1.0-stable` — 第一個功能完整版（深色主題、維度系統、自選項目、維度日期、dot nodes）
- `v1.1-stable` — 修復購買數/購買值/ATC 被重複計算 3 倍的 bug（`pickAction` 改為取優先順序第一個，而非加總）
- `v1.2-stable` — 兩個折線圖新增「日/週/月」切換（client-side 聚合，週以週一為起始，衍生指標重算）
- `v1.3-stable` — 新增「受眾分類」維度（user_segment_key：新受眾/互動受眾/既有客戶/未分類）；同時修 mergeRows 合併 key 漏認 breakdown 欄位的隱藏 bug（現改為動態依 breakdowns 參數取欄位）
- `v1.4-stable` — 新增自訂 pivot workbench 頁面（/custom）
- `v1.5-stable` — 新增 Ad Account Switcher（TopNav 下拉選單切換廣告帳號）
- `v1.6-stable` — 新增功能1（/feature1）與功能2（/feature2）頁面：對話訊息欄位（對話數/首次回覆/每次對話成本）、可自選 KPI 卡片、日期比較（上一期/自訂）、雙 Y 軸切換、名稱多選篩選器 + 門檻篩選；功能2 有獨立帳號選擇器；主頁移除改為跳轉至功能1
- `v1.7-stable` — 新增 GA4 轉換分析頁面（/GA4）：透過 Google Analytics Data API 即時拉取轉換指標（轉換次數/總收益/購買次數/購買收益/轉換率/工作階段/使用者/加入購物車/結帳/交易/平均購買金額）；支援日期比較、日/週/月粒度切換、來源媒介/廣告活動/預設頻道三種維度分析；GA4 資源切換器（透過 Analytics Admin API 自動列出可用 Property）

### 還原到穩定版的指令
```bash
cd ~/Claudeforyoung/fb-ads-dashboard
git reset --hard v1.0-stable          # 完全回到穩定版（丟掉之後的所有 commit）
# 或
git checkout .                         # 只丟掉未 commit 的修改
# 或
git checkout v1.0-stable -- .         # 從穩定版取回檔案但保留 commit history
```

### 要 commit 新版並打新 tag
```bash
cd ~/Claudeforyoung/fb-ads-dashboard
git add -A
git -c commit.gpgsign=false commit -m "描述"
git tag v1.X-stable
```
⚠️ 用戶尚未設定 git user.name / user.email，commit 會顯示系統預設。不影響本機使用。

## 📦 Zip 備份

- `~/Claudeforyoung/fb-ads-dashboard-20260415.zip`（84KB）
- 已排除：`node_modules/`, `.next/`, `.env.local`, `.git/`

## 🎯 用戶的使用情境

- **給自己看用**（不是給客戶 / 團隊）
- 主要在本機跑 dev server
- 幣別：**TWD**（`format.ts` 內 hard-code 了，要改別的幣別要調整）
- 不需要「互動/未互動受眾」功能（明確表示過先不做）

## 💬 跟用戶溝通的風格

- 用戶喜歡「先討論方向、再動手」的節奏。動手前會列出計畫選項讓他挑（A/B/C），他挑完才實作
- 喜歡看到**為什麼這樣做**的解釋，不只是「做完了」
- 不是工程師背景，避免過度技術術語，但他願意學
- 動手修改完後會附上「這次做了什麼 + 怎麼使用 + 下一步建議」
- 遇到選擇（例如幣別、技術棧）會明確提出讓他決定

## 🚀 常用指令速查

```bash
# 啟動開發（用戶平常這樣用）
cd ~/Claudeforyoung/fb-ads-dashboard && npm run dev

# meepShop 同步
npm run sync:meepshop          # 增量（每天跑，約 10 秒）
npm run sync:meepshop:full     # 全量重建（約 7 分鐘）
npm run sync:attribution       # GA4 訂單來源（近 90 天）

# HQ Rental / Bokun 同步
npm run sync:hqrental          # HQ 全量（~10 分鐘，API 很慢）
npm run sync:bokun             # Bokun 全量重建（~15 秒，資料量小）

# 看 dev log（若背景跑）
tail -30 /tmp/fbads-dev.log

# 測 FB API 通不通
curl -s "http://localhost:3000/api/insights?since=2026-04-08&until=2026-04-14&level=account&time_increment=1" | head -c 500

# Production build（尚未用過）
npm run build && npm start
```

## 📝 未來可能的新功能（用戶未要求但提過）

- 表格每列的 sparkline（mini 迷你趨勢）
- 匯出 CSV
- 多 Ad Account 切換
- 自訂受眾 / 互動受眾分類（目前用戶表示不需要）
- 部署到 Vercel（需處理 token 環境變數）
- meepShop 增量同步排程化（目前要手動跑 `npm run sync:meepshop`）
- `/attribution` 的廣告活動 ROAS 需要 utm_campaign 與 Meta 活動名稱一致才對得起來，
  對不到的會顯示「—」。若要提高比對率，得統一命名規則
- 商品毛利分析（meepShop Open API **沒有成本欄位**，要另外提供成本表才做得了）
