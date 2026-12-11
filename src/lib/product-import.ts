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

/** Minimal CSV reader (quoted fields, doubled quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  const t = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

/** Warehouse (ShipHero) export or upload headers, and the app's own headers, → import fields. */
const HEADERS: Record<string, Field | "sku"> = {
  sku: "sku",
  "tariff code": "hsCode", "hs code": "hsCode",
  "country of manufacture": "countryOfOrigin", "country of origin": "countryOfOrigin",
  "customs description": "customsDescription",
  weight: "weightLbs", "weight (lbs)": "weightLbs",
  height: "heightIn", "height (in)": "heightIn",
  width: "widthIn", "width (in)": "widthIn",
  length: "lengthIn", "length (in)": "lengthIn",
};

const countryName = (v: string) => {
  if (!/^[A-Za-z]{2}$/.test(v)) return v;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(v.toUpperCase()) ?? v;
  } catch {
    return v;
  }
};

/** A warehouse product CSV (any columns; the ones above are used) → import rows. Weights are taken as lb. */
export function parseWarehouseCsv(text: string): ProductDataRow[] {
  const [head = [], ...rows] = parseCsv(text);
  const cols = head.map((h) => HEADERS[h.trim().toLowerCase()]);
  if (!cols.includes("sku")) throw new Error("No SKU column in this file.");
  return parseProductData(
    rows.map((r) => {
      const o: Record<string, string> = {};
      cols.forEach((c, i) => {
        if (c && r[i]?.trim()) o[c] = c === "countryOfOrigin" ? countryName(r[i].trim()) : r[i].trim();
      });
      return o;
    }),
  );
}

const blank = (v: CellValue | undefined) => v === null || v === undefined || String(v).trim() === "";
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const same = (a: CellValue | undefined, b: string | number, f?: Field) =>
  typeof b === "number"
    ? Math.abs(Number(a) - b) < 0.0005
    : f === "hsCode"
      ? digits(a).replace(/0+$/, "") === digits(b).replace(/0+$/, "")
      : String(a ?? "").trim().toLowerCase() === b.toLowerCase();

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
      else if (!same(cur, v, f)) differs.push(`${r.sku} ${f}: app ${cur}, file ${v}`);
    }
    if (Object.keys(changes).length) edits.push({ record, changes });
  }
  return { edits, differs, unknown };
}
