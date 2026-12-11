"use server";

import { refresh } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { getSheetsOnlyDb, tableSources } from "@/lib/sheets";
import { getPool } from "@/lib/pg";
import { compareTable, prepareSwitchToDatabase, prepareSwitchToSheet } from "@/lib/pg-mirror";
import { parseDbTables } from "@/lib/pg-transport";
import { readSettings, setSetting } from "@/lib/records";
import { DB_TABLES } from "@/schema/db";

export interface SwitchResult {
  ok: boolean;
  message: string;
}

/**
 * Moves one table between the Sheet and the database (roadmap 22). To the database: a fresh copy,
 * rows lined up, then the switch. Back to the Sheet: the Sheet is rewritten from the database first.
 * The choice is the "db.tables" setting, logged in the Change Log like any setting.
 */
export async function switchTable(_prev: SwitchResult | null, form: FormData): Promise<SwitchResult> {
  const user = await getCurrentUser("settings.edit");
  if (!user) return { ok: false, message: "Only admins can move tables." };
  const t = DB_TABLES.find((x) => x.name === form.get("table"));
  const to = form.get("to");
  if (!t || (to !== "database" && to !== "sheet")) return { ok: false, message: "Unknown table." };
  if (t.name === "Settings") return { ok: false, message: "Settings stays in the Sheet (it says which tables moved)." };
  const sheets = getSheetsOnlyDb();
  try {
    const pool = await getPool();
    const { values, records } = await readSettings(sheets);
    const current = values["db.tables"] ?? "";
    const names = parseDbTables(current);
    if (to === "database") {
      if (names.has(t.name)) return { ok: true, message: `${t.tab} already lives in the database.` };
      const res = await prepareSwitchToDatabase(pool, sheets, t);
      names.add(t.name);
      await setSetting(sheets, user.email, "db.tables", [...names].join(", "), current, records);
      tableSources.clear();
      refresh();
      return { ok: true, message: `${t.tab} now lives in the database (${res.rows} rows). The Sheet keeps an up-to-date copy. Other open sessions follow within 30 seconds.` };
    }
    if (!names.has(t.name)) return { ok: true, message: `${t.tab} already lives in the Sheet.` };
    await prepareSwitchToSheet(pool, sheets, t);
    names.delete(t.name);
    await setSetting(sheets, user.email, "db.tables", [...names].join(", "), current, records);
    tableSources.clear();
    refresh();
    return { ok: true, message: `${t.tab} is back in the Sheet, with everything saved in the database copied over first.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * "Copy, compare and move all": one click for every table still in the Sheet. Each table is copied fresh,
 * checked value by value, and moved only if everything matches; the rest stay in the Sheet and are listed. Users
 * goes last (sign-in reads it). Settings always stays in the Sheet.
 */
export async function moveAllTables(_prev: SwitchResult | null, form: FormData): Promise<SwitchResult> {
  const user = await getCurrentUser("settings.edit");
  if (!user) return { ok: false, message: "Only admins can move tables." };
  if (form.get("confirm") !== "yes") return { ok: false, message: "Confirm first." };
  const sheets = getSheetsOnlyDb();
  const moved: string[] = [];
  const skipped: string[] = [];
  let names = new Set<string>();
  let current = "";
  let records: Awaited<ReturnType<typeof readSettings>>["records"] = [];
  let failure = "";
  try {
    const pool = await getPool();
    const settings = await readSettings(sheets);
    current = settings.values["db.tables"] ?? "";
    records = settings.records;
    names = parseDbTables(current);
    const todo = DB_TABLES.filter((t) => t.name !== "Settings" && !names.has(t.name)).sort((a, b) => Number(a.name === "Users") - Number(b.name === "Users"));
    for (const t of todo) {
      try {
        // Fresh copy first (so the values line up), then a value-by-value check, then the switch.
        await prepareSwitchToDatabase(pool, sheets, t);
        const c = await compareTable(pool, sheets, t);
        if (c.differences > 0) {
          skipped.push(`${t.tab} (${c.differences} difference${c.differences === 1 ? "" : "s"} after copying, e.g. ${c.examples[0]})`);
          continue;
        }
        names.add(t.name);
        moved.push(t.tab);
      } catch (e) {
        skipped.push(`${t.tab} (${e instanceof Error ? e.message : String(e)})`);
      }
    }
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  }
  if (moved.length) {
    await setSetting(sheets, user.email, "db.tables", [...names].join(", "), current, records);
    tableSources.clear();
    refresh();
  }
  const parts = [
    moved.length ? `Moved ${moved.length} table${moved.length === 1 ? "" : "s"} to the database.` : "Nothing moved.",
    skipped.length ? `Stayed in the Sheet: ${skipped.join("; ")}.` : "",
    failure ? `Stopped: ${failure}` : "",
  ];
  return { ok: !failure && !skipped.length, message: parts.filter(Boolean).join(" ") };
}
