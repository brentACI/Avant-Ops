import Link from "next/link";

const TABS = [
  { href: "/finance", label: "Overview" },
  { href: "/finance/invoices", label: "Invoices & payments" },
  { href: "/finance/transactions", label: "Transactions" },
  { href: "/finance/fulfillment", label: "Fulfillment costs" },
  { href: "/finance/licensing", label: "Licensing" },
  { href: "/finance/monthly-report", label: "Monthly report" },
  { href: "/finance/pl", label: "P&L" },
  { href: "/finance/balance-sheet", label: "Balance sheet" },
] as const;

/** The Finance area's pages as tabs. */
export function FinanceNav({ active }: { active: (typeof TABS)[number]["href"] }) {
  return (
    <nav className="subnav" aria-label="Finance area">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} className={t.href === active ? "active" : ""} aria-current={t.href === active ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
