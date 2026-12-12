"use client";

import { useState, useTransition } from "react";

/** A small button that asks "Sure?" inline before running a destructive server action (delete an idea, a line, a to-do). */
export function ConfirmButton({ action, fields, label, confirm = "Delete", className = "secondary" }: { action: (form: FormData) => Promise<void>; fields: Record<string, string>; label: string; confirm?: string; className?: string }) {
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  if (!asking) return <button type="button" className={className} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="confirm-inline" role="group" aria-label={`${confirm}?`}>
      <button
        type="button"
        className="danger"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const f = new FormData();
            for (const [k, v] of Object.entries(fields)) f.set(k, v);
            await action(f);
            setAsking(false);
          })
        }
      >
        {pending ? "…" : `${confirm}?`}
      </button>
      <button type="button" className="secondary" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
    </span>
  );
}
