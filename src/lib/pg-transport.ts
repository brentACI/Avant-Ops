/**
 * Step 2 of moving off Google Sheets (roadmap 22): tables switch one at a time from the Sheet to
 * Postgres, without touching any page code.
 *
 * PgTransport answers the same range calls SheetsDb makes to Google Sheets, from a Postgres table:
 * row 1 is the schema's headers, data rows sit at their `_sheet_row`. So every safety check in
 * SheetsDb (headers by name, the row's identity re-checked before a write, expected values) works
 * the same on Postgres.
 *
 * Which tables are switched is kept in Postgres itself (pg-routing.ts), so any table can move,
 * Settings included. If Postgres is down, a switched table's reads and saves fail loudly instead of
 * quietly going to the Sheet.
 *
 * RoutedTransport sends a switched table's reads to Postgres, and its writes to Postgres first; the
 * same write then goes to the Sheet in the background (in order), so the Sheet stays a readable copy
 * without slowing saves down. If a Sheet write fails, the nightly run copies the table from Postgres
 * back to the Sheet (pg-mirror.ts). The Sheet is never read for a switched table, so hand edits there
 * don't matter: they're overwritten.
 */
import type { Pool, PoolClient } from "pg";
import type { CellValue, TableSchema } from "@/schema/types";
import { DB_TABLES } from "@/schema/db";
import type { SheetsTransport, TabProtection, ValueRange } from "./sheets";
import { META, pgColumn, pgTable, q, toPg } from "./pg-schema";

export function parseRange(range: string): { tab: string; col: number; row: number; endCol: number | null; endRow: number | null } {
  const m = range.match(/^'((?:[^']|'')+)'!([A-Z]+)(\d+)(?::([A-Z]+)(\d+)?)?$/);
  if (!m) throw new Error(`Can't read range ${range}`);
  const n = (letters: string) => [...letters].reduce((x, ch) => x * 26 + ch.charCodeAt(0) - 64, 0);
  return { tab: m[1].replace(/''/g, "'"), col: n(m[2]), row: Number(m[3]), endCol: m[4] ? n(m[4]) : null, endRow: m[5] ? Number(m[5]) : null };
}

/** A Postgres value as Sheets would hand it back (numbers stay numbers, empty is ""). */
const fromPg = (v: unknown): CellValue => (v === null || v === undefined ? "" : typeof v === "number" ? v : v instanceof Date ? v.toISOString() : String(v));

async function tx<T>(getPool: () => Promise<Pool>, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await (await getPool()).connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export class PgTransport implements SheetsTransport {
  private byTab: Map<string, TableSchema>;
  constructor(
    private pool: () => Promise<Pool>,
    tables: readonly TableSchema[] = DB_TABLES,
  ) {
    this.byTab = new Map(tables.map((t) => [t.tab, t]));
  }

  table(tab: string): TableSchema {
    const t = this.byTab.get(tab);
    if (!t) throw new Error(`No database table for tab "${tab}"`);
    return t;
  }

  /** The whole table as a sheet grid: headers on the header row, data at each row's _sheet_row. */
  async grid(t: TableSchema, conn?: Pick<Pool, "query">): Promise<CellValue[][]> {
    const c = conn ?? (await this.pool());
    const cols = [META.row, ...t.columns.map(pgColumn)].map(q).join(", ");
    const r = await c.query<Record<string, unknown>>(`select ${cols} from ${q(pgTable(t))} order by ${q(META.row)}`);
    const grid: CellValue[][] = [];
    for (let i = 0; i < t.headerRow - 1; i++) grid.push([]);
    grid.push(t.columns.map((c) => c.header));
    for (const row of r.rows) {
      const n = Number(row[META.row]);
      while (grid.length < n - 1) grid.push([]);
      grid[n - 1] = t.columns.map((c) => fromPg(row[pgColumn(c)]));
    }
    return grid;
  }

  async getValues(_id: string, range: string): Promise<CellValue[][]> {
    const r = parseRange(range);
    const grid = await this.grid(this.table(r.tab));
    const rows = grid.slice(r.row - 1, r.endRow ?? grid.length);
    const end = r.endCol ?? r.col;
    return rows.map((row) => row.slice(r.col - 1, r.endCol === null && range.includes(":") ? undefined : end));
  }

  async batchUpdateValues(_id: string, data: ValueRange[]): Promise<void> {
    await tx(this.pool, async (c) => {
      const touched = new Set<string>();
      for (const d of data) {
        const r = parseRange(d.range);
        const t = this.table(r.tab);
        for (let i = 0; i < d.values.length; i++) {
          const rowNumber = r.row + i;
          if (rowNumber <= t.headerRow) continue; // headers come from the schema (migrations add columns)
          const sets: string[] = [];
          const params: unknown[] = [];
          d.values[i].forEach((v, j) => {
            const col = t.columns[r.col - 1 + j];
            if (!col) return;
            params.push(toPg(col, v as CellValue).value);
            sets.push(`${q(pgColumn(col))} = $${params.length}`);
          });
          if (!sets.length) continue;
          params.push(rowNumber);
          const where = `${q(META.row)} = $${params.length}`;
          const u = await c.query(`update ${q(pgTable(t))} set ${sets.join(", ")}, ${q(META.copied)} = now() where ${where}`, params);
          if (!u.rowCount) {
            await c.query(`insert into ${q(pgTable(t))} (${q(META.row)}) values ($1)`, [rowNumber]);
            await c.query(`update ${q(pgTable(t))} set ${sets.join(", ")} where ${where}`, params);
          }
          touched.add(`${pgTable(t)}\u0000${rowNumber}`);
        }
      }
      // A row written all blank (replaceRows clearing leftovers) is removed, as an empty sheet row is skipped.
      for (const k of touched) {
        const [table, row] = k.split("\u0000");
        const t = DB_TABLES.find((x) => pgTable(x) === table)!;
        const allNull = t.columns.map((col) => `${q(pgColumn(col))} is null`).join(" and ");
        await c.query(`delete from ${q(table)} where ${q(META.row)} = $1 and ${allNull}`, [Number(row)]);
      }
    });
  }

  async appendValues(_id: string, range: string, values: CellValue[][]): Promise<void> {
    const t = this.table(parseRange(range).tab);
    await tx(this.pool, async (c) => {
      await c.query(`lock table ${q(pgTable(t))} in share row exclusive mode`);
      const r = await c.query<{ n: number | null }>(`select max(${q(META.row)}) as n from ${q(pgTable(t))}`);
      let next = Math.max(Number(r.rows[0]?.n ?? 0), t.headerRow) + 1;
      const cols = [META.row, ...t.columns.map(pgColumn)].map(q).join(", ");
      for (const row of values) {
        const params = [next++, ...t.columns.map((col, j) => toPg(col, row[j] as CellValue).value)];
        await c.query(`insert into ${q(pgTable(t))} (${cols}) values (${params.map((_, i) => `$${i + 1}`).join(", ")})`, params);
      }
    });
  }

  async deleteRow(_id: string, tab: string, rowNumber: number): Promise<void> {
    const t = this.table(tab);
    await tx(this.pool, async (c) => {
      await c.query(`lock table ${q(pgTable(t))} in share row exclusive mode`);
      await c.query(`delete from ${q(pgTable(t))} where ${q(META.row)} = $1`, [rowNumber]);
      await c.query(`update ${q(pgTable(t))} set ${q(META.row)} = ${q(META.row)} - 1 where ${q(META.row)} > $1`, [rowNumber]);
    });
  }

  async getSheetTitles(): Promise<string[]> {
    return [...this.byTab.keys()];
  }
  async addSheets(): Promise<void> {}
  async ensureColumns(): Promise<void> {}
  async getTabProtections(): Promise<TabProtection[]> {
    return [];
  }
  async addEditWarnings(): Promise<void> {}
}

/** Which tabs live in Postgres (pg-routing.ts), cached briefly. */
export class TableSources {
  private last: Set<string> | null = null;
  private at = 0;
  private value: Promise<Set<string>> | null = null;
  constructor(
    private load: () => Promise<Set<string>>,
    private ttlMs = 30_000,
  ) {}
  get(): Promise<Set<string>> {
    if (!this.value || Date.now() - this.at > this.ttlMs) {
      this.at = Date.now();
      // A failed read keeps the last known answer, and never quietly falls back to the Sheet.
      this.value = this.load().then(
        (v) => (this.last = v),
        (e) => {
          this.value = null;
          if (this.last) return this.last;
          throw e;
        },
      );
    }
    return this.value;
  }
  clear() {
    this.value = null;
  }
}

/** A routing list ("Products, PO Lines"): names of tables that live in Postgres. */
export function parseDbTables(v: string | undefined | null): Set<string> {
  return new Set(
    String(v ?? "")
      .split(",")
      .map((x) => x.trim())
      .filter((x) => x && DB_TABLES.some((t) => t.name === x)),
  );
}

export const tabsOf = (names: Set<string>) => new Set(DB_TABLES.filter((t) => names.has(t.name)).map((t) => t.tab));

/** Sheets for most tables; Postgres (plus a follow-up Sheet write) for switched ones. */
export class RoutedTransport implements SheetsTransport {
  /** The last Sheet write that failed after Postgres saved (healed by the nightly copy). */
  lastSheetError: string | null = null;
  constructor(
    private sheets: SheetsTransport,
    private pg: PgTransport,
    private sources: TableSources,
    private dbSpreadsheetId: () => string,
  ) {}

  private async onPg(id: string, tab: string): Promise<boolean> {
    return id === this.dbSpreadsheetId() && (await this.sources.get()).has(tab);
  }

  /** Sheet copies of database writes, one after another in save order, off the save's critical path. */
  private queue: Promise<void> = Promise.resolve();
  /** Resolves once every queued Sheet copy has been tried (tests, and before copying tables). */
  flushed(): Promise<void> {
    return this.queue;
  }
  private mirror(tab: string, sheetWrite: () => Promise<void>) {
    this.queue = this.queue.then(sheetWrite).catch((e) => {
      this.lastSheetError = `${tab}: ${e instanceof Error ? e.message : String(e)}`;
      console.error(JSON.stringify({ severity: "WARNING", message: `Saved to the database, but the Sheet copy failed (fixed tonight): ${this.lastSheetError}` }));
    });
  }

  private async both(id: string, tab: string, pgWrite: () => Promise<void>, sheetWrite: () => Promise<void>) {
    if (!(await this.onPg(id, tab))) return sheetWrite();
    await pgWrite();
    this.mirror(tab, sheetWrite);
  }

  async getValues(id: string, range: string) {
    return (await this.onPg(id, parseRange(range).tab)) ? this.pg.getValues(id, range) : this.sheets.getValues(id, range);
  }
  async batchUpdateValues(id: string, data: ValueRange[]) {
    const onPg = await Promise.all(data.map((d) => this.onPg(id, parseRange(d.range).tab)));
    const pgData = data.filter((_, i) => onPg[i]);
    if (pgData.length) await this.pg.batchUpdateValues(id, pgData);
    if (pgData.length === data.length) {
      this.mirror(parseRange(data[0].range).tab, () => this.sheets.batchUpdateValues(id, data));
      return;
    }
    // Some of it lives only in the Sheet: that part must save now.
    await this.queue;
    await this.sheets.batchUpdateValues(id, data);
  }
  async appendValues(id: string, range: string, values: CellValue[][]) {
    const tab = parseRange(range).tab;
    await this.both(id, tab, () => this.pg.appendValues(id, range, values), () => this.sheets.appendValues(id, range, values));
  }
  async deleteRow(id: string, tab: string, rowNumber: number) {
    await this.both(id, tab, () => this.pg.deleteRow(id, tab, rowNumber), () => this.sheets.deleteRow(id, tab, rowNumber));
  }
  getSheetTitles(id: string) {
    return this.sheets.getSheetTitles(id);
  }
  addSheets(id: string, titles: string[]) {
    return this.sheets.addSheets(id, titles);
  }
  getTabProtections(id: string) {
    return this.sheets.getTabProtections(id);
  }
  addEditWarnings(id: string, sheetIds: number[], description: string) {
    return this.sheets.addEditWarnings(id, sheetIds, description);
  }
  async ensureColumns(id: string, tab: string, count: number) {
    await this.sheets.ensureColumns?.(id, tab, count);
  }
}
