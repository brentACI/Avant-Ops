/**
 * Filling product dimensions and customs info from ShipHero / OTW product upload files (the CSVs we
 * send the US warehouse). Only blank product fields are filled by default; a value that differs from
 * what's already in the app is shown and only replaced if someone ticks it.
 */
import type { CellValue, SheetRecord } from "@/schema/types";

/** Upload-file header → product field. Headers are matched case-insensitively. */
export const OTW_FIELDS = [
  { header: "Customs Description", key: "customsDescription", label: "Customs description", number: false },
  { header: "Tariff Code", key: "hsCode", label: "HS code", number: false },
  { header: "Country Of Manufacture", key: "countryOfOrigin", label: "Country of origin", number: false },
  { header: "Weight", key: "weightLbs", label: "Weight (lbs)", number: true },
  { header: "Height", key: "heightIn", label: "Height (in)", number: true },
  { header: "Width", key: "widthIn", label: "Width (in)", number: true },
  { header: "Length", key: "lengthIn", label: "Length (in)", number: true },
] as const;
export type OtwKey = (typeof OTW_FIELDS)[number]["key"];

/** Minimal RFC 4180 CSV parser (quoted fields, doubled quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const COUNTRIES: Record<string, string> = {
  china: "CN", prc: "CN", "united states": "US", usa: "US", "u.s.a.": "US", guatemala: "GT", vietnam: "VN",
  "viet nam": "VN", taiwan: "TW", india: "IN", mexico: "MX", bangladesh: "BD", indonesia: "ID", thailand: "TH",
};
/** Country names become the two-letter codes the products already use (China → CN). */
export function countryCode(v: string): string {
  const t = v.trim();
  return COUNTRIES[t.toLowerCase()] ?? (t.length === 2 ? t.toUpperCase() : t);
}

function fileValue(key: OtwKey, raw: string, number: boolean): CellValue {
  const t = raw.trim();
  if (!t) return null;
  if (number) {
    const n = Number(t.replace(/[$,\s]/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return key === "countryOfOrigin" ? countryCode(t) : t;
}

function same(a: CellValue, b: CellValue): boolean {
  if (typeof a === "number" || typeof b === "number") return Math.abs(Number(a) - Number(b)) < 1e-9;
  return String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
}

export interface OtwRow { sku: string; values: Partial<Record<OtwKey, CellValue>>; source: string }

/** Reads every product row from one upload file. Throws if the file has no SKU column. */
export function readOtwFile(text: string, source: string): OtwRow[] {
  const [header = [], ...body] = parseCsv(text.replace(/^﻿/, ""));
  const idx = (h: string) => header.findIndex((x) => x.trim().toLowerCase() === h.toLowerCase());
  const skuAt = idx("SKU");
  if (skuAt < 0) throw new Error(`${source}: no "SKU" column. Is this an OTW / ShipHero product upload file?`);
  return body
    .map((r) => ({
      sku: (r[skuAt] ?? "").trim(),
      source,
      values: Object.fromEntries(
        OTW_FIELDS.flatMap((f) => {
          const at = idx(f.header);
          const v = at < 0 ? null : fileValue(f.key, r[at] ?? "", f.number);
          return v === null ? [] : [[f.key, v]];
        }),
      ) as OtwRow["values"],
    }))
    .filter((r) => r.sku);
}

export interface OtwPlanItem {
  sku: string;
  name: string;
  rowNumber: number;
  source: string;
  /** Blank in the app, filled from the file. */
  fills: Partial<Record<OtwKey, CellValue>>;
  /** Different in the file; only replaced if ticked. */
  conflicts: Partial<Record<OtwKey, { current: CellValue; file: CellValue }>>;
}
export interface OtwPlan { items: OtwPlanItem[]; unknownSkus: string[]; alreadyComplete: number }

/**
 * Compares upload rows with the products. When a SKU appears in several files the newest file wins
 * (pass files oldest first); a later file's blank never erases an earlier value.
 */
export function planOtwFill(rows: OtwRow[], productRows: SheetRecord[]): OtwPlan {
  const merged = new Map<string, OtwRow>();
  for (const r of rows) {
    const prev = merged.get(r.sku);
    merged.set(r.sku, prev ? { sku: r.sku, source: r.source, values: { ...prev.values, ...r.values } } : r);
  }
  const bySku = new Map(productRows.map((p) => [String(p.values.sku ?? "").trim(), p]));
  const items: OtwPlanItem[] = [];
  const unknownSkus: string[] = [];
  let alreadyComplete = 0;
  for (const r of merged.values()) {
    const p = bySku.get(r.sku);
    if (!p) { unknownSkus.push(r.sku); continue; }
    const item: OtwPlanItem = { sku: r.sku, name: String(p.values.name ?? ""), rowNumber: p.rowNumber, source: r.source, fills: {}, conflicts: {} };
    for (const f of OTW_FIELDS) {
      const file = r.values[f.key];
      if (file === undefined || file === null) continue;
      const current = p.values[f.key] ?? null;
      if (current === null || String(current).trim() === "") item.fills[f.key] = file;
      else if (!same(current, file)) item.conflicts[f.key] = { current, file };
    }
    if (Object.keys(item.fills).length || Object.keys(item.conflicts).length) items.push(item);
    else alreadyComplete++;
  }
  items.sort((a, b) => a.sku.localeCompare(b.sku, undefined, { numeric: true }));
  return { items, unknownSkus: unknownSkus.sort(), alreadyComplete };
}
