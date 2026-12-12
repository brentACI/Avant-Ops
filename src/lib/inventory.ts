/**
 * Inventory math, matching the old US/NL Inventory Snapshot tabs formula for formula.
 * Per SKU and warehouse (US or NL):
 *
 *   Current inventory        = Shopify available units (Inventory Sync)
 *   Open POs                 = units on open PO lines for that warehouse
 *   Available units          = current + open POs − pre-books committed
 *   Days of inventory        = available / (90-day sales / 90)        (999 if no sales)
 *   Days to stockout         = current / (90-day sales / 90)          (999 if no sales; ignores open POs)
 *   Days of stock in transit = (current + units on Ordered POs − pre-books) / daily sales  (999 if no sales)
 *   Stockout risk            = days of stock in transit < lead time (or the Settings threshold, if set):
 *                              it runs out before a new order could arrive
 *   Days until I need to order = days of inventory − lead time
 *   ABC tier                 = Pareto on 90-day sales within the warehouse: a SKU is A while the
 *                              share of sales from SKUs selling at least as much is ≤ 80%, B ≤ 95%, else C;
 *                              no sales → C
 *   Suggested order          = 0 if no sales or the order isn't due within 30 days; otherwise
 *                              CEILING((lead time + cycle days + 15) × daily sales − available, multiple)
 *                              with cycle days A 60 / B 90 / C 180 and multiple 25 units (per-SKU override)
 *   Ship by                  = Sea if lead time ≥ 90 days, else Air
 *
 * New products (launch-sales.ts): "90-day sales / 90" becomes units since the sales start ÷ days since
 * it, and tiers use that rate × 90. Under 7 days of real sales the SKU is "New, low data": the
 * suggestion is held for review (heldSuggestion) and it's left out of stockout risk.
 *
 * All the numbers above are Settings, defaulting to the old sheet's values. Pure, so it's unit tested.
 */
import type { CellValue } from "@/schema/types";
import { OPEN_PO_STATUSES } from "@/schema/db";
import { outstanding } from "./po";
import { dailyRate, isLowData, salesDaysOf, WINDOW_DAYS } from "./launch-sales";

type Values = Record<string, CellValue>;
export type Region = "us" | "nl";
export type Tier = "A" | "B" | "C";

export interface InventorySettings {
  cycle: Record<Tier, number>;
  safetyDays: number;
  orderWindowDays: number;
  roundTo: number;
  seaLeadDays: number;
  tierA: number;
  tierB: number;
  /** Stockout risk when stock incl. units in transit lasts fewer than this many days; null = the SKU's lead time. */
  stockoutRiskDays: number | null;
}

export const NO_SALES_DAYS = 999;

export interface RegionStock {
  current: number;
  openPo: number;
  preBooks: number;
  available: number;
  /** Units sold in the sales window: the last 90 days, or since the sales start for a new product. */
  sales90: number;
  /** Days the sales cover: 90, fewer for a new product, 0 when it has no real sale yet. */
  salesDays: number;
  /** YYYY-MM-DD the sales count from for a new product; "" = the normal rolling 90 days. */
  salesStart: string;
  /** Units per day used by every number below. */
  daily: number;
  /** Under a week of real sales (or none yet): suggestion held, no stockout alert. */
  lowData: boolean;
  /** What the formula would suggest for a low-data SKU, for review; 0 otherwise. */
  heldSuggestion: number;
  /** Units on POs with status Ordered (in production or on the way); a subset of openPo. */
  inTransit: number;
  /** (current + in transit − pre-books) / daily sales. */
  daysWithTransit: number;
  daysOfInventory: number;
  daysToStockout: number;
  daysUntilOrder: number;
  tier: Tier;
  suggested: number;
  shipBy: "Sea" | "Air";
}

export interface InventoryRow {
  sku: string;
  name: string;
  vendor: string;
  leadTimeDays: number;
  caseQty: number | null;
  cogs: number | null;
  orderMultiple: number;
  us: RegionStock;
  nl: RegionStock;
}

const n = (v: CellValue | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Excel CEILING(x, step) for x ≥ 0. */
export function ceilingTo(x: number, step: number): number {
  if (x <= 0) return 0;
  const s = step > 0 ? step : 1;
  // Round first so 49.999999 doesn't jump a whole step.
  return Math.ceil(Math.round((x / s) * 1e9) / 1e9) * s;
}

/**
 * ABC tiers by 90-day sales, exactly like the old SUMIF formula: for each SKU,
 * share = (sum of sales of SKUs selling ≥ this one) / total sales.
 */
export function abcTiers(sales: number[], tierA = 0.8, tierB = 0.95): Tier[] {
  const total = sales.reduce((a, b) => a + Math.max(0, b), 0);
  return sales.map((s) => {
    if (s <= 0 || total === 0) return "C";
    const share = sales.filter((x) => x >= s).reduce((a, b) => a + b, 0) / total;
    return share <= tierA ? "A" : share <= tierB ? "B" : "C";
  });
}

export function openPoBySku(poLines: Values[], statuses: readonly string[] = OPEN_PO_STATUSES): Map<string, { us: number; nl: number }> {
  const map = new Map<string, { us: number; nl: number }>();
  for (const l of poLines) {
    if (!statuses.includes(String(l.status))) continue;
    const sku = String(l.sku);
    const cur = map.get(sku) ?? { us: 0, nl: 0 };
    // Only units still to come: a partly received line counts its remaining units.
    const left = outstanding(l);
    cur.us += left.us;
    cur.nl += left.nl;
    map.set(sku, cur);
  }
  return map;
}

function regionStock(
  current: number,
  openPo: number,
  inTransit: number,
  preBooks: number,
  sales90: number,
  salesDays: number,
  salesStart: string,
  lead: number,
  tier: Tier,
  multiple: number,
  s: InventorySettings,
): RegionStock {
  const daily = dailyRate(sales90, salesDays);
  const selling = daily > 0;
  const lowData = isLowData(salesDays);
  const available = current + openPo - preBooks;
  const daysOfInventory = selling ? available / daily : NO_SALES_DAYS;
  const daysToStockout = selling ? current / daily : NO_SALES_DAYS;
  const daysWithTransit = selling ? (current + inTransit - preBooks) / daily : NO_SALES_DAYS;
  const daysUntilOrder = daysOfInventory - lead;
  const due = selling && daysUntilOrder <= s.orderWindowDays;
  const need = (lead + s.cycle[tier] + s.safetyDays) * daily - available;
  const suggested = due ? ceilingTo(Math.max(0, need), multiple) : 0;
  return {
    current,
    openPo,
    preBooks,
    available,
    sales90,
    salesDays,
    salesStart,
    daily,
    lowData,
    heldSuggestion: lowData ? suggested : 0,
    inTransit,
    daysWithTransit,
    daysOfInventory,
    daysToStockout,
    daysUntilOrder,
    tier,
    suggested: lowData ? 0 : suggested,
    shipBy: lead >= s.seaLeadDays ? "Sea" : "Air",
  };
}

export function planInventory(
  inventory: Values[],
  products: Values[],
  poLines: Values[],
  inputs: Values[],
  s: InventorySettings,
): InventoryRow[] {
  const bySku = new Map(products.map((p) => [String(p.sku), p]));
  const inputBySku = new Map(inputs.map((i) => [String(i.sku), i]));
  const open = openPoBySku(poLines);
  const transit = openPoBySku(poLines, ["Ordered"]);
  const active = inventory.filter((inv) => {
    const sku = String(inv.sku ?? "");
    if (!sku || String(inv.status ?? "Active").toLowerCase() !== "active") return false;
    return bySku.get(sku)?.status !== "Discontinued";
  });
  // Tiers compare 90-day-equivalent sales, so a new product's short window isn't penalised.
  const days = (i: Values) => salesDaysOf(i.salesDays);
  const usTiers = abcTiers(active.map((i) => dailyRate(n(i.usSales90), days(i)) * WINDOW_DAYS), s.tierA, s.tierB);
  const nlTiers = abcTiers(active.map((i) => dailyRate(n(i.nlSales90), days(i)) * WINDOW_DAYS), s.tierA, s.tierB);

  return active.map((inv, k) => {
    const sku = String(inv.sku);
    const p = bySku.get(sku);
    const input = inputBySku.get(sku);
    const lead = n(p?.leadTimeDays);
    const multiple = n(input?.orderMultiple) > 0 ? n(input?.orderMultiple) : s.roundTo;
    const po = open.get(sku) ?? { us: 0, nl: 0 };
    const tr = transit.get(sku) ?? { us: 0, nl: 0 };
    const sd = days(inv);
    const start = String(inv.salesStart ?? "");
    return {
      sku,
      name: String(p?.name ?? inv.name ?? ""),
      vendor: String(p?.primaryVendor ?? ""),
      leadTimeDays: lead,
      caseQty: typeof p?.caseQty === "number" && p.caseQty > 0 ? p.caseQty : null,
      cogs: typeof p?.cogs === "number" ? p.cogs : null,
      orderMultiple: multiple,
      us: regionStock(n(inv.usAvailable), po.us, tr.us, n(input?.usPreBooks), n(inv.usSales90), sd, start, lead, usTiers[k], multiple, s),
      nl: regionStock(n(inv.nlAvailable), po.nl, tr.nl, n(input?.nlPreBooks), n(inv.nlSales90), sd, start, lead, nlTiers[k], multiple, s),
    };
  });
}

/** Blank (or not a number) means "not set". */
function optionalNum(raw: string | undefined): number | null {
  if (raw === undefined || String(raw).trim() === "") return null;
  const x = Number(raw);
  return Number.isFinite(x) && x >= 0 ? x : null;
}

export function inventorySettings(values: Record<string, string>): InventorySettings {
  const num = (k: string, d: number) => {
    const x = Number(values[k]);
    return Number.isFinite(x) && x >= 0 ? x : d;
  };
  return {
    cycle: { A: num("inventory.cycleA", 60), B: num("inventory.cycleB", 90), C: num("inventory.cycleC", 180) },
    safetyDays: num("inventory.safetyDays", 15),
    orderWindowDays: num("inventory.orderWindowDays", 30),
    roundTo: num("inventory.roundTo", 25),
    seaLeadDays: num("inventory.seaLeadDays", 90),
    tierA: num("inventory.tierA", 0.8),
    tierB: num("inventory.tierB", 0.95),
    stockoutRiskDays: optionalNum(values["inventory.stockoutRiskDays"]),
  };
}

/**
 * A selling SKU whose stock, counting units in transit (Ordered POs), runs out before a new order
 * could arrive: within its lead time, or within the Settings threshold when one is set.
 */
export function atStockoutRisk(r: Pick<RegionStock, "sales90" | "daysWithTransit"> & { lowData?: boolean }, leadTimeDays: number, s: Pick<InventorySettings, "stockoutRiskDays">): boolean {
  return r.sales90 > 0 && !r.lowData && r.daysWithTransit < (s.stockoutRiskDays ?? leadTimeDays);
}

/** Words for the rule, for labels. */
export function stockoutRule(s: Pick<InventorySettings, "stockoutRiskDays">): string {
  return s.stockoutRiskDays === null ? "runs out (incl. in transit) before a reorder could arrive" : `under ${s.stockoutRiskDays} days of stock incl. in transit`;
}

/** Days shown the way the old sheet did: whole days, 999 for "no sales". */
export function fmtDays(d: number): string {
  if (d >= NO_SALES_DAYS) return "999";
  return String(Math.floor(d));
}
