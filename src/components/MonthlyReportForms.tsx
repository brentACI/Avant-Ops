"use client";

import { useActionState, useState } from "react";
import {
  buildMonthlyAction,
  draftTakeawaysAction,
  finalizeMonthlyAction,
  reopenMonthlyAction,
  saveTakeawaysAction,
  type ActionResult,
} from "@/app/finance/monthly-report/actions";

const Status = ({ state }: { state: ActionResult | null }) =>
  state ? <span className={state.ok ? "ok" : "fail"} role="status">{state.message}</span> : null;

/** "Build from Shopify" / "Refresh numbers" for a Draft month. */
export function BuildMonthlyButton({ month, label }: { month: string; label: string }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(buildMonthlyAction, null);
  return (
    <form action={action} className="row-actions no-print">
      <input type="hidden" name="month" value={month} />
      <button type="submit" disabled={pending}>{pending ? "Reading Shopify… (up to a few minutes the first time)" : label}</button>
      <Status state={state} />
    </form>
  );
}

/** Key takeaways: edit, save, let Claude draft them, then Mark final (asks first; emails the report). */
export function TakeawaysEditor({ month, initial, recipients }: { month: string; initial: string; recipients: string }) {
  const [text, setText] = useState(initial);
  const [seen, setSeen] = useState(initial);
  // A Claude draft arrives as a new `initial` from the server: show it.
  if (initial !== seen) {
    setSeen(initial);
    setText(initial);
  }
  const [saveState, save, saving] = useActionState<ActionResult | null, FormData>(saveTakeawaysAction, null);
  const [draftState, draft, drafting] = useActionState<ActionResult | null, FormData>(draftTakeawaysAction, null);
  const [finalState, finalize, finalizing] = useActionState<ActionResult | null, FormData>(finalizeMonthlyAction, null);
  const [asking, setAsking] = useState(false);
  return (
    <div className="no-print">
      <form action={save}>
        <input type="hidden" name="month" value={month} />
        <label htmlFor="takeaways" className="small muted">One takeaway per line.</label>
        <textarea id="takeaways" name="takeaways" rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder="- What happened this month, in a line or two each" />
        <div className="row-actions">
          <button type="submit" disabled={saving}>{saving ? "Saving…" : "Save takeaways"}</button>
          <button type="submit" formAction={draft} className="secondary" disabled={drafting}>{drafting ? "Claude is writing…" : text.trim() ? "Redraft with Claude" : "Draft with Claude"}</button>
          {!asking && <button type="button" className="secondary" onClick={() => setAsking(true)}>Mark final…</button>}
          <Status state={drafting ? null : (draftState ?? saveState)} />
        </div>
      </form>
      {asking && (
        <form action={finalize} className="delete-note confirm" role="alertdialog" aria-label="Mark this report final?">
          <input type="hidden" name="month" value={month} />
          <input type="hidden" name="confirm" value="yes" />
          <input type="hidden" name="takeaways" value={text} />
          <p>
            <strong>Mark this report final?</strong> The numbers and takeaways are frozen{recipients ? `, and it's emailed to ${recipients}` : " (no recipients are set in Settings, so it isn't emailed)"}.
          </p>
          <div className="row-actions">
            <button type="submit" disabled={finalizing}>{finalizing ? "Finishing…" : "Yes, mark final"}</button>
            <button type="button" className="secondary" onClick={() => setAsking(false)} disabled={finalizing}>Cancel</button>
            <Status state={finalState} />
          </div>
        </form>
      )}
    </div>
  );
}

/** Admins: reopen a final month for a correction. */
export function ReopenMonthlyButton({ month }: { month: string }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(reopenMonthlyAction, null);
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className="secondary no-print" onClick={() => setAsking(true)}>Reopen…</button>;
  return (
    <form action={action} className="delete-note confirm no-print" role="alertdialog" aria-label="Reopen this report?">
      <input type="hidden" name="month" value={month} />
      <input type="hidden" name="confirm" value="yes" />
      <p><strong>Reopen as a draft?</strong> You can change the numbers and takeaways, then mark it final again (which emails it again).</p>
      <div className="row-actions">
        <button type="submit" disabled={pending}>{pending ? "Reopening…" : "Yes, reopen"}</button>
        <button type="button" className="secondary" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
        <Status state={state} />
      </div>
    </form>
  );
}
