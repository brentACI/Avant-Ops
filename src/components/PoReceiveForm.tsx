"use client";

import { useActionState, useRef } from "react";
import { closePo, receivePo, type ActionResult } from "@/app/po/actions";
import { outstanding, receiveState } from "@/lib/po";
import type { CellValue } from "@/schema/types";

type Values = Record<string, CellValue>;

const WAREHOUSES = [
  { key: "us", qty: "usQty", rcv: "usReceived", label: "US" },
  { key: "nl", qty: "nlQty", rcv: "nlReceived", label: "NL" },
  { key: "of", qty: "officeQty", rcv: "officeReceived", label: "Office" },
] as const;

const qty = (v: CellValue | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: CellValue | undefined) => (v === null || v === undefined ? "" : String(v));

/**
 * Receive a PO: units received so far per line and warehouse. Partly received lines stay open
 * (only the rest counts as incoming); fully received lines become Received.
 */
export function PoReceiveForm({ poNumber, lines }: { poNumber: string; lines: Values[] }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(receivePo, null);
  const form = useRef<HTMLFormElement>(null);
  const open = lines.filter((l) => l.status !== "Closed" && l.status !== "Canceled");
  if (!open.length) return null;
  const used = WAREHOUSES.filter((w) => open.some((l) => qty(l[w.qty]) > 0 || qty(l[w.rcv]) > 0));
  // Remount when the saved counts change, so the inputs show what's in the DB.
  const key = JSON.stringify(open.map((l) => used.map((w) => l[w.rcv])));

  const fillAll = () => {
    for (const l of open) {
      for (const w of used) {
        const input = form.current?.elements.namedItem(`rcv_${str(l.lineId)}_${w.key}`) as HTMLInputElement | null;
        if (input) input.value = String(qty(l[w.qty]));
      }
    }
  };

  return (
    <form action={action} ref={form} key={key} className="card po-receive">
      <input type="hidden" name="poNumber" value={poNumber} />
      <h2>Receive</h2>
      <p className="muted small">
        Enter the units received so far. A line that&apos;s only partly in stays open, and only its remaining units count as incoming.
        When every unit is in, the line becomes Received.
      </p>
      <div className="table-wrap">
        <table className="grid compact">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Product</th>
              {used.map((w) => (
                <th key={w.key} className="num">{w.label} received / ordered</th>
              ))}
              <th className="num">Still to come</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {open.map((l) => {
              const left = outstanding(l).total;
              const st = receiveState(l);
              return (
                <tr key={str(l.lineId)}>
                  <td>{str(l.sku)}</td>
                  <td>{str(l.productName)}</td>
                  {used.map((w) => (
                    <td key={w.key} className="num">
                      {qty(l[w.qty]) > 0 || qty(l[w.rcv]) > 0 ? (
                        <span className="rcv-cell">
                          <input
                            name={`rcv_${str(l.lineId)}_${w.key}`}
                            type="number"
                            min="0"
                            step="1"
                            defaultValue={str(l[w.rcv])}
                            aria-label={`${str(l.sku)} ${w.label} received`}
                          />
                          <span className="muted">/ {qty(l[w.qty])}</span>
                        </span>
                      ) : (
                        <span className="muted">–</span>
                      )}
                    </td>
                  ))}
                  <td className="num">{left}</td>
                  <td>
                    {st === "partial" && <span className="pill pill-partial">Partly received</span>}
                    {st === "full" && <span className="pill pill-received">All in</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row-actions">
        <button type="submit" disabled={pending}>{pending ? "Saving…" : "Save received counts"}</button>
        <button type="button" className="secondary" onClick={fillAll} disabled={pending}>Fill in everything as received</button>
        {state && <span className={state.ok ? "ok" : "fail"} role="status">{state.message}</span>}
      </div>
    </form>
  );
}

/** Close a PO: no more inventory math for it, even with units missing. Needs a confirm tick. */
export function PoCloseForm({ poNumber, missing }: { poNumber: string; missing: number }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(closePo, null);
  return (
    <form action={action} className="po-status po-close">
      <input type="hidden" name="poNumber" value={poNumber} />
      <label className="block">
        <span>
          <input type="checkbox" name="confirm" value="yes" required />{" "}
          {missing > 0
            ? `Close this PO with ${missing} unit${missing === 1 ? "" : "s"} never received. They stop counting as incoming, and the shortfall is noted on each line.`
            : "Close this PO. It stops counting in inventory math."}
        </span>
      </label>
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Closing…" : "Close PO"}</button>
      {state && <span className={state.ok ? "ok" : "fail"} role="status">{state.message}</span>}
    </form>
  );
}
