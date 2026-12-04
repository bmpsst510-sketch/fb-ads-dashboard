/**
 * 廣告素材 → 車系 的對應 —— 「廣告素材分析」頁用的。
 *
 * 為什麼需要猜：Meta 帳戶裡沒有「這支素材是哪個車系」的欄位，
 * 這間店跑的又是 ASC（Advantage+），本來就不分車系投放 ——
 * 素材名稱是唯一寫著車系的地方（`0601- 影片09｜toyota 必裝配件`、`RAV4 04`）。
 *
 * 所以規則很簡單：把素材名稱與車系名稱都正規化（去掉空白、底線、破折號、
 * 全形分隔線，轉小寫），然後看素材名稱**包不包含**車系名稱。
 * `Ford CX5 01` → `fordcx501` 含 `cx5` → 命中 Mazda 的 CX-5。
 *
 * ⚠️ 這是字串比對，不是事實。命名沒寫車系的素材（KOL、F3 手機架）會落在
 * 「未對應」那一群，那不代表它們沒帶到某個車系，只代表**名稱上看不出來**。
 * 頁面上有把未對應的素材另外列出來，就是為了讓這個限制看得見。
 */

/**
 * 車系的常見縮寫／別名。素材名稱用簡稱（CC = Corolla Cross）或打錯字時靠這個補。
 * `corlla cross` 不是筆誤，帳戶裡真的有一支素材這樣命名。
 */
export const MODEL_ALIASES: Record<string, string[]> = {
  "Corolla Cross": ["cc", "corollacross", "corllacross"],
  "Yaris Cross": ["yariscross"],
  "Corolla Sport": ["corollasport", "altissport"],
};

export function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s_\-–—|｜/\\、,，.．()（）[\]【】]/g, "")
    .trim();
}

/** 一個車系可以用來比對的所有字串（本名 + 別名），長的排前面。 */
function tokensFor(model: string): string[] {
  const own = normalizeName(model);
  const aliases = (MODEL_ALIASES[model] ?? []).map(normalizeName);
  return [own, ...aliases].filter(Boolean).sort((a, b) => b.length - a.length);
}

/**
 * 把名稱切成詞 —— 在**分隔符**與**中英交界**都斷開。
 *
 * `0601｜Toyota 10位CC車主` → `0601 / toyota / 10 / 位 / cc / 車主`
 * 中英交界要斷，否則 `10位CC車主` 會黏成一個詞，`CC` 就抓不到。
 */
function tokenize(raw: string): string[] {
  return raw.toLowerCase().match(/[a-z0-9]+|[一-鿿]+/g) ?? [];
}

/**
 * 連續詞的所有組合（最多黏 4 個）——`C-HR 01` 切成 `c / hr / 01`，
 * 要黏回 `chr` 才對得上車系 `C-HR`。
 */
function joinWindows(tokens: string[], maxSpan = 4): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    let joined = "";
    for (let n = 0; n < maxSpan && i + n < tokens.length; n++) {
      joined += tokens[i + n];
      out.add(joined);
    }
  }
  return out;
}

/**
 * 車系有沒有出現在這個名稱裡。
 *
 * 用「詞」比對而不是「包含」—— 之前用包含，`KOL｜Chris美食趣` 裡的 `Chr`
 * 被當成車系 `C-HR` 命中，KOL 素材因此被算成車系素材。
 *
 * 允許詞尾接數字（`corllacross01` 命中 `corllacross`），因為素材編號常直接黏在後面；
 * 但不允許接字母，這正是擋掉 `chris` 的那條線。
 */
function nameHasToken(windows: Set<string>, token: string): boolean {
  for (const w of windows) {
    if (w === token) return true;
    if (w.length > token.length && w.startsWith(token) && /^\d+$/.test(w.slice(token.length)))
      return true;
  }
  return false;
}

export type AdRow = {
  ad_name?: string;
  adset_name?: string;
  campaign_name?: string;
  spend: number;
  purchaseValue?: number;
  roas?: number;
  impressions?: number;
};

export type CreativeMatch = {
  /** 車系 key（`品牌 / 車系`） → 命中的素材 */
  byModel: Map<string, AdRow[]>;
  /** 名稱看不出車系的素材 */
  unmatched: AdRow[];
  /** 有對應到車系的素材總花費 */
  matchedSpend: number;
  totalSpend: number;
};

/**
 * 把素材依名稱分配到車系。
 *
 * 一支素材可能命中多個車系（`多車款展示`），那筆花費會**同時算進多個車系** ——
 * 跟商品掛多個車系標籤同一個道理。所以各車系花費加總會大於總花費，
 * 別拿來當預算對帳，它回答的是「這個車系有沒有素材在講它」。
 */
export function matchCreative(
  ads: AdRow[],
  models: { key: string; model: string }[]
): CreativeMatch {
  const index = models.map((m) => ({ key: m.key, tokens: tokensFor(m.model) }));
  const byModel = new Map<string, AdRow[]>();
  const unmatched: AdRow[] = [];
  let matchedSpend = 0;
  let totalSpend = 0;

  for (const ad of ads) {
    totalSpend += ad.spend;
    /**
     * 只看 **素材名稱**，不看廣告組合與活動名稱。
     *
     * 一開始三個都看，結果 `260601｜BoardPack07｜Toyota CC` 這個廣告組合
     * 把裡面四支 Altis 素材全算成 Corolla Cross 的素材。
     * 這頁問的是「有沒有素材在講這台車」——那寫在素材名稱上，不是它被放在哪一組。
     */
    const windows = joinWindows(tokenize(ad.ad_name ?? ""));
    let hit = false;
    for (const { key, tokens } of index) {
      if (tokens.some((t) => nameHasToken(windows, t))) {
        hit = true;
        const list = byModel.get(key);
        if (list) list.push(ad);
        else byModel.set(key, [ad]);
      }
    }
    if (hit) matchedSpend += ad.spend;
    else unmatched.push(ad);
  }

  return { byModel, unmatched, matchedSpend, totalSpend };
}

/**
 * 機會分數（0–100）—— 盤子大 × Meta 沒吃到 = 該補素材。
 *
 *   分數 = (該車系營收 ÷ 最大車系營收) × (1 − Meta 佔比)
 *
 * 刻意做得簡單到可以口算，因為這是要拿來吵預算的數字，
 * 加權係數愈多愈沒人信。它排的是順序，不是預測營收。
 */
export function opportunityScore(
  revenue: number,
  metaShare: number,
  maxRevenue: number
): number {
  if (maxRevenue <= 0) return 0;
  return (revenue / maxRevenue) * (1 - metaShare / 100) * 100;
}

/* ------------------------------------------------------------------ */
/*  素材類型分類                                                        */
/* ------------------------------------------------------------------ */

/**
 * 素材的「訴求類型」—— 跟車系是**兩條獨立的軸**。
 *
 * 為什麼要獨立：`0601｜Toyota 10位CC車主` 同時是「Corolla Cross 的素材」
 * 與「車主見證這種訴求」。如果把車系當成一種類型，就會看不到
 * 「車主見證的 ROAS 是全帳戶最高」這件事 —— 那才是可以複製的東西。
 *
 * 順序有意義，**先命中先算**：
 * 再行銷是投放設定（比內容更決定成效）所以排最前；廠商供片排在商品功能之前，
 * 因為「誰做的」比「講什麼」更能解釋為何一批素材成效接近。
 */
export const CREATIVE_TYPES = [
  "再行銷",
  "KOL 合作",
  "車主見證",
  "好評／社會證明",
  "廠商供片",
  "商品功能（通用）",
  "其他／未分類",
] as const;

export type CreativeType = (typeof CREATIVE_TYPES)[number];

export function creativeTypeOf(ad: AdRow): CreativeType {
  const name = ad.ad_name ?? "";
  // 再行銷看的是投放設定，所以要連廣告組合與活動名稱一起看
  const placement = `${name} ${ad.adset_name ?? ""} ${ad.campaign_name ?? ""}`;

  if (/再行銷|rt[_｜|-]|看過未購買|影片觀看過|舊客/i.test(placement)) return "再行銷";
  if (/kol/i.test(`${name} ${ad.adset_name ?? ""}`) || /阿不拉/.test(name)) return "KOL 合作";
  if (/車主/.test(name)) return "車主見證";
  if (/好評|評價/.test(name)) return "好評／社會證明";
  if (/廠商/.test(name)) return "廠商供片";
  if (/f3|f2|手機架|手機支架|卡扣|球頭|精選集|充/i.test(name)) return "商品功能（通用）";
  return "其他／未分類";
}

/* ------------------------------------------------------------------ */
/*  命名健檢                                                            */
/* ------------------------------------------------------------------ */

export type LintKind = "品牌衝突" | "疑似錯字" | "版本殘留" | "跨組合重複" | "殭屍素材";

export type LintFinding = {
  kind: LintKind;
  adName: string;
  spend: number;
  /** 問題是什麼 */
  detail: string;
  /** 建議怎麼改 */
  suggestion: string;
};

/** 花費低於這個數字視為「沒有真的在跑」。 */
const ZOMBIE_SPEND = 500;

function levenshtein(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 99; // 只關心距離 1，先擋掉
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[a.length][b.length];
}

/**
 * 名稱健檢 —— 只報**名稱本身看得出來**的問題，不猜素材內容。
 *
 * 刻意不做的事：不去猜「這支沒寫車系的素材其實在講哪台車」。
 * 實測過，89% 的素材連廣告組合名稱都推不出車系，因為它們本來就不是車系素材
 * （KOL 開箱、手機架商品片、好評截圖）。硬猜只會產生一堆看起來很像、
 * 但其實是亂編的建議，那比沒有還糟。
 */
export function lintCreatives(
  ads: AdRow[],
  /** 車系（小寫）→ 所屬品牌，用來抓「名稱寫 A 牌、車系卻是 B 牌」 */
  modelBrand: Map<string, string>,
  /** 從素材名稱找出提到的品牌 */
  brandsIn: (text: string) => string[]
): LintFinding[] {
  const out: LintFinding[] = [];

  // 車系的「單字」清單，用來比對錯字（`corlla` → `corolla`）
  const modelWords = new Set<string>();
  for (const model of modelBrand.keys()) {
    for (const w of model.split(/\s+/)) {
      const t = w.toLowerCase();
      if (t.length >= 5 && /^[a-z]+$/.test(t)) modelWords.add(t);
    }
  }

  const adsetsByName = new Map<string, Set<string>>();
  const spendByName = new Map<string, number>();
  for (const ad of ads) {
    const n = ad.ad_name ?? "";
    if (!adsetsByName.has(n)) adsetsByName.set(n, new Set());
    if (ad.adset_name) adsetsByName.get(n)!.add(ad.adset_name);
    spendByName.set(n, (spendByName.get(n) ?? 0) + ad.spend);
  }

  const seenName = new Set<string>();

  for (const ad of ads) {
    const name = ad.ad_name ?? "";
    if (!name) continue;

    // --- 品牌衝突 ---
    const mentioned = brandsIn(name);
    if (mentioned.length) {
      const conflicting: string[] = [];
      for (const [model, brand] of modelBrand) {
        if (!new RegExp(`(^|[^a-z0-9])${model.replace(/[-\s]/g, "[-\\s]?")}([^a-z0-9]|$)`, "i").test(name))
          continue;
        if (!mentioned.includes(brand)) conflicting.push(`${model} 是 ${brand} 的車系`);
      }
      if (conflicting.length) {
        out.push({
          kind: "品牌衝突",
          adName: name,
          spend: ad.spend,
          detail: `名稱寫「${mentioned.join("、")}」，但 ${conflicting.join("、")}`,
          suggestion: `先確認這支素材實際在講哪台車，再把品牌改成正確的那個`,
        });
      }
    }

    // --- 疑似錯字 ---
    for (const word of name.toLowerCase().match(/[a-z]+/g) ?? []) {
      if (word.length < 5 || modelWords.has(word)) continue;
      for (const mw of modelWords) {
        if (levenshtein(word, mw) === 1) {
          out.push({
            kind: "疑似錯字",
            adName: name,
            spend: ad.spend,
            detail: `「${word}」跟車系「${mw}」只差一個字元`,
            suggestion: `如果是筆誤，改成「${mw}」，否則這支素材對不到車系`,
          });
          break;
        }
      }
    }

    // --- 版本殘留 ---
    const versionNoise = name.match(/-\s*(copy|複本|副本)(\s*\d+)?|winner\w*/i);
    if (versionNoise) {
      out.push({
        kind: "版本殘留",
        adName: name,
        spend: ad.spend,
        detail: `名稱帶著「${versionNoise[0].trim()}」這種複製痕跡`,
        suggestion: `改成有意義的版本標記（例如 ｜v2），否則同一支素材的不同版本無法區分`,
      });
    }

    // --- 跨組合重複（同一個名稱只報一次）---
    const sets = adsetsByName.get(name);
    if (sets && sets.size > 1 && !seenName.has(name)) {
      seenName.add(name);
      out.push({
        kind: "跨組合重複",
        adName: name,
        spend: spendByName.get(name) ?? ad.spend,
        detail: `同一個名稱出現在 ${sets.size} 個廣告組合，成效被拆開計算`,
        suggestion: `名稱加上組合代號（例如 ｜BP07），才看得出哪一組在跑`,
      });
    }

    // --- 殭屍素材 ---
    if (ad.spend < ZOMBIE_SPEND) {
      out.push({
        kind: "殭屍素材",
        adName: name,
        spend: ad.spend,
        detail: `期間只花了 ${Math.round(ad.spend)} 元，等於沒有在跑`,
        suggestion: `演算法已經判定它不值得投；關掉以免佔用學習期`,
      });
    }
  }

  return out.sort((a, b) => b.spend - a.spend);
}
