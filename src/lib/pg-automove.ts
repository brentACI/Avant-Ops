/**
 * Every table lives in Postgres, with no clicks (Brent, 2026-12-11: "I don't want to have to be manually
 * updating sheets or databases"). Any table not routed to the database yet, a brand-new one from a deploy
 * or one left in the Sheet, is copied and moved automatically: on the first database use after each server
 * start, and before the morning database copy. A new table has no Sheet tab, so it's simply created in
 * Postgres (and its read-only Sheet copy follows). A table whose Sheet values don't fit stays and is listed.
 */
import type { Pool } from "pg";
import { DB_TABLES } from "@/schema/db";
import type { SheetsDb } from "./sheets";
import { prepareSwitchToDatabase } from "./pg-mirror";
import { readRouting, writeRouting } from "./pg-routing";

export interface MoveResult {
  moved: string[];
  skipped: string[];
}

/** Users and Settings last: sign-in and every page read them. */
const last = (n: string) => (n === "Settings" ? 2 : n === "Users" ? 1 : 0);

export async function moveRemainingTables(pool: Pool, sheets: SheetsDb, by: string, legacy: () => Promise<string>): Promise<MoveResult> {
  const names = await readRouting(pool, legacy);
  const todo = DB_TABLES.filter((t) => !names.has(t.name)).sort((a, b) => last(a.name) - last(b.name));
  const moved: string[] = [];
  const skipped: string[] = [];
  for (const t of todo) {
    try {
      await prepareSwitchToDatabase(pool, sheets, t);
      names.add(t.name);
      // Saved after each table, so a later failure doesn't undo the ones that moved.
      await writeRouting(pool, names, by);
      moved.push(t.tab);
    } catch (e) {
      skipped.push(`${t.tab} (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  return { moved, skipped };
}

let once: Promise<MoveResult> | null = null;
/** Once per server start; a failure (e.g. the database was down) is retried on the next call. */
export function autoMoveOnce(pool: Pool, sheets: SheetsDb, legacy: () => Promise<string>): Promise<MoveResult> {
  once ??= moveRemainingTables(pool, sheets, "automatic (HQ)", legacy)
    .then((r) => {
      if (r.moved.length) console.log(`Moved to the database automatically: ${r.moved.join(", ")}`);
      if (r.skipped.length) console.error(`Couldn't move to the database: ${r.skipped.join("; ")}`);
      return r;
    })
    .catch((e) => {
      once = null;
      console.error("Automatic table move failed:", e);
      return { moved: [], skipped: [] };
    });
  return once;
}
