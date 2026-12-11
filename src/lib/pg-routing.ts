/**
 * Which tables live in Postgres, stored in Postgres itself (table "db_routing", one row), so every
 * table can move, Settings included, and the Sheet becomes a pure mirror: hand edits there are
 * overwritten from the database and never read back.
 *
 * Until 2026-12-11 the list was the "db.tables" setting in the Sheet's Settings tab. The first read
 * copies that list over once (bootstrap), then the Sheet is never consulted for routing again.
 */
import type { Queryable } from "./pg-mirror";
import { parseDbTables } from "./pg-transport";

export const ROUTING_SQL = `
create table if not exists "db_routing" (
  "key" text primary key,
  "value" text not null default '',
  "updated_at" timestamptz not null default now(),
  "updated_by" text
);`;

/** The names of the tables that live in Postgres. `legacy` reads the old Sheet setting, only on first use. */
export async function readRouting(db: Queryable, legacy: () => Promise<string>): Promise<Set<string>> {
  await db.query(ROUTING_SQL);
  const r = await db.query<{ value: string }>(`select "value" from "db_routing" where "key" = 'tables'`);
  if (r.rows.length) return parseDbTables(r.rows[0].value);
  const names = parseDbTables(await legacy());
  await db.query(`insert into "db_routing" ("key", "value", "updated_by") values ('tables', $1, 'copied from the Sheet setting') on conflict ("key") do nothing`, [[...names].join(", ")]);
  return names;
}

export async function writeRouting(db: Queryable, names: Set<string>, by: string): Promise<void> {
  await db.query(
    `insert into "db_routing" ("key", "value", "updated_at", "updated_by") values ('tables', $1, now(), $2)
     on conflict ("key") do update set "value" = excluded."value", "updated_at" = now(), "updated_by" = excluded."updated_by"`,
    [[...names].join(", "), by],
  );
}
