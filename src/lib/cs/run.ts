/**
 * Running a ticket's actions (the artifact's run(), undoEdit(), approveAll() and maybeClose()),
 * on the server. Every step re-reads the ticket from the sheet first, so two people at the desk
 * can't run the same action twice: an action is marked "running" before Shopify or Gmail is called.
 */
import { csTickets } from "@/schema/db";
import type { SheetsDb } from "../sheets";
import type { ShopifyClient } from "../shopify";
import { logChanges } from "../changelog";
import type { CsMail } from "./gmail";
import type { FileStore } from "../files";
import { readCsSettings, readTickets, saveTicket } from "./store";
import { signerFor, signReply, stripSignature } from "./signature";
import { adminOrderUrl, cancelOrder, checkOpen, DeskError, editOrder, isAmbiguous, zeroDollarOrder } from "./shopify-ops";
import { isPlaceholder, type Ticket, type TicketAction } from "./types";

export interface DeskDeps {
  db: SheetsDb;
  shopify: () => ShopifyClient;
  mail: () => CsMail;
  /** File storage for reply attachments; null when it isn't set up. */
  files?: () => FileStore | null;
}

const LOCK_MS = 3 * 60_000;
const now = () => new Date().toISOString();
const splitList = (s: string | undefined) => String(s ?? "").split(",").map((x) => x.trim()).filter(Boolean);

export async function getTicket(db: SheetsDb, id: string): Promise<Ticket> {
  const t = (await readTickets(db)).find((x) => x.id === id);
  if (!t) throw new Error("That ticket isn't in the CS Tickets tab any more. Reload the desk.");
  return t;
}

/** A "running" action whose run never finished (the server restarted) counts as "check first". */
export function settleStale(t: Ticket, at = Date.now()): Ticket {
  const actions = (t.actions ?? []).map((a) =>
    a.state === "running" && (!a.at || at - Date.parse(a.at) > LOCK_MS)
      ? { ...a, state: "unknown" as const, result: { ...a.result, text: "The desk lost track of this step while it ran. It may have gone through: check before trying again." } }
      : a,
  );
  return { ...t, actions };
}

const allSettled = (acts: TicketAction[]) => acts.length > 0 && acts.every((a) => a.state === "done" || a.state === "skipped");

async function patchAction(deps: DeskDeps, id: string, i: number, patch: Partial<TicketAction>, email: string, extra: Partial<Ticket> = {}): Promise<Ticket> {
  const t = await getTicket(deps.db, id);
  const actions = (t.actions ?? []).map((a, j) => (j === i ? { ...a, ...patch } : a));
  const closing = t.status !== "done" && allSettled(actions);
  const saved = await saveTicket(deps.db, id, { actions, ...extra, ...(closing ? { status: "done", closedAt: now() } : {}) }, email);
  if (closing) await archiveThread(deps, saved);
  return saved;
}

/** A closed ticket leaves the inbox: its Gmail thread is archived and marked read. Best effort. */
async function archiveThread(deps: DeskDeps, t: Ticket): Promise<void> {
  if (!t.threadId) return;
  try {
    await deps.mail().archive(t.threadId);
  } catch {
    // Closing the ticket matters more; the thread can be archived by hand.
  }
}

/** Closes a ticket by hand (Done), archiving and marking its Gmail thread read. */
export async function closeTicket(deps: DeskDeps, id: string, email: string): Promise<Ticket> {
  const t = await getTicket(deps.db, id);
  if (t.status === "done") return t;
  const saved = await saveTicket(deps.db, id, { status: "done", closedAt: now() }, email);
  await archiveThread(deps, saved);
  return saved;
}

async function log(deps: DeskDeps, email: string, t: Ticket, a: TicketAction, before: string, after: string) {
  try {
    await logChanges(deps.db, email, csTickets, t.id, { [a.label]: before }, { [a.label]: after });
  } catch {
    // The action itself went through; a missing log row must not turn it into an error.
  }
}

export type RunMode = "send" | "draft";

/** Runs action i of ticket id. Returns the saved ticket. Never throws for Shopify/Gmail failures: they land on the action. */
export async function runAction(deps: DeskDeps, id: string, i: number, mode: RunMode, email: string, opts: { auto?: boolean; noSignature?: boolean } = {}): Promise<Ticket> {
  const t0 = settleStale(await getTicket(deps.db, id));
  const a = t0.actions?.[i];
  if (!a) throw new Error("That action isn't on the ticket any more. Reload the desk.");
  if (a.state === "done") return t0;
  if (a.state === "running") throw new Error("Someone is already running this step. Wait a moment and reload.");
  const isMail = a.type === "gmail_reply" || a.type === "gmail_draft";
  if (isMail && isPlaceholder(t0.draft?.body)) throw new Error("Fill in the bracketed parts of the reply first.");

  const prevState = a.state ?? "pending";
  let t = await patchAction(deps, id, i, { state: "running", by: email, at: now() }, email);
  const set = async (patch: Partial<TicketAction>, extra: Partial<Ticket> = {}) => (t = await patchAction(deps, id, i, patch, email, extra));
  const server = a.type.startsWith("shopify") ? "Shopify" : "Gmail";
  try {
    if (isMail) {
      const d = t.draft ?? {};
      // Signed by whoever sends it (Users tab name and title), not by whoever the draft was written for.
      const { signature } = await readCsSettings(deps.db);
      // "Send without my signature" is for this one send only; nothing is saved.
      const body = opts.noSignature ? stripSignature(d.body ?? "").trim() : signReply(d.body ?? "", signature, await signerFor(deps.db, email));
      const files = d.attachments ?? [];
      const store = files.length ? deps.files?.() : null;
      if (files.length && !store) throw new DeskError("This reply has attachments but file storage isn't set up (docs/SETUP.md §11).");
      const attachments = store ? await Promise.all(files.map(async (f) => ({ name: f.name, ...(await store.get(f.path)) }))) : [];
      const mail = { to: splitList(d.to), cc: splitList(d.cc), subject: d.subject ?? "", body, replyToMessageId: d.replyToMessageId, attachments };
      if (!mail.to.length) throw new DeskError("The reply has no To address.");
      const attached = files.length ? files.map((f) => f.name) : undefined;
      const box = deps.mail();
      if (mode === "draft") {
        const r = await box.draft(mail);
        await set({ state: "done", result: { text: "Saved as a draft in Gmail. Send it from there.", url: r.url, body, attached } });
      } else {
        const r = await box.send(mail);
        await set({ state: "done", result: { text: "Sent.", url: r.url, body, attached } });
        const threadId = r.threadId || t.threadId;
        try {
          if (threadId) await box.archive(threadId);
          await set({ result: { text: "Sent, archived and marked read.", url: r.url, body, attached } });
        } catch (e) {
          await set({ result: { text: `Sent. Couldn't archive the thread: ${errText(e, "Gmail")}`, url: r.url, body, attached } });
        }
      }
    } else if (a.type === "archive") {
      const threadId = a.params?.threadId || t.threadId;
      if (!threadId) throw new DeskError("No Gmail thread on this ticket.");
      await deps.mail().archive(threadId);
      await set({ state: "done", result: { text: "Archived and marked read." } });
    } else if (a.type === "shopify_replacement" || a.type === "shopify_order") {
      const r = await zeroDollarOrder(deps.shopify(), a.params ?? {}, a.result?.draftId, async (draftId, name) => {
        await set({ result: { text: `Draft ${name} created, completing…`, draftId } });
      });
      await set({ state: "done", result: { text: `Order ${r.order ? r.order.name : "created"} placed at $0.`, url: r.order ? adminOrderUrl(r.order.id) : null, draftId: r.draftId } });
    } else if (a.type === "shopify_edit") {
      const p = a.params ?? {};
      if (!p.orderId) throw new DeskError("This order change has no order.");
      const shop = deps.shopify();
      await checkOpen(shop, p.orderId);
      const o = await editOrder(shop, p.orderId, p.add ?? [], p.remove ?? [], true, "Edited from the customer service desk: " + (a.detail ?? "").split("\n")[0]);
      const owed = parseFloat(o.totalOutstandingSet?.shopMoney.amount ?? "0");
      const link = adminOrderUrl(o.id);
      const text =
        `${o.name} updated. Shopify emailed the customer the change.` +
        (owed > 0 ? ` They owe $${owed.toFixed(2)}; Shopify's email includes a payment link.` : owed < 0 ? ` A refund of $${(-owed).toFixed(2)} is owed: issue it in Shopify.` : "");
      await set({ state: "done", auto: opts.auto || undefined, result: { text, url: link } });
      if (owed < 0) {
        const cur = await getTicket(deps.db, id);
        const refund: TicketAction = {
          type: "manual",
          label: `Refund $${(-owed).toFixed(2)} on ${o.name}`,
          detail: "Removing items left a refund owed. Refunds can't be issued from the desk.",
          link,
          linkText: `Open ${o.name} in Shopify`,
          state: "pending",
        };
        t = await saveTicket(deps.db, id, { actions: [...(cur.actions ?? []), refund], status: "open", closedAt: undefined }, email);
      }
    } else if (a.type === "shopify_cancel") {
      const p = a.params ?? {};
      if (!p.orderId) throw new DeskError("This cancellation has no order.");
      const shop = deps.shopify();
      const o = await checkOpen(shop, p.orderId);
      await cancelOrder(shop, p.orderId);
      await set({ state: "done", auto: opts.auto || undefined, result: { text: `${o.name} cancelled, refunded to the original payment and restocked. Shopify emailed the customer.`, url: adminOrderUrl(p.orderId) } });
    } else if (a.type === "manual") {
      await set({ state: "done", result: { text: "Marked done." } });
    }
  } catch (e) {
    const keep = (e instanceof DeskError && e.keepDraft) || t.actions?.[i]?.result?.draftId || a.result?.draftId;
    await set({
      state: isAmbiguous(e) ? "unknown" : "failed",
      result: { text: errText(e, server) + (keep ? " A draft order already exists; clicking again only completes it." : ""), draftId: keep || undefined },
    });
  }
  const after = t.actions?.[i];
  await log(deps, email, t, a, prevState, `${after?.state ?? ""}${opts.auto ? " (auto)" : ""}: ${after?.result?.text ?? ""}`);
  return t;
}

export function errText(e: unknown, server: string): string {
  const m = e instanceof Error ? e.message : String(e);
  if (e instanceof DeskError) return `${server} said: ${m.slice(0, 300)}`;
  if (isAmbiguous(e)) return `No clear answer from ${server}. It may have gone through. Check ${server} before trying again.`;
  return `${server}: ${m.slice(0, 200)}`;
}

export async function undoEdit(deps: DeskDeps, id: string, i: number, email: string): Promise<Ticket> {
  const t = await getTicket(deps.db, id);
  const a = t.actions?.[i];
  if (!a || a.type !== "shopify_edit" || a.state !== "done" || a.undone) return t;
  const p = a.params ?? {};
  try {
    const shop = deps.shopify();
    await checkOpen(shop, p.orderId!);
    const o = await editOrder(shop, p.orderId!, p.remove ?? [], p.add ?? [], false, "Undo of an edit made from the customer service desk.");
    const saved = await patchAction(deps, id, i, { undone: true, result: { text: `Edit undone on ${o.name}. The customer wasn't emailed about the undo; mention it in your reply if needed.`, url: adminOrderUrl(o.id) } }, email);
    await log(deps, email, t, a, "done", "undone");
    return saved;
  } catch (e) {
    return patchAction(deps, id, i, { result: { text: "Undo failed: " + errText(e, "Shopify"), url: a.result?.url } }, email);
  }
}

export async function skipAction(deps: DeskDeps, id: string, i: number, email: string): Promise<Ticket> {
  const t = await getTicket(deps.db, id);
  const a = t.actions?.[i];
  if (!a || a.state === "done" || a.state === "running") return t;
  return patchAction(deps, id, i, { state: "skipped", by: email, at: now() }, email);
}

export async function unskipAction(deps: DeskDeps, id: string, i: number, email: string): Promise<Ticket> {
  return patchAction(deps, id, i, { state: "pending" }, email);
}

/**
 * Approve all: runs each open action in order and stops at a reply with placeholders, a step whose
 * outcome is unclear, a cancellation (it gets its own button) or the first failure.
 */
export async function approveAll(deps: DeskDeps, id: string, email: string, opts: { noSignature?: boolean } = {}): Promise<{ ticket: Ticket; message: string; warn: boolean }> {
  let t = settleStale(await getTicket(deps.db, id));
  for (let i = 0; i < (t.actions ?? []).length; i++) {
    const a = t.actions![i];
    if (a.state === "done" || a.state === "skipped") continue;
    if ((a.type === "gmail_reply" || a.type === "gmail_draft") && isPlaceholder(t.draft?.body))
      return { ticket: t, message: "Stopped: fill in the bracketed parts of the reply, then approve again.", warn: true };
    if (a.state === "unknown") return { ticket: t, message: `Stopped at "${a.label}": check it went through before going on.`, warn: true };
    if (a.type === "shopify_cancel") return { ticket: t, message: "Stopped at the cancellation: it can't be undone, so approve it with its own button.", warn: true };
    t = await runAction(deps, id, i, "send", email, { noSignature: opts.noSignature });
    if (t.actions?.[i]?.state !== "done") return { ticket: t, message: `Stopped at "${a.label}". See the message above.`, warn: true };
  }
  return { ticket: t, message: "All done.", warn: false };
}
