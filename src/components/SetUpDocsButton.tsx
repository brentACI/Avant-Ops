"use client";

import { useActionState } from "react";
import { setUpDocsFolderAction } from "@/app/products/actions";

type Result = { ok: boolean; message: string };

/** One click: makes the family folder and any template folders it's missing. */
export function SetUpDocsButton({ sku, label }: { sku: string; label: string }) {
  const [state, action, pending] = useActionState<Result | null, FormData>(setUpDocsFolderAction, null);
  return (
    <form action={action} className="inline-form">
      <input type="hidden" name="sku" value={sku} />
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Creating…" : label}</button>
      {state && <span className={state.ok ? "ok small" : "fail small"} role="status"> {state.message}</span>}
    </form>
  );
}
