"use client";

import { useActionState, useEffect, useRef } from "react";
import { editWeek, type EditResult } from "@/app/marketing/actions";

/** "Edit" on a submitted week: a pop-up with Marketing's numbers, saved in place (the week stays submitted). */
export function WeekEditDialog({
  weekStart,
  title,
  fields,
  values,
}: {
  weekStart: string;
  title: string;
  fields: { key: string; label: string }[];
  values: Record<string, string>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, action, pending] = useActionState<EditResult | null, FormData>(editWeek, null);
  useEffect(() => {
    if (state?.ok) ref.current?.close();
  }, [state]);
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()}>Edit</button>
      <dialog ref={ref} className="confirm-dialog mk-edit-dialog" aria-label={`Edit ${title}`}>
        <form action={action}>
          <h3>Edit {title}</h3>
          <p className="muted small">Fixes the numbers in place. The week stays submitted and no email goes out. Changes are in the Change Log.</p>
          <input type="hidden" name="weekStart" value={weekStart} />
          <div className="mk-fields">
            {fields.map((f) => (
              <label key={f.key}>
                {f.label}
                <input name={f.key} inputMode="decimal" defaultValue={values[f.key] ?? ""} />
              </label>
            ))}
            <label className="wide">
              Notes (optional)
              <textarea name="notes" rows={2} defaultValue={values.notes ?? ""} />
            </label>
          </div>
          {state && !state.ok && <p className="fail" role="status">{state.message}</p>}
          <div className="dialog-actions">
            <button type="button" className="secondary" onClick={() => ref.current?.close()} disabled={pending}>Cancel</button>
            <button type="submit" disabled={pending}>{pending ? "Saving…" : "Save changes"}</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
