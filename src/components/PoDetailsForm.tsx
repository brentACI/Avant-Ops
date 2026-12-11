"use client";

import { useActionState } from "react";
import { setPoDetails, type ActionResult } from "@/app/po/actions";

/** PO-level fields: one shipping method and one expected arrival override for the whole PO (Brent, 2026-12-11). */
export function PoDetailsForm({
  poNumber,
  method,
  override,
  mixed,
  calculated,
  choices,
}: {
  poNumber: string;
  method: string;
  override: string;
  /** Lines disagree today (old data). */
  mixed: string[];
  /** Latest arrival calculated from Date Created + lead time, for reference. */
  calculated: string | null;
  choices: string[];
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(setPoDetails, null);
  return (
    <form action={action} className="po-status po-details" key={`${method}|${override}`}>
      <input type="hidden" name="poNumber" value={poNumber} />
      <label>
        Shipping method
        <input name="shippingMethod" list="po-shipping-methods" defaultValue={method} placeholder="e.g. Sea, Air, DHL" />
      </label>
      <datalist id="po-shipping-methods">
        {choices.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <label>
        Expected arrival (override)
        <input name="expectedOverride" type="date" defaultValue={override} title="Leave blank to use Date Created + lead time." />
      </label>
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Saving…" : "Save for whole PO"}</button>
      <span className="muted small">{calculated ? `Calculated from lead time: ${calculated}. ` : ""}Leave the date blank to use it.</span>
      {mixed.length > 0 && !state && <span className="fail">Lines differ on {mixed.join(" and ")}. Save once to set it for the whole PO.</span>}
      {state && <span className={state.ok ? "ok" : "fail"} role="status">{state.message}</span>}
    </form>
  );
}
