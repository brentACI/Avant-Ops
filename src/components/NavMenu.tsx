"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export type NavEntry = { href: string; label: string; count?: number; countTitle?: string; subs: { href: string; label: string; count?: number; countTitle?: string; gray?: boolean }[] };

const under = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));

/** The section a page belongs to: the item or sub-page whose link is the longest match for the address. */
function activeSection(path: string, items: NavEntry[]) {
  let best = -1;
  let len = 0;
  items.forEach((it, i) => {
    for (const h of [it.href, ...it.subs.map((s) => s.href)]) {
      if (under(path, h) && h.length > len) {
        best = i;
        len = h.length;
      }
    }
  });
  return best;
}

function activeSub(path: string, subs: NavEntry["subs"]) {
  let best = "";
  for (const s of subs) if (under(path, s.href) && s.href.length > best.length) best = s.href;
  return best;
}

/**
 * Main menu. On a computer it's a sidebar down the left, with the open section's pages listed under it.
 * On a phone it folds behind a Menu button and closes again after each page change.
 */
export function NavMenu({ total, items }: { total: number; items: NavEntry[] }) {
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
  const current = activeSection(path, items);
  return (
    <div className={open ? "navwrap open" : "navwrap"}>
      <button type="button" className="nav-toggle" aria-expanded={open} aria-controls="main-nav" onClick={() => setOpen((o) => !o)}>
        <span className="burger" aria-hidden="true" />
        {open ? "Close" : "Menu"}
        {total > 0 && !open ? <span className="nav-badge">{total > 99 ? "99+" : total}</span> : null}
      </button>
      <nav id="main-nav" aria-label="Main">
        {items.map((it, i) => {
          const on = i === current;
          const showSubs = on && it.subs.length > 1;
          const sub = showSubs ? activeSub(path, it.subs) : "";
          return (
            <div key={it.href} className={on ? "nav-item on" : "nav-item"}>
              <Link href={it.href} className={it.count ? "has-badge" : undefined} aria-current={on && !sub ? "page" : undefined}>
                <span>{it.label}</span>
                {it.count ? (
                  <span className="nav-badge" title={it.countTitle}>
                    {it.count > 99 ? "99+" : it.count}
                  </span>
                ) : null}
              </Link>
              {showSubs ? (
                <div className="nav-subs">
                  {it.subs.map((s) => (
                    <Link key={s.href} href={s.href} aria-current={s.href === sub ? "page" : undefined}>
                      {s.label}
                      {s.count ? (
                        <span className={s.gray ? "nav-badge gray" : "nav-badge"} title={s.countTitle} aria-label={s.countTitle}>
                          {s.count > 99 ? "99+" : s.count}
                        </span>
                      ) : null}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </nav>
    </div>
  );
}
