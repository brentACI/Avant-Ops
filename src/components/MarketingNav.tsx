import Link from "next/link";

const TABS = [
  { href: "/marketing", label: "Dashboard" },
  { href: "/marketing/skus", label: "Active SKUs" },
  { href: "/marketing/links", label: "Quick links" },
] as const;

/** The Marketing area's pages as tabs. Everyone with Marketing access sees all three. */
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
