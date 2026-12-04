import { NextResponse } from "next/server";
import { OAuth2Client } from "google-auth-library";

export const dynamic = "force-dynamic";

export async function GET() {
  const clientId = process.env.GA4_CLIENT_ID;
  const clientSecret = process.env.GA4_CLIENT_SECRET;
  const refreshToken = process.env.GA4_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    return NextResponse.json(
      { error: "GA4 OAuth 未設定" },
      { status: 500 }
    );
  }

  const oauth2 = new OAuth2Client(clientId, clientSecret);
  oauth2.setCredentials({ refresh_token: refreshToken });

  try {
    const { token } = await oauth2.getAccessToken();

    const accountsRes = await fetch(
      "https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200",
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (!accountsRes.ok) {
      const err = await accountsRes.json().catch(() => ({}));
      const msg = err?.error?.message || `Admin API ${accountsRes.status}`;
      return NextResponse.json({ error: msg }, { status: 500 });
    }

    const json = await accountsRes.json();
    const summaries = json.accountSummaries || [];

    const properties: { id: string; name: string; account: string }[] = [];
    for (const acct of summaries) {
      const accountName = acct.displayName || acct.account || "";
      for (const prop of acct.propertySummaries || []) {
        const fullName = prop.property || "";
        const id = fullName.replace("properties/", "");
        properties.push({
          id,
          name: prop.displayName || id,
          account: accountName,
        });
      }
    }

    properties.sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ data: properties });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
