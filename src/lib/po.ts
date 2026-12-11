/**
 * PO line math. Totals are computed here from their inputs and never stored,
 * so they can't drift (the old sheet kept them as formulas that broke when
 * columns moved).
 */
import type { CellValue } from "@/schema/types";

type Values = Record<string, CellValue>;

export interface PoLineTotals {
  orderQty: number;
  subtotal: number;
  landed: number;
  expectedArrival: string | null;
}

function num(v: CellValue | undefined): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** Rounds money to cents so sums compare cleanly. */
export function cents(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Adds days to a "YYYY-MM-DD" date. Returns null if the date isn't in that form. */
export function addDays(isoDate: string, days: number): string | null {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return d.toISOString().slice(0, 10);
}

export function lineTotals(v: Values): PoLineTotals {
  const orderQty = num(v.usQty) + num(v.nlQty) + num(v.officeQty);
  const subtotal = cents(orderQty * num(v.unitCost));
  const landed = cents(subtotal + num(v.shippingCost));
  const lead = v.leadTimeDays;
  const expectedArrival =
    typeof v.dateCreated === "string" && typeof lead === "number" ? addDays(v.dateCreated, lead) : null;
  return { orderQty, subtotal, landed, expectedArrival };
}

export function sumTotals(lines: Values[]): { orderQty: number; subtotal: number; landed: number } {
  return lines.map(lineTotals).reduce(
    (s, t) => ({ orderQty: s.orderQty + t.orderQty, subtotal: cents(s.subtotal + t.subtotal), landed: cents(s.landed + t.landed) }),
    { orderQty: 0, subtotal: 0, landed: 0 },
  );
}

export function fmtMoney(v: unknown): string {
  return typeof v === "number" ? v.toLocaleString("en-US", { style: "currency", currency: "USD" }) : String(v ?? "");
}

export function fmtNum(v: unknown): string {
  return typeof v === "number" ? v.toLocaleString("en-US") : String(v ?? "");
}

/** Next PO number: one more than the highest numeric PO # so far (old ones like "88-OLD" are skipped). */
export function nextPoNumber(existing: CellValue[]): string {
  const nums = existing.map((v) => Number(v)).filter((x) => Number.isInteger(x) && x > 0);
  return String((nums.length ? Math.max(...nums) : 0) + 1);
}

export interface NewLineInput {
  sku: string;
  usQty: number;
  nlQty: number;
  officeQty: number;
}

/**
 * Builds Draft PO lines from products. Copies the product's current name,
 * barcodes, case qty, unit cost, lead time and estimated shipping per unit.
 */
export function buildPoLines(opts: {
  poNumber: string;
  vendor: string;
  items: NewLineInput[];
  products: Record<string, CellValue>[];
  existingLineIds: Set<string>;
  today: string;
  email: string;
}): Record<string, CellValue>[] {
  const bySku = new Map(opts.products.map((p) => [String(p.sku), p]));
  return opts.items
    .filter((i) => i.usQty + i.nlQty + i.officeQty > 0)
    .map((i) => {
      const p = bySku.get(i.sku);
      if (!p) throw new Error(`SKU ${i.sku} isn't in Products.`);
      let lineId = `${opts.poNumber}-${i.sku}`;
      for (let k = 2; opts.existingLineIds.has(lineId); k++) lineId = `${opts.poNumber}-${i.sku}-${k}`;
      opts.existingLineIds.add(lineId);
      const qty = i.usQty + i.nlQty + i.officeQty;
      const shipEach = typeof p.shippingCostEstimate === "number" ? p.shippingCostEstimate : null;
      return {
        lineId,
        poNumber: opts.poNumber,
        sku: i.sku,
        status: "Draft",
        vendor: opts.vendor,
        productName: p.name ?? null,
        unitBarcode: p.unitBarcode ?? null,
        caseQty: p.caseQty ?? null,
        caseIdBarcode: p.caseIdBarcode ?? null,
        usQty: i.usQty || null,
        nlQty: i.nlQty || null,
        officeQty: i.officeQty || null,
        unitCost: p.unitCost ?? null,
        shippingCost: shipEach === null ? null : cents(shipEach * qty),
        leadTimeDays: p.leadTimeDays ?? null,
        shippingMethod: null,
        dateCreated: opts.today,
        lastUpdated: opts.today,
        updatedBy: opts.email,
        notes: null,
      };
    });
}
