"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * A .table-wrap whose height stops at the bottom of the window, so a wide table's sideways
 * scrollbar is always on screen (Brent, 2026-12-11). Rows scroll inside it, header stays put.
 */
export function FitTableWrap({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("print").matches) return;
    const fit = () => {
      if (window.innerWidth <= 760) return void (el.style.maxHeight = ""); // phones scroll the page instead
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.maxHeight = `${Math.max(240, window.innerHeight - top - 16)}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    const ro = new ResizeObserver(fit);
    ro.observe(document.body);
    return () => {
      window.removeEventListener("resize", fit);
      ro.disconnect();
    };
  }, []);
  return <div ref={ref} className={`table-wrap ${className}`.trim()}>{children}</div>;
}
