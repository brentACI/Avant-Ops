"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { marketingWeekly } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { createRecords, saveRecord } from "@/lib/records";
import { INVALID, parseInput, todayIso } from "@/lib/forms";
import { getMailer } from "@/lib/services";
import { parseRecipients, reportTimeZone } from "@/lib/reports";
import { loadMarketing, shopifyWeek } from "@/lib/marketing-data";
import { currentEntryWeek, derive, ENTERED_FIELDS, mdWeeklyCost, monthlyBonus, summaryEmailHtml, weekLabel, weekMonth, weekStartOf } from "@/lib/marketing";

const back = (msg: string, kind: "ok" | "error" = "ok"): never => redirect(`/marketing?${kind}=${encodeURIComponent(msg)}`);
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Saves Marketing's numbers for a week ("Save draft"), or saves and submits it ("Submit week").
 * Submitting fetches the Shopify numbers fresh, freezes the MD cost, locks the row, and emails
 * the summary to Settings → Marketing → recipients. A submitted week can't be changed until an
 * admin reopens it.
 */
export async function saveWeek(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return back("You don't have access to enter marketing numbers.", "error");
  const weekStart = String(form.get("weekStart") ?? "");
  const submit = form.get("intent") === "submit";
  const today = todayIso(reportTimeZone());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart) || weekStartOf(weekStart) !== weekStart || weekStart > currentEntryWeek(today)) {
    return back("That week can't be entered yet.", "error");
  }
  const changes: Record<string, CellValue> = {};
  for (const f of ENTERED_FIELDS) {
    const v = parseInput("number", String(form.get(f.key) ?? ""));
    if (v === INVALID) return back(`${f.label} must be a number.`, "error");
    changes[f.key] = v;
  }
  changes.notes = String(form.get("notes") ?? "").trim() || null;
  if (submit) {
    const missing = ENTERED_FIELDS.filter((f) => changes[f.key] === null).map((f) => f.label);
    if (missing.length) return back(`Fill in every number before submitting (0 is fine): ${missing.join(", ")}.`, "error");
  }

  const db = getDb();
  let warning = "";
  try {
    await db.ensureTables([marketingWeekly]);
    const { rows, settings } = await loadMarketing(db);
    const existing = rows.find((r) => r.values.weekStart === weekStart);
    if (existing?.values.submittedAt) return back(`${weekLabel(weekStart)} is already submitted. Reopen it from the history table first.`, "error");
    try {
      Object.assign(changes, await shopifyWeek(weekStart, settings));
    } catch (e) {
      if (submit && existing?.values.retailSales == null) return back(`Couldn't get this week's sales from Shopify, so it wasn't submitted: ${msg(e)}`, "error");
      warning = ` Shopify numbers weren't refreshed: ${msg(e)}`;
    }
    if (submit) {
      changes.mdCost = mdWeeklyCost(settings);
      changes.submittedAt = new Date().toISOString();
      changes.submittedBy = user.email;
    }
    if (existing) await saveRecord(db, user.email, marketingWeekly, existing, changes);
    else await createRecords(db, user.email, marketingWeekly, [{ weekStart, ...changes }]);

    if (submit) {
      const to = parseRecipients(settings["marketing.summaryTo"] ?? "");
      if (!to.length) {
        warning += " No summary was emailed: add recipients in Settings → Marketing.";
      } else {
        const row = { ...(existing?.values ?? {}), weekStart, ...changes };
        const others = rows.filter((r) => r.values.weekStart !== weekStart).map((r) => r.values);
        const month = monthlyBonus([...others, row], changes.mdCost as number).find((m) => m.month === weekMonth(weekStart));
        try {
          await getMailer().send({
            to,
            subject: `Avant Climbing – Marketing weekly summary (${weekLabel(weekStart)})`,
            html: summaryEmailHtml(row, derive(row, changes.mdCost as number), month, user.name || user.email, process.env.APP_URL),
          });
        } catch (e) {
          warning += ` The summary email failed: ${msg(e)}`;
        }
      }
    }
  } catch (e) {
    return back(`Couldn't save: ${msg(e)}`, "error");
  }
  refresh(); // the menu badge too
  back(`${submit ? "Submitted" : "Saved"} ${weekLabel(weekStart)}.${warning}`, warning ? "error" : "ok");
}

export interface EditResult {
  ok: boolean;
  message: string;
}

/**
 * Admins fix a submitted week in place, from a pop-up on the history table (Brent, 2026-12-11:
 * reopening was unclear; it should be a quick edit). The week stays submitted, the frozen MD cost
 * stays, no email goes out, and every change is in the Change Log.
 */
export async function editWeek(_prev: EditResult | null, form: FormData): Promise<EditResult> {
  const user = await getCurrentUser("settings.edit");
  if (!user) return { ok: false, message: "Only admins can edit a submitted week." };
  const weekStart = String(form.get("weekStart") ?? "");
  const changes: Record<string, CellValue> = {};
  for (const f of ENTERED_FIELDS) {
    const v = parseInput("number", String(form.get(f.key) ?? ""));
    if (v === INVALID) return { ok: false, message: `${f.label} must be a number.` };
    if (v === null) return { ok: false, message: `${f.label} can't be blank on a submitted week (0 is fine).` };
    changes[f.key] = v;
  }
  changes.notes = String(form.get("notes") ?? "").trim() || null;
  const db = getDb();
  try {
    const { rows } = await loadMarketing(db);
    const row = rows.find((r) => r.values.weekStart === weekStart);
    if (!row) return { ok: false, message: "That week isn't in the sheet anymore." };
    const changed = Object.fromEntries(Object.entries(changes).filter(([k, v]) => (row.values[k] ?? null) !== v));
    if (!Object.keys(changed).length) return { ok: true, message: "No changes." };
    await saveRecord(db, user.email, marketingWeekly, row, changed);
  } catch (e) {
    return { ok: false, message: `Couldn't save: ${msg(e)}` };
  }
  refresh();
  return { ok: true, message: `Saved ${weekLabel(weekStart)}.` };
}

/**
 * Reopens a submitted week (Brent, 2026-12-11: Marketing may reopen, with a warning). The week goes
 * back to Draft so it can be corrected and submitted again; the old submission stays in the Change Log.
 */
export async function reopenWeek(_prev: EditResult | null, form: FormData): Promise<EditResult> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return { ok: false, message: "You don't have access to change marketing weeks." };
  if (form.get("confirm") !== "yes") return { ok: false, message: "Confirm first." };
  const weekStart = String(form.get("weekStart") ?? "");
  const db = getDb();
  try {
    const { rows } = await loadMarketing(db);
    const existing = rows.find((r) => r.values.weekStart === weekStart);
    if (!existing) return { ok: false, message: "That week isn't in the list." };
    if (!existing.values.submittedAt) return { ok: true, message: "That week is already open." };
    await saveRecord(db, user.email, marketingWeekly, existing, { submittedAt: null, submittedBy: null });
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
  refresh();
  return { ok: true, message: `${weekLabel(weekStart)} is open again. Fix it above and submit it again.` };
}
