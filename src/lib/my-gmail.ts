/**
 * My Gmail: the inbox-zero desk for Brent's own mailbox (the desk mailbox, CS_MAILBOX / MAIL_FROM).
 * Every inbox thread gets a bucket and a suggested next step from Claude:
 * - Needs you: a reply, decision or payment (with a drafted reply when that's the step)
 * - FYI: worth knowing, nothing to do
 * - Filtered: confirmations, receipts, shipping notices, newsletters, notifications (archived in Gmail
 *   only when Settings → My Gmail → auto-archive is on; off by default for the first week)
 *
 * Gmail always wins, and archived = handled (Brent's rule: the inbox is his to-do list, so a thread he
 * replied to but kept in the inbox is still on the list). Each check re-reads the inbox: a thread he
 * archived, deleted or moved in Gmail is marked done and never touched again; a thread with a new
 * message is looked at again. Before any action from the app (archive, send) the thread is re-read and the
 * action is refused if anything changed. Nothing is ever deleted, sent or marked spam on its own.
 * Customer service threads with a desk ticket stay on the CS desk.
 */
import { myGmail } from "@/schema/db";
import type { SheetsDb } from "./sheets";
import type { SheetRecord } from "@/schema/types";
import type { AskJson } from "./cs/claude";
import type { CsMail, ThreadMessage } from "./cs/gmail";
import { INBOX_PLAYBOOK } from "./my-gmail-playbook";

/** The whole inbox: Brent keeps it near zero and treats it as his to-do list (2026-12-11). */
export const MY_GMAIL_QUERY = "in:inbox";
export const FILTERED_LABEL = "HQ filtered";
export const SNOOZED_LABEL = "HQ snoozed";
export const SNOOZE_DAYS = [1, 7, 30] as const;
export const BUCKETS = ["Needs you", "FYI", "Filtered"] as const;
export type Bucket = (typeof BUCKETS)[number];

export interface MyGmailItem {
  threadId: string;
  status: "open" | "done" | "snoozed";
  bucket: Bucket;
  from: string;
  subject: string;
  summary: string;
  suggestion: string;
  draft: string;
  receivedAt: string;
  lastMessageId: string;
  doneNote: string;
  updatedAt: string;
  remindAt: string;
  record?: SheetRecord;
}

const str = (v: unknown, max = 2000) => String(v ?? "").trim().slice(0, max);
const emailOf = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();

export function toItem(r: SheetRecord): MyGmailItem {
  const v = r.values;
  const bucket = BUCKETS.includes(v.bucket as Bucket) ? (v.bucket as Bucket) : "Needs you";
  return {
    threadId: str(v.threadId),
    status: v.status === "done" ? "done" : v.status === "snoozed" ? "snoozed" : "open",
    bucket,
    from: str(v.from),
    subject: str(v.subject),
    summary: str(v.summary),
    suggestion: str(v.suggestion),
    draft: str(v.draft, 8000),
    receivedAt: str(v.receivedAt),
    lastMessageId: str(v.lastMessageId),
    doneNote: str(v.doneNote),
    updatedAt: str(v.updatedAt),
    remindAt: str(v.remindAt),
    record: r,
  };
}

export async function readMyGmail(db: SheetsDb): Promise<MyGmailItem[]> {
  return (await db.readTableIfExists(myGmail)).map(toItem).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
}

export const MY_GMAIL_SYSTEM = `You sort Brent's work inbox for MY GMAIL. Brent founded Avant Climbing (climbing gear, Shopify store, US and EU warehouses, wholesale shops, overseas factories).
Brent's inbox is his to-do list: a thread he replied to but kept may still need a follow-up from him, or may just be waiting on the other person (say so in the suggestion).
For the email thread given, answer ONLY with JSON:
{"bucket": "Needs you" | "FYI" | "Filtered", "summary": "one sentence: who wants what", "suggestion": "the next step Brent should take, short and concrete", "draft": "a reply in Brent's voice, or empty"}
Buckets:
- "Needs you": a real person or business expects a reply, decision, approval, payment or signature from Brent, or something is wrong (failed payment, account problem, deadline).
- "FYI": worth knowing but nothing to do (a vendor update, a report, a colleague's note).
- "Filtered": automated mail with no action: order or payment confirmations, receipts, shipping and delivery notices, sign-in alerts that Brent caused, newsletters, marketing, social notifications, calendar acceptances.
When unsure between buckets, pick the one that shows it to Brent more (Needs you over FYI over Filtered).
Draft a reply only when replying is the suggestion: short, warm, plain, first person. Don't sign it (the app adds Brent's signature). Never use em dashes.
Follow Brent's inbox playbook below for how he handles each kind of mail. Where it differs from the JSON format above, the JSON format wins. Customer service mail (orders, warranty, returns) is handled by the CS desk; if one reaches you, it is "Needs you" with the suggestion "Customer service: handle in the CS desk".

${INBOX_PLAYBOOK}`;

export function threadPrompt(msgs: ThreadMessage[]): string {
  const recent = msgs.slice(-4);
  return [
    `MY GMAIL thread "${recent.at(-1)?.subject ?? ""}" (${msgs.length} message${msgs.length === 1 ? "" : "s"}, oldest shown first):`,
    ...recent.map((m) => `--- From: ${m.from}\nTo: ${m.to}${m.cc ? `\nCc: ${m.cc}` : ""}\nDate: ${m.date}\n\n${m.text.slice(0, 4000)}`),
  ].join("\n\n");
}

export function parseVerdict(json: unknown): Pick<MyGmailItem, "bucket" | "summary" | "suggestion" | "draft"> {
  const o = (json ?? {}) as Record<string, unknown>;
  const bucket = BUCKETS.includes(o.bucket as Bucket) ? (o.bucket as Bucket) : "Needs you";
  const clean = (s: unknown, max: number) => str(s, max).replace(/\s*—\s*/g, ", ");
  return { bucket, summary: clean(o.summary, 400), suggestion: clean(o.suggestion, 400), draft: bucket === "Needs you" ? clean(o.draft, 6000) : "" };
}

/**
 * When a "Remind me later" comes due: 7 AM in the given time zone, that many days from now.
 */
export function remindAtFor(now: Date, days: number, timeZone = "America/Los_Angeles"): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now.getTime() + days * 86_400_000));
  const [y, m, d] = day.split("-").map(Number);
  const hourIn = (t: Date) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(t));
  // Try each UTC offset from -12 to +14 until 7 AM local lands on that day.
  for (let off = -14; off <= 12; off++) {
    const t = new Date(Date.UTC(y, m - 1, d, 7 + off));
    if (hourIn(t) === 7 && new Intl.DateTimeFormat("en-CA", { timeZone }).format(t) === day) return t.toISOString();
  }
  return new Date(Date.UTC(y, m - 1, d, 15)).toISOString();
}

/** Whether a thread is still in the inbox (any message labeled INBOX), archived, or gone (deleted). */
export async function inboxState(mail: CsMail, threadId: string): Promise<"inbox" | "archived" | "gone"> {
  const msgs = await mail.thread(threadId).catch(() => [] as ThreadMessage[]);
  if (!msgs.length || msgs.every((m) => m.labels.includes("TRASH"))) return "gone";
  return msgs.some((m) => m.labels.includes("INBOX")) ? "inbox" : "archived";
}

/** Last message sent by the mailbox owner (a reply from Gmail). */
const fromOwner = (m: ThreadMessage, owner: string) => emailOf(m.from) === owner.toLowerCase() || m.labels.includes("SENT");

export interface SyncDeps {
  db: SheetsDb;
  mail: CsMail;
  ask: AskJson;
  /** Threads the CS desk owns (they have a real ticket): left alone here. */
  csThreads: Set<string>;
  autoArchive: boolean;
  /** Vendor replies lane: proposes PO updates for mail from a vendor with open POs (lib/po-suggest). */
  vendorLane?: (threadId: string, msgs: ThreadMessage[]) => Promise<{ poNumber: string; count: number } | null>;
  max?: number;
  now?: Date;
}

/**
 * One check of the inbox. Reads Gmail first and only follows it: new threads are sorted, threads
 * Brent handled in Gmail are closed here, threads with new mail are sorted again.
 */
export async function syncMyGmail(deps: SyncDeps): Promise<string> {
  const { db, mail, ask } = deps;
  const now = (deps.now ?? new Date()).toISOString();
  await db.ensureTables([myGmail]);
  const items = await readMyGmail(db);
  const byThread = new Map(items.map((i) => [i.threadId, i]));
  const inbox = await mail.search(MY_GMAIL_QUERY, 150);
  const inInbox = new Set(inbox);
  let added = 0, resorted = 0, handled = 0, filtered = 0, archived = 0;
  const errors: string[] = [];

  // 0. Reminders that came due: back to the inbox (in Gmail too) and open here.
  let reminded = 0;
  for (const i of items) {
    if (i.status !== "snoozed" || !i.record || (i.remindAt && i.remindAt > now)) continue;
    try {
      const where = await inboxState(mail, i.threadId);
      if (where === "gone") {
        await db.updateFields(myGmail, i.record, { status: "done", doneNote: "Deleted in Gmail", remindAt: "", updatedAt: now });
        continue;
      }
      if (where === "archived") await mail.unarchive(i.threadId);
      await db.updateFields(myGmail, i.record, { status: "open", doneNote: "", remindAt: "", updatedAt: now });
      i.status = "open";
      inInbox.add(i.threadId);
      reminded++;
    } catch (e) {
      errors.push(`${i.threadId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 1. Open items no longer in the inbox: Brent archived, deleted or moved them in Gmail.
  //    (Checked on the thread itself, so an old thread still in the inbox isn't mistaken for archived.)
  for (const i of items) {
    if (i.status !== "open" || inInbox.has(i.threadId) || !i.record) continue;
    const where = await inboxState(mail, i.threadId);
    if (where !== "inbox") {
      await db.updateFields(myGmail, i.record, { status: "done", doneNote: where === "gone" ? "Deleted in Gmail" : "Archived in Gmail", updatedAt: now });
      handled++;
    }
  }

  // 2. Every inbox thread: new, changed, or answered in Gmail.
  let asked = 0;
  let poUpdates = 0;
  for (const threadId of inbox) {
    if (deps.csThreads.has(threadId)) continue;
    try {
      const msgs = await mail.thread(threadId);
      const last = msgs.at(-1);
      if (!last) continue;
      const existing = byThread.get(threadId);
      // Search results can lag behind Gmail: a thread with no INBOX label left was archived.
      if (!msgs.some((m) => m.labels.includes("INBOX"))) {
        if (existing?.status === "open" && existing.record) {
          await db.updateFields(myGmail, existing.record, { status: "done", doneNote: "Archived in Gmail", updatedAt: now });
          handled++;
        }
        continue;
      }
      // Brent's own reply while the thread stays in his inbox: still a to-do, nothing new to sort.
      if (existing && (existing.lastMessageId === last.id || fromOwner(last, mail.mailbox))) {
        // Back in the inbox by hand in Gmail (also ends a snooze early).
        if (existing.status !== "open" && existing.record) await db.updateFields(myGmail, existing.record, { status: "open", doneNote: "", remindAt: "", updatedAt: now });
        continue;
      }
      if (asked >= (deps.max ?? 40)) continue; // the rest next time
      asked++;
      const verdict = parseVerdict(await ask(MY_GMAIL_SYSTEM, threadPrompt(msgs)));
      // Vendor mail about an open PO: Claude also proposes PO timeline steps, applied from the PO page.
      const po = deps.vendorLane && !fromOwner(last, mail.mailbox) ? await deps.vendorLane(threadId, msgs).catch(() => null) : null;
      if (po) {
        poUpdates++;
        verdict.summary = `PO ${po.poNumber}: ${verdict.summary}`;
        verdict.suggestion = `${po.count} PO update${po.count === 1 ? "" : "s"} suggested: review and apply on PO ${po.poNumber}. ${verdict.suggestion}`.trim();
      }
      const values = {
        status: "open",
        ...verdict,
        from: str(last.from, 300),
        subject: str(last.subject, 300),
        receivedAt: last.date ? new Date(last.date).toISOString() : now,
        lastMessageId: last.id,
        doneNote: "",
        remindAt: "",
        updatedAt: now,
      };
      if (existing?.record) {
        await db.updateFields(myGmail, existing.record, values);
        resorted++;
      } else {
        await db.appendRows(myGmail, [{ threadId, ...values }]);
        added++;
      }
      if (verdict.bucket === "Filtered") {
        filtered++;
        if (deps.autoArchive) {
          await mail.label(threadId, FILTERED_LABEL);
          await mail.archive(threadId);
          const rows = (await readMyGmail(db)).filter((i) => i.threadId === threadId);
          if (rows[0]?.record) await db.updateFields(myGmail, rows[0].record, { status: "done", doneNote: "Filtered and archived by HQ", updatedAt: now });
          archived++;
        }
      }
    } catch (e) {
      errors.push(`${threadId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const left = inbox.filter((t) => !deps.csThreads.has(t)).length;
  return [
    `My Gmail: ${left} inbox thread${left === 1 ? "" : "s"} checked, ${added} new, ${resorted} with new mail.`,
    handled ? `${handled} handled in Gmail.` : "",
    poUpdates ? `${poUpdates} vendor email${poUpdates === 1 ? "" : "s"} with PO updates.` : "",
    reminded ? `${reminded} reminder${reminded === 1 ? "" : "s"} back in the inbox.` : "",
    filtered ? `${filtered} filtered${deps.autoArchive ? ` (${archived} archived)` : " (auto-archive is off)"}.` : "",
    errors.length ? `Errors: ${errors.slice(0, 3).join("; ")}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Before acting from the app: the thread must still be in the inbox with the same last message.
 * Returns why not, or null when it's safe.
 */
export async function changedInGmail(mail: CsMail, item: MyGmailItem): Promise<string | null> {
  if ((await inboxState(mail, item.threadId)) !== "inbox") return "It's no longer in your inbox (handled in Gmail). Nothing was changed.";
  const last = (await mail.thread(item.threadId)).at(-1);
  if (!last || last.id !== item.lastMessageId) return "A new message arrived in this thread since it was sorted. Check inbox again first. Nothing was changed.";
  return null;
}

export const isOwner = (email: string, mailbox: string) => !!mailbox && email.toLowerCase() === mailbox.toLowerCase();
