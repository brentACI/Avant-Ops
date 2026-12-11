"use server";

import { refresh } from "next/cache";
import { myGmail } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getAsk, getDeskMail, isDemo } from "@/lib/services";
import { GmailDesk, type CsMail } from "@/lib/cs/gmail";
import { signerFor, signReply } from "@/lib/cs/signature";
import { readCsSettings } from "@/lib/cs/store";
import { BUCKETS, SNOOZED_LABEL, SNOOZE_DAYS, changedInGmail, readMyGmail, remindAtFor, type Bucket } from "@/lib/my-gmail";
import { runMyGmail } from "@/lib/my-gmail-run";
import { myGmailOwner } from "@/lib/my-gmail-owner";

export interface ActionResult {
  ok: boolean;
  message: string;
}

const NOT_YOURS: ActionResult = { ok: false, message: "My Gmail is only for the owner of this mailbox." };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));


/** Replies go out from the mailbox itself (not the support@ alias), signed with the owner's name. */
async function ownMail(email: string): Promise<CsMail> {
  if (isDemo()) return getDeskMail();
  const signer = await signerFor(getDb(), email).catch(() => ({ name: undefined }) as { name?: string });
  return new GmailDesk(undefined, signer.name || "Avant Climbing", "");
}

async function item(threadId: string) {
  const db = getDb();
  const it = (await readMyGmail(db)).find((i) => i.threadId === threadId);
  if (!it?.record) throw new Error("That email isn't in My Gmail anymore.");
  return { db, it, record: it.record };
}

export async function checkMyGmailAction(): Promise<ActionResult> {
  const user = await myGmailOwner();
  if (!user) return NOT_YOURS;
  try {
    const summary = await runMyGmail(getDb(), getDeskMail(), getAsk());
    refresh();
    return { ok: true, message: summary };
  } catch (e) {
    return { ok: false, message: `Couldn't check Gmail: ${msg(e)}` };
  }
}

/** Archive in Gmail (only if nothing changed there since it was sorted). */
export async function archiveMyGmailAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await myGmailOwner();
  if (!user) return NOT_YOURS;
  try {
    const { db, it, record } = await item(String(form.get("threadId") ?? ""));
    const mail = getDeskMail();
    const why = await changedInGmail(mail, it);
    if (why) return { ok: false, message: why };
    await mail.archive(it.threadId);
    await db.updateFields(myGmail, record, { status: "done", doneNote: "Archived from HQ", updatedAt: new Date().toISOString() });
    refresh();
    return { ok: true, message: "Archived." };
  } catch (e) {
    return { ok: false, message: `Couldn't archive: ${msg(e)}` };
  }
}

/** Remind me later: archive in Gmail (labeled "HQ snoozed") and bring it back to the inbox in 1, 7 or 30 days. */
export async function snoozeMyGmailAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await myGmailOwner();
  if (!user) return NOT_YOURS;
  const days = Number(form.get("days"));
  if (!(SNOOZE_DAYS as readonly number[]).includes(days)) return { ok: false, message: "Pick 1 day, 1 week or 1 month." };
  try {
    const { db, it, record } = await item(String(form.get("threadId") ?? ""));
    const mail = getDeskMail();
    const why = await changedInGmail(mail, it);
    if (why) return { ok: false, message: why };
    const remindAt = remindAtFor(new Date(), days);
    await mail.label(it.threadId, SNOOZED_LABEL);
    await mail.archive(it.threadId);
    const when = new Date(remindAt).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric" });
    await db.updateFields(myGmail, record, { status: "snoozed", remindAt, doneNote: `Remind me ${when}`, updatedAt: new Date().toISOString() });
    refresh();
    return { ok: true, message: `Archived. It comes back to your inbox ${when}, 7 AM.` };
  } catch (e) {
    return { ok: false, message: `Couldn't snooze: ${msg(e)}` };
  }
}

/** End a snooze now: back in the Gmail inbox and open here. */
export async function unsnoozeMyGmailAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await myGmailOwner();
  if (!user) return NOT_YOURS;
  try {
    const { db, it, record } = await item(String(form.get("threadId") ?? ""));
    if (it.status !== "snoozed") return { ok: false, message: "It isn't snoozed." };
    await getDeskMail().unarchive(it.threadId);
    await db.updateFields(myGmail, record, { status: "open", remindAt: "", doneNote: "", updatedAt: new Date().toISOString() });
    refresh();
    return { ok: true, message: "Back in your inbox." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Clear it from My Gmail only; Gmail isn't touched. */
export async function hideMyGmailAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await myGmailOwner();
  if (!user) return NOT_YOURS;
  try {
    const { db, record } = await item(String(form.get("threadId") ?? ""));
    await db.updateFields(myGmail, record, { status: "done", doneNote: "Cleared in HQ (Gmail unchanged)", updatedAt: new Date().toISOString() });
    refresh();
    return { ok: true, message: "Cleared here. Gmail is unchanged." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Move to another bucket (Claude got it wrong). */
export async function moveMyGmailAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await myGmailOwner();
  if (!user) return NOT_YOURS;
  const bucket = String(form.get("bucket") ?? "") as Bucket;
  if (!BUCKETS.includes(bucket)) return { ok: false, message: "Unknown bucket." };
  try {
    const { db, record } = await item(String(form.get("threadId") ?? ""));
    await db.updateFields(myGmail, record, { bucket, updatedAt: new Date().toISOString() });
    refresh();
    return { ok: true, message: `Moved to ${bucket}.` };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/**
 * Reply: send it (then archive), or save it as a Gmail draft. Refused if the thread changed in Gmail.
 * The reply goes to the sender (Reply-To if set), in the same thread.
 */
export async function replyMyGmailAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await myGmailOwner();
  if (!user) return NOT_YOURS;
  const body = String(form.get("body") ?? "").replace(/\s*—\s*/g, ", ").trim();
  const mode = form.get("mode") === "send" ? "send" : "draft";
  if (!body) return { ok: false, message: "Write the reply first." };
  try {
    const { db, it, record } = await item(String(form.get("threadId") ?? ""));
    const desk = getDeskMail();
    const why = await changedInGmail(desk, it);
    if (why) return { ok: false, message: why };
    const last = (await desk.thread(it.threadId)).at(-1)!;
    const to = (last.replyTo || last.from).match(/[^\s<>,;"]+@[^\s<>,;"]+/)?.[0];
    if (!to) return { ok: false, message: "Couldn't find who to reply to. Reply in Gmail instead." };
    const subject = /^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`;
    const mail = await ownMail(user.email);
    const { signature } = await readCsSettings(db);
    const signed = signReply(body, signature, await signerFor(db, user.email));
    const now = new Date().toISOString();
    if (mode === "draft") {
      await mail.draft({ to: [to], subject, body: signed, replyToMessageId: last.id });
      await db.updateFields(myGmail, record, { draft: body, updatedAt: now });
      refresh();
      return { ok: true, message: `Saved as a draft in Gmail, to ${to}.` };
    }
    await mail.send({ to: [to], subject, body: signed, replyToMessageId: last.id });
    await desk.archive(it.threadId);
    await db.updateFields(myGmail, record, { status: "done", draft: body, doneNote: "Replied from HQ", updatedAt: now });
    refresh();
    return { ok: true, message: `Sent to ${to} and archived.` };
  } catch (e) {
    return { ok: false, message: `Couldn't ${mode === "send" ? "send" : "save the draft"}: ${msg(e)}` };
  }
}
