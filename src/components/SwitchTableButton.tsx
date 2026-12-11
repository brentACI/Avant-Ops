"use client";

import { useActionState, useState } from "react";
import { moveAllTables, switchTable, type SwitchResult } from "@/app/admin/database/actions";

/** "Move to database" / "Move back to Sheet" for one table, with an "Are you sure?" step. */
export function SwitchTableButton({ table, tab, to, disabled, why }: { table: string; tab: string; to: "database" | "sheet"; disabled?: boolean; why?: string }) {
  const [asking, setAsking] = useState(false);
  const [state, action, pending] = useActionState<SwitchResult | null, FormData>(switchTable, null);
  if (state?.ok) return <span className="ok small" role="status">{state.message}</span>;
  const label = to === "database" ? "Move to database" : "Move back to Sheet";
  if (!asking)
    return (
      <>
        <button type="button" className={to === "sheet" ? "secondary" : ""} disabled={disabled} title={why} onClick={() => setAsking(true)}>{label}</button>
        {state && !state.ok && <span className="fail small" role="status"> {state.message}</span>}
      </>
    );
  return (
    <form action={action} className="confirm" role="alertdialog" aria-label={`${label}: ${tab}?`}>
      <input type="hidden" name="table" value={table} />
      <input type="hidden" name="to" value={to} />
      <p className="small">
        {to === "database"
          ? `Move ${tab} to the database? Saves go to the database first and the Sheet stays a copy. Do it when nobody is editing ${tab}; hand edits in the Sheet are overwritten from now on.`
          : `Move ${tab} back to the Sheet? The Sheet is rewritten from the database first, so nothing saved is lost.`}
      </p>
      <div className="row-actions">
        <button type="submit" disabled={pending}>{pending ? "Moving…" : `Yes, ${label.toLowerCase()}`}</button>
        <button type="button" className="secondary" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
      </div>
    </form>
  );
}

/** One click for every table: compares each, moves the ones that match (asks once first). */
export function MoveAllButton({ count }: { count: number }) {
  const [asking, setAsking] = useState(false);
  const [state, action, pending] = useActionState<SwitchResult | null, FormData>(moveAllTables, null);
  if (state) return <p className={state.ok ? "ok" : "fail"} role="status">{state.message}</p>;
  if (!asking) return <button type="button" onClick={() => setAsking(true)}>Copy and move all ({count})</button>;
  return (
    <form action={action} className="confirm" role="alertdialog" aria-label="Move every table to the database?">
      <input type="hidden" name="confirm" value="yes" />
      <p className="small">
        Move all {count} tables to the database? Each one is copied fresh first; a table with a value that doesn&apos;t fit stays in the Sheet. Saves then go to the database and the Sheet stays a copy. Do it when nobody is editing; hand edits in the Sheet are overwritten from now on.
      </p>
      <div className="row-actions">
        <button type="submit" disabled={pending}>{pending ? "Comparing and moving… (about a minute)" : "Yes, move them all"}</button>
        <button type="button" className="secondary" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
      </div>
    </form>
  );
}
