"use client";
import { SelectAll } from "@/components/SelectAll";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { createPoLinesAction, type CreateResult } from "@/app/po/actions";
import type { OpenIssue } from "@/lib/issues";

export interface QtyRow {
  sku: string;
  name: string;
  /** Group heading (vendor). */
  group: string;
  caseQty: number | null;
  us: number;
  nl: number;
  office?: number;
  selected?: boolean;
  /** Extra read-only columns shown before the inputs. */
  info: (string | number)[];
}

/**
 * Quantity table that creates Draft PO lines. Used by Reorder (one PO per vendor,
 * with checkboxes) and New PO (one vendor, optional existing PO).
 */
export function PoLinesForm({
  rows,
  infoHeaders,
  useSelection,
  vendor,
  po,
  showOffice,
  submitLabel,
  emptyText,
  issues = {},
}: {
  /** Open product issues per SKU: creating a PO with any of them asks to confirm they were raised with the vendor. */
  issues?: Record<string, OpenIssue[]>;
  rows: QtyRow[];
  infoHeaders: string[];
  useSelection: boolean;
  vendor?: string;
  po?: string;
  showOffice?: boolean;
  submitLabel: string;
  /** Shown instead of the table when there are no rows. The form stays mounted so its result stays visible. */
  emptyText?: string;
}) {
  const [state, action, pending] = useActionState<CreateResult | null, FormData>(createPoLinesAction, null);
  const cols = infoHeaders.length + (useSelection ? 1 : 0) + (showOffice ? 6 : 5);
  const formRef = useRef<HTMLFormElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const confirmed = useRef(false);
  const [pendingIssues, setPendingIssues] = useState<[string, OpenIssue[]][]>([]);
  const [raised, setRaised] = useState(false);

  /** SKUs this submit would order: ticked (when there are checkboxes) and with a quantity. */
  function orderedSkus(form: HTMLFormElement): string[] {
    const data = new FormData(form);
    return rows
      .filter((r) => !useSelection || data.get(`sel_${r.sku}`))
      .filter((r) => ["us_", "nl_", "of_"].some((k) => Number(data.get(`${k}${r.sku}`) || 0) > 0))
      .map((r) => r.sku);
  }
  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    if (confirmed.current) {
      confirmed.current = false;
      return;
    }
    const found = orderedSkus(e.currentTarget).filter((s) => issues[s]?.length).map((s) => [s, issues[s]] as [string, OpenIssue[]]);
    if (!found.length) return;
    e.preventDefault();
    setPendingIssues(found);
    setRaised(false);
    dialogRef.current?.showModal();
  }
  function confirmAndSubmit() {
    dialogRef.current?.close();
    confirmed.current = true;
    formRef.current?.requestSubmit();
  }
  const names = new Map(rows.map((r) => [r.sku, r.name]));
  return (
    <form action={action} ref={formRef} onSubmit={onSubmit}>
      <dialog ref={dialogRef} className="confirm-dialog" aria-labelledby="issues-title">
        <h3 id="issues-title">Open product issues on this order</h3>
        <p className="small">Make sure the vendor knows about these before the PO goes out.</p>
        <ul className="small">
          {pendingIssues.map(([sku, list]) => (
            <li key={sku}>
              <strong>{sku}</strong> {names.get(sku)}
              <ul>
                {list.map((i) => (
                  <li key={i.id}>
                    {i.priority ? <span className={`issue-prio prio-${i.priority.replace(/\W+/g, "-").toLowerCase()}`}>{i.priority}</span> : null}{" "}
                    <a className="plain-link" href={`/products/issues/${encodeURIComponent(i.id)}`} target="_blank" rel="noreferrer">{i.title}</a>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <label className="confirm-check">
          <input type="checkbox" checked={raised} onChange={(e) => setRaised(e.target.checked)} /> These issues have been addressed with the vendor
        </label>
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={() => dialogRef.current?.close()}>Go back</button>
          <button type="button" disabled={!raised} onClick={confirmAndSubmit}>{submitLabel}</button>
        </div>
      </dialog>
      {useSelection && <input type="hidden" name="useSelection" value="1" />}
      {vendor && <input type="hidden" name="vendor" value={vendor} />}
      {po && <input type="hidden" name="po" value={po} />}
      {rows.length === 0 ? <p className="muted">{emptyText}</p> : (
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
              {useSelection && <th><SelectAll prefix="sel_" label="Select all" /></th>}
              <th>SKU</th><th>Name</th>
              {infoHeaders.map((h) => <th key={h} className="num">{h}</th>)}
              <th className="num">Case</th>
              <th className="num">US qty</th><th className="num">NL qty</th>
              {showOffice && <th className="num">Office qty</th>}
            </tr>
          </thead>
          <tbody>
            {rows.flatMap((r, i) => {
              const out = [];
              if (i === 0 || r.group !== rows[i - 1].group) {
                out.push(<tr key={`g-${r.group}`} className="group"><td colSpan={cols}>{r.group || "No vendor set"}</td></tr>);
              }
              out.push(
                <tr key={r.sku}>
                  {useSelection && <td><input type="checkbox" name={`sel_${r.sku}`} defaultChecked={r.selected} aria-label={`Include ${r.sku}`} /></td>}
                  <td>{r.sku}</td>
                  <td>{r.name}</td>
                  {r.info.map((x, i) => <td key={i} className="num">{typeof x === "number" ? x.toLocaleString("en-US") : x}</td>)}
                  <td className="num">{r.caseQty ?? "—"}</td>
                  <td className="num"><input type="number" min="0" name={`us_${r.sku}`} defaultValue={r.us || ""} /></td>
                  <td className="num"><input type="number" min="0" name={`nl_${r.sku}`} defaultValue={r.nl || ""} /></td>
                  {showOffice && <td className="num"><input type="number" min="0" name={`of_${r.sku}`} defaultValue={r.office || ""} /></td>}
                </tr>,
              );
              return out;
            })}
          </tbody>
        </table>
      </div>
      )}
      <div className="sticky-actions">
        {rows.length > 0 && <button type="submit" disabled={pending}>{pending ? "Creating…" : submitLabel}</button>}
        {state && (
          <span className={state.ok ? "ok" : "fail"} role="status">
            {state.message}{" "}
            {state.pos?.map((p) => (
              <Link key={p} className="po-link" href={`/po/${encodeURIComponent(p)}`}>Open PO {p}</Link>
            ))}
          </span>
        )}
      </div>
    </form>
  );
}
