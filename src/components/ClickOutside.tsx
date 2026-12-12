"use client";

import { useEffect } from "react";

/**
 * Site-wide "click out" (Brent, 2026-12-12): a tap outside an open pop-up closes it instead of
 * acting on the page. Covers modal <dialog>s (a tap on the dimmed area) and drop-down panels made
 * with <details data-popover> (e.g. the Columns picker). The + form and the menus have their own.
 */
export function ClickOutside() {
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      // A modal dialog: the dialog element itself receives taps on its backdrop.
      if (t instanceof HTMLDialogElement && t.open) {
        const r = t.getBoundingClientRect();
        const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        if (!inside) {
          e.preventDefault();
          t.close();
        }
        return;
      }
      for (const d of document.querySelectorAll<HTMLDetailsElement>("details[data-popover][open]")) {
        if (t && d.contains(t)) continue;
        d.open = false;
        e.preventDefault();
        // Swallow the click that follows, so it doesn't also press whatever was under the panel.
        const stop = new AbortController();
        addEventListener("click", (c) => { c.preventDefault(); c.stopPropagation(); stop.abort(); }, { capture: true, signal: stop.signal });
        setTimeout(() => stop.abort(), 700);
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, []);
  return null;
}
