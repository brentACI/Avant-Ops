"use client";
import { SelectAll } from "@/components/SelectAll";

import Link from "next/link";
import { useActionState } from "react";
import { createPoLinesAction, type CreateResult } from "@/app/po/actions";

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
}: {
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
  return (
    <form action={action}>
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
