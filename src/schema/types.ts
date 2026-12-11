/**
 * Types for describing a Google Sheets tab as a database table.
 *
 * The app never addresses a column by its letter or position. Every read and
 * write goes through a TableSchema, which maps a stable `key` (used in code) to
 * the exact header text in the sheet. If the sheet's headers stop matching the
 * schema, reads and writes fail loudly with a SchemaMismatchError instead of
 * silently reading or writing the wrong column.
 */

export type ColumnType = "string" | "number" | "date" | "enum";

export interface ColumnSchema {
  /** Stable name used in code. Never shown to users, never changes. */
  key: string;
  /** Exact header text in the sheet (compared after trimming whitespace). */
  header: string;
  /** Name shown in the app when it differs from the sheet header (renaming the header would need a sheet change). */
  label?: string;
  type: ColumnType;
  /** Allowed values when type is "enum". */
  options?: readonly string[];
  /** Must be non-empty on every data row. */
  required?: boolean;
  /**
   * Computed by a formula in the sheet. The app reads it but never writes it,
   * so the formula is never overwritten.
   */
  readOnly?: boolean;
  /**
   * Added to the schema after the tab already existed. If its header is missing from an
   * Avant Ops DB tab, the app adds it at the end of the header row (never moves other columns).
   */
  addedLater?: boolean;
}

export interface TableSchema {
  /** Stable name used in code and error messages. */
  name: string;
  /** Which spreadsheet the table lives in (see src/lib/config.ts). */
  spreadsheet: SpreadsheetKey;
  /** Tab name, exactly as shown at the bottom of the sheet. */
  tab: string;
  /** 1-based row number of the header row. Data starts on the next row. */
  headerRow: number;
  columns: readonly ColumnSchema[];
  /**
   * Column keys that together identify one row. Before any write, the app
   * re-reads the target row and checks these values still match, so a row
   * that moved (for example after rows were inserted above it) is never
   * overwritten by mistake.
   */
  identity: readonly string[];
}

/** "db" is the clean Avant Ops DB. The others are the legacy sheets, read only for the import. */
export type SpreadsheetKey = "db" | "productMaster" | "poTracker" | "inventorySnapshot";

export type CellValue = string | number | boolean | null;

/** One data row, keyed by column key, plus where it lives in the sheet. */
export interface SheetRecord {
  /** 1-based row number in the sheet. */
  rowNumber: number;
  values: Record<string, CellValue>;
}
