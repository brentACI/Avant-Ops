"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/lib/sheets";
import { getShopify } from "@/lib/shopify";
import { getCurrentUser } from "@/lib/user";
import {
  approve,
  createRequest,
  saveGuardrailSettings,
  saveReply,
  setReplyStatus,
  setTicketStatus,
  skipAction,
  undo,
  FORM_LINES,
  type Deps,
} from "@/lib/order-changes/service";
import type { RequestedLine } from "@/lib/order-changes/guardrails";


async function deps(): Promise<Deps> {
  const user = await getCurrentUser();
  if (!user) throw new Error("You need an Avant Climbing Google account to make changes.");
  return { db: getDb(), shop: getShopify(), user: user.email };
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function ticketUrl(id: string, text: string, ok: boolean): string {
  return `/changes/${encodeURIComponent(id)}?${new URLSearchParams({ [ok ? "ok" : "err"]: text })}`;
}

/** Reads the request form, creates the ticket, and auto-completes it if every guardrail passes. */
export async function submitRequest(form: FormData): Promise<void> {
  const kind = form.get("kind") === "Cancel" ? "Cancel" : "Edit";
  const lines: RequestedLine[] = [];
  for (let i = 0; i < FORM_LINES; i++) {
    const sku = String(form.get(`sku${i}`) ?? "").trim();
    const qty = Number(form.get(`qty${i}`) ?? 0);
    const op = form.get(`op${i}`) === "remove" ? "remove" : "add";
    if (sku && Number.isInteger(qty) && qty > 0) lines.push({ op, sku, quantity: qty });
  }
  const orderNumber = String(form.get("orderNumber") ?? "").trim();
  const back = (err: string) => `/changes/new?${new URLSearchParams({ err })}`;
  if (!orderNumber) redirect(back("Enter the order number."));
  if (kind === "Edit" && lines.length === 0) redirect(back("Add at least one product to add or remove."));

  let target: string;
  try {
    const result = await createRequest(await deps(), {
      orderNumber,
      kind,
      lines,
      requesterEmail: String(form.get("email") ?? "").trim() || null,
      sourceLink: String(form.get("sourceLink") ?? "").trim() || null,
      summary: String(form.get("summary") ?? "").trim(),
      replyDraft: String(form.get("replyDraft") ?? ""),
    });
    const head = {
      "auto-completed": "Done automatically.",
      done: "Done.",
      "needs approval": "Ticket created.",
      "can't be done": "Ticket created, but this change can't be made.",
      failed: "Ticket created, but Shopify refused the change.",
      "check shopify": "Ticket created, but Shopify gave no clear answer.",
    }[result.outcome];
    target = ticketUrl(result.ticketId, `${head} ${result.message}`, result.outcome === "auto-completed" || result.outcome === "needs approval");
  } catch (e) {
    target = back(msg(e));
  }
  redirect(target);
}

/** Runs one ticket action named by the button that was pressed. */
export async function ticketAction(form: FormData): Promise<void> {
  const id = String(form.get("ticketId") ?? "");
  const what = String(form.get("do") ?? "");
  let target: string;
  try {
    const d = await deps();
    switch (what) {
      case "approve": {
        const r = await approve(d, id);
        target = ticketUrl(id, r.message, r.outcome === "done" || r.outcome === "auto-completed");
        break;
      }
      case "undo":
        target = ticketUrl(id, await undo(d, id), true);
        break;
      case "skip":
        await skipAction(d, id);
        target = ticketUrl(id, "Action skipped.", true);
        break;
      case "sent":
        await setReplyStatus(d, id, "Sent");
        target = ticketUrl(id, "Reply marked as sent.", true);
        break;
      case "noreply":
        await setReplyStatus(d, id, "Not needed");
        target = ticketUrl(id, "No reply needed.", true);
        break;
      case "unsend":
        await setReplyStatus(d, id, "To send");
        target = ticketUrl(id, "Reply is open again.", true);
        break;
      case "saveReply":
        await saveReply(d, id, String(form.get("replyDraft") ?? ""), String(form.get("o_replyDraft") ?? ""));
        target = ticketUrl(id, "Reply saved.", true);
        break;
      case "close":
        await setTicketStatus(d, id, "Done");
        target = ticketUrl(id, "Ticket closed.", true);
        break;
      case "reopen":
        await setTicketStatus(d, id, "Open");
        target = ticketUrl(id, "Ticket reopened.", true);
        break;
      default:
        target = ticketUrl(id, `Unknown action ${what}.`, false);
    }
  } catch (e) {
    target = ticketUrl(id, msg(e), false);
  }
  redirect(target);
}

function hours(v: FormDataEntryValue | null, label: string): number {
  const n = Number(String(v ?? "").trim());
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} must be a number of hours (0 or more).`);
  return n;
}
function capValue(v: FormDataEntryValue | null, label: string): number | null {
  const t = String(v ?? "").trim().replace(/[$,]/g, "");
  if (t === "") return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} must be a dollar amount, or blank for no cap.`);
  return n;
}

export async function saveSettings(form: FormData): Promise<void> {
  let target: string;
  try {
    const d = await deps();
    const n = await saveGuardrailSettings(d, {
      autoApprove: form.get("autoApprove") === "on",
      editWindowHours: hours(form.get("editWindowHours"), "Edit window"),
      cancelWindowHours: hours(form.get("cancelWindowHours"), "Cancel window"),
      editCapUsd: capValue(form.get("editCapUsd"), "Edit price cap"),
      cancelCapUsd: capValue(form.get("cancelCapUsd"), "Cancel refund cap"),
    });
    target = `/changes/settings?${new URLSearchParams({ ok: n ? `Saved ${n} setting${n === 1 ? "" : "s"}.` : "No changes." })}`;
  } catch (e) {
    target = `/changes/settings?${new URLSearchParams({ err: msg(e) })}`;
  }
  redirect(target);
}
