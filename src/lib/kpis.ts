/** Home screen KPIs. Pure: the home page passes in what it read. */
import type { CellValue } from "@/schema/types";
import { OPEN_PO_STATUSES } from "@/schema/db";
import { cents, lineTotals, outstanding } from "./po";
import { atStockoutRisk, stockoutRule, type InventoryRow, type InventorySettings } from "./inventory";

type Values = Record<string, CellValue>;

export interface Kpis {
  openPos: number;
  openPoValue: number;
  openPoUnits: number;
  overduePos: string[];
  skusToOrder: number;
  aSkusToOrder: number;
  usToOrder: number;
  nlToOrder: number;
  orderWindowDays?: number;
  stockoutRisk: string[];
  /** How the risk is judged, in words (from Settings). */
  stockoutRule: string;
  inventoryValue: number;
  inventoryUnits: number;
  sales90: number;
  productGaps: number;
}

/** An Ordered PO line whose expected arrival date has passed. Same rule as the Home "Overdue POs" tile. */
export function isOverdueLine(l: Values, today: string): boolean {
  if (l.status !== "Ordered" || outstanding(l).total === 0) return false;
  const a = lineTotals(l).expectedArrival;
  return a !== null && a < today;
}

export function computeKpis(
  poLines: Values[],
  rows: InventoryRow[],
  products: Values[],
  today: string,
  settings: Pick<InventorySettings, "stockoutRiskDays"> & Partial<Pick<InventorySettings, "orderWindowDays">>,
): Kpis {
  const open = poLines.filter((l) => OPEN_PO_STATUSES.includes(String(l.status)));
  const totals = open.map(lineTotals);
  const overdue = new Set(
    poLines
      .filter((l) => isOverdueLine(l, today))
      .map((l) => String(l.poNumber)),
  );
  const toOrder = rows.filter((r) => r.us.suggested + r.nl.suggested > 0);
  const risk = rows.filter((r) => atStockoutRisk(r.us, r.leadTimeDays, settings) || atStockoutRisk(r.nl, r.leadTimeDays, settings));
  const missing = (v: CellValue | undefined) => v === null || v === undefined || v === "";
  return {
    openPos: new Set(open.map((l) => String(l.poNumber))).size,
    openPoValue: cents(totals.reduce((s, t) => s + t.landed, 0)),
    openPoUnits: open.reduce((s, l) => s + outstanding(l).total, 0),
    overduePos: [...overdue].sort((a, b) => Number(a) - Number(b)),
    skusToOrder: toOrder.length,
    usToOrder: rows.filter((r) => r.us.suggested > 0).length,
    nlToOrder: rows.filter((r) => r.nl.suggested > 0).length,
    orderWindowDays: settings.orderWindowDays,
    aSkusToOrder: toOrder.filter((r) => (r.us.suggested > 0 && r.us.tier === "A") || (r.nl.suggested > 0 && r.nl.tier === "A")).length,
    stockoutRisk: risk.map((r) => r.sku),
    stockoutRule: stockoutRule(settings),
    inventoryValue: cents(rows.reduce((s, r) => s + (r.us.current + r.nl.current) * (r.cogs ?? 0), 0)),
    inventoryUnits: rows.reduce((s, r) => s + r.us.current + r.nl.current, 0),
    sales90: rows.reduce((s, r) => s + r.us.sales90 + r.nl.sales90, 0),
    productGaps: products.filter(
      (p) => p.status === "Active" && (missing(p.unitCost) || missing(p.unitBarcode) || missing(p.primaryVendor) || missing(p.caseQty)),
    ).length,
  };
}
