"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { planImport } from "@/lib/migrate";
import { readLegacy, writeImport } from "@/lib/legacy-import";
import { todayIso } from "@/lib/forms";
import { DB_TABLES } from "@/schema/db";

export interface ImportResult {
  ok: boolean;
  message: string;
  log?: string[];
}

/** Re-reads the old sheets, re-checks the plan, and writes it into the empty DB. */
export async function runImport(_prev: ImportResult | null, form: FormData): Promise<ImportResult> {
  const user = await getCurrentUser("import");
  if (!user) return { ok: false, message: "Your role doesn't allow this. Ask an Avant Ops admin." };
  if (form.get("confirm") !== "yes") return { ok: false, message: "Tick the box to confirm first." };

  try {
    const db = getDb();
    const plan = planImport(await readLegacy(db), todayIso());
    if (plan.errors.length) {
      return { ok: false, message: `Not imported. ${plan.errors.length} problem(s) to fix first; reload this page to see them.` };
    }
    const log = await writeImport(db, plan);
    refresh();
    return { ok: true, message: "Import finished.", log };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** Creates any missing DB tabs and puts an edit warning on every tab. Safe to run any time. */
export async function protectTabs(): Promise<ImportResult> {
  const user = await getCurrentUser("import");
  if (!user) return { ok: false, message: "Your role doesn't allow this. Ask an Avant Ops admin." };
  try {
    const db = getDb();
    const log = [...(await db.ensureTables(DB_TABLES)), ...(await db.protectTables(DB_TABLES))];
    return { ok: true, message: "Every tab now asks before a hand edit.", log };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
