"use client";

import { useActionState } from "react";
import { runImport, type ImportResult } from "@/app/admin/import/actions";

export function ImportButton({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState<ImportResult | null, FormData>(runImport, null);
  return (
    <form action={action} className="import">
      <label>
        <input type="checkbox" name="confirm" value="yes" disabled={disabled} /> I&apos;ve checked the totals and cleanups above. Import
        into the Avant Ops Database
      </label>
      <button type="submit" disabled={disabled || pending}>{pending ? "Importing…" : "Import"}</button>
      {state && (
        <div className={state.ok ? "ok" : "fail"} role="status">
          <p>{state.message}</p>
          {state.log && <ul>{state.log.map((l) => <li key={l}>{l}</li>)}</ul>}
        </div>
      )}
    </form>
  );
}
