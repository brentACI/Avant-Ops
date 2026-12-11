"use client";

import { useActionState } from "react";
import { protectTabs, type ImportResult } from "@/app/admin/import/actions";

/** Adds "show a warning when editing" to every DB tab. */
export function ProtectTabsButton() {
  const [state, action, pending] = useActionState<ImportResult | null, FormData>(protectTabs, null);
  return (
    <form action={action} className="import">
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Protecting…" : "Protect tabs"}</button>
      {state && (
        <div className={state.ok ? "ok" : "fail"} role="status">
          <p>{state.message}</p>
          {state.log && <ul className="small">{state.log.map((l) => <li key={l}>{l}</li>)}</ul>}
        </div>
      )}
    </form>
  );
}
