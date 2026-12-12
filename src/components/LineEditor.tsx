"use client";

import { useActionState } from "react";
import { updatePoLine, type ActionResult } from "@/app/po/actions";
import { actualLead, expectedLabel, fmtMoney, lineTotals, outstanding, receivedQty } from "@/lib/po";
import type { CellValue } from "@/schema/types";

type Values = Record<string, CellValue>;

const NUMBER_FIELDS: { key: string; label: string; step?: string }[] = [
  { key: "usQty", label: "US qty" },
  { key: "nlQty", label: "NL qty" },
  { key: "officeQty", label: "Office qty" },
  { key: "unitCost", label: "Unit cost ($)", step: "0.01" },
];

function str(v: CellValue | undefined): string {
  return v === null || v === undefined ? "" : String(v);
}

/** Editable card for one PO line. Only changed fields are sent. */
export function LineEditor({
  rowNumber,
  values,
  productLead,
}: {
  rowNumber: number;
  values: Values;
  /** The product's Lead Time (days): PO lines always use it (edit it on the product). */
  productLead: number | null;
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(updatePoLine, null);
  // Remount the inputs when the saved values change so they show what's in the DB.
  const formKey = JSON.stringify(values);
  const totals = lineTotals(values);

  return (
    <form action={action} className="line" key={formKey}>
      <input type="hidden" name="rowNumber" value={rowNumber} />
      <input type="hidden" name="lineId" value={str(values.lineId)} />
      <input type="hidden" name="poNumber" value={str(values.poNumber)} />

      <div className="line-head">
        <div>
          <strong>{str(values.sku)}</strong> <span className="muted">{str(values.productName)}</span>
        </div>
        <div className="muted">
          Order qty {totals.orderQty} · Subtotal {fmtMoney(totals.subtotal)} · Shipping share {fmtMoney(typeof values.shippingCost === "number" ? values.shippingCost : 0)} · Landed {fmtMoney(totals.landed)} ·
          Expected {expectedLabel(totals)}
          {totals.overridden && totals.calculatedArrival && <> · calculated {totals.calculatedArrival}</>}
          {typeof values.orderedDate === "string" && values.orderedDate && (
            <> · Ordered {values.orderedDate}{values.expectedAtOrder ? `, expected then ${values.expectedAtOrder}` : ""}{typeof values.unitCostAtOrder === "number" && values.unitCostAtOrder !== values.unitCost ? `, cost then ${fmtMoney(values.unitCostAtOrder)}` : ""}</>
          )}
          {actualLead(values) && <> · Arrived after {actualLead(values)!.days} days{actualLead(values)!.lateBy ? ` (${actualLead(values)!.lateBy! > 0 ? `${actualLead(values)!.lateBy} late` : `${-actualLead(values)!.lateBy!} early`})` : ""}</>}
          {receivedQty(values) > 0 && <> · Received {receivedQty(values)} of {totals.orderQty}{outstanding(values).total > 0 ? `, ${outstanding(values).total} to come` : ""}</>}
        </div>
      </div>

      <div className="fields">
        <label>
          Status
          <span className="readonly-value" title="Set for the whole PO above. Receiving updates it per line.">{str(values.status)}</span>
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
          Lead time (days)
          <span className="readonly-value" title="From the product's Lead Time (days). Change it on the product page.">
            {productLead ?? str(values.leadTimeDays) ?? "–"} <span className="muted small">from product</span>
          </span>
        </label>
        <label className="wide">
          Notes
          <input name="f_notes" defaultValue={str(values.notes)} />
          <input type="hidden" name="o_notes" value={str(values.notes)} />
        </label>
      </div>

      <div className="line-actions">
        <button type="submit" disabled={pending}>{pending ? "Saving…" : "Save line"}</button>
        {state && <span className={state.ok ? "ok" : "fail"} role="status">{state.message}</span>}
      </div>
    </form>
  );
}
