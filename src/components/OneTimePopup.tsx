"use client";

import { useActionState, useLayoutEffect, useState } from "react";
import { applyOneTime, dismissOneTime, type OneTimeResult } from "@/app/one-time/actions";

/** Anchored under the notifications bell (Brent: top left, by the bell), with an arrow pointing at it. */
export function OneTimePopup({ id, title, summary, details }: { id: string; title: string; summary: string; details: string[] }) {
  const [state, apply, pending] = useActionState<OneTimeResult | null, FormData>(applyOneTime, null);
  const [open, setOpen] = useState(true);
  const [pos, setPos] = useState<{ top: number; left: number; arrow: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const bell = document.querySelector<HTMLElement>(".bell");
      if (!bell) return setPos({ top: 70, left: 12, arrow: 24 });
      const r = bell.getBoundingClientRect();
      const width = Math.min(440, window.innerWidth - 24);
      const left = Math.max(12, Math.min(r.left + r.width / 2 - 28, window.innerWidth - width - 12));
      setPos({ top: r.bottom + 10, left, arrow: r.left + r.width / 2 - left });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, { passive: true });
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place);
    };
  }, []);
  if (!open || !pos) return null;
  return (
    <div className="onetime-popup" role="dialog" aria-label={title} style={{ top: pos.top, left: pos.left, ["--arrow" as string]: `${pos.arrow}px` }}>
      <span className="muted small">One-time admin change</span>
      <strong>{title}</strong>
      <p className="small">{summary}</p>
      {details.length > 0 && <details className="small"><summary>See every change ({details.length})</summary><ul>{details.map((d, i) => <li key={i}>{d}</li>)}</ul></details>}
      {state && <p className={state.ok ? "ok small" : "fail small"} role="status">{state.message}</p>}
      <div className="inline-form">
        {!state?.ok && (
          <form action={apply}><input type="hidden" name="id" value={id} /><button type="submit" disabled={pending}>{pending ? "Applying…" : "Apply"}</button></form>
        )}
        {state?.ok ? (
          <button type="button" className="secondary" onClick={() => setOpen(false)}>Close</button>
        ) : (
          <form action={dismissOneTime}><input type="hidden" name="id" value={id} /><button type="submit" className="secondary" disabled={pending}>Not now, don&apos;t ask again</button></form>
        )}
      </div>
    </div>
  );
}
