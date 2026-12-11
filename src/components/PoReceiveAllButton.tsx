"use client";

import { useActionState, useState } from "react";
import { receiveAllAndClose, type ActionResult } from "@/app/po/actions";

/** "Receive all and close": every ordered unit counts as received, and the PO closes. Asks first. */
export function PoReceiveAllButton({ poNumber, units }: { poNumber: string; units: number }) {
  const [asking, setAsking] = useState(false);
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(receiveAllAndClose, null);
  if (state?.ok) return <p className="ok card" role="status">{state.message}</p>;
  if (!asking) {
    return (
      <p className="receive-all">
        <button type="button" onClick={() => setAsking(true)}>Receive all and close</button>
        <span className="muted small"> Everything arrived as ordered? One click fills in every count and closes the PO.</span>
      </p>
    );
  }
  return (
    <form action={action} className="delete-note confirm receive-all" role="alertdialog" aria-label="Receive everything and close this PO?">
      <input type="hidden" name="poNumber" value={poNumber} />
      <input type="hidden" name="confirm" value="yes" />
      <p>
        <strong>Receive everything and close PO {poNumber}?</strong> {units > 0 ? `${units.toLocaleString("en-US")} remaining unit${units === 1 ? "" : "s"} will be marked received today.` : "Every unit is already in."} The PO then drops out of all inventory math.
      </p>
      <div className="row-actions">
        <button type="submit" disabled={pending}>{pending ? "Closing…" : "Yes, receive all and close"}</button>
        <button type="button" className="secondary" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
        {state && !state.ok && <span className="fail" role="status">{state.message}</span>}
      </div>
    </form>
  );
}
