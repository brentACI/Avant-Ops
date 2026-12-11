"use client";

import { useActionState, useRef } from "react";
import { saveKeyAction, type KeyResult } from "@/app/settings/connections/actions";

/** A write-only key box: paste, save, and the field empties. The saved key is never sent back to the page. */
export function KeyForm({ id, label, hint, isSet }: { id: string; label: string; hint: string; isSet: boolean }) {
  const [state, action, pending] = useActionState<KeyResult | null, FormData>(saveKeyAction, null);
  const ref = useRef<HTMLFormElement>(null);
  return (
    <form action={action} ref={ref} className="key-form" autoComplete="off">
      <input type="hidden" name="key" value={id} />
      <label htmlFor={`key-${id}`}>{label}</label>
      <div>
        <input
          id={`key-${id}`}
          name="value"
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          placeholder={isSet ? "•••••••••••••••• (saved; paste a new one to replace it)" : "Paste the key"}
        />
        <button type="submit" disabled={pending}>{pending ? "Testing…" : isSet ? "Replace" : "Save"}</button>
      </div>
      <p className="muted small">{hint}</p>
      {state && <p className={state.ok ? "ok-text" : "error-text"}>{state.message}</p>}
    </form>
  );
}
