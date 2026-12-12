"use client";

import { useActionState } from "react";
import { testDigestAction, type TestResult } from "@/app/settings/phone/actions";

/** "Send my digest now": a test of the iPhone notifications. */
export function TestDigestButton() {
  const [state, action, pending] = useActionState<TestResult | null>(() => testDigestAction(), null);
  return (
    <form action={action} className="job-run">
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Sending…" : "Send my digest now"}</button>
      {state && <p className={`small ${state.ok ? "ok" : "fail"}`} role="status">{state.message}</p>}
    </form>
  );
}
