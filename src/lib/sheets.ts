/**
 * Google Sheets data access. Every read and write is checked against a
 * TableSchema (src/schema/db.ts) first.
 *
 * Credentials: on Cloud Run the app runs as its own service account, found
 * automatically through Application Default Credentials. Locally, run
 * `gcloud auth application-default login` (see docs/SETUP.md). No key files.
 *
 * Values are written RAW: what the app writes is exactly what is stored, so
 * "2026-12-10" stays text and "1001" stays "1001".
 */
import { GoogleAuth } from "google-auth-library";
import type { CellValue, SheetRecord, TableSchema } from "@/schema/types";
import { spreadsheetId } from "./config";
import { getPool, pgAvailable } from "./pg";
import { PgTransport, RoutedTransport, TableSources, tabsOf } from "./pg-transport";
import {
  ConflictError,
  RowMovedError,
  columnLetter,
  getColumn,
  identityMatches,
  parseCell,
  resolveColumns,
  rowsToRecords,
  sameValue,
  validateValue,
} from "./schema";

export interface ValueRange {
  range: string;
  values: CellValue[][];
}

/** The Sheets API calls the app needs. Swappable in tests (tests/fake-sheet.ts). */
export interface SheetsTransport {
  getValues(spreadsheetId: string, range: string): Promise<CellValue[][]>;
  batchUpdateValues(spreadsheetId: string, data: ValueRange[]): Promise<void>;
  appendValues(spreadsheetId: string, range: string, values: CellValue[][]): Promise<void>;
  getSheetTitles(spreadsheetId: string): Promise<string[]>;
  addSheets(spreadsheetId: string, titles: string[]): Promise<void>;
  /** Tabs with their numeric ids and whether a whole-tab protection already exists. */
  getTabProtections(spreadsheetId: string): Promise<TabProtection[]>;
  /** Adds a "show a warning when editing" protection to each whole tab. */
  addEditWarnings(spreadsheetId: string, sheetIds: number[], description: string): Promise<void>;
  /** Deletes one whole row (1-based sheet row) of a tab; the rows below move up. */
  deleteRow(spreadsheetId: string, tabTitle: string, rowNumber: number): Promise<void>;
  /** Widens a tab's grid to at least `count` columns (a write past the grid's last column fails). */
  ensureColumns?(spreadsheetId: string, tabTitle: string, count: number): Promise<void>;
}

export interface TabProtection {
  title: string;
  sheetId: number;
  /** True if some protection already covers the whole tab. */
  protectedWholeTab: boolean;
}

/** Shown in Sheets when someone edits a protected tab by hand. */
export const EDIT_WARNING =
  "This tab is managed by the Avant Ops app. Make changes in the app so they're checked and logged in the Change Log.";

const API = "https://sheets.googleapis.com/v4/spreadsheets";

export const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 16000, 30000];
export const isRetryable = (status: number | undefined) => status === 429 || (status !== undefined && status >= 500 && status < 600);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class GoogleSheetsTransport implements SheetsTransport {
  private auth = new GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });

  /**
   * Retries when Google says "slow down" (429, the per-minute read/write quota) or has a
   * transient 5xx, waiting longer each time (about 1, 2, 4, 8, 16, 30 s; just over a minute in all, so a
   * per-minute quota has refilled by the last try).
   */
  private async request<T>(opts: { url: string; method?: "GET" | "POST" | "PUT"; data?: unknown }): Promise<T> {
    const client = await this.auth.getClient();
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await client.request<T>({ ...opts, retry: false });
        return res.data;
      } catch (e) {
        const status = (e as { status?: number; response?: { status?: number } }).response?.status ?? (e as { status?: number }).status;
        if (!isRetryable(status) || attempt >= RETRY_DELAYS_MS.length) throw e;
        await sleep(RETRY_DELAYS_MS[attempt] + Math.floor(Math.random() * 250));
      }
    }
  }

  async getValues(id: string, range: string): Promise<CellValue[][]> {
    const url =
      `${API}/${id}/values/${encodeURIComponent(range)}` +
      `?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`;
    const data = await this.request<{ values?: CellValue[][] }>({ url });
    return data.values ?? [];
  }

  async batchUpdateValues(id: string, data: ValueRange[]): Promise<void> {
    await this.request({
      url: `${API}/${id}/values:batchUpdate`,
      method: "POST",
      data: { valueInputOption: "RAW", data },
    });
  }

  async appendValues(id: string, range: string, values: CellValue[][]): Promise<void> {
    const url =
      `${API}/${id}/values/${encodeURIComponent(range)}:append` +
      `?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
    await this.request({ url, method: "POST", data: { values } });
  }

  async getSheetTitles(id: string): Promise<string[]> {
    const data = await this.request<{ sheets?: { properties: { title: string } }[] }>({
      url: `${API}/${id}?fields=sheets.properties.title`,
    });
    return (data.sheets ?? []).map((s) => s.properties.title);
  }

  async getTabProtections(id: string): Promise<TabProtection[]> {
    const data = await this.request<SheetsMeta>({
      url: `${API}/${id}?fields=sheets(properties(sheetId,title),protectedRanges(range))`,
    });
    return (data.sheets ?? []).map((s) => ({
      title: s.properties.title,
      sheetId: s.properties.sheetId,
      protectedWholeTab: wholeTabProtected(s.protectedRanges ?? []),
    }));
  }

  async addEditWarnings(id: string, sheetIds: number[], description: string): Promise<void> {
    if (!sheetIds.length) return;
    await this.request({
      url: `${API}/${id}:batchUpdate`,
      method: "POST",
      data: {
        requests: sheetIds.map((sheetId) => ({
          addProtectedRange: { protectedRange: { range: { sheetId }, description, warningOnly: true } },
        })),
      },
    });
  }

  async deleteRow(id: string, tabTitle: string, rowNumber: number): Promise<void> {
    const tab = (await this.getTabProtections(id)).find((t) => t.title === tabTitle);
    if (!tab) throw new Error(`No tab "${tabTitle}"`);
    await this.request({
      url: `${API}/${id}:batchUpdate`,
      method: "POST",
      data: { requests: [{ deleteDimension: { range: { sheetId: tab.sheetId, dimension: "ROWS", startIndex: rowNumber - 1, endIndex: rowNumber } } }] },
    });
  }

  async ensureColumns(id: string, tabTitle: string, count: number): Promise<void> {
    const data = await this.request<{ sheets?: { properties: { sheetId: number; title: string; gridProperties?: { columnCount?: number } } }[] }>({
      url: `${API}/${id}?fields=sheets.properties(sheetId,title,gridProperties.columnCount)`,
    });
    const tab = (data.sheets ?? []).find((t) => t.properties.title === tabTitle);
    if (!tab) throw new Error(`No tab "${tabTitle}"`);
    const have = tab.properties.gridProperties?.columnCount ?? 0;
    if (have >= count) return;
    await this.request({
      url: `${API}/${id}:batchUpdate`,
      method: "POST",
      data: { requests: [{ appendDimension: { sheetId: tab.properties.sheetId, dimension: "COLUMNS", length: count - have } }] },
    });
  }

  async addSheets(id: string, titles: string[]): Promise<void> {
    if (!titles.length) return;
    await this.request({
      url: `${API}/${id}:batchUpdate`,
      method: "POST",
      data: {
        requests: titles.map((title) => ({
          addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } },
        })),
      },
    });
  }
}

interface SheetsMeta {
  sheets?: {
    properties: { sheetId: number; title: string };
    protectedRanges?: { range: { sheetId?: number; startRowIndex?: number; endRowIndex?: number; startColumnIndex?: number; endColumnIndex?: number } }[];
  }[];
}

/** A protected range with no row or column bounds covers the whole tab. */
export function wholeTabProtected(ranges: NonNullable<NonNullable<SheetsMeta["sheets"]>[number]["protectedRanges"]>): boolean {
  return ranges.some(
    (p) =>
      p.range.startRowIndex === undefined &&
      p.range.endRowIndex === undefined &&
      p.range.startColumnIndex === undefined &&
      p.range.endColumnIndex === undefined,
  );
}

function quoteTab(tab: string): string {
  return `'${tab.replace(/'/g, "''")}'`;
}

export class SheetsDb {
  /**
   * Whole-table reads and tab lists are shared for `cacheMs` (one page load reads the same tabs
   * several times, and Google allows about 60 reads a minute). Any write through this SheetsDb
   * clears that spreadsheet's cache. Writes always re-read headers and rows fresh; they never use it.
   */
  private cache = new Map<string, { at: number; value: Promise<unknown> }>();

  private transport: SheetsTransport;

  constructor(
    inner: SheetsTransport = new GoogleSheetsTransport(),
    private opts: { cacheMs?: number } = {},
  ) {
    // Every write clears the spreadsheet's cached reads, before (so nothing new is served from it
    // mid-write) and after (so a read that raced the write isn't kept).
    const wrap =
      <A extends unknown[]>(fn: (id: string, ...a: A) => Promise<void>) =>
      async (id: string, ...a: A) => {
        this.forget(id);
        try {
          await fn.call(inner, id, ...a);
        } finally {
          this.forget(id);
        }
      };
    this.transport = {
      getValues: (id, range) => inner.getValues(id, range),
      getSheetTitles: (id) => inner.getSheetTitles(id),
      getTabProtections: (id) => inner.getTabProtections(id),
      batchUpdateValues: wrap(inner.batchUpdateValues),
      appendValues: wrap(inner.appendValues),
      addSheets: wrap(inner.addSheets),
      addEditWarnings: wrap(inner.addEditWarnings),
      deleteRow: wrap(inner.deleteRow),
      ensureColumns: inner.ensureColumns ? wrap(inner.ensureColumns) : undefined,
    };
  }

  private cached<T>(id: string, key: string, load: () => Promise<T>): Promise<T> {
    const ms = this.opts.cacheMs ?? 0;
    if (ms <= 0) return load();
    const k = `${id}\u0000${key}`;
    const hit = this.cache.get(k);
    if (hit && Date.now() - hit.at < ms) return hit.value as Promise<T>;
    const value = load();
    this.cache.set(k, { at: Date.now(), value });
    value.catch(() => this.cache.delete(k)); // never keep a failed read
    return value;
  }

  /** Drops cached reads of one spreadsheet, after a write to it. */
  private forget(id: string): void {
    for (const k of this.cache.keys()) if (k.startsWith(`${id}\u0000`)) this.cache.delete(k);
  }

  /** Reads every data row of a table. Throws SchemaMismatchError on bad headers. */
  async readTable(table: TableSchema): Promise<SheetRecord[]> {
    const id = spreadsheetId(table.spreadsheet);
    const range = `${quoteTab(table.tab)}!A${table.headerRow}:ZZ`;
    let rows = await this.cached(id, range, () => this.transport.getValues(id, range));
    if (rows.length && (await this.addMissingColumns(table, rows[0])).length) {
      rows = await this.transport.getValues(id, range); // the write cleared the cache
    }
    const [header = [], ...data] = rows;
    const columns = resolveColumns(table, header);
    return rowsToRecords(table, columns, data);
  }

  /**
   * Appends the headers of `addedLater` columns that an Avant Ops DB tab doesn't have yet, after the
   * last used header cell. Only when every other header already matches; otherwise does nothing and
   * the normal SchemaMismatchError explains the problem. Returns the headers it added.
   */
  async addMissingColumns(table: TableSchema, header: CellValue[]): Promise<string[]> {
    if (table.spreadsheet !== "db") return [];
    const present = new Set(header.map((c) => String(c ?? "").trim()).filter(Boolean));
    const missing = table.columns.filter((c) => !present.has(c.header.trim()));
    if (!missing.length || missing.some((c) => !c.addedLater)) return [];
    let last = -1;
    header.forEach((c, i) => {
      if (String(c ?? "").trim()) last = i;
    });
    const id = spreadsheetId(table.spreadsheet);
    const tab = quoteTab(table.tab);
    // Re-read just before writing so a header someone typed meanwhile isn't overwritten.
    const [fresh = []] = await this.transport.getValues(id, `${tab}!A${table.headerRow}:ZZ${table.headerRow}`);
    if (fresh.length !== header.length || fresh.some((c, i) => c !== header[i])) return [];
    // The tab's grid may end at its last header (Shops did), so widen it first.
    await this.transport.ensureColumns?.(id, table.tab, last + 1 + missing.length);
    await this.transport.batchUpdateValues(id, [
      { range: `${tab}!${columnLetter(last + 2)}${table.headerRow}`, values: [missing.map((c) => c.header)] },
    ]);
    return missing.map((c) => c.header);
  }

  /** Like readTable, but returns [] if the tab doesn't exist yet (a table added after the import). */
  async readTableIfExists(table: TableSchema): Promise<SheetRecord[]> {
    const id = spreadsheetId(table.spreadsheet);
    const titles = await this.cached(id, "titles", () => this.transport.getSheetTitles(id));
    return titles.includes(table.tab) ? this.readTable(table) : [];
  }

  /**
   * Creates any missing tabs and writes the header row into empty ones.
   * Never changes a tab that already has a header; it only checks that header
   * matches the schema. Returns a list of what it did.
   */
  async ensureTables(tables: readonly TableSchema[]): Promise<string[]> {
    const done: string[] = [];
    const byId = new Map<string, TableSchema[]>();
    for (const t of tables) {
      const id = spreadsheetId(t.spreadsheet);
      byId.set(id, [...(byId.get(id) ?? []), t]);
    }
    for (const [id, group] of byId) {
      const existing = new Set(await this.transport.getSheetTitles(id));
      const missing = group.filter((t) => !existing.has(t.tab));
      await this.transport.addSheets(id, missing.map((t) => t.tab));
      missing.forEach((t) => done.push(`Created tab "${t.tab}"`));
      for (const t of group) {
        const [header = []] = await this.transport.getValues(id, `${quoteTab(t.tab)}!A${t.headerRow}:ZZ${t.headerRow}`);
        if (header.every((c) => c === null || c === "")) {
          await this.transport.batchUpdateValues(id, [
            { range: `${quoteTab(t.tab)}!A${t.headerRow}`, values: [t.columns.map((c) => c.header)] },
          ]);
          done.push(`Wrote headers for "${t.tab}"`);
        } else {
          const added = await this.addMissingColumns(t, header);
          if (added.length) done.push(`Added ${added.map((h) => `"${h}"`).join(", ")} to "${t.tab}"`);
          else resolveColumns(t, header); // an existing tab must match the schema
        }
      }
    }
    return done;
  }

  /**
   * Puts a "show a warning when editing" protection on each table's tab, so a
   * hand edit in Sheets asks "are you sure?" first. The app's own writes (API)
   * aren't affected. Tabs that already have a whole-tab protection are left alone.
   */
  async protectTables(tables: readonly TableSchema[]): Promise<string[]> {
    const done: string[] = [];
    const byId = new Map<string, TableSchema[]>();
    for (const t of tables) {
      const id = spreadsheetId(t.spreadsheet);
      byId.set(id, [...(byId.get(id) ?? []), t]);
    }
    for (const [id, group] of byId) {
      const tabs = await this.transport.getTabProtections(id);
      const toProtect = group
        .map((t) => tabs.find((x) => x.title === t.tab))
        .filter((x): x is TabProtection => !!x && !x.protectedWholeTab);
      await this.transport.addEditWarnings(id, toProtect.map((x) => x.sheetId), EDIT_WARNING);
      for (const t of group) {
        const tab = tabs.find((x) => x.title === t.tab);
        if (!tab) done.push(`"${t.tab}" doesn't exist yet`);
        else if (tab.protectedWholeTab) done.push(`"${t.tab}" was already protected`);
        else done.push(`Added an edit warning to "${t.tab}"`);
      }
    }
    return done;
  }

  /**
   * Adds rows at the end of a table. Column positions come from the sheet's
   * header row, so rows land correctly even if someone reordered the columns.
   */
  async appendRows(table: TableSchema, records: Record<string, CellValue>[]): Promise<void> {
    if (!records.length) return;
    for (const r of records) {
      for (const col of table.columns) {
        const v = r[col.key];
        if (col.required && (v === null || v === undefined || v === "")) {
          throw new Error(`${table.name}: ${col.header} can't be empty (${JSON.stringify(r)}).`);
        }
      }
    }
    const id = spreadsheetId(table.spreadsheet);
    const tab = quoteTab(table.tab);
    const [header = []] = await this.transport.getValues(id, `${tab}!A${table.headerRow}:ZZ${table.headerRow}`);
    const columns = resolveColumns(table, header);
    const width = Math.max(header.length, ...[...columns.values()].map((i) => i + 1));
    const rows = records.map((r) => {
      const row: CellValue[] = Array(width).fill("");
      for (const col of table.columns) row[columns.get(col.key)!] = r[col.key] ?? "";
      return row;
    });
    await this.transport.appendValues(id, `${tab}!A${table.headerRow}`, rows);
  }

  /**
   * Replaces every data row of a table in one write. Only for tables the app
   * owns outright and rebuilds from another source (the nightly Shopify sync).
   * Like every write it re-reads the header row first and places values by
   * header text; rows left over from a longer previous version are blanked.
   */
  async replaceRows(table: TableSchema, records: Record<string, CellValue>[], opts: { asIs?: boolean } = {}): Promise<void> {
    // asIs: the rows are already this table's data (copied back from the database), so old values that
    // today's rules wouldn't accept are kept rather than refused.
    for (const r of opts.asIs ? [] : records) {
      for (const col of table.columns) {
        const invalid = validateValue(col, r[col.key] ?? null);
        if (invalid) throw new Error(`${table.name}: ${invalid}`);
      }
    }
    const id = spreadsheetId(table.spreadsheet);
    const tab = quoteTab(table.tab);
    const [header = [], ...old] = await this.transport.getValues(id, `${tab}!A${table.headerRow}:ZZ`);
    const columns = resolveColumns(table, header);
    const width = Math.max(header.length, ...[...columns.values()].map((i) => i + 1));
    const rows: CellValue[][] = records.map((r) => {
      const row: CellValue[] = Array(width).fill("");
      for (const col of table.columns) row[columns.get(col.key)!] = r[col.key] ?? "";
      return row;
    });
    while (rows.length < old.length) rows.push(Array(width).fill(""));
    if (!rows.length) return;
    await this.transport.batchUpdateValues(id, [
      {
        range: `${tab}!A${table.headerRow + 1}:${columnLetter(width)}${table.headerRow + rows.length}`,
        values: rows,
      },
    ]);
  }

  /**
   * Deletes one record's row, after re-checking the headers and that the row still holds the same
   * record (identity columns), like updateFields. Returns the values it had, for the change log.
   */
  async deleteRecord(table: TableSchema, record: SheetRecord): Promise<Record<string, CellValue>> {
    if (record.rowNumber <= table.headerRow) throw new Error("That isn't a data row.");
    const id = spreadsheetId(table.spreadsheet);
    const tab = quoteTab(table.tab);
    const [header = []] = await this.transport.getValues(id, `${tab}!A${table.headerRow}:ZZ${table.headerRow}`);
    const columns = resolveColumns(table, header);
    const n = record.rowNumber;
    const [row = []] = await this.transport.getValues(id, `${tab}!A${n}:ZZ${n}`);
    const identity = Object.fromEntries(table.identity.map((k) => [k, record.values[k]]));
    if (!identityMatches(table, columns, row, identity)) throw new RowMovedError(table, n, identity);
    const before = Object.fromEntries(table.columns.map((c) => [c.key, parseCell(c, row[columns.get(c.key)!])]));
    await this.transport.deleteRow(id, table.tab, n);
    return before;
  }

  /** Writes one field of one row. See updateFields. */
  async updateField(table: TableSchema, record: SheetRecord, key: string, value: CellValue): Promise<void> {
    await this.updateFields(table, record, { [key]: value });
  }

  /**
   * Writes several fields of one row in a single request. Before writing it:
   * 1. validates every value against the schema (no read-only columns, valid enums),
   * 2. re-reads the header row and finds columns by header text,
   * 3. confirms the row still holds the same record (the table's identity columns),
   * 4. if `expected` is given, confirms each changed field still holds the value the
   *    user saw, so two people editing at once can't silently overwrite each other.
   * Returns the values that were there before, for the change log.
   */
  /**
   * Bulk version of updateFields: one fresh read of the whole tab (headers re-checked), every row's
   * identity re-checked, then all cells written in a single request. If any row moved, nothing is written.
   * Returns each row's values before the change, in the same order as `edits`.
   */
  async updateRows(
    table: TableSchema,
    edits: { record: SheetRecord; changes: Record<string, CellValue> }[],
  ): Promise<Record<string, CellValue>[]> {
    for (const { changes } of edits) {
      for (const key of Object.keys(changes)) {
        const col = getColumn(table, key);
        if (col.readOnly) throw new Error(`${col.header} is calculated in the sheet and can't be changed here.`);
        const invalid = validateValue(col, changes[key]);
        if (invalid) throw new Error(invalid);
      }
    }
    if (!edits.length) return [];
    const id = spreadsheetId(table.spreadsheet);
    const tab = quoteTab(table.tab);
    const rows = await this.transport.getValues(id, `${tab}!A${table.headerRow}:ZZ`);
    const [header = []] = rows;
    const columns = resolveColumns(table, header);
    const befores = edits.map(({ record, changes }) => {
      const row = rows[record.rowNumber - table.headerRow] ?? [];
      const identity = Object.fromEntries(table.identity.map((k) => [k, record.values[k]]));
      if (!identityMatches(table, columns, row, identity)) throw new RowMovedError(table, record.rowNumber, identity);
      return Object.fromEntries(Object.keys(changes).map((key) => [key, parseCell(getColumn(table, key), row[columns.get(key)!])]));
    });
    const data = edits.flatMap(({ record, changes }) =>
      Object.keys(changes).map((key) => ({
        range: `${tab}!${columnLetter(columns.get(key)! + 1)}${record.rowNumber}`,
        values: [[changes[key]]],
      })),
    );
    if (data.length) await this.transport.batchUpdateValues(id, data);
    return befores;
  }

  async updateFields(
    table: TableSchema,
    record: SheetRecord,
    changes: Record<string, CellValue>,
    expected?: Record<string, CellValue>,
  ): Promise<Record<string, CellValue>> {
    const keys = Object.keys(changes);
    if (keys.length === 0) return {};
    for (const key of keys) {
      const invalid = validateValue(getColumn(table, key), changes[key]);
      if (invalid) throw new Error(invalid);
    }

    const id = spreadsheetId(table.spreadsheet);
    const tab = quoteTab(table.tab);
    const [header = []] = await this.transport.getValues(id, `${tab}!A${table.headerRow}:ZZ${table.headerRow}`);
    const columns = resolveColumns(table, header);

    const n = record.rowNumber;
    const [row = []] = await this.transport.getValues(id, `${tab}!A${n}:ZZ${n}`);
    const identity = Object.fromEntries(table.identity.map((k) => [k, record.values[k]]));
    if (!identityMatches(table, columns, row, identity)) {
      throw new RowMovedError(table, n, identity);
    }

    const before = Object.fromEntries(
      keys.map((key) => [key, parseCell(getColumn(table, key), row[columns.get(key)!])]),
    );
    if (expected) {
      const conflicts = keys.filter((key) => key in expected && !sameValue(before[key], expected[key]));
      if (conflicts.length) throw new ConflictError(table, conflicts.map((k) => getColumn(table, k).header));
    }
    await this.transport.batchUpdateValues(
      id,
      keys.map((key) => ({
        range: `${tab}!${columnLetter(columns.get(key)! + 1)}${n}`,
        values: [[changes[key]]],
      })),
    );
    return before;
  }
}

let db: SheetsDb | undefined;
/**
 * Shared instance for server code. With DEMO_DATA=1 outside production it uses
 * in-memory sample data instead of Google Sheets (`npm run dev:demo`).
 */
export function getDb(): SheetsDb {
  if (!db) {
    if (process.env.DEMO_DATA === "1" && process.env.NODE_ENV !== "production") {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { demoSheet } = require("./demo") as typeof import("./demo");
      db = new SheetsDb(demoSheet());
    } else {
      db = createDb({ cacheMs: 20_000 });
    }
  }
  return db;
}

let migrated: Promise<unknown> | null = null;
/**
 * The pool, after any new schema migrations have run (once per server start). A deploy that adds a
 * column then works at once, without waiting for the morning database copy. A failed run is retried
 * on the next use.
 */
async function readyPool() {
  const pool = await getPool();
  migrated ??= import("./pg-mirror")
    .then(({ migrate }) => migrate(pool))
    .catch((e) => {
      migrated = null;
      console.error("Schema migrations failed:", e);
    });
  await migrated;
  return pool;
}

/** The table sources (which tables live in Postgres), shared so a switch takes effect at once. */
export const tableSources = new TableSources(async () => {
  // Kept in Postgres (pg-routing.ts). The old Sheet setting is read once, the first time.
  const [{ readRouting }, { readSettings }] = await Promise.all([import("./pg-routing"), import("./records")]);
  const legacy = async () => (await readSettings(getSheetsOnlyDb())).values["db.tables"] ?? "";
  const pool = await readyPool();
  let names = await readRouting(pool, legacy);
  // Anything not in the database yet (a new table from this deploy, or one left in the Sheet) moves now,
  // once per server start, so nobody has to click anything (pg-automove.ts).
  const { DB_TABLES } = await import("@/schema/db");
  if (DB_TABLES.some((t) => !names.has(t.name))) {
    const { autoMoveOnce } = await import("./pg-automove");
    const r = await autoMoveOnce(pool, getSheetsOnlyDb(), legacy);
    if (r.moved.length) names = await readRouting(pool, legacy);
  }
  return tabsOf(names);
});

/**
 * The app's database: Google Sheets, with tables that have been switched to Postgres (Settings →
 * Database) read from and written to Postgres first (pg-transport.ts). Without Cloud SQL (demo,
 * CLOUD_SQL_DISABLED=1) it's plain Sheets.
 */
export function createDb(opts: { cacheMs?: number } = {}): SheetsDb {
  const sheets = new GoogleSheetsTransport();
  if (!pgAvailable()) return new SheetsDb(sheets, opts);
  // getSheetsOnlyDb must not use this routed one.
  return new SheetsDb(new RoutedTransport(sheets, new PgTransport(readyPool), tableSources, () => spreadsheetId("db")), opts);
}

let sheetsOnly: SheetsDb | undefined;
/** Google Sheets only, never Postgres: for copying between the two. */
export function getSheetsOnlyDb(): SheetsDb {
  if (!sheetsOnly) {
    sheetsOnly = process.env.DEMO_DATA === "1" && process.env.NODE_ENV !== "production" ? getDb() : new SheetsDb(new GoogleSheetsTransport());
  }
  return sheetsOnly;
}
