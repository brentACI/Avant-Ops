"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const BARS = ".page-tabs, .subnav, .filters";

/**
 * On phones the sub-tab bars scroll sideways. After each navigation, slide every bar so its current
 * tab is in view, instead of leaving it cut off past the edge (Brent, 2026-12-12).
 */
export function TabScroller() {
  const path = usePathname();
  const params = useSearchParams();
  useEffect(() => {
    const t = setTimeout(() => {
      for (const bar of document.querySelectorAll<HTMLElement>(BARS)) {
        if (bar.scrollWidth <= bar.clientWidth) continue;
        const cur = bar.querySelector<HTMLElement>('[aria-current="page"], .active');
        if (!cur) continue;
        const left = cur.offsetLeft - bar.offsetLeft - (bar.clientWidth - cur.offsetWidth) / 2;
        bar.scrollTo({ left: Math.max(0, left), behavior: "instant" as ScrollBehavior });
      }
    }, 50);
    return () => clearTimeout(t);
  }, [path, params]);
  return null;
}
