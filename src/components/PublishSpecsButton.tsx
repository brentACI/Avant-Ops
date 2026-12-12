"use client";

import { useActionState } from "react";
import { publishSpecsAction, type ActionResult } from "@/app/products/actions";

/** A one-line change note, then publish: the live deck becomes the next V (stamped on the cover, PDF saved in Drive). */
export function PublishSpecsButton({ sku, next, first }: { sku: string; next: string; first: boolean }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(publishSpecsAction, null);
  return (
    <form action={action} className="inline-form">
      <input type="hidden" name="sku" value={sku} />
      <input name="note" placeholder={first ? "Change note (optional for the first version)" : "What changed in this version?"} required={!first} maxLength={200} size={34} />
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Publishing…" : `Publish ${next}`}</button>
      {state && <span className={state.ok ? "ok small" : "fail small"} role="status"> {state.message}</span>}
    </form>
  );
}
