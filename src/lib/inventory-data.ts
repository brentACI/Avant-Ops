/** Reads everything the Inventory page and the home KPIs need, in parallel. */
import { inventoryInputs, poLines, products, shopifyInventory } from "@/schema/db";
import { inventorySync } from "@/schema/legacy";
import type { SheetsDb } from "./sheets";
import { readSettings } from "./records";
import { inventorySettings, planInventory } from "./inventory";

/**
 * Stock and sales come from the app's own "Shopify Inventory" tab once the
 * nightly sync has filled it. Until then they fall back to the old Inventory
 * Snapshot sheet's "Inventory Sync" tab, so nothing breaks during the switch.
 */
export async function readStock(db: SheetsDb) {
  const own = await db.readTableIfExists(shopifyInventory);
  if (own.length) return { stock: own, source: "app" as const };
  return { stock: await db.readTable(inventorySync), source: "old sheet" as const };
}

export async function loadInventory(db: SheetsDb) {
  const [{ stock: inv, source }, prods, lines, inputs, s] = await Promise.all([
    readStock(db),
    db.readTable(products),
    db.readTable(poLines),
    db.readTableIfExists(inventoryInputs),
    readSettings(db),
  ]);
  const settings = inventorySettings(s.values);
  const rows = planInventory(inv.map((r) => r.values), prods.map((r) => r.values), lines.map((r) => r.values), inputs.map((r) => r.values), settings);
  const syncedAt = inv.map((r) => String(r.values.syncedAt ?? r.values.updatedAt ?? "")).sort().pop() ?? "";
  const inputsBySku = new Map(inputs.map((r) => [String(r.values.sku), r.values]));
  return { rows, settings, syncedAt, source, stock: inv, inputsBySku, products: prods, poLines: lines, settingValues: s.values };
}
