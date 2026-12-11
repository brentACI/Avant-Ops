"use client";

import { useActionState, useState } from "react";
import { deleteNote, type TickResult } from "@/app/notes/actions";

/** "Delete note", then an "Are you sure?" step before anything is deleted. */
export function DeleteNoteButton({ id, title }: { id: string; title: string }) {
  const [asking, setAsking] = useState(false);
  const [state, action, pending] = useActionState<TickResult | null, FormData>(deleteNote, null);
  if (!asking) {
    return (
      <div className="delete-note">
        <button type="button" className="danger-link" onClick={() => setAsking(true)}>Delete note</button>
      </div>
    );
  }
  return (
    <form action={action} className="delete-note confirm" role="alertdialog" aria-label="Delete this note?">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="confirm" value="yes" />
      <p><strong>Are you sure?</strong> &ldquo;{title}&rdquo; will be deleted for everyone. Its text stays in the Change Log.</p>
      <div className="row-actions">
        <button type="submit" className="danger" disabled={pending}>{pending ? "Deleting…" : "Yes, delete it"}</button>
        <button type="button" className="secondary" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
        {state && !state.ok && <span className="fail" role="status">{state.message}</span>}
      </div>
    </form>
  );
}
