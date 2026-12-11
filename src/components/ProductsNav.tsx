import Link from "next/link";

const TABS = [
  { href: "/products", label: "Products" },
  { href: "/products/issues", label: "Issues" },
  { href: "/products/notes", label: "Product Developer Notes" },
  { href: "/products/shopify-costs", label: "COGS vs Shopify" },
] as const;

/** The Products area's pages, as tabs. Actions on the list live in the toolbar under the filters. */
export function ProductsNav({ active }: { active: (typeof TABS)[number]["href"] }) {
  return (
    <nav className="subnav" aria-label="Products area">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} className={t.href === active ? "active" : ""} aria-current={t.href === active ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
