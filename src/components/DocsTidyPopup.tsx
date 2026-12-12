"use client";

import { useActionState, useState } from "react";
import { applyDocsTidy, dismissDocsTidy, type TidyResult } from "@/app/docs-tidy/actions";

export function DocsTidyPopup({ count, families, sample }: { count: number; families: number; sample: string[] }) {
  const [state, apply, pending] = useActionState<TidyResult | null, FormData>(applyDocsTidy, null);
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <div className="tidy-popup" role="dialog" aria-label="Tidy Production Documents">
      <strong>One-time: tidy Production Documents to the template</strong>
      <p className="small">
        {count} renames and moves across {families} product families: old ARCHIVE, Vendor Comments and Design Files folders get the
        template names (00 Archive, 01 Specs, 02 Design Files, 03 Vendor Communications &amp; Samples), loose files go into them,
        each production specifications deck moves to 01 Specs without a version in its name, and versioned PDFs go to
        01 Specs/Published. Nothing is deleted.
      </p>
      <details className="small"><summary>See every change</summary><ul>{sample.map((s) => <li key={s}>{s}</li>)}</ul></details>
      {state ? (
        <p className={state.ok ? "ok small" : "fail small"} role="status">{state.message}</p>
      ) : null}
      <div className="inline-form">
        {!state?.ok && (
          <form action={apply}><button type="submit" disabled={pending}>{pending ? "Applying… (about a minute)" : "Apply"}</button></form>
        )}
        {state?.ok ? (
          <button type="button" className="secondary" onClick={() => setOpen(false)}>Close</button>
        ) : (
          <form action={dismissDocsTidy}><button type="submit" className="secondary" disabled={pending}>Not now, don&apos;t ask again</button></form>
        )}
      </div>
    </div>
  );
}
