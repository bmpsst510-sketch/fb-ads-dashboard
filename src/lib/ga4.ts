import { OAuth2Client } from "google-auth-library";

let _oauth2: OAuth2Client | null = null;

function getOAuth2() {
  if (!_oauth2) {
    const clientId = process.env.GA4_CLIENT_ID;
    const clientSecret = process.env.GA4_CLIENT_SECRET;
    const refreshToken = process.env.GA4_REFRESH_TOKEN;

    if (!clientId || !clientSecret || !refreshToken) {
      throw new Error(
        "GA4_CLIENT_ID, GA4_CLIENT_SECRET, GA4_REFRESH_TOKEN 未設定。請執行 node scripts/get-ga4-token.mjs 取得授權。"
      );
    }

    _oauth2 = new OAuth2Client(clientId, clientSecret);
    _oauth2.setCredentials({ refresh_token: refreshToken });
  }
  return _oauth2;
}

async function ga4Fetch(propertyId: string, body: any) {
  const auth = getOAuth2();
  const { token } = await auth.getAccessToken();
  const res = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      err?.error?.message || `GA4 API ${res.status}: ${res.statusText}`
    );
  }
  return res.json();
}

function getPropertyId() {
  const id = process.env.GA4_PROPERTY_ID;
  if (!id) throw new Error("GA4_PROPERTY_ID 未設定");
  return id;
}

export type GA4Row = {
  date?: string;
  source?: string;
  medium?: string;
  sourceMedium?: string;
  campaign?: string;
  sessionDefaultChannelGroup?: string;
  eventName?: string;
  conversions: number;
  totalRevenue: number;
  ecommercePurchases: number;
  purchaseRevenue: number;
  sessionConversionRate: number;
  sessions: number;
  totalUsers: number;
  addToCarts: number;
  checkouts: number;
  transactions: number;
  averagePurchaseRevenue: number;
};

const CONVERSION_METRICS = [
  "conversions",
  "totalRevenue",
  "ecommercePurchases",
  "purchaseRevenue",
  "sessionConversionRate",
  "sessions",
  "totalUsers",
  "addToCarts",
  "checkouts",
  "transactions",
];

type FetchGA4Opts = {
  since: string;
  until: string;
  dimensions?: string[];
  dateGranularity?: boolean;
  propertyId?: string;
};

export async function fetchGA4(opts: FetchGA4Opts): Promise<GA4Row[]> {
  const propertyId = opts.propertyId || getPropertyId();

  const dims: { name: string }[] = [];
  if (opts.dateGranularity) dims.push({ name: "date" });
  if (opts.dimensions) {
    for (const d of opts.dimensions) dims.push({ name: d });
  }

  const metrics = CONVERSION_METRICS.map((m) => ({ name: m }));

  const body: any = {
    dateRanges: [{ startDate: opts.since, endDate: opts.until }],
    metrics,
    limit: 10000,
  };
  if (dims.length > 0) body.dimensions = dims;
  if (opts.dateGranularity) {
    body.orderBys = [{ dimension: { dimensionName: "date" }, desc: false }];
  }

  const response = await ga4Fetch(propertyId, body);

  const rows: GA4Row[] = [];
  if (!response.rows) return rows;

  for (const row of response.rows) {
    const dimValues = row.dimensionValues || [];
    const metricValues = row.metricValues || [];

    let dateVal: string | undefined;
    let dimOffset = 0;

    if (opts.dateGranularity && dimValues.length > 0) {
      const raw = dimValues[0].value || "";
      dateVal = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
      dimOffset = 1;
    }

    const extraDims: Record<string, string> = {};
    if (opts.dimensions) {
      opts.dimensions.forEach((d, i) => {
        extraDims[d] = dimValues[dimOffset + i]?.value || "";
      });
    }

    const mv = (idx: number) => parseFloat(metricValues[idx]?.value || "0") || 0;

    const parsed: GA4Row = {
      date: dateVal,
      ...extraDims,
      sourceMedium: extraDims.sourceMedium || (extraDims.sessionSource && extraDims.sessionMedium
        ? `${extraDims.sessionSource} / ${extraDims.sessionMedium}`
        : undefined),
      conversions: mv(0),
      totalRevenue: mv(1),
      ecommercePurchases: mv(2),
      purchaseRevenue: mv(3),
      sessionConversionRate: mv(4) * 100,
      sessions: mv(5),
      totalUsers: mv(6),
      addToCarts: mv(7),
      checkouts: mv(8),
      transactions: mv(9),
      averagePurchaseRevenue: mv(2) > 0 ? mv(3) / mv(2) : 0,
    };

    rows.push(parsed);
  }

  return rows;
}
