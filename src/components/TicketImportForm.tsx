"use client";

import { useActionState } from "react";
import { importIssues, importTickets, type ImportResult } from "@/app/admin/import/actions";

/** Upload a .json file: desk tickets into the CS Tickets tab, or the Trello board into Product Issues. */
export function TicketImportForm({ kind = "tickets" }: { kind?: "tickets" | "issues" }) {
  const [state, action, pending] = useActionState<ImportResult | null, FormData>(kind === "issues" ? importIssues : importTickets, null);
  return (
    <form action={action} className="import">
      <input type="file" name="file" accept=".json,application/json" required />
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Importing…" : kind === "issues" ? "Import issues" : "Import tickets"}</button>
      {state && <p className={state.ok ? "ok" : "fail"} role="status">{state.message}</p>}
    </form>
  );
}
