"use client";

import { useActionState, useState } from "react";
import { sendToShiphero, type ActionResult } from "@/app/po/actions";

/**
 * "Send to ShipHero": creates the PO in ShipHero for the US warehouse lines. Asks first, because a PO
 * there can't be unsent from here. Shows where it went once sent.
 */
export function PoShipheroButton({ poNumber, skus, units, sentId, configured }: { poNumber: string; skus: number; units: number; sentId: string; configured: boolean }) {
  const [asking, setAsking] = useState(false);
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(sendToShiphero, null);
  if (state?.ok) return <p className="ok card" role="status">{state.message}</p>;
  if (sentId) return <p className="muted small receive-all">In ShipHero for the US warehouse (ShipHero PO {sentId}). Change it there.</p>;
  if (!configured) return <p className="muted small receive-all">To send this PO to the US warehouse, paste the ShipHero tokens in Settings → Connections.</p>;
  if (!asking) {
    return (
      <p className="receive-all">
        <button type="button" className="secondary" onClick={() => setAsking(true)}>Send to ShipHero</button>
        <span className="muted small"> Creates this PO in ShipHero for the US warehouse: {skus} SKU{skus === 1 ? "" : "s"}, {units.toLocaleString("en-US")} units. Only the PO is created; no product data is changed.</span>
      </p>
    );
  }
  return (
    <form action={action} className="delete-note confirm receive-all" role="alertdialog" aria-label="Send this PO to ShipHero?">
      <input type="hidden" name="poNumber" value={poNumber} />
      <input type="hidden" name="confirm" value="yes" />
      <p>
        <strong>Create PO {poNumber} in ShipHero?</strong> {units.toLocaleString("en-US")} US warehouse units across {skus} SKU{skus === 1 ? "" : "s"}, at the unit costs on this PO. Every SKU must already exist in ShipHero. After this, changes to the PO are made in ShipHero.
      </p>
      <div className="row-actions">
        <button type="submit" disabled={pending}>{pending ? "Sending…" : "Yes, create it in ShipHero"}</button>
        <button type="button" className="secondary" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
        {state && !state.ok && <span className="fail" role="status">{state.message}</span>}
      </div>
    </form>
  );
}
