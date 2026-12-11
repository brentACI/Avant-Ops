import { fmtMoney } from "./po";

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * COGS should equal unit cost + shipping cost estimate (blank shipping counts as $0).
 * Returns a warning when they differ by more than half a cent, or null when they match or can't be checked.
 */
export function cogsMismatch(v: Record<string, unknown>): string | null {
  const cogs = num(v.cogs);
  const unit = num(v.unitCost);
  if (cogs === null || unit === null) return null;
  const expected = Math.round((unit + (num(v.shippingCostEstimate) ?? 0)) * 100) / 100;
  if (Math.abs(cogs - expected) < 0.005) return null;
  return `COGS ${fmtMoney(cogs)} doesn't match unit cost + shipping estimate (${fmtMoney(expected)}).`;
}
