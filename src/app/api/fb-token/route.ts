import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * FB token 健康檢查。
 *
 * 2026-11-11 的教訓：token 在 11/6 過期，但畫面只是默默顯示舊數字，
 * 四天後才從「ROAS 怪怪的」反推出來。這支讓到期這件事自己浮上來。
 *
 * Graph API 的 debug_token 回的 expires_at 是 token 自己的到期時間，
 * 不需要 app secret。
 */

const TTL_MS = 30 * 60 * 1000; // token 到期日不會分秒變動，半小時查一次夠了
let cache: { at: number; body: TokenStatus } | null = null;

export type TokenStatus = {
  valid: boolean;
  expiresAt: string | null; // ISO，null = 永不過期
  daysLeft: number | null;
  scopes: string[];
  error: string | null;
};

async function probe(): Promise<TokenStatus> {
  const token = process.env.FB_ACCESS_TOKEN;
  const v = process.env.FB_API_VERSION || "v21.0";

  if (!token) {
    return { valid: false, expiresAt: null, daysLeft: null, scopes: [], error: "缺少 FB_ACCESS_TOKEN" };
  }

  const res = await fetch(
    `https://graph.facebook.com/${v}/debug_token?input_token=${token}&access_token=${token}`,
    { cache: "no-store" }
  );
  const json = await res.json();

  // token 過期時 debug_token 自己也會失敗（190），錯誤訊息就是最清楚的說明
  if (json.error) {
    return { valid: false, expiresAt: null, daysLeft: null, scopes: [], error: json.error.message };
  }

  const d = json.data ?? {};
  // expires_at 為 0 代表永不過期
  const expiresAt = d.expires_at ? new Date(d.expires_at * 1000) : null;
  const daysLeft = expiresAt
    ? Math.floor((expiresAt.getTime() - Date.now()) / 86_400_000)
    : null;

  return {
    valid: Boolean(d.is_valid),
    expiresAt: expiresAt ? expiresAt.toISOString() : null,
    daysLeft,
    scopes: d.scopes ?? [],
    error: d.is_valid ? null : "token 已失效",
  };
}

export async function GET() {
  if (cache && Date.now() - cache.at < TTL_MS) {
    return NextResponse.json(cache.body);
  }
  try {
    const body = await probe();
    cache = { at: Date.now(), body };
    return NextResponse.json(body);
  } catch (e) {
    // 查不到就說查不到，不要假裝健康
    const msg = e instanceof Error ? e.message : "檢查失敗";
    return NextResponse.json(
      { valid: false, expiresAt: null, daysLeft: null, scopes: [], error: msg },
      { status: 500 }
    );
  }
}
