"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { refreshNav } from "@/app/nav-actions";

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
/** Badge counts go stale while pages change under the layout; refetch at most this often on page changes. */
const MIN_GAP_MS = 15_000;
const POLL_MS = 3 * 60_000;

export function NavMenu({ total: total0, items: items0 }: { total: number; items: NavEntry[] }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const [data, setData] = useState({ total: total0, items: items0, from: items0 });
  // A server refresh (e.g. after a desk action) hands down new counts: use them.
  if (data.from !== items0) setData({ total: total0, items: items0, from: items0 });
  const { total, items } = data;
  const last = useRef(0);
  useEffect(() => {
    last.current = Date.now();
  }, [items0]);
  useEffect(() => {
    let alive = true;
    const pull = (force = false) => {
      if (document.visibilityState !== "visible") return;
      if (!force && Date.now() - last.current < MIN_GAP_MS) return;
      last.current = Date.now();
      refreshNav()
        .then((d) => {
          if (alive && d) setData((cur) => ({ total: d.total, items: d.items, from: cur.from }));
        })
        .catch(() => {});
    };
    pull();
    const onShow = () => pull();
    document.addEventListener("visibilitychange", onShow);
    const t = setInterval(() => pull(true), POLL_MS);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onShow);
      clearInterval(t);
    };
  }, [path]);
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
