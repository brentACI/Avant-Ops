/**
 * Fields that must name an existing record: a product's primary vendor and subvendors (Vendors tab),
 * and a product issue's SKU (Products tab). The forms show these as pick lists; this is the server-side
 * check, so a typed or stale value can't be saved.
 */
import { products, vendors } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import type { SheetsDb } from "./sheets";
import { splitVendors } from "./subvendors";

export interface LookupLists {
  vendors: string[];
  skus: string[];
}

const LOOKUPS: Record<string, Record<string, { list: keyof LookupLists; multi?: boolean; label: string }>> = {
  products: { primaryVendor: { list: "vendors", label: "Primary Vendor" }, subvendors: { list: "vendors", multi: true, label: "Subvendors" } },
  issues: { sku: { list: "skus", label: "SKU" } },
};

/** Problems with the lookup fields in `values` (only the fields present are checked). Blank is allowed. */
export function lookupProblems(table: string, values: Record<string, CellValue>, lists: LookupLists, prefix = ""): string[] {
  const out: string[] = [];
  for (const [key, rule] of Object.entries(LOOKUPS[table] ?? {})) {
    if (!(key in values)) continue;
    const known = new Set(lists[rule.list]);
    const names = rule.multi ? splitVendors(values[key]) : [String(values[key] ?? "").trim()].filter(Boolean);
    const bad = names.filter((n) => !known.has(n));
    if (bad.length) out.push(`${prefix}${rule.label} "${bad.join('", "')}" isn't in the ${rule.list === "vendors" ? "Vendors list. Add the vendor first, or pick one from the list" : "Products list"}.`);
  }
  return out;
}

export function hasLookups(table: string, keys: readonly string[]): boolean {
  return keys.some((k) => k in (LOOKUPS[table] ?? {}));
}

export async function readLookupLists(db: SheetsDb): Promise<LookupLists> {
  const [v, p] = await Promise.all([db.readTable(vendors), db.readTable(products)]);
  return { vendors: v.map((r) => String(r.values.name)), skus: p.map((r) => String(r.values.sku)) };
}
