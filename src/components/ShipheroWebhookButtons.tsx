"use client";

import { useActionState } from "react";
import { shipheroWebhookAction } from "@/app/settings/connections/actions";
import type { KeyResult } from "@/app/settings/connections/actions";

/** Turn ShipHero instant receipts on (registers the webhook) or off. */
export function ShipheroWebhookButtons() {
  const [state, action, pending] = useActionState<KeyResult | null, FormData>(shipheroWebhookAction, null);
  return (
    <form action={action} className="job-run">
      <button type="submit" name="mode" value="on" disabled={pending}>{pending ? "Working…" : "Turn on instant receipts"}</button>{" "}
      <button type="submit" name="mode" value="off" className="secondary" disabled={pending}>Turn off</button>
      {state && <p className={`small ${state.ok ? "ok" : "fail"}`} role="status">{state.message}</p>}
    </form>
  );
}
