/**
 * Bills to pay (Brent, 2026-12-11): 3PL NL invoices from email and PO deposits/balances, each drafted as a
 * Wise transfer that Brent approves and pays in Wise. See src/lib/wise.ts for what HQ may do in Wise.
 */
import type { SheetsDb } from "./sheets";
import type { CellValue, SheetRecord } from "@/schema/types";
import { bills, fulfillmentInvoiceLines, BILL_KINDS, BILL_STATUSES } from "@/schema/db";
import { saveRecord } from "./records";
import { addPoEvent } from "./po-timeline";
import { billStatusFromWise, type WiseClient } from "./wise";

export type BillStatus = (typeof BILL_STATUSES)[number];
export type BillKind = (typeof BILL_KINDS)[number];

export interface Bill {
  id: string;
  kind: BillKind;
  payee: string;
  poNumber: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  amount: number;
  currency: string;
  status: BillStatus;
  wiseRecipient: string;
  wiseQuote: string;
  wiseTransfer: string;
  wiseStatus: string;
  sourceAmount: number | null;
  sourceCurrency: string;
  note: string;
  createdAt: string;
  draftedAt: string;
  draftedBy: string;
  paidAt: string;
  /** Royalty bills: the reconciliation text (page 2 of the statement). */
  detail: string;
  notifiedAt: string;
  record?: SheetRecord;
}

const s = (v: CellValue | undefined) => (v == null ? "" : String(v));
const n = (v: CellValue | undefined) => (typeof v === "number" ? v : v != null && String(v).trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

export function toBill(r: SheetRecord): Bill {
  const v = r.values;
  const status = (BILL_STATUSES as readonly string[]).includes(s(v.status)) ? (s(v.status) as BillStatus) : "To pay";
  const kind = (BILL_KINDS as readonly string[]).includes(s(v.kind)) ? (s(v.kind) as BillKind) : "Other";
  return {
    id: s(v.id),
    kind,
    payee: s(v.payee),
    poNumber: s(v.poNumber),
    invoiceNumber: s(v.invoiceNumber),
    invoiceDate: s(v.invoiceDate).slice(0, 10),
    dueDate: s(v.dueDate).slice(0, 10),
    amount: n(v.amount) ?? 0,
    currency: s(v.currency).toUpperCase() || "USD",
    status,
    wiseRecipient: s(v.wiseRecipient),
    wiseQuote: s(v.wiseQuote),
    wiseTransfer: s(v.wiseTransfer),
    wiseStatus: s(v.wiseStatus),
    sourceAmount: n(v.sourceAmount),
    sourceCurrency: s(v.sourceCurrency),
    note: s(v.note),
    createdAt: s(v.createdAt),
    draftedAt: s(v.draftedAt),
    draftedBy: s(v.draftedBy),
    paidAt: s(v.paidAt),
    detail: s(v.detail),
    notifiedAt: s(v.notifiedAt),
    record: r,
  };
}

export async function readBills(db: SheetsDb): Promise<Bill[]> {
  return (await db.readTableIfExists(bills)).map(toBill);
}

/** Open first (oldest due first), then drafts, then the rest newest first. */
export function sortBills(all: Bill[]): Bill[] {
  const rank: Record<BillStatus, number> = { "To pay": 0, "Wise draft": 1, Paid: 2, Ignored: 3 };
  return [...all].sort(
    (a, b) =>
      rank[a.status] - rank[b.status] ||
      (a.status === "To pay" || a.status === "Wise draft" ? (a.dueDate || a.invoiceDate || "9").localeCompare(b.dueDate || b.invoiceDate || "9") : (b.invoiceDate || b.createdAt).localeCompare(a.invoiceDate || a.createdAt)),
  );
}

/** Bills waiting for someone in HQ to draft them (the Finance badge). */
export const billsToDraft = (all: Bill[]) => all.filter((b) => b.status === "To pay");

export const nlBillId = (invoiceNumber: string) => `NL-${invoiceNumber}`;

/** One 3PL NL invoice as a bill. `payable` is the total due (with VAT); falls back to the sum of lines. */
export function nlBill(inv: { number: string; date: string; dueDate?: string | null; currency: string; payable?: number | null; lineTotal: number; gmailId?: string; source?: string }, payee: string, now: Date): Record<string, CellValue> {
  const fromLines = inv.payable == null;
  return {
    id: nlBillId(inv.number),
    kind: "3PL invoice",
    payee,
    invoiceNumber: inv.number,
    invoiceDate: inv.date,
    dueDate: inv.dueDate || addDays(inv.date, 14),
    amount: Math.round((fromLines ? inv.lineTotal : inv.payable!) * 100) / 100,
    currency: inv.currency || "EUR",
    status: "To pay",
    note: fromLines ? "Amount is the sum of the invoice lines (any VAT not included): check it against the PDF before drafting." : "",
    source: inv.source ?? "",
    gmailId: inv.gmailId ?? "",
    createdAt: now.toISOString(),
    createdBy: "Import warehouse invoices (job)",
  };
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return "";
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Adds a bill for every 3PL NL invoice that has lines but no bill yet, from the last `days` days (older ones
 * were paid before HQ tracked bills). Used once for invoices imported before bills existed, and as a safety
 * net after each import. Returns how many were added.
 */
export async function backfillNlBills(db: SheetsDb, payee: string, now = new Date(), days = 45): Promise<number> {
  await db.ensureTables([bills]);
  const have = new Set((await readBills(db)).map((b) => b.id));
  const lines = (await db.readTableIfExists(fulfillmentInvoiceLines)).map((r) => r.values).filter((v) => s(v.warehouse) === "NL");
  const cutoff = addDays(now.toISOString().slice(0, 10), -days);
  const byInv = new Map<string, { date: string; currency: string; total: number; gmailId: string; source: string }>();
  for (const v of lines) {
    const num = s(v.invoiceNumber);
    if (!num || have.has(nlBillId(num))) continue;
    const cur = byInv.get(num) ?? { date: s(v.invoiceDate).slice(0, 10), currency: s(v.currency) || "EUR", total: 0, gmailId: s(v.gmailId), source: s(v.source) };
    cur.total += n(v.amount) ?? 0;
    byInv.set(num, cur);
  }
  const rows = [...byInv]
    .filter(([, i]) => i.date >= cutoff && i.total > 0)
    .map(([num, i]) => nlBill({ number: num, date: i.date, currency: i.currency, payable: null, lineTotal: i.total, gmailId: i.gmailId, source: i.source }, payee, now));
  if (rows.length) await db.appendRows(bills, rows);
  return rows.length;
}

export interface DraftResult {
  ok: boolean;
  message: string;
}

/**
 * Drafts one bill in Wise: quote, then transfer. Saves the ids on the bill and moves it to "Wise draft".
 * Idempotent per bill (Wise dedupes the transfer by a UUID made from the bill id and amount).
 */
export async function draftBill(db: SheetsDb, wise: WiseClient, bill: Bill, opts: { profileId?: string; sourceCurrency: string; recipientId: string; by: string; email: string; now?: Date }): Promise<DraftResult> {
  if (!bill.record) return { ok: false, message: "That bill isn't saved yet." };
  if (bill.status !== "To pay") return { ok: false, message: `${label(bill)} is already ${bill.status.toLowerCase()}.` };
  if (!(bill.amount > 0)) return { ok: false, message: `${label(bill)} has no amount to pay.` };
  if (!opts.recipientId) return { ok: false, message: `Pick the Wise recipient for ${bill.payee} first.` };
  const profile = await wise.profileId(opts.profileId);
  // The quote is in the recipient account's currency. A USD bill paid to, say, a CNY account sends that many
  // USD (the vendor gets the converted amount); any other bill pays its exact amount in its own currency.
  const recipient = (await wise.recipients(profile)).find((r) => r.id === opts.recipientId);
  if (!recipient) return { ok: false, message: `Wise recipient ${opts.recipientId} isn't in your Wise account any more. Pick it again.` };
  const target = recipient.currency || bill.currency;
  if (target !== bill.currency && bill.currency !== opts.sourceCurrency) {
    return { ok: false, message: `${label(bill)} is in ${bill.currency}, but ${recipient.name}'s Wise account takes ${target}. Pick a ${bill.currency} recipient.` };
  }
  const quote = await wise.quote(
    profile,
    target === bill.currency
      ? { sourceCurrency: opts.sourceCurrency, targetCurrency: target, targetAmount: bill.amount, recipientId: opts.recipientId }
      : { sourceCurrency: opts.sourceCurrency, targetCurrency: target, sourceAmount: bill.amount, recipientId: opts.recipientId },
  );
  const reference = bill.invoiceNumber ? `Inv ${bill.invoiceNumber}` : bill.poNumber ? `PO${bill.poNumber}` : "Avant Climbing";
  const t = await wise.createTransfer({ recipientId: opts.recipientId, quoteId: quote.id, key: `${bill.id}|${bill.amount}|${bill.currency}|${opts.recipientId}|${bill.wiseTransfer ? "again" : ""}${bill.draftedAt}`, reference });
  const now = (opts.now ?? new Date()).toISOString();
  await saveRecord(
    db,
    opts.email,
    bills,
    bill.record,
    {
      status: "Wise draft",
      wiseRecipient: opts.recipientId,
      wiseQuote: quote.id,
      wiseTransfer: t.id,
      wiseStatus: t.status,
      sourceAmount: t.sourceValue ?? quote.sourceAmount,
      sourceCurrency: t.sourceCurrency || quote.sourceCurrency,
      draftedAt: now,
      draftedBy: opts.by,
    },
    { status: "To pay" },
  );
  const pay = t.sourceValue ?? quote.sourceAmount;
  return { ok: true, message: `${label(bill)}: Wise draft ready${pay != null ? ` (${pay.toFixed(2)} ${t.sourceCurrency || quote.sourceCurrency}${quote.fee != null ? `, fee ${quote.fee.toFixed(2)}` : ""})` : ""}. Approve and pay it in Wise.` };
}

export const label = (b: Bill) => (b.invoiceNumber ? `${b.payee} invoice ${b.invoiceNumber}` : b.poNumber ? `PO ${b.poNumber} ${b.kind === "PO deposit" ? "deposit" : b.kind === "PO balance" ? "balance" : "payment"}` : b.payee);

/** Cancels HQ's draft in Wise and puts the bill back to "To pay". */
export async function cancelBillDraft(db: SheetsDb, wise: WiseClient, bill: Bill, email: string): Promise<DraftResult> {
  if (!bill.record || bill.status !== "Wise draft" || !bill.wiseTransfer) return { ok: false, message: "No Wise draft to cancel." };
  const t = await wise.cancel(bill.wiseTransfer);
  await saveRecord(db, email, bills, bill.record, { status: "To pay", wiseStatus: t.status || "cancelled", wiseTransfer: "", wiseQuote: "", note: addLine(bill.note, `Wise draft ${bill.wiseTransfer} cancelled.`) }, { status: "Wise draft" });
  return { ok: true, message: `${label(bill)}: Wise draft cancelled.` };
}

const addLine = (note: string, line: string) => (note ? `${note}\n${line}` : line).slice(-2000);

/**
 * Reads each draft's status from Wise. Paid ones become Paid (a PO payment also adds Deposit/Balance paid to
 * the PO timeline); cancelled or refunded ones go back to To pay. Read only in Wise.
 */
export async function refreshFromWise(db: SheetsDb, wise: WiseClient, email: string, now = new Date()): Promise<string> {
  const open = (await readBills(db)).filter((b) => b.status === "Wise draft" && b.wiseTransfer && b.record);
  if (!open.length) return "No Wise drafts to check.";
  const paid: string[] = [];
  const back: string[] = [];
  const errors: string[] = [];
  for (const b of open) {
    try {
      const t = await wise.transfer(b.wiseTransfer);
      const next = billStatusFromWise(t.status);
      if (next === "Wise draft") {
        if (t.status !== b.wiseStatus) await saveRecord(db, email, bills, b.record!, { wiseStatus: t.status }, { status: "Wise draft" });
        continue;
      }
      if (next === "Paid") {
        const date = now.toISOString().slice(0, 10);
        await saveRecord(db, email, bills, b.record!, { status: "Paid", wiseStatus: t.status, paidAt: now.toISOString(), sourceAmount: t.sourceValue ?? b.sourceAmount }, { status: "Wise draft" });
        if (b.poNumber && (b.kind === "PO deposit" || b.kind === "PO balance")) {
          await addPoEvent(db, { poNumber: b.poNumber, step: b.kind === "PO deposit" ? "Deposit paid" : "Balance paid", date, amount: b.amount, currency: b.currency, fees: null, tracking: "", note: `Paid through Wise (transfer ${b.wiseTransfer}).`, by: "Wise (HQ)" }, now);
        }
        paid.push(label(b));
      } else {
        await saveRecord(db, email, bills, b.record!, { status: "To pay", wiseStatus: t.status, wiseTransfer: "", wiseQuote: "", note: addLine(b.note, `Wise transfer ${b.wiseTransfer} ${t.status.replace(/_/g, " ")}.`) }, { status: "Wise draft" });
        back.push(label(b));
      }
    } catch (e) {
      errors.push(`${label(b)}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const parts = [`Checked ${open.length} Wise draft${open.length === 1 ? "" : "s"}.`];
  if (paid.length) parts.push(`Paid: ${paid.join(", ")}.`);
  if (back.length) parts.push(`Cancelled in Wise, back to To pay: ${back.join(", ")}.`);
  if (errors.length) parts.push(`Couldn't check: ${errors.join("; ")}.`);
  return parts.join(" ");
}

/** A PO deposit or balance as a bill (Finance → POs to pay → Draft Wise payment). */
export function poBill(p: { poNumber: string; vendor: string; kind: "PO deposit" | "PO balance"; amount: number; currency: string; recipientId: string; by: string }, now = new Date()): Record<string, CellValue> {
  const stamp = now.toISOString();
  return {
    id: `PO-${p.poNumber}-${p.kind === "PO deposit" ? "DEP" : "BAL"}-${stamp.replace(/\D/g, "").slice(0, 12)}`,
    kind: p.kind,
    payee: p.vendor,
    poNumber: p.poNumber,
    invoiceDate: stamp.slice(0, 10),
    dueDate: stamp.slice(0, 10),
    amount: Math.round(p.amount * 100) / 100,
    currency: p.currency.toUpperCase(),
    status: "To pay",
    wiseRecipient: p.recipientId,
    createdAt: stamp,
    createdBy: p.by,
  };
}
