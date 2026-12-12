/**
 * COGS ↔ Shopify unit cost. Port of the old Label Generator "Shopify Sync"
 * menu: Find COG Mismatches, Sync All COGs, Sync Selected Row(s).
 * The app's COGS (Products tab) is the source of truth; Shopify's
 * inventory-item unit cost is overwritten with it.
 */
import type { CellValue } from "@/schema/types";
import type { VariantCost } from "./shopify";

type Values = Record<string, CellValue>;

export interface CostRow {
  sku: string;
  name: string;
  status: string;
  appCogs: number | null;
  shopifyCost: number | null;
  variants: number;
  inventoryItemIds: string[];
  match: boolean;
}

const asCost = (v: CellValue | undefined): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};

/** Same comparison as the old script: equal within half a cent, or both blank. */
export function costsMatch(a: number | null, b: number | null): boolean {
  if (a === null && b === null) return true;
  return a !== null && b !== null && Math.abs(a - b) < 0.005;
}

export function compareCosts(products: Values[], shopify: Map<string, VariantCost[]>) {
  const rows: CostRow[] = [];
  const missingInShopify: { sku: string; name: string }[] = [];
  for (const p of products) {
    const sku = String(p.sku ?? "").trim();
    if (!sku) continue;
    const name = String(p.name ?? "");
    const status = String(p.status ?? "");
    // Internal SKUs (inserts) have no COGS to keep in step with Shopify.
    if (status === "Internal") continue;
    const variants = shopify.get(sku) ?? [];
    if (!variants.length) {
      if (status === "Active") missingInShopify.push({ sku, name });
      continue;
    }
    const appCogs = asCost(p.cogs);
    // A SKU on several variants is a mismatch if any of them differs.
    const off = variants.find((v) => !costsMatch(appCogs, v.cost));
    rows.push({
      sku,
      name,
      status,
      appCogs,
      shopifyCost: (off ?? variants[0]).cost,
      variants: variants.length,
      inventoryItemIds: variants.map((v) => v.inventoryItemId),
      match: !off,
    });
  }
  return { rows, mismatches: rows.filter((r) => !r.match), matching: rows.filter((r) => r.match).length, missingInShopify };
}
