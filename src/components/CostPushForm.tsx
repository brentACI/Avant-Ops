"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { pushCostsAction, type PushResult } from "@/app/products/shopify-costs/actions";
import type { CostRow } from "@/lib/cogs-sync";

const money = (n: number | null) => (n === null ? "—" : `$${n.toFixed(2)}`);

export function CostPushForm({ rows }: { rows: CostRow[] }) {
  const [state, action, pending] = useActionState<PushResult | null, FormData>(pushCostsAction, null);
  const pushable = rows.filter((r) => r.appCogs !== null).map((r) => r.sku);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toggle = (sku: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(sku)) n.delete(sku);
      else n.add(sku);
      return n;
    });
  return (
    <form action={action}>
      <div className="table-wrap">
<table className="grid">
        <thead>
          <tr>
            <th>
              <input
                type="checkbox"
                aria-label="Select all"
                checked={picked.size > 0 && picked.size === pushable.length}
                onChange={(e) => setPicked(e.target.checked ? new Set(pushable) : new Set())}
              />
            </th>
            <th>SKU</th><th>Product</th><th>Status</th><th className="num">App COGS</th><th className="num">Shopify cost</th><th className="num">Difference</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.sku}>
              <td>
                <input type="checkbox" name="sku" value={r.sku} disabled={r.appCogs === null} checked={picked.has(r.sku)} onChange={() => toggle(r.sku)} />
              </td>
              <td><Link className="po-link" href={`/products/${encodeURIComponent(r.sku)}`}>{r.sku}</Link></td>
              <td>{r.name}</td>
              <td>{r.status}</td>
              <td className="num">{money(r.appCogs)}</td>
              <td className="num">{money(r.shopifyCost)}{r.variants > 1 ? ` (${r.variants} variants)` : ""}</td>
              <td className="num">{r.appCogs !== null && r.shopifyCost !== null ? money(r.appCogs - r.shopifyCost) : r.appCogs === null ? "No app COGS" : "Blank in Shopify"}</td>
            </tr>
          ))}
        </tbody>
      </table>
</div>
      <div className="line-actions">
        <button type="submit" disabled={pending || picked.size === 0}>
          {pending ? "Updating Shopify…" : `Push ${picked.size || ""} app COGS to Shopify`}
        </button>
        <span className="muted small">Overwrites Shopify&apos;s unit cost with the app&apos;s COGS for the ticked SKUs. Logged in the Change Log.</span>
      </div>
      {state && (
        <div className={state.ok ? "ok" : "fail"} role="status">
          <p>{state.message}</p>
          {!!state.details?.length && <ul className="small">{state.details.map((d) => <li key={d}>{d}</li>)}</ul>}
        </div>
      )}
    </form>
  );
}
