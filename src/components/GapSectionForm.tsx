"use client";

import { useActionState, useRef, useState } from "react";
import Link from "next/link";
import { pushGapsAction, type PushResult } from "@/app/products/shopify-costs/actions";
import { bulkEditProductsAction, type BulkResult } from "@/app/products/bulk-edit/actions";

export interface GapRow {
  key: string;
  sku: string;
  name: string;
  field: string;
  app: string;
  shopify: string;
  pushable: boolean;
  /** The app fields behind this row, editable in place (Dimensions has three). */
  inputs: { key: string; label: string; value: string; numeric: boolean }[];
}

type Asking = null | "save" | "push" | "pushAll";

/**
 * One Gaps section (Brent, 2026-12-11): edit the app's values in place, and push the app's values to
 * Shopify for the ticked rows or all rows in this section. Every write asks "Are you sure?" first.
 */
export function GapSectionForm({ section, rows, canEdit }: { section: string; rows: GapRow[]; canEdit: boolean }) {
  const [pushState, pushAction, pushing] = useActionState<PushResult | null, FormData>(pushGapsAction, null);
  const [saveState, saveAction, saving] = useActionState<BulkResult | null, FormData>(bulkEditProductsAction, null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [edited, setEdited] = useState<Record<string, string>>({});
  const [asking, setAsking] = useState<Asking>(null);
  const [asked, setAsked] = useState<Asking>(null);
  const pushable = rows.filter((r) => r.pushable).map((r) => r.key);
  const skus = [...new Set(rows.map((r) => r.sku))];
  const fields = [...new Set(rows.flatMap((r) => r.inputs.map((i) => i.key)))];
  const dirty = rows.flatMap((r) => r.inputs.map((i) => ({ r, i }))).filter(({ r, i }) => {
    const v = edited[`${r.sku}|${i.key}`];
    return v !== undefined && v.trim() !== i.value;
  }).length;
  const pending = pushing || saving;
  const last = useRef<string | null>(null);
  // Click ticks one row; shift-click ticks (or clears) every pushable row between it and the last one clicked.
  const toggle = (k: string, shift: boolean) => {
    const n = new Set(picked);
    const on = !n.has(k);
    const a = pushable.indexOf(k);
    const b = last.current ? pushable.indexOf(last.current) : -1;
    const range = shift && a >= 0 && b >= 0 ? pushable.slice(Math.min(a, b), Math.max(a, b) + 1) : [k];
    for (const x of range) {
      if (on) n.add(x);
      else n.delete(x);
    }
    last.current = k;
    setPicked(n);
  };

  const confirmText =
    asking === "save"
      ? `Save ${dirty} change${dirty === 1 ? "" : "s"} to the app's product data? Each is logged in the product's History.`
      : asking === "push"
        ? `Overwrite Shopify with the app's value for ${picked.size} ticked row${picked.size === 1 ? "" : "s"} in ${section}?`
        : `Overwrite Shopify with the app's value for all ${pushable.length} row${pushable.length === 1 ? "" : "s"} in ${section}?`;

  return (
    <form className="gap-form">
      <input type="hidden" name="section" value={section} />
      {asking === "pushAll" && <input type="hidden" name="all" value="yes" />}
      {skus.map((s) => <input key={s} type="hidden" name="sku" value={s} />)}
      {fields.map((f) => <input key={f} type="hidden" name="field" value={f} />)}
      <div className="table-wrap fit">
        <table className="grid compact">
          <thead>
            <tr>
              {canEdit && (
                <th>
                  <input
                    type="checkbox"
                    aria-label="Select all in this section"
                    disabled={!pushable.length}
                    checked={picked.size > 0 && picked.size === pushable.length}
                    onChange={(e) => setPicked(e.target.checked ? new Set(pushable) : new Set())}
                  />
                </th>
              )}
              <th>SKU</th><th>Product</th><th>Field</th><th>App</th><th>Shopify</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => {
              const i = skus.indexOf(g.sku);
              return (
                <tr key={g.key}>
                  {canEdit && (
                    <td>
                      <input type="checkbox" name="gap" value={g.key} disabled={!g.pushable} title={g.pushable ? "Push the app's value to Shopify (shift-click to tick a range)" : "Nothing in the app to push"} checked={picked.has(g.key)} onChange={() => {}} onClick={(e) => toggle(g.key, e.shiftKey)} />
                    </td>
                  )}
                  <td><Link className="po-link" href={`/products/${encodeURIComponent(g.sku)}`}>{g.sku}</Link></td>
                  <td>{g.name}</td>
                  <td>{g.field}</td>
                  <td className={g.app ? "" : "cell-warn"}>
                    {canEdit && g.inputs.length ? (
                      <span className="gap-inputs">
                        {g.inputs.map((inp) => (
                          <span key={inp.key}>
                            <input type="hidden" name={`o_${i}_${inp.key}`} value={inp.value} />
                            <input
                              name={`c_${i}_${inp.key}`}
                              aria-label={`${g.sku} ${inp.label}`}
                              placeholder={inp.label}
                              inputMode={inp.numeric ? "decimal" : undefined}
                              className={inp.numeric ? "num-input" : undefined}
                              defaultValue={inp.value}
                              onChange={(e) => setEdited((m) => ({ ...m, [`${g.sku}|${inp.key}`]: e.target.value }))}
                            />
                          </span>
                        ))}
                      </span>
                    ) : (
                      g.app || "blank"
                    )}
                  </td>
                  <td className={g.shopify ? "" : "cell-warn"}>{g.shopify || "blank"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canEdit && !asking && (
        <div className="line-actions">
          <button type="button" disabled={pending || dirty === 0} onClick={() => setAsking("save")}>
            {saving ? "Saving…" : `Save ${dirty || ""} app edit${dirty === 1 ? "" : "s"}`}
          </button>
          <button type="button" disabled={pending || picked.size === 0 || dirty > 0} onClick={() => setAsking("push")}>
            {pushing && asked === "push" ? "Updating Shopify…" : `Push ${picked.size || ""} ticked to Shopify`}
          </button>
          <button type="button" className="secondary" disabled={pending || !pushable.length || dirty > 0} onClick={() => setAsking("pushAll")}>
            {pushing && asked === "pushAll" ? "Updating Shopify…" : `Push all ${pushable.length} in ${section}`}
          </button>
          {pending && <span className="busy-note" role="status">Working… this takes a few seconds.</span>}
          {!pending && dirty > 0 && <span className="muted small">Save your app edits before pushing.</span>}
        </div>
      )}
      {asking && (
        <div className="delete-note confirm" role="alertdialog" aria-label="Are you sure?">
          <p><strong>Are you sure?</strong> {confirmText}</p>
          <div className="row-actions">
            <button
              type="submit"
              formAction={(fd) => {
                setAsked(asking);
                setAsking(null);
                if (asking === "save") return saveAction(fd);
                setPicked(new Set());
                return pushAction(fd);
              }}
            >
              {asking === "save" ? "Yes, save" : "Yes, push to Shopify"}
            </button>
            <button type="button" className="secondary" onClick={() => setAsking(null)}>Cancel</button>
          </div>
        </div>
      )}
      {[saveState, pushState].map(
        (s, n) =>
          s && (
            <div key={n} className={s.ok ? "ok" : "fail"} role="status">
              <p>{s.message}</p>
              {"details" in s && Array.isArray(s.details) && s.details.length > 0 && <ul className="small">{s.details.map((d: string) => <li key={d}>{d}</li>)}</ul>}
            </div>
          ),
      )}
    </form>
  );
}
