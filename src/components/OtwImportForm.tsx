"use client";

import { useActionState } from "react";
import { otwImportAction, type OtwImportState } from "@/app/products/otw-import/actions";
import { OTW_FIELDS } from "@/lib/otw-import";
import type { CellValue } from "@/schema/types";

const show = (v: CellValue) => (v === null || v === undefined || v === "" ? "—" : String(v));

export function OtwImportForm() {
  const [state, action, pending] = useActionState<OtwImportState | null, FormData>(otwImportAction, null);
  const plan = state?.plan;
  return (
    <form action={action} className="card">
      {!plan ? (
        <>
          <label>
            Upload files (CSV, several at once is fine)
            <input type="file" name="files" accept=".csv,text/csv" multiple />
          </label>
          <label>
            …or paste rows, header line included
            <textarea name="pasted" rows={4} placeholder="Name,SKU,…,Customs Description,…,Weight,Height,Width,Length,Country Of Manufacture,Tariff Code,…" />
          </label>
          <div className="line-actions">
            <button type="submit" name="intent" value="preview" disabled={pending}>{pending ? "Reading…" : "Preview changes"}</button>
          </div>
        </>
      ) : (
        <>
          <input type="hidden" name="kept" value={JSON.stringify(state?.files ?? [])} />
          <p>
            <strong>{plan.items.length}</strong> product{plan.items.length === 1 ? "" : "s"} to update
            {plan.alreadyComplete ? ` · ${plan.alreadyComplete} already match` : ""}
            {plan.unknownSkus.length ? ` · not in the app: ${plan.unknownSkus.join(", ")}` : ""}
          </p>
          {plan.items.length > 0 && (
            <div className="table-wrap">
              <table className="grid">
                <thead>
                  <tr><th>SKU</th><th>Name</th>{OTW_FIELDS.map((f) => <th key={f.key}>{f.label}</th>)}<th>From</th></tr>
                </thead>
                <tbody>
                  {plan.items.map((it) => (
                    <tr key={it.sku}>
                      <td>{it.sku}</td>
                      <td>{it.name}</td>
                      {OTW_FIELDS.map((f) => {
                        const fill = it.fills[f.key];
                        const c = it.conflicts[f.key];
                        if (fill !== undefined) return <td key={f.key} className="cell-fill" title="Blank now; will be filled">{show(fill)}</td>;
                        if (c) return (
                          <td key={f.key} className="cell-warn">
                            <label className="small" title="Different from the app. Tick to replace.">
                              <input type="checkbox" name={`ow_${it.sku}_${f.key}`} value="yes" /> {show(c.file)}
                              <span className="muted"> (now {show(c.current)})</span>
                            </label>
                          </td>
                        );
                        return <td key={f.key} className="muted">·</td>;
                      })}
                      <td className="small muted">{it.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="small muted">Green cells are blank in the app and will be filled. Yellow cells differ: tick one to replace the app&apos;s value.</p>
          <div className="line-actions">
            {plan.items.length > 0 && <button type="submit" name="intent" value="apply" disabled={pending}>{pending ? "Saving…" : "Apply"}</button>}
            <button type="button" className="secondary" onClick={() => window.location.assign("/products/otw-import")}>Start over</button>
          </div>
        </>
      )}
      {state?.message && <p className={state.ok ? "ok" : "fail"} role="status">{state.message}</p>}
    </form>
  );
}
