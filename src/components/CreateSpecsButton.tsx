"use client";

import { useActionState } from "react";
import { createSpecsAction, type ActionResult } from "@/app/products/actions";

/** One click: copies the master production specifications into the family's 01 Specs, filled in from HQ. */
export function CreateSpecsButton({ sku }: { sku: string }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(createSpecsAction, null);
  return (
    <form action={action} className="inline-form">
      <input type="hidden" name="sku" value={sku} />
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Creating…" : "Create production specifications"}</button>
      {state && (
        <span className={state.ok ? "ok small" : "fail small"} role="status">
          {" "}{state.message}{state.url && <> <a href={state.url} target="_blank" rel="noreferrer">Open ↗</a></>}
        </span>
      )}
    </form>
  );
}
