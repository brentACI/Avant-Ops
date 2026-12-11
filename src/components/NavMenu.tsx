"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

/** On a phone the top menu folds behind a Menu button; it closes again after each page change. On a computer it's always shown. */
export function NavMenu({ total, children }: { total: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) {
    setLastPath(path);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <div className={open ? "navwrap open" : "navwrap"}>
      <button type="button" className="nav-toggle" aria-expanded={open} aria-controls="main-nav" onClick={() => setOpen((o) => !o)}>
        <span className="burger" aria-hidden="true" />
        {open ? "Close" : "Menu"}
        {total > 0 && !open ? <span className="nav-badge">{total > 99 ? "99+" : total}</span> : null}
      </button>
      {children}
    </div>
  );
}
