import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getDb } from "@/lib/sheets";
import { openIssuesBySku } from "@/lib/issues";
import { getCurrentUser } from "@/lib/user";
import { loadInventory } from "@/lib/inventory-data";
import { atStockoutRisk, fmtDays, stockoutRule, type InventoryRow, type Region } from "@/lib/inventory";
import { InventoryTable, type InventoryTableRow } from "@/components/InventoryTable";
import { PoLinesForm, type QtyRow } from "@/components/PoLinesForm";
import { SheetError } from "@/components/SheetError";
import { parseSort, sortBy } from "@/lib/sort";
import { INVENTORY_SORTS, type InventorySort } from "@/lib/inventory-sorts";

export const metadata: Metadata = { title: "Inventory" };

const VIEWS = [
  { key: "us", label: "US warehouse" },
  { key: "nl", label: "EU warehouse (NL)" },
  { key: "order", label: "Create POs" },
] as const;

export default function InventoryPage({ searchParams }: PageProps<"/inventory">) {
  return (
    <section>
      <h1>Inventory</h1>
      <Suspense fallback={<p className="muted">Reading stock, sales and open POs…</p>}>
        <Inventory searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Inventory({ searchParams }: { searchParams: PageProps<"/inventory">["searchParams"] }) {
  const user = await getCurrentUser("inventory.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const p = await searchParams;
  // Vendor names and the Create POs view only for people who can see vendors / make POs.
  const showVendor = user.can("vendors.view");
  const views = VIEWS.filter((v) => v.key !== "order" || user.can("po.edit"));
  const view = views.find((v) => v.key === p.view)?.key ?? "us";
  const tier = typeof p.tier === "string" && ["A", "B", "C"].includes(p.tier) ? p.tier : "all";

  let data;
  try {
    data = await loadInventory(getDb());
  } catch (e) {
    return <SheetError error={e} />;
  }
  const { rows, settings, syncedAt, inputsBySku } = data;

  // Both warehouses at a glance on every view, so landing on one never hides the other.
  const due = { us: rows.filter((r) => r.us.suggested > 0), nl: rows.filter((r) => r.nl.suggested > 0) };
  const risk = { us: rows.filter((r) => atStockoutRisk(r.us, r.leadTimeDays, settings)), nl: rows.filter((r) => atStockoutRisk(r.nl, r.leadTimeDays, settings)) };
  const anyDue = due.us.length + due.nl.length;
  const tabs = (
    <>
      <div className="wh-summary">
        {(["us", "nl"] as const).map((w) => {
          const bad = due[w].length + risk[w].length > 0;
          return (
            <Link key={w} href={`/inventory?view=${w}`} className={`kpi ${bad ? "alert" : "good"}${view === w ? " current" : ""}`}>
              <span className="kpi-label">{w === "us" ? "US warehouse" : "EU warehouse (NL)"}</span>
              <strong className="kpi-value">{due[w].length ? `${due[w].length} to order` : "Nothing to order"}</strong>
              <span className="kpi-note">{risk[w].length ? `${risk[w].length} at stockout risk` : "No stockout risk"} · due within {settings.orderWindowDays} days</span>
            </Link>
          );
        })}
      </div>
      <nav className="filters" aria-label="View">
        {views.map((v) => {
          const n = v.key === "order" ? anyDue : due[v.key].length;
          return (
            <Link key={v.key} href={`/inventory?view=${v.key}`} className={v.key === view ? "active" : ""}>
              {v.label}
              {n > 0 && <span className="nav-badge tab-badge" title={`${n} SKUs to order`}>{n}</span>}
            </Link>
          );
        })}
      </nav>
    </>
  );
  const rules = (
    <p className="muted small">
      Shopify stock and 90-day sales from the nightly Shopify sync{syncedAt ? ` (last synced ${syncedAt})` : " (not synced yet: run Sync Shopify inventory on Scheduled jobs)"}; open POs
      from this app. ABC: top {Math.round(settings.tierA * 100)}% of sales A, to {Math.round(settings.tierB * 100)}% B,
      rest C. Suggested order once it&apos;s due within {settings.orderWindowDays} days: lead time + {settings.cycle.A}/
      {settings.cycle.B}/{settings.cycle.C} days (A/B/C) + {settings.safetyDays} safety days of sales, minus available,
      rounded up to {settings.roundTo} units. <Link className="po-link" href="/settings">Change in Settings</Link>.
    </p>
  );

  if (view === "order") {
    // Open product issues per SKU, so they're checked before ordering (the old "check Trello" step).
    const issues = await openIssuesBySku(getDb());
    const due = rows.filter((r) => r.us.suggested + r.nl.suggested > 0).sort((a, b) => a.vendor.localeCompare(b.vendor) || a.sku.localeCompare(b.sku));
    const qty: QtyRow[] = due.map((r) => ({
      sku: r.sku,
      name: r.name,
      group: r.vendor,
      caseQty: r.caseQty,
      us: r.us.suggested,
      nl: r.nl.suggested,
      selected: true,
      info: [r.leadTimeDays, r.us.tier, fmtDays(r.us.daysUntilOrder), r.nl.tier, fmtDays(r.nl.daysUntilOrder), r.leadTimeDays >= settings.seaLeadDays ? "Sea" : "Air", issues[r.sku]?.length ? `${issues[r.sku].length} open` : ""],
    }));
    return (
      <>
        {tabs}
        {rules}
        <PoLinesForm
          rows={qty}
          infoHeaders={["Lead", "US ABC", "US days until order", "NL ABC", "NL days until order", "Ship by", "Product issues"]}
          useSelection
          emptyText="Nothing is due to order right now."
          submitLabel="Create Draft POs (one per vendor)"
          issues={issues}
        />
      </>
    );
  }

  const region = view as Region;
  const sorted = [...rows].sort(
    (a, b) => a[region].tier.localeCompare(b[region].tier) || a[region].daysUntilOrder - b[region].daysUntilOrder,
  );
  const filtered = tier === "all" ? sorted : sorted.filter((r) => r[region].tier === tier);
  // Default: most urgent first (fewest days until I need to order), like the old Snapshot tabs.
  const sort = parseSort(p, showVendor ? INVENTORY_SORTS : INVENTORY_SORTS.filter((k) => k !== "vendor"), "daysUntilOrder", "asc");
  const shown = sortBy(filtered, (r) => inventorySortValue(r, region, sort.key), sort.dir);
  const toRow = (r: InventoryRow): InventoryTableRow => {
    const s = r[region];
    const input = inputsBySku.get(r.sku);
    const pre = input?.[region === "nl" ? "nlPreBooks" : "usPreBooks"];
    const om = input?.orderMultiple;
    return {
      sku: r.sku,
      name: r.name,
      vendor: showVendor ? r.vendor : "",
      lead: r.leadTimeDays,
      tier: s.tier,
      suggested: s.suggested,
      shipBy: s.shipBy,
      daysUntilOrder: fmtDays(s.daysUntilOrder),
      daysUntilOrderValue: s.daysUntilOrder,
      daysOfInventory: fmtDays(s.daysOfInventory),
      daysOfInventoryValue: s.daysOfInventory,
      daysToStockout: fmtDays(s.daysToStockout),
      stockoutBeforeLead: atStockoutRisk(s, r.leadTimeDays, settings),
      available: s.available,
      current: s.current,
      openPo: s.openPo,
      preBooks: typeof pre === "number" ? pre : null,
      sales90: s.sales90,
      salesDays: s.salesDays,
      salesStart: s.salesStart,
      lowData: s.lowData,
      heldSuggestion: s.heldSuggestion,
      orderMultiple: typeof om === "number" ? om : null,
    };
  };
  const count = (t: string) => rows.filter((r) => r[region].tier === t).length;
  const toOrder = due[region];

  return (
    <>
      {tabs}
      <div className="kpis">
        <Kpi label={`SKUs to order now (due within ${settings.orderWindowDays} days)`} value={toOrder.length} note={`${toOrder.filter((r) => r[region].tier === "A").length} are A tier`} tone={toOrder.length ? "alert" : undefined} />
        <Kpi label="Units to order" value={toOrder.reduce((s, r) => s + r[region].suggested, 0).toLocaleString("en-US")} />
        <Kpi label="Stockout risk" value={rows.filter((r) => atStockoutRisk(r[region], r.leadTimeDays, settings)).length} note={stockoutRule(settings)} />
        <Kpi label="Units on open POs" value={rows.reduce((s, r) => s + r[region].openPo, 0).toLocaleString("en-US")} />
      </div>
      {rules}
      <nav className="filters" aria-label="ABC tier">
        {["all", "A", "B", "C"].map((t) => (
          <Link key={t} href={`/inventory?view=${view}${t === "all" ? "" : `&tier=${t}`}${sort.key ? `&sort=${sort.key}&dir=${sort.dir}` : ""}`} className={t === tier ? "active" : ""}>
            {t === "all" ? `All (${rows.length})` : `${t} (${count(t)})`}
          </Link>
        ))}
      </nav>
      <InventoryTable region={region} rows={shown.map(toRow)} defaultMultiple={settings.roundTo} sort={sort} params={{ view, ...(tier === "all" ? {} : { tier }) }} showVendor={showVendor} />
    </>
  );
}

function Kpi({ label, value, note, tone }: { label: string; value: string | number; note?: string; tone?: "alert" }) {
  return (
    <div className={`kpi ${tone ?? ""}`}>
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{value}</strong>
      {note && <span className="kpi-note">{note}</span>}
    </div>
  );
}

function inventorySortValue(r: InventoryRow, region: Region, key: InventorySort): string | number | null {
  const s = r[region];
  switch (key) {
    case "sku": return r.sku;
    case "name": return r.name;
    case "vendor": return r.vendor;
    case "lead": return r.leadTimeDays;
    case "tier": return s.tier;
    case "suggested": return s.suggested;
    case "daysUntilOrder": return s.daysUntilOrder;
    case "daysOfInventory": return s.daysOfInventory;
    case "daysToStockout": return s.daysToStockout;
    case "available": return s.available;
    case "current": return s.current;
    case "openPo": return s.openPo;
    case "sales90": return s.sales90;
  }
}
