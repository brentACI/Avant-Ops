"use client";

import { useActionState } from "react";
import { syncFulfillmentOrdersAction, type SyncResult } from "@/app/finance/fulfillment/actions";

export function FulfillmentSyncButton() {
  const [state, action, pending] = useActionState<SyncResult | null>(() => syncFulfillmentOrdersAction(), null);
  return (
    <form action={action} className="inline-form">
      <button type="submit" className="secondary small" disabled={pending}>{pending ? "Syncing… (a few seconds)" : "Sync now"}</button>
      {state && <span className={state.ok ? "ok small" : "fail small"} role="status"> {state.message}</span>}
    </form>
  );
}
