"use client";

import { useActionState, useState } from "react";
import { setPoDetails, type ActionResult } from "@/app/po/actions";

const days = (from: string | null, to: string | null) => {
  if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return null;
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
};
const leadText = (n: number | null) => (n == null ? "" : `${n} day${n === 1 ? "" : "s"} from the PO date`);

/**
 * PO-level fields: one shipping method, one shipping cost and one expected arrival for the whole PO
 * (Brent, 2026-12-11). Shipping is split across the lines by goods subtotal for landed cost.
 * The arrival shows the date calculated from lead time; Override sets a manual date (shown yellow) and
 * the lead time it implies.
 */
export function PoDetailsForm({
  poNumber,
  method,
  override,
  mixed,
  calculated,
  created,
  choices,
  shipping,
}: {
  poNumber: string;
  method: string;
  override: string;
  /** Lines disagree today (old data). */
  mixed: string[];
  /** Latest arrival calculated from Date Created + lead time. */
  calculated: string | null;
  /** The PO's Date Created, for the lead time an override implies. */
  created: string | null;
  choices: string[];
  /** The PO's shipping cost (sum of the lines' shares). */
  shipping: number;
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(setPoDetails, null);
  const [editing, setEditing] = useState(!!override);
  const [date, setDate] = useState(override);
  const overridden = editing && !!date;
  return (
    <form action={action} className="po-status po-details" key={`${method}|${override}|${shipping}`}>
      <input type="hidden" name="poNumber" value={poNumber} />
      <label>
        Shipping method
        <input name="shippingMethod" list="po-shipping-methods" defaultValue={method} placeholder="e.g. Sea, Air, DHL" />
      </label>
      <label>
        Shipping ($, whole PO)
        <input name="shippingTotal" type="number" step="0.01" min="0" defaultValue={shipping ? String(shipping) : ""} placeholder="0.00" />
        <span className="muted small">Split across lines by subtotal</span>
      </label>
      <datalist id="po-shipping-methods">
        {choices.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <div className="arrival">
        <span className="arrival-label">Expected arrival{overridden ? " (manual)" : ""}</span>
        {editing ? (
          <input name="expectedOverride" type="date" className={date ? "overridden" : ""} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Expected arrival, manual" />
        ) : (
          <>
            <input type="hidden" name="expectedOverride" value="" />
            <span className="arrival-calc">{calculated ?? "No lead time"}</span>
          </>
        )}
        <span className="muted small">
          {overridden ? (
            <>
              Lead time {leadText(days(created, date)) || "unknown"} · calculated date {calculated ?? "none"}.{" "}
              <button
                type="button"
                className="link"
                onClick={() => {
                  setDate("");
                  setEditing(false);
                }}
              >
                Use calculated
              </button>
            </>
          ) : (
            <>
              Calculated from lead time{calculated ? `: ${leadText(days(created, calculated))}` : ""}.{" "}
              {!editing && (
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    setEditing(true);
                    setDate(calculated ?? "");
                  }}
                >
                  Override
                </button>
              )}
            </>
          )}
        </span>
      </div>
      <button type="submit" className="secondary" disabled={pending}>
        {pending ? "Saving…" : "Save for whole PO"}
      </button>
      {mixed.length > 0 && !state && <span className="fail">Lines differ on {mixed.join(" and ")}. Save once to set it for the whole PO.</span>}
      {state && (
        <span className={state.ok ? "ok" : "fail"} role="status">
          {state.message}
        </span>
      )}
    </form>
  );
}
