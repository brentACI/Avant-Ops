import { canSeeNote } from "@/lib/note-access";
import { io } from "next/cache";
import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { getDb } from "@/lib/sheets";
import { seesProductCosts } from "@/lib/access";
import { getAppUser, getCurrentUser } from "@/lib/user";
import type { Permission } from "@/lib/access";
import { loadInventory } from "@/lib/inventory-data";
import { latestDailyReport } from "@/lib/jobs/report";
import { ageUnfulfilled, lowCoverAlerts, reportTimeZone, usd, type LowCover } from "@/lib/reports";
import { listUnfulfilled } from "@/lib/shopify";
import { getShopify } from "@/lib/services";
import { connection } from "next/server";
import { computeKpis } from "@/lib/kpis";
import { fmtMoney } from "@/lib/po";
import { todayIso } from "@/lib/forms";
import { SheetError } from "@/components/SheetError";
import { readTickets } from "@/lib/cs/store";
import { canonicalRole, notes } from "@/schema/db";
import { periodOf, progress, repeatLabel } from "@/lib/checklist";
import { shops } from "@/schema/db";
import { loadMarketing } from "@/lib/marketing-data";
import { isOverdue, mdWeeklyCost } from "@/lib/marketing";
import { reportTimeZone as tzOf } from "@/lib/reports";
import { cachedReport, change, dayIn, demoReport, financeKpis, monthStart, totalIncome } from "@/lib/qb-reports";
import { qbStatus } from "@/lib/quickbooks";
import { deskTiles, marketingTiles, wholesaleTiles, type Tile } from "@/lib/role-kpis";

const orders = (n: number) => `${n} order${n === 1 ? "" : "s"}`;


export default function Home() {
  return (
    <section>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <HomeFor />
      </Suspense>
    </section>
  );
}

/** Home shows only what this person's roles allow. */
async function HomeFor() {
  const user = await getAppUser();
  if (!user) return <p className="error">Sign in with your Avant Climbing Google account.</p>;
  if (!user.roles.length) {
    return (
      <div className="card">
        <h1>Welcome to Avant HQ</h1>
        <p>You&apos;re signed in as {user.email}, but you don&apos;t have a role yet. Ask an Avant HQ admin to add you on the Users page.</p>
      </div>
    );
  }
  return (
    <>
      {user.setupMode && (
        <p className="notice">
          Roles aren&apos;t switched on yet, so everyone with an Avant account can do everything.{" "}
          <Link className="po-link" href="/admin/users">Add yourself as Admin</Link> to switch them on.
        </p>
      )}
      {["finance.view" as Permission, ...KPI_PERMS, ...ROLE_PERMS].some((perm) => user.can(perm)) && (
        <div className="glance">
          <h2 className="home-h">At a glance</h2>
          <Suspense fallback={<div className="kpis"><div className="kpi"><span className="kpi-label">Loading KPIs…</span></div></div>}>
            <RoleTiles
              finance={user.can("finance.view") && (
                <Suspense fallback={<><h3 className="home-sub">Finance</h3><div className="kpis"><div className="kpi"><span className="kpi-label">Reading QuickBooks…</span></div></div></>}>
                  <FinanceTiles />
                </Suspense>
              )}
              purchasing={<HomeKpis />}
            />
          </Suspense>
        </div>
      )}
      {user.can("sales.view") && (
        <Suspense fallback={<p className="muted">Loading the daily report…</p>}>
          <DailyReportView />
        </Suspense>
      )}
      {user.can("notes.view") && (
        <Suspense fallback={null}>
          <DueChecklists />
        </Suspense>
      )}
    </>
  );
}

/** Monthly checklists in Team Notes not finished this month, for this person's roles (admins see all). */
async function DueChecklists() {
  const user = await getAppUser();
  if (!user) return null;
  await io(); // this month
  const today = todayIso();
  let rows;
  try {
    rows = await getDb().readTable(notes);
  } catch {
    return null; // Home must not fail over a checklist
  }
  const due = rows
    .filter((r) => (r.values.repeats === "Monthly" || r.values.repeats === "Weekly") && !r.values.archivedAt)
    .filter((r) => canSeeNote(user, r.values))
    .map((r) => ({ r, p: progress(String(r.values.body ?? ""), periodOf(r.values.repeats, today, r.values.repeatOn)) }))
    .filter(({ p }) => p.total > 0 && p.done < p.total);
  if (!due.length) return null;
  return (
    <>
      <h2 className="home-h">Checklists due</h2>
      <div className="glance">
      <div className="kpis">
        {due.map(({ r, p }) => (
          <Link key={r.rowNumber} href={`/notes/${encodeURIComponent(String(r.values.id))}`} className="kpi alert">
            <span className="kpi-label">{String(r.values.title)}</span>
            <strong className="kpi-value">{p.done}/{p.total}</strong>
            <span className="kpi-note">{r.values.assignedRole ? `${canonicalRole(r.values.assignedRole) ?? r.values.assignedRole} · ` : ""}{repeatLabel(r.values.repeats, r.values.repeatOn)}</span>
          </Link>
        ))}
      </div>
      </div>
    </>
  );
}

const dollars = (x: number) => x.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const signed = (f: number) => `${f >= 0 ? "+" : "−"}${Math.abs(f * 100).toFixed(1)}%`;
const pct = (m: number | null) => (m === null ? "–" : `${(m * 100).toFixed(1)}%`);
const monthRange = (today: string) => {
  const name = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  return `${name(monthStart(today, 12))} – ${name(monthStart(today, 1))}`;
};

/**
 * Product sales (QuickBooks Total Income, i.e. gross receipts) and bottom-line margin (Net Income /
 * sales) for last month and the last 12 months. Finance access only; same cached P&L as Finance → P&L.
 */
async function FinanceTiles() {
  const user = await getCurrentUser("finance.view");
  if (!user) return null;
  await io(); // today's date
  const today = dayIn(new Date(), reportTimeZone());
  let report;
  let priorSales: number | null = null;
  if (process.env.DEMO_DATA === "1" && process.env.NODE_ENV !== "production") {
    report = demoReport("pl", today);
    priorSales = (financeKpis(report)?.last12.sales ?? 0) * 0.9;
  }
  else {
    const status = await qbStatus().catch(() => "not-connected" as const);
    if (status !== "connected") return null; // Settings → Connections shows the broken connection
    try {
      const [pl, prior] = await Promise.all([cachedReport("pl", today), cachedReport("pl-prior", today).catch(() => null)]);
      report = pl;
      priorSales = prior ? totalIncome(prior) : null;
    } catch {
      return (
        <>
          <h3 className="home-sub">Finance</h3>
          <p className="muted small">Couldn&apos;t read QuickBooks just now. <Link className="po-link" href="/finance/pl">Open the P&amp;L</Link></p>
        </>
      );
    }
  }
  const k = financeKpis(report);
  if (!k) return null;
  const range = monthRange(today);
  const mom = change(k.lastMonth.sales, k.prevMonth?.sales);
  const yoy = change(k.last12.sales, priorSales);
  // Brent, 2026-12-12: last month's margin is red below the rolling 12-month margin, green at or above it.
  // The 12-month tile is the yardstick, so it stays neutral.
  const marginTone: Tile["tone"] = k.lastMonth.margin == null || k.last12.margin == null ? undefined : k.lastMonth.margin < k.last12.margin ? "alert" : "good";
  const tiles: Tile[] = [
    { label: "Product sales · last month", value: dollars(k.lastMonth.sales), note: mom === null ? `${k.lastMonth.label} · gross receipts` : `${signed(mom)} vs ${k.prevMonth?.label} · ${k.lastMonth.label}`, href: "/finance/pl" },
    { label: "Net margin · last month", value: pct(k.lastMonth.margin), note: `${k.lastMonth.label} · net income ${dollars(k.lastMonth.netIncome)}`, href: "/finance/pl", tone: marginTone },
    { label: "Product sales · last 12 months", value: dollars(k.last12.sales), note: yoy === null ? `${range} · gross receipts` : `${signed(yoy)} vs the 12 months before · ${range}`, href: "/finance/pl" },
    { label: "Net margin · last 12 months", value: pct(k.last12.margin), note: `${range} · net income ${dollars(k.last12.netIncome)}`, href: "/finance/pl" },
  ];
  return <TileGrid title="Finance" tiles={tiles} />;
}

/** Desk, Marketing and Wholesale tiles: each group needs that tab's View access. */
const ROLE_PERMS: Permission[] = ["cs.view", "marketing.view", "outreach.view"];

function TileGrid({ title, tiles }: { title: string; tiles: Tile[] }) {
  return (
    <>
    <h3 className="home-sub">{title}</h3>
    <div className="kpis">
      {tiles.map((t) => (
        <Link key={t.label} href={t.href} className={`kpi${t.tone ? ` ${t.tone}` : ""}`}>
          <span className="kpi-label">{t.label}</span>
          <strong className="kpi-value">{t.value}</strong>
          <span className="kpi-note">{t.note}</span>
        </Link>
      ))}
    </div>
    </>
  );
}

/**
 * Order: Customer service, Marketing, then Finance (passed in, it loads on its own), then Purchasing &
 * product (passed in), then Wholesale (Brent, 2026-12-12: Purchasing above Wholesale).
 */
async function RoleTiles({ finance, purchasing }: { finance: ReactNode; purchasing: ReactNode }) {
  const user = await getAppUser();
  if (!user) return null;
  await io(); // today's date and the time
  const db = getDb();
  const now = new Date();
  const today = todayIso();
  const tz = tzOf();
  const groups: { title: string; tiles: Tile[] }[] = [];
  try {
    const [tickets, mk, shopRows] = await Promise.all([
      user.can("cs.view") ? readTickets(db) : null,
      user.can("marketing.view") ? loadMarketing(db) : null,
      user.can("outreach.view") ? db.readTableIfExists(shops) : null,
    ]);
    if (tickets) groups.push({ title: "Customer service", tiles: deskTiles(tickets, now) });
    if (mk) groups.push({ title: "Marketing", tiles: marketingTiles(mk.rows.map((r) => r.values), mdWeeklyCost(mk.settings), today, (w) => isOverdue(w, now, tz)) });
    if (shopRows) groups.push({ title: "Wholesale", tiles: wholesaleTiles(shopRows.map((r) => r.values), today) });
  } catch (e) {
    return <>{finance}{purchasing}<SheetError error={e} /></>;
  }
  const grid = (g: { title: string; tiles: Tile[] }) => <TileGrid key={g.title} title={g.title} tiles={g.tiles} />;
  const before = groups.filter((g) => g.title !== "Wholesale");
  return <>{before.map(grid)}{finance}{purchasing}{groups.filter((g) => g.title === "Wholesale").map(grid)}</>;
}

/** Each tile needs the access that would show the same numbers elsewhere in the app. */
const KPI_PERMS: Permission[] = ["po.view", "products.view"];

async function HomeKpis() {
  const user = await getAppUser();
  if (!user || !KPI_PERMS.some((perm) => user.can(perm))) return null;
  const po = user.can("po.view");
  // Ordering and stock tiles are purchasing work: they need Inventory and POs.
  const purch = po && user.can("inventory.view");
  // Inventory value is at COGS, so it shows only to people who can already see product costs.
  // Sales sees no costs or vendors (Brent, 2026-12-12), so neither of the products tiles.
  const prod = user.can("products.view") && seesProductCosts(user);
  const inv = user.can("inventory.view");
  if (!po && !prod) return null;
  await io(); // reads today's date below
  const db = getDb();
  let k;
  try {
    const data = await loadInventory(db);
    if (data) {
      k = computeKpis(data.poLines.map((r) => r.values), data.rows, data.products.map((r) => r.values), todayIso(), data.settings);
    }
  } catch (e) {
    return <SheetError error={e} />;
  }
  const list = (xs: string[], max = 6) => (xs.length > max ? `${xs.slice(0, max).join(", ")} +${xs.length - max}` : xs.join(", "));
  return (
    <>
      <h3 className="home-sub">Purchasing &amp; product</h3>
      <div className="kpis">
        {k && purch && <Link href={user.can("po.edit") ? "/inventory?view=order" : "/inventory"} className={`kpi ${k.skusToOrder ? "alert" : "good"}`}>
          <span className="kpi-label">SKUs to order now</span>
          <strong className="kpi-value">{k.skusToOrder}</strong>
          <span className="kpi-note">US {k.usToOrder} · EU {k.nlToOrder} · due within {k.orderWindowDays ?? 30} days · {k.aSkusToOrder} A tier</span>
        </Link>}
        {k && purch && <Link href="/inventory" className={`kpi ${k.stockoutRisk.length ? "alert" : "good"}`}>
          <span className="kpi-label">Stockout risk</span>
          <strong className="kpi-value">{k.stockoutRisk.length}</strong>
          <span className="kpi-note">{k.stockoutRisk.length ? list(k.stockoutRisk) : `None: no SKU ${k.stockoutRule}`}</span>
        </Link>}
        {k && po && <Link href="/po" className="kpi">
          <span className="kpi-label">Open POs</span>
          <strong className="kpi-value">{k.openPos}</strong>
          <span className="kpi-note">{fmtMoney(k.openPoValue)} landed · {k.openPoUnits.toLocaleString("en-US")} units</span>
        </Link>}
        {k && po && <Link href={k.overduePos.length ? "/po?status=overdue" : "/po?status=Ordered"} className={`kpi ${k.overduePos.length ? "alert" : "good"}`}>
          <span className="kpi-label">Overdue POs</span>
          <strong className="kpi-value">{k.overduePos.length}</strong>
          <span className="kpi-note">{k.overduePos.length ? `Ordered, past expected arrival: ${list(k.overduePos)}` : "None past expected arrival"}</span>
        </Link>}
        {k && inv && prod && <Link href="/inventory" className="kpi">
          <span className="kpi-label">Inventory on hand (at COGS)</span>
          <strong className="kpi-value">{fmtMoney(k.inventoryValue)}</strong>
          <span className="kpi-note">{k.inventoryUnits.toLocaleString("en-US")} units in US + EU</span>
        </Link>}
        {k && prod && <Link href="/products" className={`kpi ${k.productGaps ? "alert" : "good"}`}>
          <span className="kpi-label">Active products missing data</span>
          <strong className="kpi-value">{k.productGaps}</strong>
          <span className="kpi-note">No cost, barcode, vendor or case qty</span>
        </Link>}
      </div>
    </>
  );
}

function fmtDay(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

function LowCoverList({ title, items, threshold }: { title: string; items: LowCover[]; threshold: number }) {
  return (
    <div className="card">
      <h3>{title}</h3>
      {items.length ? (
        <table className="grid compact">
          <thead><tr><th>SKU</th><th>Product</th><th className="num">Days</th><th className="num">Avail</th><th className="num">On order</th><th className="num">90d sales</th></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.sku}>
                <td><SkuLink sku={i.sku} /></td>
                <td className="wrap">{i.name}</td>
                <td className={`num ${i.days < 30 ? "fail" : ""}`}>~{i.days.toFixed(0)}</td>
                <td className="num">{i.available}</td>
                <td className="num">{i.incoming}</td>
                <td className="num">{i.sales90}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted small">None. Every SKU with sales has at least {threshold} days of stock.</p>
      )}
    </div>
  );
}

/** The daily email, on screen: same sections, same order. */
async function DailyReportView() {
  const user = await getCurrentUser("sales.view");
  if (!user) return null;
  let report, low, threshold;
  try {
    const db = getDb();
    const [r, inv] = await Promise.all([latestDailyReport(db), loadInventory(db)]);
    report = r;
    // Low stock is recomputed live, so it reflects the latest sync and today's POs.
    threshold = Number(inv.settingValues["report.lowCoverDays"]) || 90;
    low = lowCoverAlerts(inv.stock.map((x) => x.values), inv.poLines.map((x) => x.values), threshold);
  } catch (e) {
    return <SheetError error={e} />;
  }
  return (
      <>
        <hr className="section-divider" />
        <h1>Daily sales report{report ? <span className="muted"> · {fmtDay(report.date)}</span> : null}</h1>
        {report ? (
          <>
            {/* Same compact tiles as At a glance, on phone and desktop (Brent, 2026-12-12). */}
            <div className="glance">
            <div className="kpis">
              <Suspense fallback={<UnfulfilledTile late={report.unfulfilledLate} note="As of this morning's report" />}>
                <LiveUnfulfilledTile fallback={report.unfulfilledLate} />
              </Suspense>
              <div className="kpi">
                <span className="kpi-label">Retail · yesterday</span>
                <strong className="kpi-value">{usd(report.retail.yesterday)}</strong>
                <span className="kpi-note">{orders(report.retail.yesterdayOrders)}</span>
              </div>
              <div className="kpi">
                <span className="kpi-label">Retail · last 7 days</span>
                <strong className="kpi-value">{usd(report.retail.week)}</strong>
                <span className="kpi-note">{fmtDay(report.weekStart)} – {fmtDay(report.date)} · {orders(report.retail.weekOrders)}</span>
              </div>
              <div className="kpi">
                <span className="kpi-label">Wholesale · yesterday</span>
                <strong className="kpi-value">{usd(report.wholesale.yesterday)}</strong>
                <span className="kpi-note">{orders(report.wholesale.yesterdayOrders)}</span>
              </div>
              <div className="kpi">
                <span className="kpi-label">Wholesale · last 7 days</span>
                <strong className="kpi-value">{usd(report.wholesale.week)}</strong>
                <span className="kpi-note">{orders(report.wholesale.weekOrders)}</span>
              </div>
            </div>
            </div>
            <div className="card">
              <h3>Top 5 best sellers · last 7 days, retail only, by sales</h3>
              {report.topSellers.length ? (
                <table className="grid compact">
                  <thead><tr><th>#</th><th>Product</th><th>SKU</th><th className="num">Sales</th><th className="num">Units</th></tr></thead>
                  <tbody>
                    {report.topSellers.map((p, i) => (
                      <tr key={`${p.sku}|${p.name}`}>
                        <td>{i + 1}</td>
                        <td className="wrap">{p.name}</td>
                        <td>{p.sku && !p.sku.startsWith("(") ? <SkuLink sku={p.sku} /> : p.sku}</td>
                        <td className="num">{usd(p.sales)}</td>
                        <td className="num">{p.qty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="muted small">No retail sales.</p>
              )}
            </div>
          </>
        ) : (
          <p className="card muted">
            No daily report yet. It runs every morning at 4 AM; to make one now, open{" "}
            <Link className="po-link" href="/admin/jobs">Jobs &amp; emails</Link> and run the daily sales report.
          </p>
        )}
        <div className="two-col">
          <LowCoverList title={`US: SKUs with < ${threshold} days of stock`} items={low.us} threshold={threshold} />
          <LowCoverList title={`NL: SKUs with < ${threshold} days of stock`} items={low.nl} threshold={threshold} />
        </div>
      </>
  );
}

/** A SKU that opens its product page. */
async function SkuLink({ sku }: { sku: string }) {
  const user = await getAppUser();
  if (!user?.can("products.view")) return <>{sku}</>;
  return <Link className="po-link" href={`/products/${encodeURIComponent(sku)}`}>{sku}</Link>;
}

function UnfulfilledTile({ late, note }: { late: number; note: string }) {
  return (
    <Link href="/orders/unfulfilled" className={`kpi ${late ? "alert" : "good"}`}>
      <span className="kpi-label">Unfulfilled &gt; 2 business days</span>
      <strong className="kpi-value">{late}</strong>
      <span className="kpi-note">{note} · see the list</span>
    </Link>
  );
}

/**
 * Counted live from Shopify, the same way as the Unfulfilled orders page, so the two always
 * agree (the morning report's number goes stale as orders ship). Falls back to that number.
 */
async function LiveUnfulfilledTile({ fallback }: { fallback: number }) {
  await connection();
  let late: number | null = null;
  try {
    late = ageUnfulfilled(await listUnfulfilled(getShopify()), reportTimeZone(), new Date()).filter((o) => o.late).length;
  } catch {
    late = null;
  }
  return late === null ? (
    <UnfulfilledTile late={fallback} note="As of this morning's report (Shopify didn't answer)" />
  ) : (
    <UnfulfilledTile late={late} note="Paid, open, not shipped, live from Shopify" />
  );
}
