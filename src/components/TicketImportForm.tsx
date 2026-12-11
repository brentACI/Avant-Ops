"use client";

import { useActionState } from "react";
import { importIssues, importNotes, importProductNotes, importMarketing, importProductData, importShops, importTickets, type ImportResult } from "@/app/admin/import/actions";

/** Upload a .json file: desk tickets into the CS Tickets tab, or the Trello board into Product Issues. */
export function TicketImportForm({ kind = "tickets" }: { kind?: "tickets" | "issues" | "notes" | "productNotes" | "marketing" | "shops" | "productData" }) {
  const [state, action, pending] = useActionState<ImportResult | null, FormData>(kind === "issues" ? importIssues : kind === "notes" ? importNotes : kind === "productNotes" ? importProductNotes : kind === "marketing" ? importMarketing : kind === "shops" ? importShops : kind === "productData" ? importProductData : importTickets, null);
  return (
    <form action={action} className="import">
      <input type="file" name="file" accept={kind === "productData" ? ".json,.csv,application/json,text/csv" : ".json,application/json"} required />
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Importing…" : kind === "issues" ? "Import issues" : kind === "notes" ? "Import notes" : kind === "productNotes" ? "Import developer notes" : kind === "marketing" ? "Import weeks" : kind === "shops" ? "Import shops" : kind === "productData" ? "Fill product data" : "Import tickets"}</button>
      {state && <p className={state.ok ? "ok" : "fail"} role="status">{state.message}</p>}
      {!!state?.log?.length && <ul className="small">{state.log.map((l) => <li key={l}>{l}</li>)}</ul>}
    </form>
  );
}
