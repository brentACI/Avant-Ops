"use client";

import { useEffect } from "react";

/**
 * App-wide feedback for slow buttons (Brent, 2026-12-11: "it seems easy to double-click things").
 * While any server action is running, the button that started it shows a spinner and ignores more
 * clicks, the cursor shows progress, and a thin bar runs along the top of the page. Works for every
 * form and action button without changing them one by one.
 */
export function BusyGuard() {
  useEffect(() => {
    const root = document.documentElement;
    let running = 0;
    let lastButton: HTMLElement | null = null;
    let lastAt = 0;
    const busy = new Set<HTMLElement>();

    const onClick = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>("button, input[type=submit]") : null;
      if (!el) return;
      if (el.dataset.busy) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      lastButton = el;
      lastAt = performance.now();
    };
    const onSubmit = (e: SubmitEvent) => {
      const b = e.submitter as HTMLElement | null;
      if (b?.dataset.busy) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (b) {
        lastButton = b;
        lastAt = performance.now();
      }
    };

    const isAction = (input: RequestInfo | URL, init?: RequestInit) => {
      const h = init?.headers ?? (input instanceof Request ? input.headers : undefined);
      if (!h) return false;
      if (h instanceof Headers) return h.has("next-action");
      if (Array.isArray(h)) return h.some(([k]) => k.toLowerCase() === "next-action");
      return Object.keys(h).some((k) => k.toLowerCase() === "next-action");
    };
    const original = window.fetch;
    const patched: typeof fetch = async (input, init) => {
      if (!isAction(input, init)) return original(input, init);
      const button = lastButton && performance.now() - lastAt < 1000 && lastButton.isConnected ? lastButton : null;
      running++;
      root.dataset.busy = "1";
      if (button) {
        button.dataset.busy = "1";
        button.setAttribute("aria-busy", "true");
        busy.add(button);
      }
      try {
        return await original(input, init);
      } finally {
        running--;
        // The page re-renders right after the response; clear once it has.
        setTimeout(() => {
          if (button) {
            delete button.dataset.busy;
            button.removeAttribute("aria-busy");
            busy.delete(button);
          }
          if (running === 0) delete root.dataset.busy;
        }, 150);
      }
    };
    window.fetch = patched;
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      if (window.fetch === patched) window.fetch = original;
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      for (const b of busy) delete b.dataset.busy;
      delete root.dataset.busy;
    };
  }, []);
  return <div className="busy-bar" aria-hidden="true" />;
}
