"use server";

import { refresh } from "next/cache";
import { getAppUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { writePref } from "@/lib/prefs";
import { driveLister, folderIdOf } from "@/lib/production-docs";
import { applyTidy, moveWriter, TIDY_OWNER, TIDY_PREF, type TidyStep } from "@/lib/docs-tidy";
import { clearDocsCache } from "@/lib/docs-cache";
import plan from "@/data/docs-tidy-plan.json";

export interface TidyResult {
  ok: boolean;
  message: string;
}

/** The one-time Production Documents tidy, from Brent's pop-up. */
export async function applyDocsTidy(): Promise<TidyResult> {
  const user = await getAppUser().catch(() => null);
  if (!user || user.email.toLowerCase() !== TIDY_OWNER) return { ok: false, message: "Only Brent can run this." };
  const db = getDb();
  try {
    const { values: settings } = await readSettings(db);
    const root = folderIdOf(settings["products.docsFolder"] ?? "");
    if (!root) return { ok: false, message: "Set the Production Documents folder in Settings → Products first." };
    const r = await applyTidy(root, plan as TidyStep[], driveLister(), moveWriter());
    clearDocsCache();
    await writePref(db, user.email, TIDY_PREF, `${new Date().toISOString()} done ${r.done.length}, skipped ${r.skipped.length}`);
    refresh();
    return { ok: true, message: `Done: ${r.done.length} renames and moves${r.skipped.length ? `; skipped ${r.skipped.length} that had moved since (${r.skipped.slice(0, 5).join("; ")}${r.skipped.length > 5 ? "…" : ""})` : ""}. Nothing was deleted.` };
  } catch (e) {
    clearDocsCache();
    return { ok: false, message: `Stopped partway: ${e instanceof Error ? e.message : String(e)}. Pressing Apply again picks up where it stopped.` };
  }
}

/** "Not now" hides the pop-up for good. */
export async function dismissDocsTidy(): Promise<void> {
  const user = await getAppUser().catch(() => null);
  if (!user || user.email.toLowerCase() !== TIDY_OWNER) return;
  await writePref(getDb(), user.email, TIDY_PREF, `${new Date().toISOString()} dismissed`);
  refresh();
}
