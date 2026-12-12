"use client";

import { useOptimistic, useTransition } from "react";

/** The round tick on a to-do: shows at once, saves in the background, snaps back if the save fails. */
export function TodoTick({ id, done, label, tick, disabled }: { id: string; done: boolean; label: string; tick: (id: string, done: boolean) => Promise<{ ok: boolean; message?: string }>; disabled?: boolean }) {
  const [shown, setShown] = useOptimistic(done);
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={`todo-tick${shown ? " on" : ""}`}
      aria-pressed={shown}
      aria-busy={pending || undefined}
      aria-label={`${shown ? "Untick" : "Tick"} ${label}`}
      disabled={disabled}
      onClick={() =>
        start(async () => {
          setShown(!shown);
          const r = await tick(id, !shown);
          if (!r.ok) alert(r.message ?? "Couldn't save that.");
        })
      }
    >
      {shown ? "✓" : ""}
    </button>
  );
}
