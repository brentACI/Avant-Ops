import { Suspense } from "react";
import Link from "next/link";
import { productIssues } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getAppUser } from "@/lib/user";
import type { Permission } from "@/lib/access";
import { countShopifyGaps } from "@/lib/gap-count";

const TABS = [
  { href: "/products", label: "Products", perm: "products.view" },
  { href: "/products/issues", label: "Issues", perm: "products.view" },
  { href: "/products/notes", label: "Product Developer Notes", perm: "products.view" },
  { href: "/products/shopify-costs", label: "Gaps vs Shopify", perm: "products.view" },
  { href: "/vendors", label: "Vendors", perm: "vendors.view" },
] as const satisfies readonly { href: string; label: string; perm: Permission }[];

/** The Products area's pages (Vendors included), as tabs, each shown only to roles that can open it. */
export function ProductsNav({ active }: { active: (typeof TABS)[number]["href"] }) {
  return (
    <Suspense fallback={<nav className="subnav" aria-label="Products area" />}>
      <Tabs active={active} />
    </Suspense>
  );
}

async function Tabs({ active }: { active: (typeof TABS)[number]["href"] }) {
  const user = await getAppUser().catch(() => null);
  const tabs = TABS.filter((t) => !user || user.can(t.perm));
  if (tabs.length < 2) return null;
  return (
    <nav className="subnav" aria-label="Products area">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} className={t.href === active ? "active" : ""} aria-current={t.href === active ? "page" : undefined}>
          {t.label}
          {t.href === "/products/issues" && (
            <Suspense fallback={null}>
              <AsapBadge />
            </Suspense>
          )}
          {t.href === "/products/shopify-costs" && (
            <Suspense fallback={null}>
              <GapBadge />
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

/** Every gap between the app and Shopify (COGS + all sections). Left off if Shopify can't be read. */
async function GapBadge() {
  const n = await countShopifyGaps().catch(() => 0);
  if (!n) return null;
  const label = `${n} gap${n === 1 ? "" : "s"} between the app and Shopify (cleanup, not urgent)`;
  return (
    <span className="nav-badge gray" title={label} aria-label={label}>
      {n > 99 ? "99+" : n}
    </span>
  );
}
