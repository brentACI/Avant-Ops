import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { poLines, products } from "@/schema/db";
import { inventorySync } from "@/schema/legacy";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { readSettings } from "@/lib/records";
import { planReorder, reorderSettings } from "@/lib/reorder";
import { PoLinesForm, type QtyRow } from "@/components/PoLinesForm";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "Reorder" };

export default function ReorderPage({ searchParams }: PageProps<"/reorder">) {
  return (
    <section>
      <h1>Reorder</h1>
      <Suspense fallback={<p className="muted">Reading stock, sales and open POs…</p>}>
        <Reorder searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Reorder({ searchParams }: { searchParams: PageProps<"/reorder">["searchParams"] }) {
  const user = await getCurrentUser();
  if (!user) return <p className="error">You need an Avant Climbing Google account to view this.</p>;
  const show = (await searchParams).show === "all" ? "all" : "needed";

  let plan, settings, syncedAt;
  try {
    const db = getDb();
    const [inv, prods, lines, s] = await Promise.all([
      db.readTable(inventorySync),
      db.readTable(products),
      db.readTable(poLines),
      readSettings(db),
    ]);
    settings = reorderSettings(s.values);
    plan = planReorder(inv.map((r) => r.values), prods.map((r) => r.values), lines.map((r) => r.values), settings);
    syncedAt = inv.map((r) => String(r.values.updatedAt ?? "")).sort().pop();
  } catch (e) {
    return <SheetError error={e} />;
  }

  const shown = show === "all" ? plan : plan.filter((r) => r.us.suggested + r.nl.suggested > 0);
  const days = (d: number | null) => (d === null ? "—" : d > 999 ? "999+" : d);
  const rows: QtyRow[] = shown.map((r) => ({
    sku: r.sku,
    name: r.name,
    group: r.vendor,
    caseQty: r.caseQty,
    us: r.us.suggested,
    nl: r.nl.suggested,
    selected: r.us.suggested + r.nl.suggested > 0,
    info: [r.leadTimeDays, r.us.available, r.us.incoming, r.us.sales90, days(r.us.daysOfStock), r.nl.available, r.nl.incoming, r.nl.sales90, days(r.nl.daysOfStock)],
  }));

  return (
    <>
      <p className="muted">
        Suggested qty covers lead time + {settings.cycleDays} days between orders + {settings.safetyDays} safety days of
        sales, minus stock and open POs, rounded up to whole cases. Stock and sales from Shopify via the Inventory Sync
        sheet{syncedAt ? `, last synced ${syncedAt}` : ""}. Change the rules in <Link className="po-link" href="/settings">Settings</Link>.
      </p>
      <nav className="filters">
        <Link href="/reorder" className={show === "needed" ? "active" : ""}>Needs ordering ({plan.filter((r) => r.us.suggested + r.nl.suggested > 0).length})</Link>
        <Link href="/reorder?show=all" className={show === "all" ? "active" : ""}>All SKUs ({plan.length})</Link>
      </nav>
      <PoLinesForm
          rows={rows}
          emptyText="Nothing needs ordering right now."
          infoHeaders={["Lead", "US stock", "US incoming", "US 90d sales", "US days", "NL stock", "NL incoming", "NL 90d sales", "NL days"]}
          useSelection
          submitLabel="Create Draft POs (one per vendor)"
        />
    </>
  );
}
