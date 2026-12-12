/**
 * Sales velocity for newly launched products (Brent, 2026-12-12).
 *
 * Reorder math divides 90-day sales by 90. A product that launched 20 days ago has only 20 days of
 * sales, so that rate is far too low. Instead each SKU gets a sales start:
 *
 *   Sales start  = the later of the product's Target Launch date and its first real sale.
 *                  A real sale is a fulfilled line on an order that isn't a Shopify test order,
 *                  isn't tagged test or staff, isn't under the sample customer, has a total over $0,
 *                  and where the line itself isn't 100% discounted. So promo, sample and test orders
 *                  never start the clock.
 *   Sales days   = days since the start (at least 1), counted only while under 90.
 *                  Sales are the units shipped since the start (every fulfilled line counts from then on,
 *                  since promos after launch still use stock), and daily rate = sales ÷ sales days.
 *   Under 7 days = too thin: the product is tagged "New, low data" and its reorder suggestion and
 *                  stockout alert are held for review.
 *   No real sale yet, launch date within 90 days (or ahead) = not started: also held.
 *   90+ days     = the normal rolling 90 days.
 *
 * A product with no Target Launch whose first real sale in the window is more than a week in could just
 * be a slow seller, so the sync checks for a real sale before the window first (see hadRealSaleBefore).
 * Pure, so it's unit tested.
 */

export const WINDOW_DAYS = 90;
export const LOW_DATA_DAYS = 7;
const DAY = 86_400_000;

export interface SaleLine {
  sku: string;
  quantity: number;
  /** Line total after discounts; null when Shopify didn't say. */
  lineTotal: number | null;
  region: "us" | "nl" | "other";
}

export interface SaleOrder {
  createdAt: string;
  cancelledAt: string | null;
  test?: boolean;
  tags?: string[];
  email?: string | null;
  total?: number | null;
  lines: SaleLine[];
}

const TEST_TAG = /\b(test|staff)\b/i;

/** A line that's a real customer sale (see the header). Cancelled orders never count. */
export function isRealSale(o: SaleOrder, line: SaleLine, sampleEmail: string): boolean {
  if (o.cancelledAt || o.test) return false;
  if ((o.tags ?? []).some((t) => TEST_TAG.test(t))) return false;
  const sample = sampleEmail.trim().toLowerCase();
  if (sample && (o.email ?? "").trim().toLowerCase() === sample) return false;
  if (o.total !== undefined && o.total !== null && !(o.total > 0)) return false;
  if (line.lineTotal !== null && !(line.lineTotal > 0)) return false;
  return line.quantity > 0;
}

/** Earliest real sale per SKU among these orders (ISO time). */
export function firstRealSales(orders: SaleOrder[], sampleEmail: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const o of orders)
    for (const l of o.lines) {
      if (!isRealSale(o, l, sampleEmail)) continue;
      const cur = out.get(l.sku);
      if (!cur || o.createdAt < cur) out.set(l.sku, o.createdAt);
    }
  return out;
}

export interface SalesStart {
  /** YYYY-MM-DD, or "" for the normal rolling window. */
  start: string;
  /** Days the sales cover: 90 normally, 1–89 for a new product, 0 when it hasn't really started selling. */
  days: number;
  /** Count units from orders created at or after this time (ISO). */
  countFrom: string;
}

/**
 * The sales window for one SKU. `launch` is the product's Target Launch (YYYY-MM-DD or ""),
 * `firstReal` its first real sale within the window, `soldBefore` whether it had a real sale before the window.
 */
export function salesStart(now: Date, launch: string, firstReal: string | undefined, soldBefore: boolean): SalesStart {
  const windowStart = new Date(now.getTime() - WINDOW_DAYS * DAY);
  const normal: SalesStart = { start: "", days: WINDOW_DAYS, countFrom: windowStart.toISOString() };
  const launchAt = /^\d{4}-\d{2}-\d{2}/.test(launch) ? new Date(`${launch.slice(0, 10)}T00:00:00Z`) : null;
  const launchRecent = launchAt !== null && launchAt > windowStart;
  if (!launchRecent) {
    // No (recent) launch date: only a first real sale inside the window, with none before, makes it new.
    if (launchAt || soldBefore || !firstReal) return normal;
  }
  if (!firstReal) {
    // Launch date in the window or ahead, but no real sale yet: not started.
    return { start: launchAt ? launchAt.toISOString().slice(0, 10) : "", days: 0, countFrom: now.toISOString() };
  }
  const real = new Date(firstReal);
  const from = launchAt && launchAt > real ? launchAt : real;
  if (from > now) return { start: from.toISOString().slice(0, 10), days: 0, countFrom: now.toISOString() };
  const days = Math.max(1, Math.ceil((now.getTime() - from.getTime()) / DAY));
  if (days >= WINDOW_DAYS) return normal;
  return { start: from.toISOString().slice(0, 10), days, countFrom: from.toISOString() };
}

/** Units shipped per SKU and warehouse from each SKU's own start time. */
export function unitsSince(orders: SaleOrder[], from: (sku: string) => string): { us: Record<string, number>; nl: Record<string, number>; other: Record<string, number> } {
  const out = { us: {} as Record<string, number>, nl: {} as Record<string, number>, other: {} as Record<string, number> };
  for (const o of orders) {
    if (o.cancelledAt) continue;
    for (const l of o.lines) {
      if (o.createdAt < from(l.sku)) continue;
      out[l.region][l.sku] = (out[l.region][l.sku] ?? 0) + (l.quantity || 0);
    }
  }
  return out;
}

/** Days the sales cover for a synced stock row; rows from before this change cover the full 90. */
export function salesDaysOf(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(v, WINDOW_DAYS) : WINDOW_DAYS;
}

/** Units per day from a synced stock row's sales and sales days (0 when not started). */
export function dailyRate(sales: number, salesDays: number): number {
  return salesDays > 0 ? sales / salesDays : 0;
}

/** Too little history to trust: under a week of sales, or not started yet. */
export function isLowData(salesDays: number): boolean {
  return salesDays < LOW_DATA_DAYS;
}

/** A sheet date (YYYY-MM-DD, M/D/YYYY, or a Sheets serial number) as YYYY-MM-DD; "" if blank or unreadable. */
export function isoDate(v: unknown): string {
  if (typeof v === "number" && Number.isFinite(v) && v > 20000) return new Date(Math.round((v - 25569) * DAY)).toISOString().slice(0, 10);
  const s = String(v ?? "").trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  return "";
}
