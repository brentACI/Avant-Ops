/**
 * Licensing royalties (Brent, 2026-12-11). Each deal pays a licensor (a vendor) a percentage of NET SALES on
 * a SKU or a SKU family:
 *
 *   net sales = collected − COGS, where collected = line price − discounts − refunds
 *
 * computed per Shopify order line, so a wholesale line (lower price) and a retail line (full price, maybe a
 * discount code) each count at what was actually collected. COGS is the product's COGS (landed) from
 * Products, else its unit cost. Orders count in the period they were placed; cancelled orders don't count.
 */
import { licenseDeals } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";
import type { SheetsDb } from "./sheets";
import type { Bill } from "./bills";
import { paginate, type ShopifyClient } from "./shopify";
import { skuFamily } from "./product-notes";

export interface LicenseDeal {
  id: string;
  licensor: string;
  sku: string;
  ratePct: number;
  startDate: string;
  endDate: string;
  note: string;
  record?: SheetRecord;
}

const s = (v: CellValue | undefined) => (v == null ? "" : String(v).trim());
const n = (v: unknown) => (typeof v === "number" ? v : v != null && String(v).trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (x: number) => Math.round(x * 100) / 100;

export function toDeal(r: SheetRecord): LicenseDeal {
  const v = r.values;
  return { id: s(v.id), licensor: s(v.licensor), sku: s(v.sku), ratePct: n(v.ratePct), startDate: s(v.startDate).slice(0, 10), endDate: s(v.endDate).slice(0, 10), note: s(v.note), record: r };
}

export async function readDeals(db: SheetsDb): Promise<LicenseDeal[]> {
  return (await db.readTableIfExists(licenseDeals)).map(toDeal).sort((a, b) => a.licensor.localeCompare(b.licensor) || a.sku.localeCompare(b.sku));
}

/** A deal on "1026" covers the whole family (1026-BLK, 1026-RED, 1026-SP1); on "1026-BLK" just that SKU. */
export function dealCovers(deal: Pick<LicenseDeal, "sku">, sku: string): boolean {
  const d = deal.sku.toUpperCase();
  const k = sku.trim().toUpperCase();
  return !!k && (k === d || (/^\d+$/.test(d) && skuFamily(k) === d));
}

/** The deal's SKUs among the store's products (a family deal expands to every SKU of the family). */
export function dealSkus(deal: Pick<LicenseDeal, "sku">, allSkus: string[]): string[] {
  const hits = allSkus.filter((k) => dealCovers(deal, k));
  return hits.length ? hits : [deal.sku];
}

export interface RoyaltyLine {
  orderName: string;
  createdAt: string;
  sku: string;
  quantity: number;
  /** Price × quantity before discounts. */
  gross: number;
  discounts: number;
  refunds: number;
  refundedQty: number;
}

type OrderNode = {
  name: string;
  createdAt: string;
  cancelledAt: string | null;
  test?: boolean;
  lineItems: { nodes: { sku: string | null; quantity: number; originalTotalSet: { shopMoney: { amount: string } }; discountedTotalSet: { shopMoney: { amount: string } } }[] };
  refunds: { refundLineItems: { nodes: { quantity: number; subtotalSet: { shopMoney: { amount: string } }; lineItem: { sku: string | null } | null }[] } }[];
};

/** Shopify search for orders in a date range that include any of the SKUs. */
export function royaltyQuery(from: string, to: string, skus: string[]): string {
  const sk = skus.map((k) => `sku:'${k.replace(/'/g, "")}'`).join(" OR ");
  return `created_at:>=${from} created_at:<=${to}${sk ? ` AND (${sk})` : ""}`;
}

/** Order lines for the SKUs, with discounts and refunds, placed between from and to (YYYY-MM-DD). */
export async function fetchRoyaltyLines(client: ShopifyClient, from: string, to: string, skus: string[]): Promise<RoyaltyLine[]> {
  if (!skus.length) return [];
  const want = new Set(skus.map((k) => k.toUpperCase()));
  const orders = await paginate<OrderNode, { orders: never }>(
    client,
    `query($cursor: String, $query: String!) {
      orders(first: 50, after: $cursor, query: $query, sortKey: CREATED_AT) {
        pageInfo { hasNextPage endCursor }
        nodes {
          name createdAt cancelledAt test
          lineItems(first: 100) { nodes { sku quantity originalTotalSet { shopMoney { amount } } discountedTotalSet { shopMoney { amount } } } }
          refunds { refundLineItems(first: 100) { nodes { quantity subtotalSet { shopMoney { amount } } lineItem { sku } } } }
        }
      }
    }`,
    { query: royaltyQuery(from, to, skus) },
    (d) => d.orders,
  );
  return royaltyLinesFrom(orders, want);
}

export function royaltyLinesFrom(orders: OrderNode[], want: Set<string>): RoyaltyLine[] {
  const out: RoyaltyLine[] = [];
  for (const o of orders) {
    if (o.cancelledAt || o.test) continue;
    const refunded = new Map<string, { qty: number; amount: number }>();
    for (const rf of o.refunds ?? []) {
      for (const li of rf.refundLineItems?.nodes ?? []) {
        const k = (li.lineItem?.sku ?? "").toUpperCase();
        const had = refunded.get(k) ?? { qty: 0, amount: 0 };
        refunded.set(k, { qty: had.qty + (li.quantity || 0), amount: had.amount + n(li.subtotalSet?.shopMoney?.amount) });
      }
    }
    for (const li of o.lineItems?.nodes ?? []) {
      const sku = (li.sku ?? "").toUpperCase();
      if (!want.has(sku)) continue;
      const gross = n(li.originalTotalSet?.shopMoney?.amount);
      const collected = n(li.discountedTotalSet?.shopMoney?.amount);
      const rf = refunded.get(sku);
      refunded.delete(sku); // one refund total per SKU per order, counted on its first line
      out.push({ orderName: o.name, createdAt: o.createdAt, sku, quantity: li.quantity || 0, gross: r2(gross), discounts: r2(Math.max(0, gross - collected)), refunds: r2(rf?.amount ?? 0), refundedQty: rf?.qty ?? 0 });
    }
  }
  return out;
}

export interface SkuRoyalty {
  sku: string;
  units: number;
  gross: number;
  discounts: number;
  refunds: number;
  collected: number;
  cogsEach: number | null;
  cogs: number;
  net: number;
}
export interface DealRoyalty {
  deal: LicenseDeal;
  skus: SkuRoyalty[];
  orders: number;
  units: number;
  gross: number;
  discounts: number;
  refunds: number;
  collected: number;
  cogs: number;
  net: number;
  royalty: number;
  /** SKUs sold without a COGS in Products: their COGS counts as 0 until it's set. */
  missingCogs: string[];
}

const inDeal = (deal: LicenseDeal, day: string) => (!deal.startDate || day >= deal.startDate) && (!deal.endDate || day <= deal.endDate);

/** Royalties per deal from order lines. `cogsBySku` = COGS each (USD). A negative net pays nothing. */
export function royaltyReport(deals: LicenseDeal[], lines: RoyaltyLine[], cogsBySku: Map<string, number | null>): DealRoyalty[] {
  return deals.map((deal) => {
    const mine = lines.filter((l) => dealCovers(deal, l.sku) && inDeal(deal, l.createdAt.slice(0, 10)));
    const bySku = new Map<string, SkuRoyalty>();
    for (const l of mine) {
      const each = cogsBySku.get(l.sku) ?? null;
      const row = bySku.get(l.sku) ?? { sku: l.sku, units: 0, gross: 0, discounts: 0, refunds: 0, collected: 0, cogsEach: each, cogs: 0, net: 0 };
      const keptUnits = Math.max(0, l.quantity - l.refundedQty);
      row.units += keptUnits;
      row.gross += l.gross;
      row.discounts += l.discounts;
      row.refunds += l.refunds;
      row.collected += l.gross - l.discounts - l.refunds;
      row.cogs += (each ?? 0) * keptUnits;
      bySku.set(l.sku, row);
    }
    const skus = [...bySku.values()].map((x) => ({ ...x, gross: r2(x.gross), discounts: r2(x.discounts), refunds: r2(x.refunds), collected: r2(x.collected), cogs: r2(x.cogs), net: r2(x.collected - x.cogs) })).sort((a, b) => a.sku.localeCompare(b.sku));
    const sum = (k: keyof SkuRoyalty) => r2(skus.reduce((t, x) => t + (Number(x[k]) || 0), 0));
    const net = sum("net");
    return {
      deal,
      skus,
      orders: new Set(mine.map((l) => l.orderName)).size,
      units: sum("units"),
      gross: sum("gross"),
      discounts: sum("discounts"),
      refunds: sum("refunds"),
      collected: sum("collected"),
      cogs: sum("cogs"),
      net,
      royalty: r2(Math.max(0, net) * (deal.ratePct / 100)),
      missingCogs: skus.filter((x) => x.cogsEach == null && x.units > 0).map((x) => x.sku),
    };
  });
}

/** COGS each per SKU from Products: COGS (landed) if set, else unit cost. */
export function cogsMap(products: Record<string, CellValue>[]): Map<string, number | null> {
  const m = new Map<string, number | null>();
  for (const p of products) {
    const sku = s(p.sku).toUpperCase();
    if (!sku) continue;
    const c = n(p.cogs) || n(p.unitCost);
    m.set(sku, c > 0 ? c : null);
  }
  return m;
}

/** The period a statement covers, from ?period= (month YYYY-MM, quarter YYYY-Qn, year YYYY) or from/to. */
export function periodRange(period: string | undefined, today: string): { from: string; to: string; label: string; key: string } {
  const p = (period ?? "").trim();
  const y = Number(today.slice(0, 4));
  const pad = (x: number) => String(x).padStart(2, "0");
  const lastDay = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  let m = /^(\d{4})-(\d{2})$/.exec(p);
  if (m) {
    const yy = Number(m[1]), mm = Number(m[2]);
    return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${pad(lastDay(yy, mm))}`, label: new Date(Date.UTC(yy, mm - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }), key: p };
  }
  m = /^(\d{4})-Q([1-4])$/i.exec(p);
  if (m) {
    const yy = Number(m[1]), q = Number(m[2]);
    const endM = q * 3;
    return { from: `${yy}-${pad(endM - 2)}-01`, to: `${yy}-${pad(endM)}-${pad(lastDay(yy, endM))}`, label: `Q${q} ${yy}`, key: `${yy}-Q${q}` };
  }
  m = /^(\d{4})$/.exec(p);
  if (m) return { from: `${p}-01-01`, to: `${p}-12-31`, label: p, key: p };
  // Default: the last full quarter.
  const curQ = Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1;
  return curQ === 1 ? periodRange(`${y - 1}-Q4`, today) : periodRange(`${y}-Q${curQ - 1}`, today);
}

/** The royalty as a bill (Finance → Invoices to pay), one per deal and period. */
export function royaltyBill(d: DealRoyalty, period: { key: string; label: string; to: string }, wiseRecipient: string, by: string, now = new Date()): Record<string, CellValue> {
  return {
    id: `ROY-${d.deal.id}-${period.key}`,
    kind: "Royalty",
    payee: d.deal.licensor,
    invoiceNumber: `Royalty ${period.label}`,
    invoiceDate: period.to,
    dueDate: period.to,
    amount: d.royalty,
    currency: "USD",
    status: "To pay",
    wiseRecipient: wiseRecipient || null,
    note: `${d.deal.ratePct}% of net sales $${d.net.toFixed(2)} on ${d.deal.sku} (${d.units} units, ${d.orders} orders).`,
    source: "Licensing",
    detail: statementText(d, period),
    createdAt: now.toISOString(),
    createdBy: by,
  };
}

/** The reconciliation as plain text: page 2 of the statement PDF, and kept on the bill. */
export function statementText(d: DealRoyalty, period: { label: string; from?: string; to: string }): string {
  const m = (x: number) => `$${x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const lines = [
    `Royalty reconciliation: ${period.label}${period.from ? ` (${period.from} to ${period.to})` : ""}`,
    `Licensor: ${d.deal.licensor}`,
    `Deal: ${d.deal.ratePct}% of net sales on ${d.deal.sku}${/^\d+$/.test(d.deal.sku) ? " (all SKUs of the family)" : ""}`,
    "Net sales = collected (price - discounts - refunds) - cost of goods",
    "",
    ...(d.skus.length
      ? d.skus.flatMap((x) => [
          `${x.sku}: ${x.units} units`,
          `  Gross ${m(x.gross)}, discounts ${m(x.discounts)}, refunds ${m(x.refunds)}, collected ${m(x.collected)}`,
          `  Cost of goods ${x.cogsEach == null ? "not set" : `${m(x.cogsEach)} each`} = ${m(x.cogs)}; net sales ${m(x.net)}`,
        ])
      : ["No sales in this period."]),
    "",
    `Orders: ${d.orders}   Units: ${d.units}`,
    `Collected: ${m(d.collected)}   Cost of goods: ${m(d.cogs)}   Net sales: ${m(d.net)}`,
    `Royalty: ${d.deal.ratePct}% x ${m(Math.max(0, d.net))} = ${m(d.royalty)}`,
  ];
  return lines.join("\n");
}

/** A statement for the licensor: CSV, one row per SKU and a total. */
export function statementCsv(d: DealRoyalty, period: { label: string; from: string; to: string }): string {
  const q = (v: unknown) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const rows: unknown[][] = [
    [`Royalty statement: ${d.deal.licensor}`, `${period.label} (${period.from} to ${period.to})`],
    [`Deal: ${d.deal.ratePct}% of net sales on ${d.deal.sku}`, "Net sales = collected (price − discounts − refunds) − COGS"],
    [],
    ["SKU", "Units", "Gross", "Discounts", "Refunds", "Collected", "COGS each", "COGS", "Net sales"],
    ...d.skus.map((x) => [x.sku, x.units, x.gross.toFixed(2), x.discounts.toFixed(2), x.refunds.toFixed(2), x.collected.toFixed(2), x.cogsEach == null ? "" : x.cogsEach.toFixed(2), x.cogs.toFixed(2), x.net.toFixed(2)]),
    ["Total", d.units, d.gross.toFixed(2), d.discounts.toFixed(2), d.refunds.toFixed(2), d.collected.toFixed(2), "", d.cogs.toFixed(2), d.net.toFixed(2)],
    [],
    ["Royalty", `${d.deal.ratePct}%`, "", "", "", "", "", "", d.royalty.toFixed(2)],
  ];
  return rows.map((r) => r.map(q).join(",")).join("\n") + "\n";
}

export const newDealId = (now = new Date()) => `LIC-${now.toISOString().replace(/\D/g, "").slice(0, 12)}-${Math.random().toString(36).slice(2, 5)}`;

/** A deal's royalty payments: its bills in Invoices to pay (ROY-<deal id>-<period>), newest period first. */
export function dealPayments(dealId: string, all: Pick<Bill, "id" | "kind" | "amount" | "status" | "paidAt" | "invoiceNumber" | "invoiceDate" | "currency" | "detail">[]) {
  const prefix = `ROY-${dealId}-`;
  return all
    .filter((b) => b.id.startsWith(prefix))
    .map((b) => ({ ...b, period: b.id.slice(prefix.length) }))
    .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.period.localeCompare(a.period));
}

/** Paid over the deal's life, and paid in the last full calendar month (by the date Wise paid it). */
export function dealPaidSummary(payments: { amount: number; status: string; paidAt: string }[], today: string): { total: number; lastMonth: number; owed: number } {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const last = new Date(Date.UTC(y, m - 2, 1));
  const lastKey = `${last.getUTCFullYear()}-${String(last.getUTCMonth() + 1).padStart(2, "0")}`;
  let total = 0;
  let lastMonth = 0;
  let owed = 0;
  for (const p of payments) {
    if (p.status === "Paid") {
      total += p.amount;
      if (p.paidAt.slice(0, 7) === lastKey) lastMonth += p.amount;
    } else if (p.status === "To pay" || p.status === "Wise draft") owed += p.amount;
  }
  return { total: r2(total), lastMonth: r2(lastMonth), owed: r2(owed) };
}
