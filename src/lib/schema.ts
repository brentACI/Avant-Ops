/**
 * Pure functions that check a sheet's header row against a TableSchema and
 * convert between sheet rows and records. No network access here, so all of
 * it is unit tested.
 */
import type { CellValue, ColumnSchema, SheetRecord, TableSchema } from "@/schema/types";

export interface HeaderProblem {
  key: string;
  header: string;
  problem: "missing" | "duplicate";
  /** 1-based column numbers where the header was found (for duplicates). */
  columns?: number[];
}

export class SchemaMismatchError extends Error {
  constructor(
    public readonly table: TableSchema,
    public readonly problems: HeaderProblem[],
  ) {
    super(describeProblems(table, problems));
    this.name = "SchemaMismatchError";
  }
}

export class RowMovedError extends Error {
  constructor(table: TableSchema, rowNumber: number, expected: Record<string, CellValue>) {
    super(
      `${table.name}: row ${rowNumber} no longer holds ${JSON.stringify(expected)}. ` +
        `Rows may have been inserted or sorted since the page loaded. Reload and try again.`,
    );
    this.name = "RowMovedError";
  }
}

export function columnLetter(col1Based: number): string {
  let n = col1Based;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export class ConflictError extends Error {
  constructor(table: TableSchema, headers: string[]) {
    super(
      `Someone changed ${headers.join(", ")} in ${table.name} after you opened this page. ` +
        `Nothing was saved. Reload to see the latest values, then make your change again.`,
    );
    this.name = "ConflictError";
  }
}

/** Compares two cell values the way a person would ("4.2" equals 4.2, "" equals null). */
export function sameValue(a: CellValue | undefined, b: CellValue | undefined): boolean {
  const norm = (v: CellValue | undefined) => {
    if (v === null || v === undefined || v === "") return "";
    if (typeof v === "number") return String(v);
    const n = Number(String(v).replace(/[$,\s]/g, ""));
    return String(v).trim() !== "" && Number.isFinite(n) ? String(n) : String(v).trim();
  };
  return norm(a) === norm(b);
}

function describeProblems(table: TableSchema, problems: HeaderProblem[]): string {
  const where = `"${table.tab}" row ${table.headerRow}`;
  const lines = problems.map((p) =>
    p.problem === "missing"
      ? `- No column named "${p.header}"`
      : `- "${p.header}" appears more than once (columns ${p.columns!.map(columnLetter).join(", ")})`,
  );
  return (
    `The ${table.name} sheet doesn't match what the app expects, so nothing was read or written.\n` +
    `Check the header row in ${where}:\n${lines.join("\n")}\n` +
    `If a header was renamed on purpose, update src/schema/tables.ts to match.`
  );
}

/**
 * Maps each schema column key to its 0-based index in the header row.
 * Throws SchemaMismatchError if any schema header is missing or duplicated.
 */
export function resolveColumns(table: TableSchema, headerRow: CellValue[]): Map<string, number> {
  const positions = new Map<string, number[]>();
  headerRow.forEach((cell, i) => {
    const text = String(cell ?? "").trim();
    if (!text) return;
    positions.set(text, [...(positions.get(text) ?? []), i]);
  });

  const problems: HeaderProblem[] = [];
  const map = new Map<string, number>();
  for (const col of table.columns) {
    const found = positions.get(col.header.trim()) ?? [];
    if (found.length === 0) {
      problems.push({ key: col.key, header: col.header, problem: "missing" });
    } else if (found.length > 1) {
      problems.push({
        key: col.key,
        header: col.header,
        problem: "duplicate",
        columns: found.map((i) => i + 1),
      });
    } else {
      map.set(col.key, found[0]);
    }
  }
  if (problems.length) throw new SchemaMismatchError(table, problems);
  return map;
}

export function parseCell(col: ColumnSchema, raw: CellValue | undefined): CellValue {
  if (raw === undefined || raw === null || raw === "") return null;
  switch (col.type) {
    case "number": {
      if (typeof raw === "number") return raw;
      const n = Number(String(raw).replace(/[$,%\s]/g, ""));
      return Number.isFinite(n) ? n : String(raw);
    }
    case "string":
    case "enum":
    case "date":
      return typeof raw === "string" ? raw.trim() : String(raw);
    default:
      return raw;
  }
}

/**
 * Converts the rows below the header into records. Rows whose identity columns
 * are all empty are skipped (blank spacer rows).
 */
export function rowsToRecords(
  table: TableSchema,
  columns: Map<string, number>,
  dataRows: CellValue[][],
): SheetRecord[] {
  const records: SheetRecord[] = [];
  dataRows.forEach((row, i) => {
    const values: Record<string, CellValue> = {};
    for (const col of table.columns) {
      values[col.key] = parseCell(col, row[columns.get(col.key)!]);
    }
    const isBlank = table.identity.every((k) => values[k] === null);
    if (!isBlank) records.push({ rowNumber: table.headerRow + 1 + i, values });
  });
  return records;
}

/** Checks a value is allowed in a column before it is written. */
export function validateValue(col: ColumnSchema, value: CellValue): string | null {
  if (col.readOnly) return `${col.header} is calculated by the sheet and can't be edited here.`;
  if (value === null || value === "") {
    return col.required ? `${col.header} can't be empty.` : null;
  }
  if (col.type === "number" && typeof value !== "number") {
    return `${col.header} must be a number.`;
  }
  if (col.type === "enum" && !col.options?.includes(String(value))) {
    return `${col.header} must be one of: ${col.options?.join(", ")}.`;
  }
  return null;
}

export function getColumn(table: TableSchema, key: string): ColumnSchema {
  const col = table.columns.find((c) => c.key === key);
  if (!col) throw new Error(`${table.name} has no column with key "${key}".`);
  return col;
}

/** True if the row still holds the same identity values as the record. */
export function identityMatches(
  table: TableSchema,
  columns: Map<string, number>,
  row: CellValue[],
  expected: Record<string, CellValue>,
): boolean {
  return table.identity.every((k) => {
    const actual = parseCell(getColumn(table, k), row[columns.get(k)!]);
    return String(actual ?? "") === String(expected[k] ?? "");
  });
}
