/**
 * Reorder suggestions. For each SKU and warehouse:
 *
 *   daily sales   = fulfilled sales in the last 90 days / 90
 *   cover days    = supplier lead time + days between orders + safety days
 *   need          = daily sales × cover days − available − incoming (open POs)
 *   suggested     = need rounded up to whole cases (or to `roundTo` units)
 *
 * Pure: the Reorder page passes in what it read, so this is unit tested.
 */
import type { CellValue } from "@/schema/types";
import { OPEN_PO_STATUSES } from "@/schema/db";

type Values = Record<string, CellValue>;

export interface ReorderSettings {
  cycleDays: number;
  safetyDays: number;
  roundTo: number;
}

export interface RegionPlan {
  available: number;
  incoming: number;
  sales90: number;
  daysOfStock: number | null;
  suggested: number;
}

export interface ReorderRow {
  sku: string;
  name: string;
  vendor: string;
  leadTimeDays: number;
  caseQty: number | null;
  unitCost: number | null;
  us: RegionPlan;
  nl: RegionPlan;
}

const n = (v: CellValue | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function roundUp(qty: number, step: number): number {
  if (qty <= 0) return 0;
  const s = step > 0 ? step : 1;
  return Math.ceil(qty / s) * s;
}

function region(available: number, incoming: number, sales90: number, coverDays: number, step: number): RegionPlan {
  const daily = sales90 / 90;
  const need = Math.ceil(daily * coverDays) - available - incoming;
  return {
    available,
    incoming,
    sales90,
    daysOfStock: daily > 0 ? Math.floor((available + incoming) / daily) : null,
    suggested: roundUp(need, step),
  };
}

export function incomingBySku(poLines: Values[]): Map<string, { us: number; nl: number }> {
  const map = new Map<string, { us: number; nl: number }>();
  for (const l of poLines) {
    if (!OPEN_PO_STATUSES.includes(String(l.status))) continue;
    const sku = String(l.sku);
    const cur = map.get(sku) ?? { us: 0, nl: 0 };
    cur.us += n(l.usQty) + n(l.officeQty);
    cur.nl += n(l.nlQty);
    map.set(sku, cur);
  }
  return map;
}

export function planReorder(
  inventory: Values[],
  products: Values[],
  poLines: Values[],
  s: ReorderSettings,
): ReorderRow[] {
  const bySku = new Map(products.map((p) => [String(p.sku), p]));
  const incoming = incomingBySku(poLines);
  const rows: ReorderRow[] = [];
  for (const inv of inventory) {
    const sku = String(inv.sku ?? "");
    if (!sku) continue;
    const p = bySku.get(sku);
    if (String(inv.status ?? "Active").toLowerCase() !== "active") continue;
    if (p && p.status === "Discontinued") continue;
    const lead = n(p?.leadTimeDays);
    const caseQty = typeof p?.caseQty === "number" && p.caseQty > 0 ? p.caseQty : null;
    const cover = lead + s.cycleDays + s.safetyDays;
    const step = caseQty ?? s.roundTo;
    const inc = incoming.get(sku) ?? { us: 0, nl: 0 };
    rows.push({
      sku,
      name: String(p?.name ?? inv.name ?? ""),
      vendor: String(p?.primaryVendor ?? ""),
      leadTimeDays: lead,
      caseQty,
      unitCost: typeof p?.unitCost === "number" ? p.unitCost : null,
      us: region(n(inv.usAvailable), inc.us, n(inv.usSales90), cover, step),
      nl: region(n(inv.nlAvailable), inc.nl, n(inv.nlSales90), cover, step),
    });
  }
  return rows.sort((a, b) => a.vendor.localeCompare(b.vendor) || a.sku.localeCompare(b.sku));
}

export function reorderSettings(values: Record<string, string>): ReorderSettings {
  const num = (k: string, d: number) => {
    const x = Number(values[k]);
    return Number.isFinite(x) && x >= 0 ? x : d;
  };
  return { cycleDays: num("reorder.cycleDays", 30), safetyDays: num("reorder.safetyDays", 14), roundTo: num("reorder.roundTo", 25) };
}
