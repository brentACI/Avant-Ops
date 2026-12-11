"use client";

import { useEffect, useState } from "react";

const EVERY_MS = 60_000;

/**
 * Shows a bar once a newer deploy is live, so nobody has to refresh and wait after a merge.
 * Checks every minute and whenever the tab comes back into view.
 */
export function UpdateBar() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    let first: string | null = null;
    let stopped = false;
    const check = async () => {
      if (stopped || document.visibilityState === "hidden") return;
      try {
        const r = await fetch("/api/version", { cache: "no-store" });
        if (!r.ok) return;
        const { version } = (await r.json()) as { version?: string };
        if (!version) return;
        if (first === null) first = version;
        else if (version !== first) {
          setStale(true);
          stopped = true;
        }
      } catch {
        // Offline or mid-deploy: try again next time.
      }
    };
    check();
    const timer = setInterval(check, EVERY_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  if (!stale) return null;
  return (
    <div className="update-bar" role="status">
      A new version of Avant HQ is live.
      <button type="button" onClick={() => window.location.reload()}>Reload</button>
    </div>
  );
}
