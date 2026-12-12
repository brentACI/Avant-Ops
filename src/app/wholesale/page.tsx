import { defaultShopOrder } from "@/lib/sales";
import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { io } from "next/cache";
import { SHOP_REGIONS, SHOP_STATUSES, SHOP_TIERS, shops } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { reportTimeZone } from "@/lib/reports";
import { fmtMoney } from "@/lib/po";
import { isFollowUpDue, SETTLED_STATUSES } from "@/lib/sales";
import { SheetError } from "@/components/SheetError";
import { AutoShopifySync } from "@/components/AutoShopifySync";
import { SortTh } from "@/components/SortTh";
import { SelectAll } from "@/components/SelectAll";
import { parseSort, sortBy } from "@/lib/sort";

export const metadata: Metadata = { title: "Wholesale" };

export default function SalesPage({ searchParams }: PageProps<"/wholesale">) {
  return (
    <section>
      <div className="page-head">
        <h1>Wholesale: shops and outreach</h1>
        <Link href="/wholesale/new" className="button">New shop</Link>
      </div>
      <Suspense fallback={<p className="muted">Loading shops…</p>}>
        <ShopList searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

const pill = (s: string) => `pill shop-${s.toLowerCase().replace(/[^a-z]+/g, "-")}`;

async function ShopList({ searchParams }: { searchParams: PageProps<"/wholesale">["searchParams"] }) {
  const user = await getCurrentUser("outreach.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const p = await searchParams;
  const one = (k: string) => (typeof p[k] === "string" ? (p[k] as string) : "");
  const status = one("status"), region = one("region"), tier = one("tier"), q = one("q").trim().toLowerCase();
  const view = one("view") || (status ? "" : "pipeline");

  let rows: SheetRecord[];
  try {
    rows = await getDb().readTableIfExists(shops);
  } catch (e) {
    return <SheetError error={e} />;
  }
  await io(); // today's date
  const today = todayIso(reportTimeZone());
  const due = rows.filter((r) => isFollowUpDue(r.values, today));
  // Brent, 2026-12-12: leads nobody has emailed yet, ready for the first email.
  const needsEmail = (v: SheetRecord["values"]) => v.status === "Not Contacted";
  const needsEmailCount = rows.filter((r) => needsEmail(r.values)).length;

  const shown = rows
    .filter((r) => {
      const v = r.values;
      if (view === "due" && !isFollowUpDue(v, today)) return false;
      if (view === "needs-email" && !needsEmail(v)) return false;
      if (view === "pipeline" && SETTLED_STATUSES.has(String(v.status))) return false;
      if (status && v.status !== status) return false;
      if (region && v.region !== region) return false;
      if (tier && String(v.tier ?? "") !== tier) return false;
      if (q && ![v.name, v.destination, v.city, v.buyer, v.email].some((x) => String(x ?? "").toLowerCase().includes(q))) return false;
      return true;
    });
  // Brent, 2026-12-11: sortable columns. Until a column is picked: active accounts first, biggest
  // spenders on top, then leads by tier, then name.
  const sort = parseSort(p, SHOP_SORTS, null);
  const ordered = sort.key ? sortBy(shown, (r) => shopSortValue(r.values, sort.key!), sort.dir) : [...shown].sort((a, b) => defaultShopOrder(a.values, b.values));
  const lastSync = rows.map((r) => String(r.values.shopifyCheckedAt ?? "")).filter(Boolean).sort().pop() ?? null;
  const th = (label: string, col: ShopSort, num?: boolean) => <SortTh label={label} col={col} path="/wholesale" params={p} sort={sort} num={num} />;

  const link = (o: Record<string, string>) => {
    const s = new URLSearchParams({ ...(status ? { status } : {}), ...(region ? { region } : {}), ...(tier ? { tier } : {}), ...(q ? { q } : {}), ...(view ? { view } : {}), ...(one("sort") ? { sort: one("sort"), dir: one("dir") } : {}), ...o });
    for (const [k, v] of [...s]) if (!v) s.delete(k);
    return `/wholesale${s.size ? `?${s}` : ""}`;
  };
  const count = (s: string) => rows.filter((r) => r.values.status === s).length;
  const active = rows.filter((r) => r.values.status === "Active Account");
  const canEdit = user.can("outreach.edit");

  return (
    <>
      <div className="sales-funnel">
        {SHOP_STATUSES.filter((s) => s !== "Closed").map((s) => (
          <Link key={s} href={link({ status: status === s ? "" : s, view: "" })} className={`funnel-step ${s === "Active Account" ? "funnel-won " : ""}${status === s ? "active" : ""}`}>
            <strong>{count(s)}</strong>
            <span>{s}</span>
          </Link>
        ))}
      </div>
      <p className="muted small">
        {rows.length} shops · {active.length} active accounts, {fmtMoney(active.reduce((t, r) => t + (Number(r.values.totalSpent) || 0), 0))} lifetime
        {due.length > 0 && (
          <>
            {" "}· <Link href={link({ view: "due", status: "" })} className="overdue-link">{due.length} follow-up{due.length === 1 ? "" : "s"} due</Link>
          </>
        )}
      </p>
      <nav className="filters" aria-label="Show">
        <Link href={link({ view: "pipeline", status: "" })} className={view === "pipeline" ? "active" : ""}>Being worked</Link>
        <Link href={link({ view: "needs-email", status: "" })} className={view === "needs-email" ? "active" : ""}>Needs email ({needsEmailCount})</Link>
        <Link href={link({ view: "due", status: "" })} className={view === "due" ? "active" : ""}>Follow-ups due ({due.length})</Link>
        <Link href={link({ view: "all", status: "" })} className={view === "all" && !status ? "active" : ""}>All</Link>
        <span className="filter-gap" />
        {SHOP_REGIONS.map((r) => (
          <Link key={r} href={link({ region: region === r ? "" : r })} className={region === r ? "active" : ""}>{r}</Link>
        ))}
        <span className="filter-gap" />
        {SHOP_TIERS.map((t) => (
          <Link key={t} href={link({ tier: tier === t ? "" : t })} className={tier === t ? "active" : ""}>Tier {t}</Link>
        ))}
      </nav>
      <div className="toolbar">
      <form className="inline-form" action="/wholesale">
        {status && <input type="hidden" name="status" value={status} />}
        {region && <input type="hidden" name="region" value={region} />}
        {tier && <input type="hidden" name="tier" value={tier} />}
        {view && <input type="hidden" name="view" value={view} />}
        <input name="q" defaultValue={q} placeholder="Search shop, crag, city, buyer…" aria-label="Search shops" />
        <button type="submit" className="secondary">Search</button>
      </form>
      {canEdit && <AutoShopifySync lastSync={lastSync} />}
      </div>
      {!rows.length ? (
        <p className="card muted">
          No shops yet. {user.can("import") ? <>Import a shop list from <Link className="po-link" href="/admin/import">Import</Link>, or add one with New shop.</> : "Add one with New shop."}
        </p>
      ) : (
        <form method="get" action="/wholesale/bulk">
        {canEdit && (
          <div className="bulk-bar sel-toolbar">
            <span className="sel-hint muted">Tick shops (shift-click for a range) to send sample boxes or email drafts to all of them at once.</span>
            <strong className="sel-count" data-selected-count="" />
            <span className="sel-actions">
              <span className="tool-group">
                <span className="tool-label">Send to ticked shops</span>
                <button type="submit" name="do" value="email">Email drafts…</button>
                <button type="submit" name="do" value="samples" className="secondary">Sample boxes…</button>
              </span>
            </span>
          </div>
        )}
        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr>
                {canEdit && <th><SelectAll name="id" /></th>}
                {th("Shop", "shop")}{th("Buyer name", "buyer")}{th("Region", "region")}{th("Tier", "tier")}{th("Status", "status")}{th("Orders", "orders", true)}{th("Spent", "spent", true)}
                {th("Last touch", "lastTouch")}<th>Next action</th>{th("Follow up", "followUp")}{th("Sample", "sample")}
              </tr>
            </thead>
            <tbody>
              {ordered.map((r) => {
                const v = r.values;
                const late = isFollowUpDue(v, today);
                return (
                  <tr key={r.rowNumber} className={late ? "overdue" : undefined}>
                    {canEdit && <td><input type="checkbox" name="id" value={String(v.id)} aria-label={`Select ${v.name}`} /></td>}
                    <td className="wrap">
                      <Link className="po-link" href={`/wholesale/${encodeURIComponent(String(v.id))}`}>{v.name}</Link>
                      {v.destination && <div className="muted small">{v.destination}</div>}
                    </td>
                    <td className="wrap">{v.buyer}</td>
                    <td>{v.region}</td>
                    <td>{v.tier}</td>
                    <td><span className={pill(String(v.status ?? ""))}>{v.status}</span></td>
                    <td className="num">{v.totalOrders ?? ""}</td>
                    <td className="num">{v.totalSpent ? fmtMoney(v.totalSpent) : ""}</td>
                    <td>{v.lastTouch}</td>
                    <td className="wrap small">{v.nextAction}</td>
                    <td>{v.followUp}{late && <span className="pill pill-overdue">Due</span>}</td>
                    <td>
                      {v.sampleSent ?? (v.sampleOrder ? "Sent" : "")}
                      {(v.sampleStatus || v.sampleDelivered) && (
                        <div className={v.sampleDelivered ? "small sample-delivered" : "muted small"}>
                          {v.sampleDelivered ? `Delivered ${v.sampleDelivered}` : v.sampleStatus}
                        </div>
                      )}
                      {v.sampleTracking && (/^https?:\/\//.test(String(v.sampleTracking))
                        ? <div className="small"><a className="po-link" href={String(v.sampleTracking)} target="_blank" rel="noreferrer">Tracking</a></div>
                        : <div className="muted small">{v.sampleTracking}</div>)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!shown.length && <p className="muted">No shops match these filters.</p>}
        </div>
        </form>
      )}
    </>
  );
}

const SHOP_SORTS = ["shop", "buyer", "region", "tier", "status", "orders", "spent", "lastTouch", "followUp", "sample"] as const;
type ShopSort = (typeof SHOP_SORTS)[number];

function shopSortValue(v: Record<string, CellValue>, key: ShopSort): string | number | null {
  const n = (x: CellValue | undefined) => (x === null || x === undefined || x === "" ? null : Number(x));
  switch (key) {
    case "shop": return String(v.name ?? "");
    case "buyer": return String(v.buyer ?? "");
    case "region": return String(v.region ?? "");
    case "tier": return String(v.tier ?? "");
    case "status": return SHOP_STATUSES.indexOf(v.status as never);
    case "orders": return n(v.totalOrders);
    case "spent": return n(v.totalSpent);
    case "lastTouch": return String(v.lastTouch ?? "");
    case "followUp": return String(v.followUp ?? "");
    case "sample": return String(v.sampleSent ?? "");
  }
}
