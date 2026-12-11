"use client";

import { useActionState, useState } from "react";
import { reopenWeek, type EditResult } from "@/app/marketing/actions";

/** "Reopen" on a submitted Marketing week, with an "Are you sure?" warning first. */
export function ReopenWeekButton({ weekStart, title }: { weekStart: string; title: string }) {
  const [asking, setAsking] = useState(false);
  const [state, action, pending] = useActionState<EditResult | null, FormData>(reopenWeek, null);
  if (state?.ok) return <span className="ok small" role="status">{state.message}</span>;
  if (!asking) return <button type="button" onClick={() => setAsking(true)}>Reopen</button>;
  return (
    <form action={action} className="delete-note confirm" role="alertdialog" aria-label={`Reopen ${title}?`}>
      <input type="hidden" name="weekStart" value={weekStart} />
      <input type="hidden" name="confirm" value="yes" />
      <p>
        <strong>Reopen {title}?</strong> It goes back to Draft: it drops out of the totals and the bonus until it&apos;s submitted again, and
        submitting again re-sends the weekly summary email.
      </p>
      <div className="row-actions">
        <button type="submit" disabled={pending}>{pending ? "Reopening…" : "Yes, reopen"}</button>
        <button type="button" className="secondary" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
        {state && !state.ok && <span className="fail" role="status">{state.message}</span>}
      </div>
    </form>
  );
}
