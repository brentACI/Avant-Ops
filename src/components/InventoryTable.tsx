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
  daysOfInventoryValue: number;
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

/**
 * Red → yellow → green background like the old sheets' colour scale: the lowest value red, the
 * median yellow, the highest green. "No sales" (999) and anything past a year count as the top.
 */
function heatScale(values: number[]) {
  const capped = values.map((v) => Math.min(v, 365)).sort((a, b) => a - b); // may be negative (late)
  const min = capped[0] ?? 0;
  const max = capped[capped.length - 1] ?? 1;
  const mid = capped[Math.floor(capped.length / 2)] ?? (min + max) / 2;
  const RED = [230, 124, 115];
  const YELLOW = [255, 214, 102];
  const GREEN = [87, 187, 138];
  const mix = (a: number[], b: number[], t: number) => a.map((x, i) => Math.round(x + (b[i] - x) * Math.max(0, Math.min(1, t))));
  return (value: number) => {
    const v = Math.min(value, 365);
    const c = v <= mid ? mix(RED, YELLOW, mid === min ? 1 : (v - min) / (mid - min)) : mix(YELLOW, GREEN, max === mid ? 1 : (v - mid) / (max - mid));
    return { background: `rgb(${c.join(",")})` };
  };
}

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
  const heat = heatScale(rows.map((r) => r.daysUntilOrderValue));
  const th = (label: string, col: InventorySort, num?: boolean, title?: string) => (
    <SortTh label={label} col={col} path="/inventory" params={params} sort={sort} num={num} title={title} firstDir={col.startsWith("days") ? "asc" : undefined} />
  );
  const [state, action, pending] = useActionState<InputsResult | null, FormData>(saveInventoryInputs, null);
  return (
    <form action={action} key={JSON.stringify(rows.map((r) => [r.sku, r.preBooks, r.orderMultiple]))}>
      <input type="hidden" name="region" value={region} />
      <div className="table-wrap">
        <table className="grid inventory">
          <thead>
            <tr>
              {th("SKU", "sku")}{th("Name", "name")}{th("Vendor", "vendor")}
              {th("Days until I need to order", "daysUntilOrder", true, "Days of inventory (with open POs) − lead time. Negative = already late to order.")}
              {th("Lead", "lead", true, "Lead time in days")}{th("ABC", "tier")}
              {th("Order", "suggested", true, "Suggested order quantity")}
              {th("Days left", "daysOfInventory", true, "Days of inventory remaining, counting open POs and pre-books (available ÷ daily sales)")}
              {th("Stockout", "daysToStockout", true, "Days to stockout from stock on hand (ignores open POs)")}
              {th("Avail.", "available", true, "Available units: on hand + open POs − pre-books")}
              {th("On hand", "current", true, "Current Shopify inventory")}
              {th("Open POs", "openPo", true, "Units on open POs")}
              <th className="num" title="Pre-books committed (editable)">Pre-books</th>
              {th("Sold 90d", "sales90", true, "Units sold, trailing 90 days")}
              <th className="num" title="Order multiple (editable; blank uses the Settings default)">Multiple</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.sku} className={r.suggested > 0 ? "row-order" : undefined}>
                <td>{r.sku}</td>
                <td className="wrap">{r.name}</td>
                <td className="wrap small">{r.vendor}</td>
                <td className="num days-left" style={heat(r.daysUntilOrderValue)}>{r.daysUntilOrder}</td>
                <td className="num">{r.lead}</td>
                <td><span className={`tier tier-${r.tier}`}>{r.tier}</span></td>
                <td className="num">{r.suggested > 0 ? <strong>{fmt(r.suggested)} <span className="small muted-inline">(ship by {r.shipBy})</span></strong> : "0"}</td>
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
