/**
 * Nightly Shopify → "Shopify Inventory" tab. Port of the old
 * "Sync Inventory and Incoming" script (syncInventoryToSheet). Incoming stock
 * is no longer copied here: the Inventory page reads open PO lines directly.
 */
import { shopifyInventory } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import type { SheetsDb } from "../sheets";
import { readSettings } from "../records";
import { fetchFulfilledSales, fetchInventory, locationIdByName, type ShopifyClient } from "../shopify";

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

export async function syncInventory(db: SheetsDb, shopify: ShopifyClient, now = new Date()): Promise<string> {
  const s = (await readSettings(db)).values;
  const [usId, nlId] = await Promise.all([
    locationIdByName(shopify, s["shopify.usLocation"]),
    locationIdByName(shopify, s["shopify.nlLocation"]),
  ]);
  if (!usId) throw new Error(`Shopify location "${s["shopify.usLocation"]}" not found (Settings → Shopify: US warehouse location name).`);
  if (!nlId) throw new Error(`Shopify location "${s["shopify.nlLocation"]}" not found (Settings → Shopify: EU warehouse location name).`);

  const since = new Date(now.getTime() - 90 * 86400_000);
  const [items, sales] = await Promise.all([fetchInventory(shopify, usId, nlId), fetchFulfilledSales(shopify, usId, nlId, since)]);

  const syncedAt = now.toISOString();
  const seen = new Set<string>();
  const rows: Record<string, CellValue>[] = [];
  for (const i of items.sort((a, b) => compareSkus(a.sku, b.sku))) {
    if (seen.has(i.sku)) continue; // one row per SKU, like the old sheet's lookups
    seen.add(i.sku);
    rows.push({
      sku: i.sku,
      name: i.title,
      status: i.status,
      usAvailable: i.usAvailable,
      nlAvailable: i.nlAvailable,
      usSales90: sales.us[i.sku] ?? 0,
      nlSales90: sales.nl[i.sku] ?? 0,
      otherSales90: sales.other[i.sku] ?? 0,
      updatedAt: i.updatedAt ?? syncedAt,
      syncedAt,
    });
  }
  await db.ensureTables([shopifyInventory]);
  await db.replaceRows(shopifyInventory, rows);
  const units = rows.reduce((n, r) => n + Number(r.usSales90) + Number(r.nlSales90) + Number(r.otherSales90), 0);
  return `Synced ${rows.length} SKUs; ${units} units shipped in the last 90 days.`;
}
