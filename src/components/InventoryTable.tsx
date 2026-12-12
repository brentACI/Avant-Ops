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
  /** 90 normally; fewer for a new product counted from its sales start; 0 = no real sale yet. */
  salesDays: number;
  salesStart: string;
  /** "New, low data": under a week of real sales, so the suggestion is held for review. */
  lowData: boolean;
  heldSuggestion: number;
  orderMultiple: number | null;
}

const fmt = (x: number) => x.toLocaleString("en-US");

/**
 * Red → yellow → green background on a fixed scale that follows the monthly ordering cadence:
 * 30 days or less is red (order this month), 60 is yellow, 70 or more is green, blended in between.
 */
export const HEAT_STOPS = { red: 30, yellow: 60, green: 70 } as const;
const RED = [230, 124, 115];
const YELLOW = [255, 214, 102];
const GREEN = [87, 187, 138];
const mix = (a: number[], b: number[], t: number) => a.map((x, i) => Math.round(x + (b[i] - x) * Math.max(0, Math.min(1, t))));
export function heatColor(value: number): { background: string } {
  const { red, yellow, green } = HEAT_STOPS;
  const c = value <= yellow ? mix(RED, YELLOW, (value - red) / (yellow - red)) : mix(YELLOW, GREEN, (value - yellow) / (green - yellow));
  return { background: `rgb(${c.join(",")})` };
}

/** One warehouse's inventory table, like the old US/NL Snapshot tabs. Pre-books and order multiples are editable. */
export function InventoryTable({
  region,
  rows,
  defaultMultiple,
  sort,
  params,
  showVendor = true,
}: {
  showVendor?: boolean;
  region: "us" | "nl";
  rows: InventoryTableRow[];
  defaultMultiple: number;
  sort: { key: string | null; dir: Dir };
  params: Record<string, string>;
}) {
  // Days columns open shortest first (most urgent); other number columns open largest first.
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
              {th("SKU", "sku")}{th("Name", "name")}{showVendor && th("Vendor", "vendor")}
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
                <td className="wrap">
                  {r.name}
                  {r.lowData && (
                    <span className="pill pill-low-data" title={r.salesDays === 0 ? "No real customer sale yet (promo, sample and test orders don't count). Reorder suggestion held." : `Only ${r.salesDays} day${r.salesDays === 1 ? "" : "s"} of sales since ${r.salesStart}. Reorder suggestion held for your review.`}>
                      New, low data
                    </span>
                  )}
                </td>
                {showVendor && <td className="wrap small">{r.vendor}</td>}
                <td className="num days-left" style={heatColor(r.daysUntilOrderValue)}>{r.daysUntilOrder}</td>
                <td className="num">{r.lead}</td>
                <td><span className={`tier tier-${r.tier}`}>{r.tier}</span></td>
                <td className="num">
                  {r.suggested > 0 ? (
                    <strong>{fmt(r.suggested)} <span className="small muted-inline">(ship by {r.shipBy})</span></strong>
                  ) : r.heldSuggestion > 0 ? (
                    <span className="muted-inline" title="Held: under a week of sales. Review before ordering.">held ({fmt(r.heldSuggestion)}?)</span>
                  ) : (
                    "0"
                  )}
                </td>
                <td className="num">{r.daysOfInventory}</td>
                <td className={`num ${r.stockoutBeforeLead ? "fail" : ""}`}>{r.daysToStockout}</td>
                <td className="num">{fmt(r.available)}</td>
                <td className="num">{fmt(r.current)}</td>
                <td className="num">{fmt(r.openPo)}</td>
                <td className="num">
                  <input type="number" min="0" name={`pb_${r.sku}`} defaultValue={r.preBooks ?? ""} aria-label={`Pre-books for ${r.sku}`} />
                  <input type="hidden" name={`o_pb_${r.sku}`} value={r.preBooks ?? ""} />
                </td>
                <td className="num">
                  {fmt(r.sales90)}
                  {r.salesDays < 90 && r.salesDays > 0 && <span className="small muted-inline" title={`New product: sales since ${r.salesStart}, not 90 days`}> ({r.salesDays}d)</span>}
                </td>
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
