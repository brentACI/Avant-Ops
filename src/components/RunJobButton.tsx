"use client";

import { useActionState } from "react";
import { runJobAction, type JobResult } from "@/app/admin/jobs/actions";

export function RunJobButton({ job, emails }: { job: string; emails: boolean }) {
  const [state, action, pending] = useActionState<JobResult | null, FormData>(runJobAction, null);
  return (
    <form action={action} className="job-run">
      <input type="hidden" name="job" value={job} />
      {emails && (
        <label className="small">
          <input type="checkbox" name="email" /> Also send the email
        </label>
      )}
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Running…" : "Run now"}</button>
      {state && <p className={`small ${state.ok ? "ok" : "fail"}`} role="status">{state.message}</p>}
    </form>
  );
}
