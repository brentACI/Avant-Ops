"use server";

import { refresh } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { runJob } from "@/lib/jobs";
import { jobDeps } from "@/lib/services";

export interface SyncResult {
  ok: boolean;
  message: string;
}

/** "Sync now" on Fulfillment costs: re-reads the orders from Shopify (read only there), same as the daily job. */
export async function syncFulfillmentOrdersAction(): Promise<SyncResult> {
  const user = await getCurrentUser("finance.view");
  if (!user) return { ok: false, message: "Your role doesn't include Finance." };
  const { ok, summary } = await runJob("fulfillment-orders", jobDeps(false), `manual (${user.email})`);
  refresh();
  return { ok, message: ok ? "Synced." : summary };
}
