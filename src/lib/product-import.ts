/**
 * Product customs & dimensions import (Brent, 2026-12-11): a .json list built from past warehouse
 * (ShipHero) product uploads. Fills only BLANK app fields, matched by SKU; values that differ from
 * what the app already holds are reported, never overwritten. Unknown SKUs are listed and skipped.
 */
import type { CellValue, SheetRecord } from "@/schema/types";

export const PRODUCT_IMPORT_FIELDS = ["countryOfOrigin", "hsCode", "customsDescription", "weightLbs", "heightIn", "widthIn", "lengthIn"] as const;
type Field = (typeof PRODUCT_IMPORT_FIELDS)[number];
const NUMERIC = new Set<Field>(["weightLbs", "heightIn", "widthIn", "lengthIn"]);

export interface ProductDataRow {
  sku: string;
  values: Partial<Record<Field, string | number>>;
}

export function parseProductData(raw: unknown): ProductDataRow[] {
  if (!Array.isArray(raw)) throw new Error("Expected a list of products.");
  return raw.flatMap((r) => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    const sku = String(o.sku ?? "").trim();
    if (!sku) return [];
    const values: ProductDataRow["values"] = {};
    for (const f of PRODUCT_IMPORT_FIELDS) {
      const v = o[f];
      if (v === null || v === undefined || v === "") continue;
      if (NUMERIC.has(f)) {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) values[f] = n;
      } else values[f] = String(v).trim();
    }
    return [{ sku, values }];
  });
}

const blank = (v: CellValue | undefined) => v === null || v === undefined || String(v).trim() === "";
const same = (a: CellValue | undefined, b: string | number) =>
  typeof b === "number" ? Math.abs(Number(a) - b) < 0.0005 : String(a ?? "").trim().toLowerCase() === b.toLowerCase();

export function planProductData(rows: ProductDataRow[], products: SheetRecord[]) {
  const bySku = new Map(products.map((p) => [String(p.values.sku ?? "").trim(), p]));
  const edits: { record: SheetRecord; changes: Record<string, CellValue> }[] = [];
  const differs: string[] = [];
  const unknown: string[] = [];
  for (const r of rows) {
    const record = bySku.get(r.sku);
    if (!record) {
      unknown.push(r.sku);
      continue;
    }
    const changes: Record<string, CellValue> = {};
    for (const [f, v] of Object.entries(r.values) as [Field, string | number][]) {
      const cur = record.values[f];
      if (blank(cur)) changes[f] = v;
      else if (!same(cur, v)) differs.push(`${r.sku} ${f}: app ${cur}, file ${v}`);
    }
    if (Object.keys(changes).length) edits.push({ record, changes });
  }
  return { edits, differs, unknown };
}
