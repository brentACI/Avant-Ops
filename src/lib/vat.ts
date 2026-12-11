/**
 * Monthly VAT export (replaces the "VAT Order Export" Apps Script and its "VAT Orders Monthly Report"
 * sheet). Same columns and layout as that sheet, as a CSV: paid orders tagged "NL Fulfillment"
 * placed last month, with the Shopify VAT invoice number from the order's
 * timeline, amounts in the currency the customer paid in, and a TOTALS row.
 */
import type { ShopifyClient } from "./shopify";
import { paginate } from "./shopify";
import { toCsv } from "./labels";

/**
 * Months and invoice dates are Amsterdam time (the invoices are Dutch VAT invoices). Checked
 * against the November 2026 sheet: the same 156 orders, invoice numbers and amounts, plus #19402
 * (Nov 1, 2:20 AM Amsterdam), which the old script left out at the month edge.
 */
export const VAT_TZ = "Europe/Amsterdam";

export const VAT_HEADERS = [
  "Invoice Number", "Invoice Date", "Shopify Order Number Reference", "Currency", "Order Amount Gross Paid", "Order Amount VAT Collected",
  "VAT Rate", "Order Amount Net Paid (non-VAT payment)", "Country Where Customer Resides", "Shipping Country", "B2B Order?", "VAT Number",
] as const;

/** Minutes a time zone is ahead of UTC at an instant. */
function offsetMinutes(at: Date, tz: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** The UTC instant of midnight at the start of `date` (YYYY-MM-DD) in a time zone. */
export function zonedMidnight(date: string, tz: string): Date {
  const guess = new Date(`${date}T00:00:00Z`);
  const first = new Date(guess.getTime() - offsetMinutes(guess, tz) * 60000);
  return new Date(guess.getTime() - offsetMinutes(first, tz) * 60000);
}

/** "2026-11" → its first instant and the next month's, in the time zone. */
export function monthRange(month: string, tz = VAT_TZ): { start: Date; end: Date; label: string } {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const label = new Date(Date.UTC(y, m - 1, 15)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  return { start: zonedMidnight(`${month}-01`, tz), end: zonedMidnight(`${next}-01`, tz), label };
}

/** The month before the one `now` is in: "2026-11" on any day of December. */
export function previousMonth(now: Date, tz = VAT_TZ): string {
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit" }).format(now).split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Shopify's "VAT invoice INV-DE-497 was generated for this order." timeline event. */
export function invoiceFromEvents(events: { message: string; createdAt: string }[]): { number: string; at: string } | null {
  for (const e of events) {
    const m = e.message.match(/VAT invoice\b[\s\S]*?\b(INV-[A-Z]{2}-\d+)\b/);
    if (m) return { number: m[1], at: e.createdAt };
  }
  return null;
}

export interface VatOrder {
  id: string;
  name: string;
  createdAt: string;
  displayFinancialStatus: string | null;
  cancelledAt: string | null;
  presentmentCurrencyCode: string;
  totalPriceSet: { presentmentMoney: { amount: string } };
  totalTaxSet: { presentmentMoney: { amount: string } } | null;
  taxLines: { rate: number | null }[];
  billingAddress: { countryCodeV2: string | null } | null;
  shippingAddress: { countryCodeV2: string | null } | null;
  purchasingEntity: { __typename: string } | null;
  localizedFields?: { nodes: { key: string; value: string }[] } | null;
  events: { nodes: { message: string; createdAt: string }[] };
}

const VAT_QUERY = `query VatOrders($q: String!, $cursor: String) {
  orders(first: 50, after: $cursor, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name createdAt displayFinancialStatus cancelledAt presentmentCurrencyCode
      totalPriceSet { presentmentMoney { amount } }
      totalTaxSet { presentmentMoney { amount } }
      taxLines { rate }
      billingAddress { countryCodeV2 }
      shippingAddress { countryCodeV2 }
      purchasingEntity { __typename }
      localizedFields(first: 5) { nodes { key value } }
      events(first: 40) { nodes { message createdAt } }
    }
  }
}`;

/** Orders with the tag placed in [start, end). */
export async function fetchVatOrders(shop: ShopifyClient, tag: string, start: Date, end: Date): Promise<VatOrder[]> {
  // Times must be quoted, or Shopify's search drops the filter ("Invalid search field").
  const q = `tag:${JSON.stringify(tag)} created_at:>='${start.toISOString()}' created_at:<'${end.toISOString()}'`;
  return paginate<VatOrder, { orders: { nodes: VatOrder[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }>(shop, VAT_QUERY, { q }, (d) => d.orders);
}

/** Paid orders count (refunds after the month are the broker's credit notes, so partly refunded still counts). */
const COUNTED = new Set(["PAID", "PARTIALLY_REFUNDED", "REFUNDED"]);

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface VatExport {
  month: string;
  label: string;
  rows: (string | number)[][];
  totals: { orders: number; gross: number; vat: number; net: number };
  /** Paid NL orders with no VAT invoice in their timeline (usually non-EU: UK, Norway, Switzerland). */
  noInvoice: string[];
  skipped: string[];
}

export function buildVatExport(orders: VatOrder[], month: string, tz = VAT_TZ): VatExport {
  const rows: (string | number)[][] = [];
  const noInvoice: string[] = [];
  const skipped: string[] = [];
  let gross = 0, vat = 0, net = 0;
  for (const o of [...orders].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (o.cancelledAt || !COUNTED.has(String(o.displayFinancialStatus))) {
      skipped.push(`${o.name} (${o.cancelledAt ? "cancelled" : String(o.displayFinancialStatus).toLowerCase()})`);
      continue;
    }
    const inv = invoiceFromEvents(o.events.nodes);
    if (!inv) {
      noInvoice.push(`${o.name} (${o.shippingAddress?.countryCodeV2 ?? "?"})`);
      continue;
    }
    const g = Number(o.totalPriceSet.presentmentMoney.amount) || 0;
    const t = Number(o.totalTaxSet?.presentmentMoney.amount ?? 0) || 0;
    const rate = o.taxLines.find((l) => l.rate)?.rate ?? null;
    const vatId = o.localizedFields?.nodes.find((f) => /TAX|VAT/i.test(f.key))?.value ?? "";
    const b2b = o.purchasingEntity?.__typename === "PurchasingCompany" || !!vatId;
    rows.push([
      inv.number,
      new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(inv.at)),
      o.name,
      o.presentmentCurrencyCode,
      r2(g),
      r2(t),
      rate ? `${(rate * 100).toFixed(2)}%` : "",
      r2(g - t),
      o.billingAddress?.countryCodeV2 ?? o.shippingAddress?.countryCodeV2 ?? "",
      o.shippingAddress?.countryCodeV2 ?? "",
      b2b ? "Yes" : "No",
      vatId,
    ]);
    gross += g;
    vat += t;
    net += g - t;
  }
  const { label } = monthRange(month, tz);
  return { month, label, rows, totals: { orders: rows.length, gross: r2(gross), vat: r2(vat), net: r2(net) }, noInvoice, skipped };
}

/** The CSV, laid out like the old sheet: title, period, generated, header, rows, TOTALS. */
export function vatCsv(x: VatExport, generated: Date, tz = VAT_TZ): string {
  const when = generated.toLocaleString("en-US", { timeZone: tz, dateStyle: "long", timeStyle: "short" });
  const pad = (s: string) => [s, ...Array(VAT_HEADERS.length - 1).fill("")];
  return toCsv([
    pad("Avant Order Export - NL Fulfilled"),
    pad(`Report Period: ${x.label}`),
    pad(`Report Generated: ${when}`),
    [...VAT_HEADERS],
    ...x.rows,
    ["TOTALS", "", `${x.totals.orders} orders`, "", x.totals.gross, x.totals.vat, "", x.totals.net, "", "", "", ""],
  ]);
}

export const vatFileName = (month: string) => `Avant VAT export ${month} (NL fulfilled).csv`;
