"use client";

import { useActionState } from "react";
import { importTickets, type ImportResult } from "@/app/admin/import/actions";

/** Upload a JSON list of desk tickets into the CS Tickets tab. */
export function TicketImportForm() {
  const [state, action, pending] = useActionState<ImportResult | null, FormData>(importTickets, null);
  return (
    <form action={action} className="import">
      <input type="file" name="file" accept=".json,application/json" required />
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Importing…" : "Import tickets"}</button>
      {state && <p className={state.ok ? "ok" : "fail"} role="status">{state.message}</p>}
    </form>
  );
}
