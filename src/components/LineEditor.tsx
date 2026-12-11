"use client";

import { useActionState } from "react";
import { updatePoLine, type ActionResult } from "@/app/po/actions";
import { PO_STATUSES } from "@/schema/tables";
import type { CellValue } from "@/schema/types";

type Values = Record<string, CellValue>;

const NUMBER_FIELDS: { key: string; label: string; step?: string }[] = [
  { key: "usQty", label: "US qty" },
  { key: "nlQty", label: "NL qty" },
  { key: "officeQty", label: "Office qty" },
  { key: "unitCost", label: "Unit cost ($)", step: "0.01" },
  { key: "poShipping", label: "PO shipping ($)", step: "0.01" },
  { key: "leadTimeDays", label: "Lead time (days)" },
];

function str(v: CellValue | undefined): string {
  return v === null || v === undefined ? "" : String(v);
}

/** Editable card for one PO line. Only changed fields are sent. */
export function LineEditor({
  rowNumber,
  values,
  shippingMethods,
}: {
  rowNumber: number;
  values: Values;
  shippingMethods: string[];
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(updatePoLine, null);
  // Remount the inputs when the saved values change so they show what's in the sheet.
  const formKey = JSON.stringify(values);

  return (
    <form action={action} className="line" key={formKey}>
      <input type="hidden" name="rowNumber" value={rowNumber} />
      <input type="hidden" name="poNumber" value={str(values.poNumber)} />
      <input type="hidden" name="sku" value={str(values.sku)} />

      <div className="line-head">
        <div>
          <strong>{str(values.sku)}</strong> <span className="muted">{str(values.productName)}</span>
        </div>
        <div className="muted">
          Order qty {str(values.orderQty)} · Landed {typeof values.totalLandedCost === "number"
            ? values.totalLandedCost.toLocaleString("en-US", { style: "currency", currency: "USD" })
            : str(values.totalLandedCost)} · Expected {str(values.expectedArrival) || "—"}
        </div>
      </div>

      <div className="fields">
        <label>
          Status
          <select name="f_status" defaultValue={str(values.status)}>
            {PO_STATUSES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <input type="hidden" name="o_status" value={str(values.status)} />
        </label>
        {NUMBER_FIELDS.map((f) => (
          <label key={f.key}>
            {f.label}
            <input
              name={`f_${f.key}`}
              type="number"
              step={f.step ?? "1"}
              min="0"
              defaultValue={str(values[f.key])}
            />
            <input type="hidden" name={`o_${f.key}`} value={str(values[f.key])} />
          </label>
        ))}
        <label>
          Shipping method
          <input name="f_shippingMethod" list="shipping-methods" defaultValue={str(values.shippingMethod)} />
          <input type="hidden" name="o_shippingMethod" value={str(values.shippingMethod)} />
        </label>
        <label className="wide">
          Notes
          <input name="f_notes" defaultValue={str(values.notes)} />
          <input type="hidden" name="o_notes" value={str(values.notes)} />
        </label>
      </div>
      <datalist id="shipping-methods">
        {shippingMethods.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>

      <div className="line-actions">
        <button type="submit" disabled={pending}>{pending ? "Saving…" : "Save line"}</button>
        {state && <span className={state.ok ? "ok" : "fail"} role="status">{state.message}</span>}
      </div>
    </form>
  );
}
