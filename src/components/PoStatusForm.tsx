"use client";

import { useActionState } from "react";
import { setPoStatus, type ActionResult } from "@/app/po/actions";
import { PO_STATUSES } from "@/schema/tables";

/** Sets the status of every line on a PO at once. */
export function PoStatusForm({ poNumber, current }: { poNumber: string; current: string }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(setPoStatus, null);
  return (
    <form action={action} className="po-status">
      <input type="hidden" name="poNumber" value={poNumber} />
      <label>
        Set every line to
        <select name="status" defaultValue={current}>
          {PO_STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={pending}>{pending ? "Updating…" : "Apply to whole PO"}</button>
      {state && <span className={state.ok ? "ok" : "fail"} role="status">{state.message}</span>}
    </form>
  );
}
