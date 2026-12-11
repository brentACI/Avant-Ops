import { io } from "next/cache";
import { Suspense } from "react";
import Link from "next/link";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { loadInventory } from "@/lib/inventory-data";
import { computeKpis } from "@/lib/kpis";
import { fmtMoney } from "@/lib/po";
import { todayIso } from "@/lib/forms";
import { SheetError } from "@/components/SheetError";

const MODULES = [
  { href: "/inventory", title: "Inventory", text: "US and EU stock, ABC tiers, days of inventory and suggested orders, like the old Snapshot tabs." },
  { href: "/po", title: "Purchase orders", text: "Every PO line by status. Open a PO to edit it, add lines, or print the PO or RFQ." },
  { href: "/po/new", title: "New PO", text: "Pick a vendor, enter quantities, and get a Draft PO with current costs." },
  { href: "/products", title: "Products", text: "Costs, barcodes, vendors and specs. COGS changes are logged automatically." },
  { href: "/vendors", title: "Vendors", text: "Contacts, addresses and payment terms used on POs." },
  { href: "/notes", title: "App Notes", text: "Brand standards, how-tos and reference info, searchable, in one place." },
  { href: "/settings", title: "Settings", text: "Company details, ship-to addresses, PO terms and inventory rules." },
];

export default function Home() {
  return (
    <section>
      <h1>Avant Ops</h1>
      <p className="muted">Operations for Avant Climbing Innovations, backed by the Avant Ops Database sheet.</p>
      <Suspense fallback={<div className="kpis"><div className="kpi"><span className="kpi-label">Loading KPIs…</span></div></div>}>
        <HomeKpis />
      </Suspense>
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

async function HomeKpis() {
  const user = await getCurrentUser();
  if (!user) return null;
  await io(); // reads today's date below
  let k, syncedAt;
  try {
    const data = await loadInventory(getDb());
    syncedAt = data.syncedAt;
    k = computeKpis(data.poLines.map((r) => r.values), data.rows, data.products.map((r) => r.values), todayIso());
  } catch (e) {
    return <SheetError error={e} />;
  }
  const list = (xs: string[], max = 6) => (xs.length > max ? `${xs.slice(0, max).join(", ")} +${xs.length - max}` : xs.join(", "));
  return (
    <>
      <div className="kpis">
        <Link href="/inventory?view=order" className={`kpi ${k.skusToOrder ? "alert" : "good"}`}>
          <span className="kpi-label">SKUs to order now</span>
          <strong className="kpi-value">{k.skusToOrder}</strong>
          <span className="kpi-note">{k.aSkusToOrder} A tier</span>
        </Link>
        <Link href="/inventory" className={`kpi ${k.stockoutRisk.length ? "alert" : "good"}`}>
          <span className="kpi-label">Stockout risk</span>
          <strong className="kpi-value">{k.stockoutRisk.length}</strong>
          <span className="kpi-note">{k.stockoutRisk.length ? list(k.stockoutRisk) : "Every SKU outlasts its lead time"}</span>
        </Link>
        <Link href="/po" className="kpi">
          <span className="kpi-label">Open POs</span>
          <strong className="kpi-value">{k.openPos}</strong>
          <span className="kpi-note">{fmtMoney(k.openPoValue)} landed · {k.openPoUnits.toLocaleString("en-US")} units</span>
        </Link>
        <Link href="/po?status=Ordered" className={`kpi ${k.overduePos.length ? "alert" : "good"}`}>
          <span className="kpi-label">Overdue POs</span>
          <strong className="kpi-value">{k.overduePos.length}</strong>
          <span className="kpi-note">{k.overduePos.length ? `Ordered, past expected arrival: ${list(k.overduePos)}` : "None past expected arrival"}</span>
        </Link>
        <Link href="/inventory" className="kpi">
          <span className="kpi-label">Inventory on hand (at COGS)</span>
          <strong className="kpi-value">{fmtMoney(k.inventoryValue)}</strong>
          <span className="kpi-note">{k.inventoryUnits.toLocaleString("en-US")} units in US + EU</span>
        </Link>
        <Link href="/inventory" className="kpi">
          <span className="kpi-label">Units sold, last 90 days</span>
          <strong className="kpi-value">{k.sales90.toLocaleString("en-US")}</strong>
          <span className="kpi-note">{syncedAt ? `Shopify sync ${syncedAt}` : "US + EU"}</span>
        </Link>
        <Link href="/products" className={`kpi ${k.productGaps ? "alert" : "good"}`}>
          <span className="kpi-label">Active products missing data</span>
          <strong className="kpi-value">{k.productGaps}</strong>
          <span className="kpi-note">No cost, barcode, vendor or case qty</span>
        </Link>
      </div>
    </>
  );
}
