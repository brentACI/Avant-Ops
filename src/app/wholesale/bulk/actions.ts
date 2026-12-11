"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { getDeskMail } from "@/lib/services";
import { saveRecord } from "@/lib/records";
import { todayIso } from "@/lib/forms";
import { reportTimeZone } from "@/lib/reports";
import { addNote } from "@/lib/sales";
import { fillTemplate, shopEmail } from "@/lib/outreach-email";
import { shops } from "@/schema/db";
import { sendSampleAction } from "../actions";

export interface BulkResult {
  ok: boolean;
  message: string;
  details?: string[];
}

const ids = (form: FormData) => [...new Set(form.getAll("id").map(String).filter(Boolean))];

/**
 * Creates one Gmail draft per ticked shop (nothing is sent): the template with the buyer's first
 * name and the shop name filled in. Shops without an email are skipped. Adds a note on each shop.
 */
export async function createOutreachDrafts(_prev: BulkResult | null, form: FormData): Promise<BulkResult> {
  const user = await getCurrentUser("outreach.edit");
  if (!user) return { ok: false, message: "Your role can't change shops. Ask an Avant HQ admin." };
  if (form.get("confirm") !== "yes") return { ok: false, message: "Confirm first." };
  const subject = String(form.get("subject") ?? "").trim();
  const body = String(form.get("body") ?? "").trim();
  if (!subject || !body) return { ok: false, message: "Write a subject and a message first." };
  const want = new Set(ids(form));
  const db = getDb();
  const mail = getDeskMail();
  const today = todayIso(reportTimeZone());
  const details: string[] = [];
  let made = 0;
  let url = "";
  for (const shop of (await db.readTable(shops)).filter((r) => want.has(String(r.values.id)))) {
    const to = shopEmail(shop.values);
    if (!to) {
      details.push(`${shop.values.name}: no email, skipped.`);
      continue;
    }
    try {
      const d = await mail.draft({ to: [to], subject: fillTemplate(subject, shop.values), body: fillTemplate(body, shop.values) });
      url = d.url;
      made++;
      await saveRecord(db, user.email, shops, shop, { notes: addNote(shop.values.notes, `${today} ${user.email.split("@")[0]}: outreach email drafted in Gmail`) }).catch(() => null);
    } catch (e) {
      details.push(`${shop.values.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  refresh();
  return {
    ok: details.length === 0,
    message: `Created ${made} Gmail draft${made === 1 ? "" : "s"}. Nothing was sent: review and send them from Gmail Drafts${url ? ` (${url})` : ""}. Then log the touch on each shop, or set their status to Cold Email Sent.`,
    details,
  };
}

/** Sends a sample box to each ticked shop, one after another, with the same checks as the shop page. */
export async function sendSampleBoxes(_prev: BulkResult | null, form: FormData): Promise<BulkResult> {
  const user = await getCurrentUser("outreach.edit");
  if (!user) return { ok: false, message: "Your role can't change shops. Ask an Avant HQ admin." };
  if (form.get("confirm") !== "yes") return { ok: false, message: "Confirm first." };
  const details: string[] = [];
  let sent = 0;
  for (const id of ids(form)) {
    const f = new FormData();
    f.set("id", id);
    const r = await sendSampleAction(null, f);
    if (r.ok) sent++;
    details.push(`${id}: ${r.message}`);
  }
  refresh();
  return { ok: sent === ids(form).length, message: `Sent ${sent} sample box${sent === 1 ? "" : "es"}.`, details };
}
