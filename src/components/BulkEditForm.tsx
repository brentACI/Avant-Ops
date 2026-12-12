"use client";

import { useActionState, useRef, useState } from "react";
import { bulkEditProductsAction, type BulkResult } from "@/app/products/bulk-edit/actions";

export interface BulkField {
  key: string;
  label: string;
  type: string;
  options?: readonly string[];
}
export interface BulkRow {
  sku: string;
  name: string;
  values: Record<string, string>;
}

/** Fields shown as columns when the page opens; any other field can be added. */
const DEFAULT_COLUMNS = ["status", "caseQty", "primaryVendor", "leadTimeDays", "unitCost", "shippingCostEstimate", "cogs", "retailPrice"];

/**
 * Spreadsheet-style editor for the ticked products: one row per product, one column per chosen field.
 * Each column has an "Apply to all" box that copies a value into every row (still only saved on Save).
 */
export function BulkEditForm({ rows, fields }: { rows: BulkRow[]; fields: BulkField[] }) {
  const [state, action, pending] = useActionState<BulkResult | null, FormData>(bulkEditProductsAction, null);
  const [cols, setCols] = useState(() => fields.filter((f) => DEFAULT_COLUMNS.includes(f.key)).map((f) => f.key));
  const formRef = useRef<HTMLFormElement>(null);
  const shown = fields.filter((f) => cols.includes(f.key));
  const toggle = (k: string) => setCols((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]));

  const applyAll = (key: string) => {
    const form = formRef.current;
    if (!form) return;
    const src = form.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-all="${key}"]`);
    if (!src || (src instanceof HTMLSelectElement && src.value === "")) return;
    form.querySelectorAll<HTMLInputElement | HTMLSelectElement>(`[data-col="${key}"]`).forEach((el) => {
      el.value = src.value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const markChanged = (e: React.FormEvent<HTMLFormElement>) => {
    const el = e.target as HTMLInputElement;
    if (!el.dataset.col) return;
    el.closest("td")?.classList.toggle("cell-changed", el.value !== el.dataset.orig);
  };

  const cell = (f: BulkField, i: number, value: string) => {
    const common = { name: `c_${i}_${f.key}`, "data-col": f.key, "data-orig": value, defaultValue: value, "aria-label": f.label };
    return f.options ? (
      <select {...common}>
        {!f.options.includes(value) && <option value={value}>{value ? `${value} (not in list)` : "(blank)"}</option>}
        {f.options.map((o) => <option key={o} value={o}>{o || "(none)"}</option>)}
      </select>
    ) : (
      <input {...common} type={f.type === "date" ? "date" : "text"} defaultValue={f.type === "date" ? value.slice(0, 10) : value} inputMode={f.type === "number" ? "decimal" : undefined} />
    );
  };

  return (
    <form ref={formRef} action={action} onInput={markChanged} className="bulk-matrix" key={JSON.stringify(rows)}>
      <fieldset className="col-picker">
        <legend>Columns</legend>
        {fields.map((f) => (
          <button key={f.key} type="button" className={cols.includes(f.key) ? "chip on" : "chip"} aria-pressed={cols.includes(f.key)} onClick={() => toggle(f.key)}>
            {cols.includes(f.key) ? "✓ " : ""}{f.label}
          </button>
        ))}
      </fieldset>
      {shown.map((f) => <input key={f.key} type="hidden" name="field" value={f.key} />)}
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr><th>SKU</th><th>Name</th>{shown.map((f) => <th key={f.key}>{f.label}</th>)}</tr>
            <tr className="apply-row">
              <th colSpan={2}>Apply to all</th>
              {shown.map((f) => (
                <th key={f.key}>
                  <span className="apply-all">
                    {f.options ? (
                      <select data-all={f.key} aria-label={`Value for every ${f.label}`} defaultValue="">
                        <option value="">Choose…</option>
                        {f.options.filter(Boolean).map((o) => <option key={o}>{o}</option>)}
                      </select>
                    ) : (
                      <input data-all={f.key} type={f.type === "date" ? "date" : "text"} aria-label={`Value for every ${f.label}`} inputMode={f.type === "number" ? "decimal" : undefined} />
                    )}
                    <button type="button" className="secondary small-btn" onClick={() => applyAll(f.key)} title={`Copy into every row's ${f.label}`}>↓</button>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.sku}>
                <td>
                  <input type="hidden" name="sku" value={r.sku} />
                  {r.sku}
                </td>
                <td className="wrap">{r.name}</td>
                {shown.map((f) => (
                  <td key={f.key}>
                    {cell(f, i, r.values[f.key] ?? "")}
                    <input type="hidden" name={`o_${i}_${f.key}`} value={r.values[f.key] ?? ""} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="line-actions">
        <button type="submit" disabled={pending}>{pending ? "Saving…" : "Save changes"}</button>
        <span className="muted small">Changed cells are highlighted. A cell you empty is cleared.</span>
      </div>
      {state && <p className={state.ok ? "ok" : "fail"} role="status">{state.message}</p>}
    </form>
  );
}
