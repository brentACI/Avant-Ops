"use client";

import { useActionState } from "react";
import { saveInventoryInputs, type InputsResult } from "@/app/inventory/actions";
import { SortTh } from "@/components/SortTh";
import type { Dir } from "@/lib/sort";
import type { InventorySort } from "@/lib/inventory-sorts";

export interface InventoryTableRow {
  sku: string;
  name: string;
  vendor: string;
  lead: number;
  tier: "A" | "B" | "C";
  suggested: number;
  shipBy: string;
  daysUntilOrder: string;
  daysUntilOrderValue: number;
  daysOfInventory: string;
  daysToStockout: string;
  stockoutBeforeLead: boolean;
  available: number;
  current: number;
  openPo: number;
  preBooks: number | null;
  sales90: number;
  orderMultiple: number | null;
}

const fmt = (x: number) => x.toLocaleString("en-US");

/** One warehouse's inventory table, like the old US/NL Snapshot tabs. Pre-books and order multiples are editable. */
export function InventoryTable({
  region,
  rows,
  defaultMultiple,
  sort,
  params,
}: {
  region: "us" | "nl";
  rows: InventoryTableRow[];
  defaultMultiple: number;
  sort: { key: string | null; dir: Dir };
  params: Record<string, string>;
}) {
  // Days columns open shortest first (most urgent); other number columns open largest first.
  const th = (label: string, col: InventorySort, num?: boolean) => (
    <SortTh label={label} col={col} path="/inventory" params={params} sort={sort} num={num} firstDir={col.startsWith("days") ? "asc" : undefined} />
  );
  const [state, action, pending] = useActionState<InputsResult | null, FormData>(saveInventoryInputs, null);
  return (
    <form action={action} key={JSON.stringify(rows.map((r) => [r.sku, r.preBooks, r.orderMultiple]))}>
      <input type="hidden" name="region" value={region} />
      <div className="table-wrap">
        <table className="grid inventory">
          <thead>
            <tr>
              {th("SKU", "sku")}{th("Name", "name")}{th("Vendor", "vendor")}{th("Lead (days)", "lead", true)}{th("ABC", "tier")}
              {th("Suggested order", "suggested", true)}
              {th("Days until I need to order", "daysUntilOrder", true)}
              {th("Days of inventory (with open POs)", "daysOfInventory", true)}
              {th("Days to stockout (without open POs)", "daysToStockout", true)}
              {th("Available units", "available", true)}{th("Current inventory", "current", true)}
              {th("Open POs", "openPo", true)}<th className="num">Pre-books committed</th>
              {th("Sold, trailing 90 days", "sales90", true)}<th className="num">Order multiple</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.sku} className={r.suggested > 0 ? "row-order" : undefined}>
                <td>{r.sku}</td>
                <td className="wrap">{r.name}</td>
                <td className="wrap small">{r.vendor}</td>
                <td className="num">{r.lead}</td>
                <td><span className={`tier tier-${r.tier}`}>{r.tier}</span></td>
                <td className="num">{r.suggested > 0 ? <strong>{fmt(r.suggested)} <span className="small muted-inline">(ship by {r.shipBy})</span></strong> : "0"}</td>
                <td className={`num ${r.daysUntilOrderValue < 0 ? "fail" : r.daysUntilOrderValue <= 30 ? "warn" : ""}`}>{r.daysUntilOrder}</td>
                <td className="num">{r.daysOfInventory}</td>
                <td className={`num ${r.stockoutBeforeLead ? "fail" : ""}`}>{r.daysToStockout}</td>
                <td className="num">{fmt(r.available)}</td>
                <td className="num">{fmt(r.current)}</td>
                <td className="num">{fmt(r.openPo)}</td>
                <td className="num">
                  <input type="number" min="0" name={`pb_${r.sku}`} defaultValue={r.preBooks ?? ""} aria-label={`Pre-books for ${r.sku}`} />
                  <input type="hidden" name={`o_pb_${r.sku}`} value={r.preBooks ?? ""} />
                </td>
                <td className="num">{fmt(r.sales90)}</td>
                <td className="num">
                  <input type="number" min="1" name={`om_${r.sku}`} defaultValue={r.orderMultiple ?? ""} placeholder={String(defaultMultiple)} aria-label={`Order multiple for ${r.sku}`} />
                  <input type="hidden" name={`o_om_${r.sku}`} value={r.orderMultiple ?? ""} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sticky-actions">
        <button type="submit" disabled={pending}>{pending ? "Saving…" : "Save pre-books and order multiples"}</button>
        {state && <span className={state.ok ? "ok" : "fail"} role="status">{state.message}</span>}
      </div>
    </form>
  );
}
