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
    await inTransaction(pool, async (c) => {
      await c.query(m.sql);
      await c.query(`insert into ${q(MIGRATIONS_TABLE)} (id) values ($1)`, [m.id]);
    });
    ran.push(m.id);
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

/** Migrations, then a fresh copy of every table. One summary line for the Jobs page. */
export async function mirrorAll(pool: Pool, sheets: SheetsDb): Promise<{ summary: string; results: CopyResult[] }> {
  const ran = await migrate(pool);
  const results: CopyResult[] = [];
  const failed: string[] = [];
  for (const t of DB_TABLES) {
    try {
      results.push(await copyTable(pool, sheets, t));
    } catch (e) {
      failed.push(`${t.name} (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  const rows = results.reduce((n, r) => n + r.rows, 0);
  const problems = results.reduce((n, r) => n + r.problems.length, 0);
  const summary = [
    ran.length ? `Ran migrations ${ran.join(", ")}.` : "",
    `Copied ${results.length} of ${DB_TABLES.length} tables (${rows.toLocaleString("en-US")} rows) from the Sheet to the database.`,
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
