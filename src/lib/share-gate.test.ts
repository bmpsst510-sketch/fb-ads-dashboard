import assert from "node:assert/strict";
import test from "node:test";
import { normalizeBooking } from "./bokun-normalize";
import { analyzeDb, monthlyBreakdownDb, openSnapshotDb, syncStatusDb } from "./bokun";
import {
  cookieIsValid,
  expectedShareCookie,
  isShareMode,
  isShareSurface,
  isUngatedAsset,
  keyIsValid,
  safeEqual,
} from "./share-gate";

const ENV_KEYS = ["SHARE_MODE", "BOKUN_SHARE_TOKEN"] as const;

function withEnv(values: Record<string, string | undefined>, fn: () => void) {
  const prev = new Map<string, string | undefined>();
  for (const key of ENV_KEYS) prev.set(key, process.env[key]);
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    fn();
  } finally {
    for (const [key, value] of prev) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("share mode is off unless the flag is explicitly on", () => {
  withEnv({ SHARE_MODE: undefined }, () => {
    assert.equal(isShareMode(), false);
  });
  withEnv({ SHARE_MODE: "1" }, () => assert.equal(isShareMode(), true));
  withEnv({ SHARE_MODE: "true" }, () => assert.equal(isShareMode(), true));
  withEnv({ SHARE_MODE: "off" }, () => assert.equal(isShareMode(), false));
});

test("share surface is only the bokun page and its read APIs", () => {
  assert.equal(isShareSurface("/bokun", "GET"), true);
  assert.equal(isShareSurface("/bokun/", "HEAD"), true);
  assert.equal(isShareSurface("/api/bokun", "GET"), true);
  assert.equal(isShareSurface("/api/bokun/monthly", "GET"), true);
  assert.equal(isShareSurface("/api/bokun", "POST"), false);
  assert.equal(isShareSurface("/api/bokun/sync", "GET"), false);
  assert.equal(isShareSurface("/api/bokun/sync", "POST"), false);
  assert.equal(isShareSurface("/api/insights", "GET"), false);
  assert.equal(isShareSurface("/api/fb-token", "GET"), false);
  assert.equal(isShareSurface("/api/ga4", "GET"), false);
  assert.equal(isShareSurface("/api/hqrental", "GET"), false);
  assert.equal(isShareSurface("/api/meepshop", "GET"), false);
  assert.equal(isShareSurface("/", "GET"), false);
  assert.equal(isShareSurface("/hq-rental", "GET"), false);
  assert.equal(isShareSurface("/GA4", "GET"), false);
  assert.equal(isUngatedAsset("/_next/static/chunks/app.js"), true);
  assert.equal(isUngatedAsset("/_next/webpack-hmr"), true);
  assert.equal(isUngatedAsset("/robots.txt"), true);
  assert.equal(isUngatedAsset("/api/bokun"), false);
});

test("share key and cookie do not match each other, and a wrong key fails", () => {
  withEnv({ BOKUN_SHARE_TOKEN: "correct-horse-battery" }, () => {
    assert.equal(keyIsValid("correct-horse-battery"), true);
    assert.equal(keyIsValid("correct-horse-batterY"), false);
    assert.equal(keyIsValid(""), false);
    assert.equal(keyIsValid(null), false);
    const cookie = expectedShareCookie("correct-horse-battery");
    assert.notEqual(cookie, "correct-horse-battery");
    assert.equal(cookieIsValid(cookie), true);
    assert.equal(cookieIsValid("correct-horse-battery"), false);
    assert.equal(safeEqual("aa", "ab"), false);
  });
  withEnv({ BOKUN_SHARE_TOKEN: undefined }, () => {
    assert.equal(keyIsValid("anything"), false);
    assert.equal(cookieIsValid("anything"), false);
  });
});

test("normalize drops customer email and id", () => {
  const email = "guest-secret@example.com";
  const norm = normalizeBooking({
    id: 42,
    creationDate: Date.parse("2026-06-01T08:00:00Z"),
    currency: "USD",
    salesSegment: "DIRECT_ONLINE",
    channel: { channelType: "OTHER", title: "Default Channel" },
    paidAmountAsMoney: { amount: 90 },
    customer: { email, id: 99, nationality: "US" },
    customerInvoice: {
      currency: "USD",
      totalDueAsMoney: { amount: 100 },
      productInvoices: [
        {
          productBookingId: 10,
          product: { id: 5, title: "Glacier walk" },
          totalDueAsMoney: { amount: 100 },
          lineItems: [{ people: 2 }],
        },
      ],
    },
    productBookings: [
      {
        id: 10,
        productId: 5,
        title: "Glacier walk",
        startDate: Date.parse("2026-07-15T00:00:00Z"),
        status: "CONFIRMED",
      },
    ],
  } as Parameters<typeof normalizeBooking>[0]);
  const dumped = JSON.stringify(norm);
  assert.equal(dumped.includes(email), false);
  assert.equal(norm.booking.amount_due, 100);
  assert.equal(norm.booking.amount_paid, 90);
  assert.equal(norm.booking.created_date, "2026-06-01");
  assert.equal(norm.products[0]?.num_people, 2);
  assert.equal(norm.products[0]?.start_date, "2026-07-15");
  assert.equal(norm.products[0]?.status, "CONFIRMED");
});

test("snapshot SQL matches the local booking rules", () => {
  const db = openSnapshotDb({
    fetchedAt: "2026-12-04T00:00:00.000Z",
    bookings: [
      {
        id: "a",
        created_date: "2026-06-01",
        currency: "USD",
        channel_type: "OTHER",
        channel_title: "Default Channel",
        sales_segment: "DIRECT_ONLINE",
        amount_due: 100,
        amount_paid: 90,
      },
      {
        id: "b",
        created_date: "2026-06-02",
        currency: "USD",
        channel_type: "BACKEND",
        channel_title: "Backend",
        sales_segment: "DIRECT_OFFLINE",
        amount_due: 40,
        amount_paid: 0,
      },
      {
        id: "c",
        created_date: "2026-08-01",
        currency: "USD",
        channel_type: "PAYMENT_LINK",
        channel_title: "Payment links",
        sales_segment: "DIRECT_ONLINE_PAYMENT_LINK",
        amount_due: 50,
        amount_paid: 50,
      },
    ],
    products: [
      {
        id: "p1",
        booking_id: "a",
        product_id: "glacier",
        product_title: "Glacier walk",
        amount_due: 100,
        num_people: 2,
        status: "CONFIRMED",
        start_date: "2026-07-15",
      },
      {
        id: "p2",
        booking_id: "b",
        product_id: "glacier",
        product_title: "Glacier walk",
        amount_due: 40,
        num_people: 1,
        status: "CANCELLED",
        start_date: "2026-06-20",
      },
      {
        id: "p3",
        booking_id: "c",
        product_id: "aurora",
        product_title: "Aurora",
        amount_due: 50,
        num_people: 3,
        status: "ARRIVED",
        start_date: "2026-08-10",
      },
    ],
  });
  try {
    const june = analyzeDb(db, { since: "2026-06-01", until: "2026-06-30" });
    assert.equal(june.currency, "USD");
    assert.deepEqual(june.kpi, {
      bookings: 1,
      revenue: 100,
      paidAmount: 90,
      people: 2,
      aov: 100,
      cancelled: 1,
    });
    assert.equal(june.products.length, 1);
    assert.equal(june.products[0]?.title, "Glacier walk");
    assert.equal(june.channels[0]?.channel, "Default Channel");

    const months = monthlyBreakdownDb(db, "2026-06", "2026-08");
    assert.deepEqual(
      months.map((m) => [m.ym, m.bookingCount, m.bookingAmount, m.revenueCount, m.revenueAmount]),
      [
        ["2026-06", 1, 100, 0, 0],
        ["2026-07", 0, 0, 1, 100],
        ["2026-08", 1, 50, 1, 50],
      ]
    );

    const status = syncStatusDb(db);
    assert.equal(status.lastSync, "2026-12-04T00:00:00.000Z");
    assert.equal(status.count, 3);
    assert.equal(status.firstBooking, "2026-06-01");
    assert.equal(status.lastBooking, "2026-08-01");
  } finally {
    db.close();
  }
});
