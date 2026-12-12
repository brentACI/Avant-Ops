"use client";

import { useRef, type ReactNode } from "react";

/** A <details> that scrolls itself into view when opened, so an edit form below the fold is obvious (Brent, 2026-12-11). */
export function ScrollDetails({ className, open, children }: { className?: string; open?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  // Only after a click: browsers also fire "toggle" when a details starts open.
  const clicked = useRef(false);
  return (
    <details
      ref={ref}
      className={className}
      open={open}
      onClickCapture={() => (clicked.current = true)}
      onToggle={(e) => {
        const byClick = clicked.current;
        clicked.current = false;
        if (byClick && e.currentTarget.open) requestAnimationFrame(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
      }}
    >
      {children}
    </details>
  );
}
