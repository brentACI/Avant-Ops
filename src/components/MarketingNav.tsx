import Link from "next/link";

const TABS = [
  { href: "/marketing", label: "Dashboard" },
  { href: "/marketing/content", label: "Content flow" },
  { href: "/marketing/ideas", label: "Content ideas" },
  { href: "/marketing/shots", label: "Shot lists" },
  { href: "/marketing/todos", label: "To-dos" },
  { href: "/marketing/skus", label: "Active SKUs" },
  { href: "/marketing/links", label: "Quick links" },
] as const;

/** The Marketing area's pages as tabs. Everyone with Marketing access sees all of them. */
export function MarketingNav({ active }: { active: (typeof TABS)[number]["href"] }) {
  return (
    <nav className="subnav" aria-label="Marketing area">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} className={t.href === active ? "active" : ""} aria-current={t.href === active ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
