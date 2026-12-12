"use server";

import { refresh } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { getPoMailer, getWise } from "@/lib/services";
import { sendRoyaltyStatements } from "@/lib/royalties";
import { readSettings, saveRecord, setSetting } from "@/lib/records";
import { bills, poLines, vendors } from "@/schema/db";
import { cancelBillDraft, draftBill, label, poBill, readBills, refreshFromWise, backfillNlBills, type Bill } from "@/lib/bills";
import { posToPay } from "@/lib/finance";
import { eventsFor, paidOn, readPoEvents } from "@/lib/po-timeline";
import { nextPoPayment } from "@/lib/payment-terms";
import type { WiseRecipient } from "@/lib/wise";

export interface PayResult {
  ok: boolean;
  message: string;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const NO_WISE = "Wise isn't connected yet: paste a Wise API token in Settings → Connections.";

/** The Wise recipient for a payee: 3PL NL from Settings, a vendor from its Vendors row. */
async function recipientFor(b: Pick<Bill, "kind" | "payee" | "wiseRecipient">): Promise<string> {
  if (b.wiseRecipient) return b.wiseRecipient;
  const db = getDb();
  if (b.kind === "3PL invoice") return (await readSettings(db)).values["wise.nlRecipient"] ?? "";
  const v = (await db.readTable(vendors)).find((r) => String(r.values.name ?? "").trim() === b.payee.trim());
  return String(v?.values.wiseRecipient ?? "");
}

async function draftOne(b: Bill, user: { email: string; name?: string | null }): Promise<PayResult> {
  const w = await getWise();
  if (!w) return { ok: false, message: NO_WISE };
  try {
    return await draftBill(getDb(), w.client, b, { profileId: w.profileId, sourceCurrency: w.sourceCurrency, recipientId: await recipientFor(b), by: user.name ?? user.email, email: user.email });
  } catch (e) {
    return { ok: false, message: `${label(b)}: ${msg(e)}` };
  }
}

/** "Create Wise draft" on one bill. */
export async function draftBillAction(_prev: PayResult | null, form: FormData): Promise<PayResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: "Drafting payments needs Finance Edit." };
  const b = (await readBills(getDb())).find((x) => x.id === String(form.get("id") ?? ""));
  if (!b) return { ok: false, message: "That bill is gone." };
  const r = await draftOne(b, user);
  refresh();
  return r;
}

/** "Draft all in Wise": every To pay bill that has a recipient. One click (Brent's rule for bulk actions). */
export async function draftAllAction(): Promise<PayResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: "Drafting payments needs Finance Edit." };
  const open = (await readBills(getDb())).filter((b) => b.status === "To pay");
  if (!open.length) return { ok: true, message: "Nothing to draft." };
  const done: string[] = [];
  const failed: string[] = [];
  for (const b of open) {
    const r = await draftOne(b, user);
    (r.ok ? done : failed).push(r.ok ? label(b) : r.message);
    if (!r.ok && r.message === NO_WISE) break;
  }
  refresh();
  return { ok: failed.length === 0, message: [done.length ? `Drafted in Wise: ${done.join(", ")}. Approve them in Wise.` : "", failed.length ? `Not drafted: ${failed.join("; ")}` : ""].filter(Boolean).join(" ") };
}

export async function cancelBillAction(_prev: PayResult | null, form: FormData): Promise<PayResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: "Needs Finance Edit." };
  const b = (await readBills(getDb())).find((x) => x.id === String(form.get("id") ?? ""));
  if (!b) return { ok: false, message: "That bill is gone." };
  const w = await getWise();
  if (!w) return { ok: false, message: NO_WISE };
  try {
    const r = await cancelBillDraft(getDb(), w.client, b, user.email);
    refresh();
    return r;
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Mark paid (paid some other way) or Ignore (not ours to pay), or back to To pay. */
export async function setBillStatusAction(form: FormData): Promise<void> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return;
  const status = String(form.get("status") ?? "");
  if (!["Paid", "Ignored", "To pay"].includes(status)) return;
  const b = (await readBills(getDb())).find((x) => x.id === String(form.get("id") ?? ""));
  if (!b?.record || b.status === "Wise draft") return;
  // Paid through Wise stays paid: reopening it could pay the invoice twice.
  if (status === "To pay" && b.wiseTransfer) return;
  await saveRecord(getDb(), user.email, bills, b.record, { status, ...(status === "Paid" ? { paidAt: new Date().toISOString() } : {}) }, { status: b.status });
  refresh();
}

/** Fix a bill's amount before drafting (e.g. a total read from the invoice lines without VAT). */
export async function setBillAmountAction(form: FormData): Promise<void> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return;
  const amount = Number(String(form.get("amount") ?? "").replace(/[, ]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return;
  const b = (await readBills(getDb())).find((x) => x.id === String(form.get("id") ?? ""));
  if (!b?.record || b.status !== "To pay") return;
  await saveRecord(getDb(), user.email, bills, b.record, { amount: Math.round(amount * 100) / 100, note: b.note.replace(/^Amount is the sum of the invoice lines[^\n]*\n?/, "") }, { status: "To pay" });
  refresh();
}

/** Saves which Wise recipient pays a payee: Settings for 3PL NL, the Vendors row for a vendor. */
export async function setPayeeRecipientAction(form: FormData): Promise<void> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return;
  const payee = String(form.get("payee") ?? "");
  const kind = String(form.get("kind") ?? "");
  const recipient = String(form.get("recipient") ?? "").trim();
  const db = getDb();
  if (kind === "3PL invoice") {
    const s = await readSettings(db);
    await setSetting(db, user.email, "wise.nlRecipient", recipient, s.values["wise.nlRecipient"] ?? "", s.records);
  } else {
    const v = (await db.readTable(vendors)).find((r) => String(r.values.name ?? "").trim() === payee.trim());
    if (!v) return;
    await db.ensureTables([vendors]);
    await saveRecord(db, user.email, vendors, v, { wiseRecipient: recipient });
  }
  refresh();
}

/** "Check Wise now": adds any missing 3PL NL bills and reads every draft's status. Read only in Wise. */
export async function checkWiseAction(): Promise<PayResult> {
  const user = await getCurrentUser("finance.view");
  if (!user) return { ok: false, message: "Needs Finance." };
  const db = getDb();
  try {
    const added = await backfillNlBills(db, (await readSettings(db)).values["wise.nlPayee"] || "3PL Service Netherlands B.V.");
    const w = await getWise();
    const wise = w ? await refreshFromWise(db, w.client, user.email) : NO_WISE;
    const sent = w ? await sendRoyaltyStatements(db, getPoMailer().mailer, (await readSettings(db)).values) : "";
    refresh();
    return { ok: true, message: `${added ? `Added ${added} 3PL NL invoice${added === 1 ? "" : "s"}. ` : ""}${wise}${sent ? ` ${sent}` : ""}` };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/**
 * "Draft Wise payment" on a PO: the next payment from the vendor's terms (deposit, else balance), as a bill,
 * drafted in Wise right away when the vendor has a recipient.
 */
export async function draftPoPaymentAction(_prev: PayResult | null, form: FormData): Promise<PayResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: "Drafting payments needs Finance Edit." };
  const poNumber = String(form.get("poNumber") ?? "");
  const db = getDb();
  const [lines, events, vendorRows, all] = await Promise.all([db.readTable(poLines), readPoEvents(db).catch(() => []), db.readTable(vendors), readBills(db)]);
  const po = posToPay(lines.map((r) => r.values)).find((p) => p.poNumber === poNumber);
  if (!po) return { ok: false, message: `PO ${poNumber} isn't an open, ordered PO.` };
  const vendor = vendorRows.find((r) => String(r.values.name ?? "").trim() === po.vendor.trim());
  const ev = eventsFor(events, poNumber);
  const drafted = all.filter((b) => b.poNumber === poNumber && b.status === "Wise draft" && b.currency === "USD").reduce((t, b) => t + b.amount, 0);
  if (all.some((b) => b.poNumber === poNumber && b.status === "To pay")) return { ok: false, message: `PO ${poNumber} already has a payment waiting in Invoices to pay.` };
  const next = nextPoPayment({ goods: po.goods, paidUsd: paidOn(ev).paidUsd, draftedUsd: drafted, depositDone: ev.some((e) => e.step === "Deposit paid") }, vendor?.values.paymentTerms);
  if (!next) return { ok: true, message: `Nothing left to pay on PO ${poNumber}.` };
  const amountIn = Number(String(form.get("amount") ?? "").replace(/[, ]/g, ""));
  const amount = Number.isFinite(amountIn) && amountIn > 0 ? Math.round(amountIn * 100) / 100 : next.amount;
  const row = poBill({ poNumber, vendor: po.vendor, kind: next.kind, amount, currency: "USD", recipientId: String(vendor?.values.wiseRecipient ?? ""), by: user.name ?? user.email });
  await db.ensureTables([bills]);
  await db.appendRows(bills, [row]);
  const saved = (await readBills(db)).find((b) => b.id === row.id);
  if (!saved?.wiseRecipient) {
    refresh();
    return { ok: true, message: `Added PO ${poNumber} ${next.why} ($${amount.toFixed(2)}) to Invoices to pay. Pick ${po.vendor}'s Wise recipient there to draft it.` };
  }
  const r = await draftOne(saved, user);
  refresh();
  return r;
}

/** Wise recipients for the pickers (names, currency and last digits only). */
export async function wiseRecipients(currency?: string): Promise<{ ok: true; list: WiseRecipient[] } | { ok: false; message: string }> {
  const user = await getCurrentUser("finance.view");
  if (!user) return { ok: false, message: "Needs Finance." };
  const w = await getWise();
  if (!w) return { ok: false, message: NO_WISE };
  try {
    return { ok: true, list: await w.client.recipients(await w.client.profileId(w.profileId), currency) };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}
