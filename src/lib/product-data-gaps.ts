/**
 * Product data gaps (Brent, 2026-12-12): Active products in the app missing the basics a PO and the
 * warehouse need. Internal, Concept, Draft and Discontinued products are never gaps.
 */
import type { CellValue } from "@/schema/types";

export interface ProductDataGap {
  sku: string;
  name: string;
  missing: string[];
}

const blank = (v: CellValue | undefined) => v === null || v === undefined || String(v).trim() === "";

export const PRODUCT_DATA_FIELDS: [string, string][] = [
  ["primaryVendor", "vendor"],
  ["unitCost", "unit cost"],
  ["unitBarcode", "unit barcode"],
  ["caseQty", "case qty"],
];

export function findProductDataGaps(rows: Record<string, CellValue>[]): ProductDataGap[] {
  return rows
    .filter((v) => String(v.status ?? "").trim() === "Active" && !blank(v.sku))
    .map((v) => ({
      sku: String(v.sku).trim(),
      name: String(v.name ?? "").trim(),
      missing: PRODUCT_DATA_FIELDS.filter(([k]) => blank(v[k])).map(([, label]) => label),
    }))
    .filter((g) => g.missing.length > 0)
    .sort((a, b) => a.sku.localeCompare(b.sku));
}
