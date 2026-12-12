/**
 * Step 1 of moving off Google Sheets (roadmap 22): migrations, and a copy of every table from the
 * Sheet into Postgres. The Sheet stays the live database; this copy is replaced in full each run
 * (nightly in the morning job, or "Copy now" on the Database page), so the two can be compared before
 * any page reads from Postgres.
 */
import type { Pool, PoolClient } from "pg";
import type { TableSchema } from "@/schema/types";
import type { SheetsDb } from "./sheets";
import { DB_TABLES } from "@/schema/db";
import { MIGRATIONS } from "@/db/migrations";
import { META, pgColumn, pgTable, q, toPg } from "./pg-schema";
import { readSettings } from "./records";

export interface Queryable {
  query: Pool["query"];
}

const MIGRATIONS_TABLE = "schema_migrations";

export async function appliedMigrations(db: Queryable): Promise<string[]> {
  await db.query(`create table if not exists ${q(MIGRATIONS_TABLE)} (id text primary key, applied_at timestamptz not null default now())`);
  const r = await db.query<{ id: string }>(`select id from ${q(MIGRATIONS_TABLE)} order by id`);
  return r.rows.map((x) => x.id);
}

/** Runs the migrations not applied yet, each in its own transaction. Returns their ids. */
export async function migrate(pool: Pool): Promise<string[]> {
  const done = new Set(await appliedMigrations(pool));
  const ran: string[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    // Two instances can start at once after a deploy (or the web app and the morning job): the lock
    // makes the second wait, then see the migration is done instead of failing on it.
    const applied = await inTransaction(pool, async (c) => {
      await c.query("select pg_advisory_xact_lock(hashtext('avant-hq-migrations'))");
      const r = await c.query(`select 1 from ${q(MIGRATIONS_TABLE)} where id = $1`, [m.id]);
      if (r.rowCount) return false;
      await c.query(m.sql);
      await c.query(`insert into ${q(MIGRATIONS_TABLE)} (id) values ($1)`, [m.id]);
      return true;
    });
    if (applied) ran.push(m.id);
  }
  return ran;
}

async function inTransaction<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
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

export interface CopyResult {
  table: string;
  rows: number;
  problems: string[];
}

/** Turns sheet records into Postgres rows (values in column order, sheet row first) plus values that didn't fit. */
export function toRows(t: TableSchema, records: { rowNumber: number; values: Record<string, unknown> }[]): { rows: unknown[][]; problems: string[] } {
  const problems: string[] = [];
  const rows = records.map((r) => [
    r.rowNumber,
    ...t.columns.map((c) => {
      const { value, problem } = toPg(c, r.values[c.key] as never);
      if (problem) problems.push(`row ${r.rowNumber}, ${c.header}: ${problem}`);
      return value;
    }),
  ]);
  return { rows, problems };
}

/** Replaces one table's copy with what the Sheet has now, in one transaction. */
export async function copyTable(pool: Pool, sheets: SheetsDb, t: TableSchema): Promise<CopyResult> {
  const records = await sheets.readTableIfExists(t);
  const { rows, problems } = toRows(t, records);
  const cols = [META.row, ...t.columns.map(pgColumn)].map(q).join(", ");
  const width = t.columns.length + 1;
  await inTransaction(pool, async (c) => {
    await c.query(`delete from ${q(pgTable(t))}`);
    // Postgres takes at most 65535 parameters per statement.
    const per = Math.max(1, Math.floor(60000 / width));
    for (let i = 0; i < rows.length; i += per) {
      const chunk = rows.slice(i, i + per);
      const values = chunk.map((_, r) => `(${Array.from({ length: width }, (_, k) => `$${r * width + k + 1}`).join(", ")})`).join(", ");
      await c.query(`insert into ${q(pgTable(t))} (${cols}) values ${values}`, chunk.flat());
    }
  });
  return { table: t.name, rows: rows.length, problems };
}


/** Numbers rows 2, 3, 4… in their current order, so the Sheet and the database line up row for row. */
async function renumber(c: Pick<Pool, "query">, t: TableSchema) {
  await c.query(
    `update ${q(pgTable(t))} x set ${q(META.row)} = y.n from (select ctid, row_number() over (order by ${q(META.row)}) + ${t.headerRow} as n from ${q(pgTable(t))}) y where x.ctid = y.ctid`,
  );
}

/** For a table that lives in Postgres: rewrites the Sheet copy from it (row for row), fixing any drift. */
export async function copyToSheet(pool: Pool, sheets: SheetsDb, t: TableSchema): Promise<CopyResult> {
  await inTransaction(pool, (c) => renumber(c, t));
  // A tab that was never made in the Sheet (the app hadn't saved to it yet) is created first.
  await sheets.ensureTables([t]);
  const cols = t.columns.map(pgColumn).map(q).join(", ");
  const r = await pool.query<Record<string, unknown>>(`select ${cols} from ${q(pgTable(t))} order by ${q(META.row)}`);
  const records = r.rows.map((row) => Object.fromEntries(t.columns.map((c) => [c.key, row[pgColumn(c)] === null || row[pgColumn(c)] === undefined ? "" : (row[pgColumn(c)] as string | number)])));
  await sheets.replaceRows(t, records, { asIs: true });
  return { table: t.name, rows: records.length, problems: [] };
}

/**
 * Moving one table to Postgres: a fresh copy from the Sheet, rows numbered to match, the Sheet rewritten
 * the same way. Best done when nobody is editing that table.
 */
/** Before moving a table to Postgres (the caller then adds it to the "db.tables" setting). */
export async function prepareSwitchToDatabase(pool: Pool, sheets: SheetsDb, t: TableSchema): Promise<CopyResult> {
  await migrate(pool);
  const res = await copyTable(pool, sheets, t);
  if (res.problems.length) throw new Error(`${t.name} has values that don't fit (${res.problems.slice(0, 3).join("; ")}). Fix them in the Sheet first.`);
  await copyToSheet(pool, sheets, t);
  return res;
}

/** Before moving a table back to the Sheet: the Sheet is rewritten from Postgres, so nothing saved is lost. */
export async function prepareSwitchToSheet(pool: Pool, sheets: SheetsDb, t: TableSchema): Promise<void> {
  await copyToSheet(pool, sheets, t);
}

export interface CompareResult {
  table: string;
  sheetRows: number;
  dbRows: number;
  /** Cells that differ, plus rows only on one side. */
  differences: number;
  examples: string[];
}

const same = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : (a ?? null) === (b ?? null));

/** Value-by-value check of one table: the Sheet (as it would be copied) against the database, row by row. */
export async function compareTable(pool: Pool, sheets: SheetsDb, t: TableSchema): Promise<CompareResult> {
  const { rows: want } = toRows(t, await sheets.readTableIfExists(t));
  const cols = [META.row, ...t.columns.map(pgColumn)].map(q).join(", ");
  const r = await pool.query<Record<string, unknown>>(`select ${cols} from ${q(pgTable(t))} order by ${q(META.row)}`);
  const have = new Map(r.rows.map((row) => [Number(row[META.row]), [Number(row[META.row]), ...t.columns.map((c) => row[pgColumn(c)] ?? null)]]));
  const examples: string[] = [];
  let differences = 0;
  const note = (s: string) => {
    differences++;
    if (examples.length < 5) examples.push(s);
  };
  const seen = new Set<number>();
  for (const w of want) {
    const n = Number(w[0]);
    seen.add(n);
    const h = have.get(n);
    if (!h) {
      note(`row ${n} is only in the Sheet`);
      continue;
    }
    t.columns.forEach((c, i) => {
      if (!same(w[i + 1], h[i + 1])) note(`row ${n}, ${c.header}: Sheet "${w[i + 1] ?? ""}" vs database "${h[i + 1] ?? ""}"`);
    });
  }
  for (const n of have.keys()) if (!seen.has(n)) note(`row ${n} is only in the database`);
  return { table: t.name, sheetRows: want.length, dbRows: have.size, differences, examples };
}

/**
 * Migrations, then a fresh copy of every table that still lives in the Sheet; tables that live in
 * Postgres are copied the other way, so the Sheet stays a faithful copy. One summary line for the Jobs page.
 * `sheets` must talk to Google Sheets directly (not routed).
 */
export async function mirrorAll(pool: Pool, sheets: SheetsDb): Promise<{ summary: string; results: CopyResult[] }> {
  const ran = await migrate(pool);
  const { readRouting } = await import("./pg-routing");
  const legacy = async () => (await readSettings(sheets)).values["db.tables"] ?? "";
  // Any table still in the Sheet moves first (pg-automove.ts), so the morning run finishes the job by itself.
  const { moveRemainingTables } = await import("./pg-automove");
  const auto = await moveRemainingTables(pool, sheets, "morning run (HQ)", legacy);
  const onDb = await readRouting(pool, legacy);
  const results: CopyResult[] = [];
  const failed: string[] = [];
  const back: string[] = [];
  for (const t of DB_TABLES) {
    try {
      if (onDb.has(t.name)) {
        await copyToSheet(pool, sheets, t);
        back.push(t.name);
      } else results.push(await copyTable(pool, sheets, t));
    } catch (e) {
      failed.push(`${t.name} (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  const rows = results.reduce((n, r) => n + r.rows, 0);
  const problems = results.reduce((n, r) => n + r.problems.length, 0);
  const summary = [
    ran.length ? `Ran migrations ${ran.join(", ")}.` : "",
    auto.moved.length ? `Moved to the database: ${auto.moved.join(", ")}.` : "",
    auto.skipped.length ? `Couldn't move: ${auto.skipped.join("; ")}.` : "",
    `Copied ${results.length} of ${DB_TABLES.length - back.length} tables (${rows.toLocaleString("en-US")} rows) from the Sheet to the database.`,
    back.length ? `Refreshed the Sheet copy of ${back.join(", ")} (they live in the database).` : "",
    problems ? `${problems} value${problems === 1 ? "" : "s"} didn't fit their column type (left empty).` : "",
    failed.length ? `Failed: ${failed.join("; ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  if (failed.length === DB_TABLES.length) throw new Error(summary);
  return { summary, results };
}

/** Row counts per table in Postgres (null when the table isn't there yet). */
export async function pgCounts(db: Queryable): Promise<Record<string, { rows: number; copiedAt: string | null } | null>> {
  const out: Record<string, { rows: number; copiedAt: string | null } | null> = {};
  for (const t of DB_TABLES) {
    try {
      const r = await db.query<{ n: string; at: Date | null }>(`select count(*) as n, max(${q(META.copied)}) as at from ${q(pgTable(t))}`);
      out[t.name] = { rows: Number(r.rows[0].n), copiedAt: r.rows[0].at ? new Date(r.rows[0].at).toISOString() : null };
    } catch {
      out[t.name] = null;
    }
  }
  return out;
}
