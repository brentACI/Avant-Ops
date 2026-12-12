/** Menu entries and the notifications list built from them. Pure, so the client-side menu can use it too. */

export type NavEntry = {
  href: string;
  label: string;
  count?: number;
  countTitle?: string;
  subs: { href: string; label: string; count?: number; countTitle?: string; gray?: boolean }[];
  /** The section's own badge, apart from its submenus' (for the notifications drawer). */
  own?: { count: number; title: string; gray?: boolean };
};

export type NotifRow = { href: string; title: string; count: number; gray?: boolean };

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
