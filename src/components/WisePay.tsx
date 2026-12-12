"use client";

import { useActionState, useEffect, useState } from "react";
import { cancelBillAction, checkWiseAction, draftAllAction, draftBillAction, draftPoPaymentAction, setPayeeRecipientAction, wiseRecipients, type PayResult } from "@/app/finance/invoices/actions";
import type { WiseRecipient } from "@/lib/wise";

const Note = ({ r }: { r: PayResult | null }) => (r ? <div className={`small ${r.ok ? "ok" : "fail"}`} role="status">{r.message}</div> : null);

/** One bill's main button: Create Wise draft. */
export function DraftBillButton({ id, disabled, title }: { id: string; disabled?: boolean; title?: string }) {
  const [r, act, pending] = useActionState(draftBillAction, null);
  return (
    <form action={act} className="inline-form">
      <input type="hidden" name="id" value={id} />
      <button type="submit" disabled={pending || disabled} title={title}>{pending ? "Drafting in Wise…" : "Create Wise draft"}</button>
      <Note r={r} />
    </form>
  );
}

export function CancelDraftButton({ id }: { id: string }) {
  const [r, act, pending] = useActionState(cancelBillAction, null);
  return (
    <form action={act} className="inline-form">
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="secondary small-btn" disabled={pending}>{pending ? "Cancelling…" : "Cancel draft"}</button>
      <Note r={r} />
    </form>
  );
}

export function DraftAllButton({ count }: { count: number }) {
  const [r, act, pending] = useActionState(draftAllAction, null);
  return (
    <form action={act} className="inline-form">
      <button type="submit" disabled={pending || count === 0}>{pending ? "Drafting in Wise…" : `Draft all ${count} in Wise`}</button>
      <Note r={r} />
    </form>
  );
}

export function CheckWiseButton() {
  const [r, act, pending] = useActionState(checkWiseAction, null);
  return (
    <form action={act} className="inline-form">
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Checking Wise…" : "Check Wise now"}</button>
      <Note r={r} />
    </form>
  );
}

/** "Draft Wise payment" on a PO row: the next payment from the vendor's terms; the amount can be changed. */
export function PoPayButton({ poNumber, amount, why }: { poNumber: string; amount: number; why: string }) {
  const [r, act, pending] = useActionState(draftPoPaymentAction, null);
  return (
    <form action={act} className="inline-form po-pay">
      <input type="hidden" name="poNumber" value={poNumber} />
      <span className="small muted">{why}</span>
      <input name="amount" type="number" step="0.01" min="0.01" defaultValue={amount.toFixed(2)} aria-label={`Amount for PO ${poNumber}`} />
      <button type="submit" disabled={pending}>{pending ? "Drafting…" : "Draft Wise payment"}</button>
      <Note r={r} />
    </form>
  );
}

/**
 * Picks the Wise recipient for one payee, from the saved recipients in Wise (HQ never types bank details).
 * Saved to Settings (3PL NL) or the vendor's row.
 */
export function RecipientPicker({ payee, kind, currency, current }: { payee: string; kind: string; currency: string; current: string }) {
  const [list, setList] = useState<WiseRecipient[] | null>(null);
  const [err, setErr] = useState("");
  const [all, setAll] = useState(false);
  useEffect(() => {
    let alive = true;
    wiseRecipients(all ? undefined : currency || undefined).then((r) => {
      if (!alive) return;
      if (r.ok) setList(r.list);
      else setErr(r.message);
    });
    return () => {
      alive = false;
    };
  }, [currency, all]);
  if (err) return <span className="small fail">{err}</span>;
  if (!list) return <span className="small muted">Loading Wise recipients…</span>;
  const guess = current || list.find((r) => r.name.toLowerCase().includes(payee.toLowerCase().split(/[ ,.]/)[0] ?? ""))?.id || "";
  return (
    <form action={setPayeeRecipientAction} className="inline-form recipient-pick">
      <input type="hidden" name="payee" value={payee} />
      <input type="hidden" name="kind" value={kind} />
      <select name="recipient" defaultValue={guess} aria-label={`Wise recipient for ${payee}`}>
        <option value="">Pick a Wise recipient…</option>
        {list.map((r) => (
          <option key={r.id} value={r.id}>{r.name} · {r.currency} {r.summary}</option>
        ))}
      </select>
      <button type="submit" className="secondary small-btn">Save</button>
      {!all && <button type="button" className="link-btn small" onClick={() => setAll(true)}>show all currencies</button>}
      {!list.length && <span className="small muted">No {currency} recipients in Wise yet: add {payee} as a recipient in Wise first.</span>}
    </form>
  );
}
