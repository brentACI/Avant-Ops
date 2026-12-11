import { Suspense } from "react";
import Link from "next/link";
import { productIssues } from "@/schema/db";
import { getDb } from "@/lib/sheets";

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
          {t.href === "/products/issues" && (
            <Suspense fallback={null}>
              <AsapBadge />
            </Suspense>
          )}
        </Link>
      ))}
    </nav>
  );
}

/** Open "Fix ASAP" product issues. Only on this tab, not on the top menu's Products. Left off if it can't be read. */
async function AsapBadge() {
  const n = await getDb()
    .readTableIfExists(productIssues)
    .then((rows) => rows.filter((r) => r.values.priority === "Fix ASAP" && r.values.status !== "Done").length)
    .catch(() => 0);
  if (!n) return null;
  const label = `${n} open Fix ASAP issue${n === 1 ? "" : "s"}`;
  return (
    <span className="nav-badge" title={label} aria-label={label}>
      {n > 99 ? "99+" : n}
    </span>
  );
}
