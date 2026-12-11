"use client";

import { useActionState, useEffect, useRef, startTransition } from "react";
import { refreshShopifyAction, type SalesResult } from "@/app/wholesale/actions";

/**
 * Syncs the Wholesale tab with Shopify when the page opens, if the last sync is older than
 * `staleMinutes` (Brent, 2026-12-11: no manual button). The table refreshes itself when it's done.
 */
export function AutoShopifySync({ lastSync, staleMinutes = 30 }: { lastSync: string | null; staleMinutes?: number }) {
  const [state, action, pending] = useActionState<SalesResult | null, FormData>(refreshShopifyAction, null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    const age = lastSync ? Date.now() - new Date(lastSync).getTime() : Infinity;
    if (!(age > staleMinutes * 60_000)) return;
    started.current = true;
    startTransition(() => action(new FormData()));
  }, [lastSync, staleMinutes, action]);
  const when = lastSync ? new Date(lastSync).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;
  if (pending) return <span className="muted small" role="status">Syncing with Shopify…</span>;
  if (state && !state.ok) return <span className="fail small" role="status">Shopify sync: {state.message}</span>;
  return <span className="muted small">{state ? "Synced with Shopify just now." : when ? `Synced with Shopify ${when}.` : ""}</span>;
}
