/**
 * Postgres (Cloud SQL) shapes for the app's tables, derived from the same TableSchemas the Sheets
 * layer uses. Pure: no connection here (see pg.ts and pg-mirror.ts).
 *
 * Table names: the schema name in snake_case ("PO Lines" → po_lines). Column names: the column key in
 * snake_case (poNumber → po_number). Keys never change (CLAUDE.md), so neither do these names.
 */
import type { CellValue, ColumnSchema, TableSchema } from "@/schema/types";

export const snake = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();

export const pgTable = (t: TableSchema) => snake(t.name);
export const pgColumn = (c: ColumnSchema | string) => snake(typeof c === "string" ? c : c.key);
export const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

export function pgType(c: ColumnSchema): string {
  if (c.type === "number") return "double precision";
  if (c.type === "date") return "date";
  return "text";
}

/** Bookkeeping columns on every table, ahead of the schema's own. */
export const META = { row: "_sheet_row", copied: "_copied_at" } as const;

/** CREATE TABLE for one schema (used to write migrations, never run directly). */
export function createTableSql(t: TableSchema): string {
  const cols = [`  ${q(META.row)} integer`, ...t.columns.map((c) => `  ${q(pgColumn(c))} ${pgType(c)}`), `  ${q(META.copied)} timestamptz not null default now()`];
  const idx = t.identity.length ? `\ncreate index if not exists ${q(`${pgTable(t)}_identity`)} on ${q(pgTable(t))} (${t.identity.map((k) => q(pgColumn(k))).join(", ")});` : "";
  return `create table if not exists ${q(pgTable(t))} (\n${cols.join(",\n")}\n);${idx}`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A sheet value as Postgres will store it, or a problem when it doesn't fit the column type. */
export function toPg(c: ColumnSchema, v: CellValue | undefined): { value: string | number | null; problem?: string } {
  if (v === null || v === undefined || v === "") return { value: null };
  if (c.type === "number") {
    const n = typeof v === "number" ? v : Number(String(v).replace(/[$,\s]/g, ""));
    return Number.isFinite(n) ? { value: n } : { value: null, problem: `"${v}" isn't a number` };
  }
  if (c.type === "date") {
    const s = String(v).trim();
    if (DATE.test(s)) return { value: s };
    const head = s.slice(0, 10);
    return DATE.test(head) ? { value: head } : { value: null, problem: `"${v}" isn't a date` };
  }
  return { value: typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v) };
}

/** Columns each migration adds, read back from its SQL (for the "schema is covered" test and the status page). */
export function columnsInSql(sql: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (t: string, c: string) => {
    if (!out.has(t)) out.set(t, new Set());
    out.get(t)!.add(c);
  };
  for (const m of sql.matchAll(/create table if not exists "([^"]+)" \(([\s\S]*?)\n\);/g))
    for (const line of m[2].split(",\n")) {
      const col = line.trim().match(/^"([^"]+)"/);
      if (col) add(m[1], col[1]);
    }
  for (const m of sql.matchAll(/alter table "([^"]+)" add column if not exists "([^"]+)"/g)) add(m[1], m[2]);
  return out;
}
