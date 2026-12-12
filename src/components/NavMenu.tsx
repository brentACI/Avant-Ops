"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { refreshNav } from "@/app/nav-actions";

export type NavEntry = {
  href: string;
  label: string;
  count?: number;
  countTitle?: string;
  subs: { href: string; label: string; count?: number; countTitle?: string; gray?: boolean }[];
  /** The section's own badge, apart from its submenus' (for the notifications drawer). */
  own?: { count: number; title: string; gray?: boolean };
};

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

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

type NotifRow = { href: string; title: string; count: number; gray?: boolean };

/** Every badge, grouped by menu section, red first: what the notifications drawer lists. */
export function notifications(items: NavEntry[]): { section: string; rows: NotifRow[] }[] {
  const groups = items
    .map((it) => {
      const rows: NotifRow[] = [];
      if (it.own) rows.push({ href: it.href, title: it.own.title, count: it.own.count, gray: it.own.gray });
      for (const s of it.subs) if (s.count) rows.push({ href: s.href, title: s.countTitle ?? `${s.count} in ${s.label}`, count: s.count, gray: s.gray });
      rows.sort((a, b) => Number(!!a.gray) - Number(!!b.gray));
      return { section: it.label, rows };
    })
    .filter((g) => g.rows.length);
  return groups.sort((a, b) => Number(a.rows.every((r) => r.gray)) - Number(b.rows.every((r) => r.gray)));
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
  const [bell, setBell] = useState(false);
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) {
    setLastPath(path);
    setOpen(false);
    setBell(false);
  }
  const layer = open || bell;
  useEffect(() => {
    if (!layer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      setBell(false);
    };
    addEventListener("keydown", onKey);
    // While a menu or drawer is open the page behind it doesn't scroll (Brent, 2026-12-12).
    const root = document.documentElement;
    const before = root.style.overflow;
    if (window.matchMedia("(max-width: 760px)").matches || bell) root.style.overflow = "hidden";
    return () => {
      removeEventListener("keydown", onKey);
      root.style.overflow = before;
    };
  }, [layer, bell]);
  const notes = notifications(items);
  const current = activeSection(path, items);
  // Phones: tapping a section with pages under it opens those pages first, so you can pick one
  // precisely (Brent, 2026-12-12). Computers keep the plain link. Null = the section you're in.
  const [expanded, setExpanded] = useState<number | null>(null);
  if (!open && expanded !== null) setExpanded(null);
  const shown = expanded ?? current;
  const isPhone = () => typeof window !== "undefined" && window.matchMedia("(max-width: 760px)").matches;
  // Any link closes the menu, even one to the page you're already on (that doesn't change the address).
  const close = () => setOpen(false);
  return (
    <div className={open ? "navwrap open" : "navwrap"}>
      {/* Tapping outside an open menu or drawer closes it; the tap never reaches the page. */}
      {layer && (
        <div
          className="layer-backdrop"
          aria-hidden="true"
          onPointerDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            setBell(false);
          }}
        />
      )}
      <button type="button" className="nav-toggle" aria-expanded={open} aria-controls="main-nav" onClick={() => { setBell(false); setOpen((o) => !o); }}>
        <span className="burger" aria-hidden="true" />
        {open ? "Close" : "Menu"}
      </button>
      <button
        type="button"
        className={["bell", bell ? "on" : "", total > 0 ? "hot" : ""].filter(Boolean).join(" ")}
        aria-expanded={bell}
        aria-controls="notif-drawer"
        aria-label={total ? `${total} notification${total === 1 ? "" : "s"} to act on` : "Notifications"}
        title="Notifications"
        onClick={() => { setOpen(false); setBell((b) => !b); }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        <span className="bell-label">Notifications</span>
        {total > 0 ? <span className="nav-badge">{total > 99 ? "99+" : total}</span> : null}
      </button>
      {bell && (
        <aside id="notif-drawer" className="notif-drawer" aria-label="Notifications">
          <div className="notif-head">
            <strong>Notifications</strong>
            <button type="button" className="notif-close" aria-label="Close" onClick={() => setBell(false)}>×</button>
          </div>
          {notes.length === 0 ? (
            <p className="muted small">Nothing to act on. Done for the day.</p>
          ) : (
            notes.map((g) => (
              <section key={g.section} className="notif-group">
                <h3>{g.section}</h3>
                <ul>
                  {g.rows.map((r) => (
                    <li key={r.href + r.title}>
                      <Link href={r.href} onClick={() => setBell(false)}>
                        <span className={r.gray ? "nav-badge gray" : "nav-badge"}>{r.count > 99 ? "99+" : r.count}</span>
                        <span>{cap(r.title.replace(/^\d+\s+/, ""))}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
          <p className="muted small notif-foot">Red = do today. Gray = FYI.</p>
        </aside>
      )}
      <nav id="main-nav" aria-label="Main">
        {items.map((it, i) => {
          const on = i === current;
          const hasSubs = it.subs.length > 1;
          const showSubs = hasSubs && (open ? i === shown : on);
          const sub = showSubs && on ? activeSub(path, it.subs) : "";
          return (
            <div key={it.href} className={on ? "nav-item on" : "nav-item"}>
              <Link
                href={it.href}
                className={it.count ? "has-badge" : undefined}
                aria-current={on && !sub ? "page" : undefined}
                aria-expanded={open && hasSubs ? showSubs : undefined}
                onClick={(e) => {
                  if (hasSubs && isPhone()) {
                    e.preventDefault();
                    setExpanded(showSubs ? -1 : i);
                    return;
                  }
                  close();
                }}
              >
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
                    <Link key={s.href} href={s.href} aria-current={s.href === sub ? "page" : undefined} onClick={close}>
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
        {/* Phones: Ask Claude lives at the bottom of the menu instead of taking a row of the screen. */}
        <form action="/ask" className="askbar askbar-menu" role="search" onSubmit={close}>
          <input name="q" type="search" placeholder="Ask Claude…" aria-label="Ask Claude a question" enterKeyHint="search" />
        </form>
      </nav>
    </div>
  );
}
