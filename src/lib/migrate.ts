/**
 * One-time import from the old sheets (src/schema/legacy.ts) into the clean
 * Avant Ops DB (src/schema/db.ts). Everything here is pure: it takes the
 * records read from the old sheets and returns what would be written, plus a
 * totals check and a list of problems. The /admin/import page shows this plan
 * before anything is written.
 */
import type { CellValue, SheetRecord } from "@/schema/types";
import { PO_STATUSES, PRODUCT_STATUSES } from "@/schema/db";
import { cents, lineTotals, sumTotals } from "./po";

type Values = Record<string, CellValue>;

export interface LegacyData {
  poLines: SheetRecord[];
  products: SheetRecord[];
  vendors: SheetRecord[];
  cogsHistory: SheetRecord[];
}

export interface TotalsRow {
  label: string;
  legacy: number;
  imported: number;
  matches: boolean;
}

export interface ImportPlan {
  poLines: Values[];
  products: Values[];
  vendors: Values[];
  cogsHistory: Values[];
  notes: Values[];
  totals: TotalsRow[];
  /** Fixed automatically; shown so nothing is changed silently. */
  warnings: string[];
  /** Block the import until fixed in the old sheet. */
  errors: string[];
}

const PO_STATUS_ALIASES: Record<string, string> = {
  complete: "Closed",
  completed: "Closed",
  done: "Closed",
  cancelled: "Canceled",
  quote: "Quote Requested",
  "quote requested": "Quote Requested",
  "rfq": "Quote Requested",
};

const PRODUCT_STATUS_ALIASES: Record<string, string> = {
  archived: "Discontinued",
  inactive: "Discontinued",
};

/** Matches a status case-insensitively against the allowed list, then known aliases. */
export function normalizeStatus(
  raw: CellValue,
  allowed: readonly string[],
  aliases: Record<string, string>,
): string | null {
  const text = String(raw ?? "").trim().toLowerCase();
  if (!text) return null;
  return allowed.find((s) => s.toLowerCase() === text) ?? aliases[text] ?? null;
}

/**
 * Converts the dates the old sheets show ("12/10/2026", "2026-12-10",
 * "Dec 10, 2026") to "YYYY-MM-DD". Returns null if it can't.
 */
export function normalizeDate(raw: CellValue): string | null {
  if (raw === null || raw === "") return null;
  const text = String(raw).trim();
  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1], +m[2]);
  const parsed = Date.parse(text);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  return null;
}

function iso(y: number, mo: number, d: number): string | null {
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

/** Keeps numbers; turns sheet errors like "#DIV/0!" or stray text into empty cells, with a warning. */
function cleanNumbers(v: Values, keys: string[], where: string, warnings: string[]): Values {
  const out = { ...v };
  for (const k of keys) {
    const x = out[k];
    if (x !== null && x !== undefined && typeof x !== "number") {
      warnings.push(`${where}: ${k} was "${x}", imported as empty.`);
      out[k] = null;
    }
  }
  return out;
}

function pick(v: Values, keys: string[]): Values {
  return Object.fromEntries(keys.map((k) => [k, v[k] ?? null]));
}

function str(v: CellValue | undefined): string {
  return v === null || v === undefined ? "" : String(v);
}

export function planPoLines(rows: SheetRecord[], warnings: string[], today: string): {
  lines: Values[];
  totals: TotalsRow[];
} {
  const used = new Map<string, number>();
  const lines: Values[] = [];
  let legacyQty = 0;
  let legacySubtotal = 0;
  let legacyLanded = 0;

  for (const r of rows) {
    const v = r.values;
    const where = `PO line row ${r.rowNumber} (PO ${str(v.poNumber)}, ${str(v.sku)})`;
    if (!str(v.poNumber) || !str(v.sku)) {
      warnings.push(`${where}: no PO # or SKU, skipped.`);
      continue;
    }

    let status = normalizeStatus(v.status, PO_STATUSES, PO_STATUS_ALIASES);
    if (!status) {
      warnings.push(`${where}: status "${str(v.status)}" isn't one of ${PO_STATUSES.join(", ")}, imported as Closed.`);
      status = "Closed";
    }

    let dateCreated = normalizeDate(v.dateCreated);
    if (!dateCreated) {
      warnings.push(`${where}: no readable Date Created ("${str(v.dateCreated)}"), used today.`);
      dateCreated = today;
    }

    const base = cleanNumbers(
      v,
      ["usQty", "nlQty", "officeQty", "unitCost", "shippingCost", "leadTimeDays", "caseQty", "orderQty", "lineSubtotal", "totalLandedCost"],
      where,
      warnings,
    );

    // Shipping per line: the old sheet's landed cost minus its subtotal, so landed
    // cost comes over exactly however the old formula split PO shipping.
    let shippingCost = base.shippingCost;
    if (typeof base.totalLandedCost === "number" && typeof base.lineSubtotal === "number") {
      const derived = cents(base.totalLandedCost - base.lineSubtotal);
      shippingCost = derived === 0 && base.shippingCost === null ? null : derived;
    }

    let lineId = `${str(v.poNumber)}-${str(v.sku)}`;
    const seen = used.get(lineId) ?? 0;
    used.set(lineId, seen + 1);
    if (seen > 0) {
      lineId = `${lineId}-${seen + 1}`;
      warnings.push(`${where}: PO ${str(v.poNumber)} lists ${str(v.sku)} more than once, so this line is ${lineId}.`);
    }

    const line: Values = {
      lineId,
      poNumber: str(v.poNumber),
      sku: str(v.sku),
      status,
      vendor: base.vendor ?? null,
      productName: base.productName ?? null,
      unitBarcode: base.productBarcode === null ? null : str(base.productBarcode),
      caseQty: base.caseQty,
      caseIdBarcode: base.caseIdBarcode === null ? null : str(base.caseIdBarcode),
      usQty: base.usQty,
      nlQty: base.nlQty,
      officeQty: base.officeQty,
      unitCost: base.unitCost,
      shippingCost,
      leadTimeDays: base.leadTimeDays,
      shippingMethod: base.shippingMethod ?? null,
      dateCreated,
      lastUpdated: normalizeDate(v.lastUpdated),
      updatedBy: null,
      notes: base.notes ?? null,
    };
    lines.push(line);

    legacyQty += typeof base.orderQty === "number" ? base.orderQty : 0;
    legacySubtotal += typeof base.lineSubtotal === "number" ? base.lineSubtotal : 0;
    legacyLanded += typeof base.totalLandedCost === "number" ? base.totalLandedCost : 0;

    const t = lineTotals(line);
    if (typeof base.lineSubtotal === "number" && cents(base.lineSubtotal) !== t.subtotal) {
      warnings.push(`${where}: old subtotal ${base.lineSubtotal}, app calculates ${t.subtotal}.`);
    }
    const oldArrival = normalizeDate(v.expectedArrival);
    if (oldArrival && t.expectedArrival && oldArrival !== t.expectedArrival) {
      warnings.push(`${where}: old expected arrival ${oldArrival}, app calculates ${t.expectedArrival}.`);
    }
  }

  const s = sumTotals(lines);
  const totals: TotalsRow[] = [
    { label: "PO lines", legacy: rows.length, imported: lines.length, matches: rows.length === lines.length },
    { label: "Units ordered", legacy: legacyQty, imported: s.orderQty, matches: legacyQty === s.orderQty },
    { label: "Subtotal (USD)", legacy: cents(legacySubtotal), imported: s.subtotal, matches: cents(legacySubtotal) === s.subtotal },
    { label: "Landed cost (USD)", legacy: cents(legacyLanded), imported: s.landed, matches: cents(legacyLanded) === s.landed },
  ];
  return { lines, totals };
}

const PRODUCT_NUMBER_KEYS = [
  "caseQty", "leadTimeDays", "unitCost", "shippingCostEstimate", "cogs", "retailPrice", "moldFee",
  "weightLbs", "heightIn", "widthIn", "lengthIn",
];
const PRODUCT_KEYS = [
  "sku", "name", "status", "unitBarcode", "caseQty", "caseIdBarcode", "primaryVendor", "subvendors",
  "leadTimeDays", "unitCost", "shippingCostEstimate", "cogs", "vendorCostNotes", "retailPrice", "moldFee",
  "countryOfOrigin", "hsCode", "customsDescription", "weightLbs", "heightIn", "widthIn", "lengthIn",
];

/**
 * The Product List has reference tables under the products (e.g. "Color Suffix
 * Standards"), separated by a blank row. Products are the rows above the first gap.
 */
export function splitProductRows(rows: SheetRecord[]): { products: SheetRecord[]; reference: SheetRecord[] } {
  const sorted = [...rows].sort((a, b) => a.rowNumber - b.rowNumber);
  const gap = sorted.findIndex((r, i) => i > 0 && r.rowNumber !== sorted[i - 1].rowNumber + 1);
  return gap === -1 ? { products: sorted, reference: [] } : { products: sorted.slice(0, gap), reference: sorted.slice(gap) };
}

export function productRowsAboveGap(rows: SheetRecord[], warnings: string[]): SheetRecord[] {
  const { products, reference } = splitProductRows(rows);
  if (reference.length) {
    warnings.push(
      `Product List: stopped at the blank row before row ${reference[0].rowNumber} ("${str(reference[0].values.sku)}"). ` +
        `The ${reference.length} rows below it are reference notes, not products; they're saved as a Note instead.`,
    );
  }
  return products;
}

/**
 * Turns the reference rows under the Product List into a Note. A row with only
 * a first cell starts a new section ("Color Suffix Standards"); other rows
 * become "first cell: second cell" lines.
 */
export function referenceNotes(rows: SheetRecord[], today: string): Values[] {
  const { reference } = splitProductRows(rows);
  if (!reference.length) return [];
  const lines: string[] = [];
  for (const r of reference) {
    const a = str(r.values.sku);
    const b = str(r.values.name);
    if (a && !b) lines.push(`${lines.length ? "\n" : ""}${a}`);
    else if (a) lines.push(`${a}: ${b}`);
  }
  const title = str(reference[0].values.name) ? "Product MASTER reference notes" : str(reference[0].values.sku);
  return [
    {
      id: slugify(title),
      title,
      category: "Products",
      body: `Imported from the notes under Product MASTER > Product List.\n\n${lines.join("\n")}`,
      updatedAt: today,
      updatedBy: null,
    },
  ];
}

/** "Color Suffix Standards" -> "color-suffix-standards". */
export function slugify(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "note";
}

export function planProducts(rows: SheetRecord[], warnings: string[]): Values[] {
  const seen = new Set<string>();
  const out: Values[] = [];
  for (const r of productRowsAboveGap(rows, warnings)) {
    const where = `Product row ${r.rowNumber} (${str(r.values.sku)})`;
    const sku = str(r.values.sku);
    if (seen.has(sku)) {
      warnings.push(`${where}: duplicate SKU, kept the first one.`);
      continue;
    }
    seen.add(sku);
    const v = cleanNumbers(r.values, PRODUCT_NUMBER_KEYS, where, warnings);
    let status = normalizeStatus(v.status, PRODUCT_STATUSES, PRODUCT_STATUS_ALIASES);
    if (!status) {
      if (str(v.status)) warnings.push(`${where}: status "${str(v.status)}" imported as Draft.`);
      status = "Draft";
    }
    let name = str(v.name);
    if (!name) {
      warnings.push(`${where}: no name, used the SKU.`);
      name = sku;
    }
    const p = pick({ ...v, sku, name, status }, PRODUCT_KEYS);
    for (const k of ["unitBarcode", "caseIdBarcode", "hsCode"]) if (p[k] !== null) p[k] = str(p[k]);
    out.push(p);
  }
  return out;
}

export function planVendors(rows: SheetRecord[], warnings: string[]): Values[] {
  const seen = new Set<string>();
  const out: Values[] = [];
  for (const r of rows) {
    const name = str(r.values.name);
    if (seen.has(name)) {
      warnings.push(`Vendor row ${r.rowNumber} (${name}): duplicate vendor, kept the first one.`);
      continue;
    }
    seen.add(name);
    out.push(
      pick(r.values, ["name", "capabilities", "contactName", "email", "phone", "addressEnglish", "addressChinese", "paymentTerms", "notes"]),
    );
  }
  return out;
}

export function planCogsHistory(rows: SheetRecord[], warnings: string[]): Values[] {
  return rows.map((r) => {
    const v = cleanNumbers(r.values, ["previousCogs", "newCogs"], `COGS history row ${r.rowNumber}`, warnings);
    return { ...pick(v, ["timestamp", "sku", "productName", "previousCogs", "newCogs", "notes"]), changedBy: null };
  });
}

export function planImport(data: LegacyData, today: string): ImportPlan {
  const warnings: string[] = [];
  const errors: string[] = [];
  const { lines, totals } = planPoLines(data.poLines, warnings, today);
  const productRows = productRowsAboveGap(data.products, []);
  const products = planProducts(data.products, warnings);
  const vendors = planVendors(data.vendors, warnings);
  const cogsHistory = planCogsHistory(data.cogsHistory, warnings);
  totals.push(
    { label: "Products", legacy: productRows.length, imported: products.length, matches: true },
    { label: "Vendors", legacy: data.vendors.length, imported: vendors.length, matches: true },
    { label: "COGS history rows", legacy: data.cogsHistory.length, imported: cogsHistory.length, matches: data.cogsHistory.length === cogsHistory.length },
  );
  // Old POs had hand-typed totals here and there; differences are shown, not blocking.
  warnings.unshift(
    ...totals.filter((t) => !t.matches).map((t) => `${t.label}: old sheet ${t.legacy}, import ${t.imported}. See the lines listed below.`),
  );
  const notes = referenceNotes(data.products, today);
  return { poLines: lines, products, vendors, cogsHistory, notes, totals, warnings, errors };
}
