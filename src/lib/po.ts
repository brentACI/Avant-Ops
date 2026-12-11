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
