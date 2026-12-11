"use server";

import { refresh } from "next/cache";
import { monthlyReports } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { readSettings } from "@/lib/records";
import { getAsk, getMailer, getShopify } from "@/lib/services";
import { fetchCustomerIdsWithTag } from "@/lib/shopify";
import { parseRecipients, reportTimeZone } from "@/lib/reports";
import {
  MONTH_RE,
  TAKEAWAYS_SYSTEM,
  buildMonthlyReport,
  monthLabel,
  monthlyEmailHtml,
  parseTakeaways,
  readMonthlyReports,
  takeawaysPrompt,
} from "@/lib/monthly-report";

export interface ActionResult {
  ok: boolean;
  message: string;
}

const NO_ROLE: ActionResult = { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function monthOf(form: FormData): string {
  const m = String(form.get("month") ?? "");
  if (!MONTH_RE.test(m)) throw new Error("Pick a month first.");
  return m;
}

/** Build or refresh a month's Draft from Shopify. */
export async function buildMonthlyAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (!(await getCurrentUser("finance.edit"))) return NO_ROLE;
  try {
    const month = monthOf(form);
    const db = getDb();
    const s = (await readSettings(db)).values;
    const shopify = getShopify();
    const wholesaleIds = await fetchCustomerIdsWithTag(shopify, s["shopify.wholesaleTag"]);
    const data = await buildMonthlyReport({ db, shopify, month, wholesaleIds, categories: s["report.categories"], tz: reportTimeZone() });
    refresh();
    return { ok: true, message: `${monthLabel(month)} built from Shopify: ${data.retail.orders} retail orders, ${data.products.length} products.` };
  } catch (e) {
    return { ok: false, message: `Couldn't build the report: ${msg(e)}` };
  }
}

async function draftRow(month: string) {
  const db = getDb();
  const all = await readMonthlyReports(db);
  const row = all.find((r) => r.month === month);
  if (!row) throw new Error(`Build ${monthLabel(month)} first.`);
  return { db, row, all };
}

/** Save Brent's edited key takeaways (Draft only). */
export async function saveTakeawaysAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (!(await getCurrentUser("finance.edit"))) return NO_ROLE;
  try {
    const month = monthOf(form);
    const { db, row } = await draftRow(month);
    if (row.status === "Final") return { ok: false, message: `${monthLabel(month)} is final. Reopen it to change the takeaways.` };
    await db.updateFields(monthlyReports, row.record, { takeaways: String(form.get("takeaways") ?? "").replace(/\s*—\s*/g, ", ").trim() });
    refresh();
    return { ok: true, message: "Takeaways saved." };
  } catch (e) {
    return { ok: false, message: `Couldn't save: ${msg(e)}` };
  }
}

/** Claude drafts the key takeaways from the month's numbers (replaces the current text). */
export async function draftTakeawaysAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (!(await getCurrentUser("finance.edit"))) return NO_ROLE;
  try {
    const month = monthOf(form);
    const { db, row, all } = await draftRow(month);
    if (row.status === "Final") return { ok: false, message: `${monthLabel(month)} is final.` };
    if (!row.data) return { ok: false, message: "Build the numbers first." };
    const previous = all.find((r) => r.month < month && r.status === "Final" && r.takeaways.trim());
    const takeaways = parseTakeaways(await getAsk()(TAKEAWAYS_SYSTEM, takeawaysPrompt(row.data, previous)));
    await db.updateFields(monthlyReports, row.record, { takeaways });
    refresh();
    return { ok: true, message: "Claude drafted the takeaways. Edit them, then save." };
  } catch (e) {
    return { ok: false, message: `Claude couldn't draft them: ${msg(e)}` };
  }
}

/** Freeze the month and email it to Settings → Monthly report recipients. */
export async function finalizeMonthlyAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return NO_ROLE;
  if (form.get("confirm") !== "yes") return { ok: false, message: "Confirm first." };
  try {
    const month = monthOf(form);
    const { db, row } = await draftRow(month);
    if (row.status === "Final") return { ok: false, message: `${monthLabel(month)} is already final.` };
    if (!row.data) return { ok: false, message: "Build the numbers first." };
    const takeaways = form.has("takeaways") ? String(form.get("takeaways") ?? "").replace(/\s*—\s*/g, ", ").trim() : row.takeaways;
    const to = parseRecipients((await readSettings(db)).values["report.monthlyTo"] ?? "");
    let note = "Not emailed: add recipients in Settings → Automated reports → Monthly report.";
    if (to.length) {
      await getMailer().send({ to, subject: `Avant Climbing: ${monthLabel(month)} report`, html: monthlyEmailHtml(row.data, takeaways, process.env.APP_URL) });
      note = `Emailed to ${to.join(", ")}.`;
    }
    await db.updateFields(monthlyReports, row.record, {
      status: "Final",
      takeaways,
      finalizedAt: new Date().toISOString(),
      finalizedBy: user.name ?? user.email,
      emailedTo: to.join(", "),
    });
    refresh();
    return { ok: true, message: `${monthLabel(month)} is final. ${note}` };
  } catch (e) {
    return { ok: false, message: `Couldn't finish the report: ${msg(e)}` };
  }
}

/** Admins only: unfreeze a final month (for a correction). It isn't emailed again until marked final. */
export async function reopenMonthlyAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (!(await getCurrentUser("settings.edit"))) return { ok: false, message: "Only an admin can reopen a final report." };
  if (form.get("confirm") !== "yes") return { ok: false, message: "Confirm first." };
  try {
    const month = monthOf(form);
    const { db, row } = await draftRow(month);
    await db.updateFields(monthlyReports, row.record, { status: "Draft", finalizedAt: "", finalizedBy: "" });
    refresh();
    return { ok: true, message: `${monthLabel(month)} is a draft again.` };
  } catch (e) {
    return { ok: false, message: `Couldn't reopen: ${msg(e)}` };
  }
}
