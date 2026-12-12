"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export const SPEEDRUN_KEY = "hq.speedrun";

/** While a speedrun is on, every page shows a pill back to the speedrun board (this tab only). */
export function SpeedrunReturn() {
  const path = usePathname();
  const [on, setOn] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- follows this tab's speedrun flag
    setOn(sessionStorage.getItem(SPEEDRUN_KEY) === "1");
  }, [path]);
  if (!on || path === "/speedrun") return null;
  return (
    <div className="speedrun-return no-print">
      <Link href="/speedrun">← Back to speedrun</Link>
      <button
        type="button"
        aria-label="End speedrun"
        onClick={() => {
          sessionStorage.removeItem(SPEEDRUN_KEY);
          setOn(false);
        }}
      >
        ×
      </button>
    </div>
  );
}

/** On the speedrun board: turns the flag on while there's work, off once it's all done. */
export function SpeedrunFlag({ done }: { done: boolean }) {
  useEffect(() => {
    if (done) sessionStorage.removeItem(SPEEDRUN_KEY);
    else sessionStorage.setItem(SPEEDRUN_KEY, "1");
  }, [done]);
  return null;
}
