/**
 * Nightly Shopify → "Shopify Inventory" tab. Port of the old
 * "Sync Inventory and Incoming" script (syncInventoryToSheet). Incoming stock
 * is no longer copied here: the Inventory page reads open PO lines directly.
 * New products get a shorter sales window from their launch (see launch-sales.ts).
 */
import { products, shopifyInventory } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import type { SheetsDb } from "../sheets";
import { readSettings } from "../records";
import { fetchInventory, fetchSaleOrders, hadRealSaleBefore, locationIdByName, type ShopifyClient } from "../shopify";
import { LOW_DATA_DAYS, WINDOW_DAYS, firstRealSales, isoDate, salesStart, unitsSince, type SalesStart } from "../launch-sales";

/** Digit-first SKUs first, by their leading number, then natural order (same as the old sort). */
export function compareSkus(a: string, b: string): number {
  const da = /^[0-9]/.test(a);
  const dbb = /^[0-9]/.test(b);
  if (da !== dbb) return da ? -1 : 1;
  if (da) {
    const na = Number(a.match(/\d+/)?.[0] ?? 0);
    const nb = Number(b.match(/\d+/)?.[0] ?? 0);
    if (na !== nb) return na - nb;
  }
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/** At most this many "did it sell before?" lookups per run (one Shopify query each). */
const MAX_LOOKBACKS = 60;

export async function syncInventory(db: SheetsDb, shopify: ShopifyClient, now = new Date()): Promise<string> {
  const s = (await readSettings(db)).values;
  const [usId, nlId] = await Promise.all([
    locationIdByName(shopify, s["shopify.usLocation"]),
    locationIdByName(shopify, s["shopify.nlLocation"]),
  ]);
  if (!usId) throw new Error(`Shopify location "${s["shopify.usLocation"]}" not found (Settings → Shopify: US warehouse location name).`);
  if (!nlId) throw new Error(`Shopify location "${s["shopify.nlLocation"]}" not found (Settings → Shopify: EU warehouse location name).`);

  const since = new Date(now.getTime() - WINDOW_DAYS * 86400_000);
  const [items, orders, prods] = await Promise.all([fetchInventory(shopify, usId, nlId), fetchSaleOrders(shopify, usId, nlId, since), db.readTable(products)]);

  // Each SKU's sales window: the normal 90 days, or since its launch (launch-sales.ts).
  const sample = s["sales.sampleCustomer"] ?? "";
  const launchBySku = new Map(prods.map((p) => [String(p.values.sku ?? "").trim(), isoDate(p.values.targetLaunch)]));
  const first = firstRealSales(orders, sample);
  const windows = new Map<string, SalesStart>();
  let lookbacks = 0;
  for (const sku of new Set(items.map((i) => i.sku))) {
    const launch = launchBySku.get(sku) ?? "";
    const firstReal = first.get(sku);
    // No launch date and a first real sale over a week into the window: new, or just a slow seller?
    let soldBefore = false;
    if (!launch && firstReal && new Date(firstReal).getTime() - since.getTime() > LOW_DATA_DAYS * 86400_000) {
      soldBefore = lookbacks++ >= MAX_LOOKBACKS || (await hadRealSaleBefore(shopify, sku, since, sample));
    }
    windows.set(sku, salesStart(now, launch, firstReal, soldBefore));
  }
  const sinceIso = since.toISOString();
  const sales = unitsSince(orders, (sku) => windows.get(sku)?.countFrom ?? sinceIso);

  const syncedAt = now.toISOString();
  const seen = new Set<string>();
  const rows: Record<string, CellValue>[] = [];
  for (const i of items.sort((a, b) => compareSkus(a.sku, b.sku))) {
    if (seen.has(i.sku)) continue; // one row per SKU, like the old sheet's lookups
    seen.add(i.sku);
    const w = windows.get(i.sku);
    rows.push({
      sku: i.sku,
      name: i.title,
      status: i.status,
      usAvailable: i.usAvailable,
      nlAvailable: i.nlAvailable,
      usSales90: sales.us[i.sku] ?? 0,
      nlSales90: sales.nl[i.sku] ?? 0,
      otherSales90: sales.other[i.sku] ?? 0,
      salesStart: w?.start ?? "",
      salesDays: w?.days ?? WINDOW_DAYS,
      updatedAt: i.updatedAt ?? syncedAt,
      syncedAt,
    });
  }
  await db.ensureTables([shopifyInventory]);
  await db.replaceRows(shopifyInventory, rows);
  const units = rows.reduce((n, r) => n + Number(r.usSales90) + Number(r.nlSales90) + Number(r.otherSales90), 0);
  const fresh = rows.filter((r) => Number(r.salesDays) < WINDOW_DAYS).length;
  return `Synced ${rows.length} SKUs; ${units} units shipped in the last 90 days${fresh ? ` (${fresh} new product${fresh === 1 ? "" : "s"} counted from launch)` : ""}.`;
}
