"use client";

import { useEffect, useState } from "react";

const START = "hq.sessionStart";
const SEEN = "hq.sessionSeen";
/** Away this long (no HQ tab open) and the next visit starts a new session. */
const IDLE_MS = 30 * 60_000;

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
};

/**
 * Brent's session clock (Brent, 2026-12-12): counts up from when this HQ session started, as a nudge
 * to finish up and go do the real work. Only on his account; phone and computer. A session ends after
 * 30 minutes with no HQ page open. Amber after 30 minutes, red after an hour.
 */
export function SessionTimer() {
  const [start, setStart] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const seen = Number(localStorage.getItem(SEEN)) || 0;
    let s = Number(localStorage.getItem(START)) || 0;
    if (!s || t0 - seen > IDLE_MS) {
      s = t0;
      localStorage.setItem(START, String(s));
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads this device's session once
    setStart(s);
    setNow(t0);
    const tick = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const n = Date.now();
      // A tab left in the background (or a laptop asleep) for 30+ minutes starts a new session when it's
      // looked at again, instead of counting the whole night. SEEN is shared by every HQ tab.
      if (n - (Number(localStorage.getItem(SEEN)) || n) > IDLE_MS) {
        localStorage.setItem(START, String(n));
        setStart(n);
      } else {
        const shared = Number(localStorage.getItem(START)) || 0;
        if (shared) setStart(shared); // another tab started a new session
      }
      setNow(n);
      localStorage.setItem(SEEN, String(n));
    }, 1000);
    return () => clearInterval(tick);
  }, []);
  if (start === null) return null;
  const ms = now - start;
  const tone = ms >= 60 * 60_000 ? " late" : ms >= 30 * 60_000 ? " warn" : "";
  return (
    <span className={`session-timer${tone}`} title="Time in HQ this session. Finish up and go climbing." aria-label={`In HQ for ${fmt(ms)}`}>
      {fmt(ms)}
    </span>
  );
}
