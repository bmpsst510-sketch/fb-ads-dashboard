/**
 * 車廠品牌對照表 —— 商品成效頁「依品牌」分組用的。
 *
 * 為什麼需要這個檔案：
 * meepShop 沒有「品牌」欄位，品牌混在商品標籤裡，而且寫法很亂 ——
 * `toyota` / `Toyota`、`FORD` / `Ford`、`福斯` 與 `VW`、`現代` 與 `Hyundai`、`馬自達` 與 `mazda`。
 * 這張表把這些寫法收斂成同一個品牌。
 *
 * 要新增品牌：加一筆 { name: 顯示名稱, aliases: [小寫的所有寫法] }。
 * aliases 一律用小寫，比對時會自動轉小寫。
 *
 * 比對規則（見 brandOf）：標籤「完全等於」別名，或以「別名 + 空白」開頭。
 * 後者是為了吃到 `Toyota 鑰匙套`、`VW 鑰匙套` 這種複合標籤。
 */

export type Brand = { name: string; aliases: string[] };

/** 對不到任何車廠的商品歸這裡（通用手機架、車充、加購配件等，本來就不綁車型）。 */
export const GENERIC_BRAND = "通用配件";

export const BRANDS: Brand[] = [
  { name: "Toyota", aliases: ["toyota"] },
  { name: "Lexus", aliases: ["lexus"] },
  { name: "Honda", aliases: ["honda"] },
  { name: "Nissan", aliases: ["nissan"] },
  { name: "Mazda", aliases: ["mazda", "馬自達"] },
  { name: "Mitsubishi", aliases: ["mitsubishi"] },
  { name: "Subaru", aliases: ["subaru"] },
  { name: "Suzuki", aliases: ["suzuki"] },
  { name: "Ford", aliases: ["ford"] },
  { name: "Tesla", aliases: ["tesla"] },
  { name: "BMW", aliases: ["bmw"] },
  { name: "MINI", aliases: ["mini cooper", "mini"] },
  { name: "Benz", aliases: ["benz", "mercedes", "賓士"] },
  { name: "Audi", aliases: ["audi"] },
  { name: "福斯 VW", aliases: ["福斯", "vw", "volkswagen"] },
  { name: "Porsche", aliases: ["porsche"] },
  { name: "Skoda", aliases: ["skoda"] },
  { name: "Volvo", aliases: ["volvo"] },
  { name: "Jaguar", aliases: ["jaguar"] },
  { name: "Land Rover", aliases: ["land rover"] },
  { name: "現代 Hyundai", aliases: ["現代", "hyundai"] },
  { name: "Kia", aliases: ["kia"] },
  { name: "MG", aliases: ["mg"] },
  { name: "Luxgen", aliases: ["luxgen"] },
  { name: "Infiniti", aliases: ["infiniti"] },
  { name: "Maserati", aliases: ["maserati"] },
  { name: "Citroen", aliases: ["citroen"] },
  { name: "寶獅 Peugeot", aliases: ["寶獅", "peugeot"] },
];

/**
 * 從「通用配件」裡獨立出來的產品線。
 *
 * 為什麼需要：`通用配件` 是個按車型分不出來的雜物桶（車充、快充線、延長桿、
 * 金屬球頭…），但裡面混著量級完全不同的大單品 —— F3 無線充一支就吃掉這桶的
 * 六成，而且是廣告預算的大戶。混在一起看，等於看不到它。
 *
 * 用 SKU 而不是品名比對：品名會隨版本改（`F2 磁吸無線充(Qi2版)` →
 * `F2-2 MagSafe 磁吸無線充(Qi2版)`），SKU 不會。
 *
 * 要新增產品線：加一筆 { name: 顯示名稱, skus: [SKU] }。
 * 注意 F2 系列（D038 / D025，2024-2026）目前**沒有**獨立，仍留在通用配件裡。
 */
export const PRODUCT_LINES: { name: string; skus: string[] }[] = [
  { name: "F3 無線充", skus: ["D074"] },
];

/** SKU 可能帶款式字尾（`D036-003`），所以是「完全相等或以 SKU- 開頭」。 */
function matchSku(sku: string, code: string): boolean {
  return sku === code || sku.startsWith(code + "-");
}

/**
 * 分類一列銷售：先看是不是獨立產品線，不是才歸車廠品牌。
 *
 * 這是給「依品牌看銷售」用的進入點，比 brandOf 多吃一個 sku。
 * brandOf 維持原樣（只看標籤），因為廣告素材分析那邊是從文案推品牌，沒有 SKU。
 */
export function categoryOf(tags: string[], sku: string | null | undefined): string {
  if (sku) {
    for (const line of PRODUCT_LINES) {
      if (line.skus.some((code) => matchSku(sku, code))) return line.name;
    }
  }
  return brandOf(tags);
}

/**
 * 別名 → 品牌，長的別名排前面。
 * 這樣 `mini cooper` 會先於 `mini` 命中，避免短別名先搶走。
 */
const ALIAS_INDEX: { alias: string; brand: string }[] = BRANDS.flatMap((b) =>
  b.aliases.map((alias) => ({ alias: alias.toLowerCase(), brand: b.name }))
).sort((a, b) => b.alias.length - a.alias.length);

/**
 * 一段文字（廣告素材名稱）裡提到了哪些品牌。
 *
 * 用邊界比對而不是「包含」——`mg` 兩個字母，用包含會在 `magsafe`、`image` 裡亂命中。
 * 中文別名（`福斯`、`賓士`）不受影響，中文字元本來就不是 `[a-z0-9]`。
 */
export function brandsMentionedIn(text: string): string[] {
  const out = new Set<string>();
  for (const { alias, brand } of ALIAS_INDEX) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text)) out.add(brand);
  }
  return [...out];
}

/** 從商品標籤推出車廠品牌；推不出來就回 GENERIC_BRAND。 */
export function brandOf(tags: string[]): string {
  for (const tag of tags) {
    const t = tag.toLowerCase().trim();
    for (const { alias, brand } of ALIAS_INDEX) {
      if (t === alias || t.startsWith(alias + " ")) return brand;
    }
  }
  return GENERIC_BRAND;
}

/**
 * 不是車系的標籤 —— 這些是品類，不是車型。
 * 「廣告素材分析」頁要的是可以拍素材的車系（Altis、RAV4、CX-5…），
 * 「螢幕保護貼」這種品類混進去會變成一個假的巨大車系。
 */
const NON_MODEL_TAGS = new Set([
  "螢幕保護貼",
  "鑰匙套",
  "加購區",
  "手機架",
  "車充",
]);

/**
 * 「◯◯ 專用手機架周邊」是這間店的**通用配件桶**，不是車系 —— 名字會騙人。
 *
 * 實際掛在 `focus 專用手機架周邊`（與錯字版 `foocus …`）底下的商品是
 * F3 MagSafe 無線充、車充、延長桿、金屬球頭這些不綁車型的東西，
 * 六七月光這個標籤就 50 萬營收。當成 Ford Focus 會讓 Focus 憑空多出三倍營收，
 * 進而把「該不該補 Focus 素材」這個判斷整個帶歪。
 */
const GENERIC_BUCKET_TAG = /專用手機架周邊\s*$/;

/**
 * 品類字尾 —— 標籤寫成「車系 + 品類」（`RAV4 保護貼`）時要剝掉，
 * 否則同一台車會被拆成 `RAV4` 與 `RAV4 保護貼` 兩列。
 * 注意這裡**不含**「周邊」，那是上面那個通用桶，不是車系加品類。
 */
const CATEGORY_SUFFIX = /\s*(專用)?(手機架|保護貼|鑰匙套|車充|配件)(系列)?\s*$/;

/**
 * 從商品標籤挑出「車系」——扣掉品牌別名與通用品類，剩下的就是車型。
 *
 * 為什麼用排除法而不是列一張車系表：這間店的標籤會一直長出新車型
 * （Custin、CX-90、Yaris Cross 都是後來才有的），寫死一張表就得一直維護。
 * 反過來排除「品牌」與「品類」這兩類有限且穩定的東西，新車系會自己冒出來。
 *
 * 一個標籤可能同時有多個車系（少數商品跨車型），所以回傳陣列。
 */
export function modelsOf(tags: string[]): string[] {
  const out: string[] = [];
  for (const tag of tags) {
    const raw = tag.trim();
    if (NON_MODEL_TAGS.has(raw)) continue;
    if (GENERIC_BUCKET_TAG.test(raw)) continue;
    // `RAV4 保護貼` → `RAV4`
    const model = raw.replace(CATEGORY_SUFFIX, "").trim();
    const t = model.toLowerCase();
    if (!t) continue;
    // 品牌本身（`toyota`）或品牌複合標籤（`Toyota 鑰匙套` → 剝完剩 `Toyota`）都不是車系
    if (ALIAS_INDEX.some(({ alias }) => t === alias || t.startsWith(alias + " "))) continue;
    out.push(model);
  }
  return out;
}
