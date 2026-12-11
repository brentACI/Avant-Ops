"use client";

import { useActionState, useState } from "react";
import { bulkEditProductsAction, type BulkResult } from "@/app/products/bulk-edit/actions";

export interface BulkField {
  key: string;
  label: string;
  type: string;
  options?: readonly string[];
}

export function BulkEditForm({ skus, fields }: { skus: string[]; fields: BulkField[] }) {
  const [state, action, pending] = useActionState<BulkResult | null, FormData>(bulkEditProductsAction, null);
  const [field, setField] = useState("");
  const f = fields.find((x) => x.key === field);
  return (
    <form action={action} className="bulk-edit">
      {skus.map((s) => <input key={s} type="hidden" name="sku" value={s} />)}
      <label>
        Field
        <select name="field" value={field} onChange={(e) => setField(e.target.value)} required>
          <option value="">Choose a field…</option>
          {fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
        </select>
      </label>
      <label>
        New value (leave empty to clear it)
        {f?.options ? (
          <select name="value" key={field}>
            <option value="">(blank)</option>
            {f.options.map((o) => <option key={o}>{o}</option>)}
          </select>
        ) : (
          <input name="value" key={field} inputMode={f?.type === "number" ? "decimal" : undefined} />
        )}
      </label>
      <label className="inline">
        <input type="checkbox" name="clear" value="yes" /> Yes, clear it when the value is empty
      </label>
      <button type="submit" disabled={pending}>{pending ? "Saving…" : `Apply to ${skus.length} product${skus.length === 1 ? "" : "s"}`}</button>
      {state && <p className={state.ok ? "ok" : "fail"} role="status">{state.message}</p>}
    </form>
  );
}
