/**
 * Pure Bokun booking → row mapping. Shared by the live reader.
 * Customer email, name, and id are dropped on purpose: the dashboard never
 * shows them, and the shared cache should not hold them.
 */

export type SnapshotBooking = {
  id: string;
  created_date: string | null;
  currency: string | null;
  channel_type: string | null;
  channel_title: string | null;
  sales_segment: string | null;
  amount_due: number;
  amount_paid: number;
};

export type SnapshotProduct = {
  id: string;
  booking_id: string;
  product_id: string | null;
  product_title: string | null;
  amount_due: number;
  num_people: number;
  status: string | null;
  start_date: string | null;
};

export type LiveSnapshot = {
  fetchedAt: string;
  bookings: SnapshotBooking[];
  products: SnapshotProduct[];
};

type Money = { amount?: number | string } | number | null | undefined;

function moneyAmt(m: Money): number {
  if (m == null) return 0;
  if (typeof m === "number") return m;
  return Number(m.amount) || 0;
}

function toDate(ms: unknown): string | null {
  const n = typeof ms === "number" ? ms : Number(ms);
  if (!Number.isFinite(n)) return null;
  return new Date(n).toISOString().slice(0, 10);
}

type RawLine = { people?: number | string };
type RawInvoice = {
  currency?: string;
  totalDueAsMoney?: Money;
  productInvoices?: RawProductInvoice[];
};
type RawProductInvoice = {
  productBookingId?: string | number;
  product?: { id?: string | number; title?: string };
  title?: string;
  timestamp?: number;
  totalDueAsMoney?: Money;
  lineItems?: RawLine[];
};
type RawProductBooking = {
  id?: string | number;
  productId?: string | number;
  title?: string;
  startDate?: number;
  status?: string;
};
type RawBooking = {
  id?: string | number;
  creationDate?: number;
  currency?: string;
  salesSegment?: string;
  channel?: { channelType?: string; title?: string };
  paidAmountAsMoney?: Money;
  customerInvoice?: RawInvoice;
  productBookings?: RawProductBooking[];
};

export function normalizeBooking(raw: RawBooking): {
  booking: SnapshotBooking;
  products: SnapshotProduct[];
} {
  const inv = raw.customerInvoice || {};
  const productInvoices = inv.productInvoices || [];
  const pbs = raw.productBookings || [];
  const bookingId = String(raw.id);

  const booking: SnapshotBooking = {
    id: bookingId,
    created_date: toDate(raw.creationDate),
    currency: raw.currency || inv.currency || null,
    sales_segment: raw.salesSegment || null,
    channel_type: raw.channel?.channelType || null,
    channel_title: raw.channel?.title || null,
    amount_due: moneyAmt(inv.totalDueAsMoney),
    amount_paid: moneyAmt(raw.paidAmountAsMoney),
  };

  const products: SnapshotProduct[] = pbs.map((pb) => {
    const pi = productInvoices.find((x) => String(x.productBookingId) === String(pb.id));
    const lineItems = pi?.lineItems || [];
    const numPeople = lineItems.reduce((sum, li) => sum + (Number(li.people) || 0), 0);
    const productId =
      pb.productId != null
        ? String(pb.productId)
        : pi?.product?.id != null
          ? String(pi.product.id)
          : null;
    return {
      id: String(pb.id),
      booking_id: bookingId,
      product_id: productId,
      product_title: pb.title || pi?.product?.title || pi?.title || null,
      amount_due: moneyAmt(pi?.totalDueAsMoney),
      num_people: numPeople,
      status: pb.status || null,
      start_date: toDate(pb.startDate ?? pi?.timestamp),
    };
  });

  return { booking, products };
}
