import Link from "next/link";

const MODULES = [
  { href: "/po", title: "Purchase orders", text: "Every PO line by status. Open a PO to edit it, add lines, or print the PO or RFQ." },
  { href: "/changes", title: "Order changes", text: "Customer requests to add, remove or swap products, or cancel. Done in Shopify automatically within guardrails." },
  { href: "/reorder", title: "Reorder", text: "Stock, sales and open POs per warehouse, with suggested quantities that become Draft POs." },
  { href: "/po/new", title: "New PO", text: "Pick a vendor, enter quantities, and get a Draft PO with current costs." },
  { href: "/products", title: "Products", text: "Costs, barcodes, vendors and specs. COGS changes are logged automatically." },
  { href: "/vendors", title: "Vendors", text: "Contacts, addresses and payment terms used on POs." },
  { href: "/notes", title: "Notes", text: "Brand standards, how-tos and reference info, searchable, in one place." },
  { href: "/settings", title: "Settings", text: "Company details, ship-to addresses, PO terms and reorder rules." },
  { href: "/admin/import", title: "Import", text: "One-time copy from the old Product MASTER and PO Tracker, with a totals check." },
];

export default function Home() {
  return (
    <section>
      <h1>Avant Ops</h1>
      <p className="muted">Operations for Avant Climbing Innovations, backed by the Avant Ops Database sheet.</p>
      <ul className="cards">
        {MODULES.map((m) => (
          <li key={m.href}>
            <Link href={m.href}>
              <strong>{m.title}</strong>
              <span>{m.text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
