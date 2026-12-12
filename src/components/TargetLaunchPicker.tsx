"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";

/**
 * The target launch line on a development tile: click it to pick a date (Brent, 2026-12-11), even
 * when it says there's no date yet. Saves for the whole launch group as soon as a date is picked.
 */
export function TargetLaunchPicker({ sku, value, action, children }: { sku: string; value: string; action: (form: FormData) => Promise<void>; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const save = (date: string) => {
    const f = new FormData();
    f.set("sku", sku);
    f.set("date", date);
    start(async () => {
      await action(f);
      setOpen(false);
    });
  };
  const pick = () => {
    setOpen(true);
    // Open the browser's calendar right away where it can; otherwise the date box shows to type in.
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      try {
        el.showPicker?.();
      } catch {
        /* the box is visible anyway */
      }
    });
  };
  return (
    <span className="launch-pick">
      <button type="button" className="link-button" onClick={pick} disabled={pending} title="Click to set the target launch date">
        {children}
      </button>
      {(open || pending) && (
        <span className="launch-pick-edit">
          <input ref={input} type="date" defaultValue={value} aria-label="Target launch" disabled={pending} onChange={(e) => Number(e.target.value.slice(0, 4)) >= 2000 && save(e.target.value)} />
          {value && <button type="button" className="secondary small-btn" disabled={pending} onClick={() => save("")}>Clear</button>}
          <button type="button" className="secondary small-btn" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
          {pending && <span className="muted small"> Saving…</span>}
        </span>
      )}
    </span>
  );
}
