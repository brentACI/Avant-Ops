"use client";

import { useActionState } from "react";
import { setFeedbackStatus, type FeedbackState } from "@/app/feedback/actions";
import { PendingButton } from "@/components/PendingButton";
import { FEEDBACK_STATUSES } from "@/schema/db";

export function FeedbackStatusForm({ id, status, note }: { id: string; status: string; note: string }) {
  const [state, action] = useActionState<FeedbackState, FormData>(setFeedbackStatus, null);
  return (
    <form action={action} className="fb-status">
      <input type="hidden" name="id" value={id} />
      <select name="status" defaultValue={status} aria-label="Status">
        {FEEDBACK_STATUSES.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <input name="note" defaultValue={note} placeholder="Note (optional)" aria-label="Admin note" />
      <PendingButton className="secondary" pendingText="Saving…">
        Save
      </PendingButton>
      {state && <span className={state.ok ? "ok small" : "fail small"}>{state.message}</span>}
    </form>
  );
}
