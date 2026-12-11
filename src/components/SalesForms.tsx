"use client";

import { useActionState, useState } from "react";
import { logTouchAction, refreshShopifyAction, sendSampleAction, type SalesResult } from "@/app/wholesale/actions";

function Result({ state }: { state: SalesResult | null }) {
  if (!state) return null;
  return (
    <p className={state.ok ? "ok" : "error"} role="status">
      {state.message}
      {state.url && (
        <>
          {" "}
          <a href={state.url} target="_blank" rel="noreferrer">Open in Shopify ↗</a>
        </>
      )}
    </p>
  );
}

/** Log an email, call or visit: status, next step, follow-up date and a note. */
export function LogTouchForm({ id, status, statuses, nextAction, defaultFollowUp }: { id: string; status: string; statuses: readonly string[]; nextAction: string; defaultFollowUp: string }) {
  const [state, action, pending] = useActionState<SalesResult | null, FormData>(logTouchAction, null);
  return (
    <form action={action} className="card sales-touch" key={`${status}|${nextAction}|${defaultFollowUp}`}>
      <h2>Log a touch</h2>
      <input type="hidden" name="id" value={id} />
      <div className="sales-touch-grid">
        <label>
          Status
          <select name="status" defaultValue={status}>
            {statuses.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="wide">
          Next action
          <input name="nextAction" defaultValue={nextAction} placeholder="e.g. Call the buyer Tuesday" />
        </label>
        <label>
          Follow up on
          <input type="date" name="followUp" defaultValue={defaultFollowUp} />
        </label>
        <label className="full">
          What happened (added to the notes with today&apos;s date)
          <input name="note" placeholder="e.g. Emailed the buyer the wholesale sheet" />
        </label>
      </div>
      <button type="submit" disabled={pending}>{pending ? "Saving…" : "Log it"}</button>
      <Result state={state} />
    </form>
  );
}

/** The sample box button, with a confirm step that shows what will happen. */
export function SampleBoxForm({ id, shopName, kit, shipTo, sentBefore, pendingDraft, problem }: { id: string; shopName: string; kit: string[]; shipTo: string; sentBefore: string; pendingDraft: boolean; problem: string }) {
  const [state, action, pending] = useActionState<SalesResult | null, FormData>(sendSampleAction, null);
  const [confirm, setConfirm] = useState(false);
  const [again, setAgain] = useState(false);
  const blocked = !!problem || (!!sentBefore && !pendingDraft && !again);
  return (
    <form action={action} className="card sales-sample">
      <h2>Sample box</h2>
      <input type="hidden" name="id" value={id} />
      <p className="muted small">A $0 Shopify order (discount &ldquo;Wholesale Sample - {shopName}&rdquo;). EU shops ship from NL. Contents and customer are in Settings → Wholesale.</p>
      <ul className="small">
        {kit.map((k) => (
          <li key={k}>{k}</li>
        ))}
      </ul>
      <p className="small"><strong>Ship to:</strong> {shipTo || "—"}</p>
      {problem && <p className="error small">{problem}</p>}
      {sentBefore && !pendingDraft && (
        <label className="small block">
          <input type="checkbox" name="again" value="1" checked={again} onChange={(e) => setAgain(e.target.checked)} /> Already sent ({sentBefore}). Send another
        </label>
      )}
      {pendingDraft && <p className="small">A draft from an earlier try is waiting. Pressing the button completes it (no second order).</p>}
      {!confirm ? (
        <button type="button" disabled={blocked || pending} onClick={() => setConfirm(true)}>
          {pendingDraft ? "Finish the sample order" : "Send sample box"}
        </button>
      ) : (
        <span className="confirm-row">
          <button type="submit" disabled={pending} onClick={() => setTimeout(() => setConfirm(false), 0)}>
            {pending ? "Creating order…" : `Yes, create the $0 order`}
          </button>
          <button type="button" className="secondary" onClick={() => setConfirm(false)} disabled={pending}>Cancel</button>
        </span>
      )}
      <Result state={state} />
    </form>
  );
}

/** Re-reads orders and spend from Shopify for every shop (or one). */
export function RefreshShopifyButton({ id, label }: { id?: string; label: string }) {
  const [state, action, pending] = useActionState<SalesResult | null, FormData>(refreshShopifyAction, null);
  return (
    <form action={action} className="inline-form">
      {id && <input type="hidden" name="id" value={id} />}
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Checking Shopify…" : label}</button>
      <Result state={state} />
    </form>
  );
}
