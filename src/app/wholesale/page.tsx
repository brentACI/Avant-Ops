import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { io } from "next/cache";
import { SHOP_REGIONS, SHOP_STATUSES, SHOP_TIERS, shops } from "@/schema/db";
import type { SheetRecord } from "@/schema/types";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { reportTimeZone } from "@/lib/reports";
import { fmtMoney } from "@/lib/po";
import { isFollowUpDue, SETTLED_STATUSES } from "@/lib/sales";
import { SheetError } from "@/components/SheetError";
import { RefreshShopifyButton } from "@/components/SalesForms";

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

  const shown = rows
    .filter((r) => {
      const v = r.values;
      if (view === "due" && !isFollowUpDue(v, today)) return false;
      if (view === "pipeline" && SETTLED_STATUSES.has(String(v.status))) return false;
      if (status && v.status !== status) return false;
      if (region && v.region !== region) return false;
      if (tier && String(v.tier ?? "") !== tier) return false;
      if (q && ![v.name, v.destination, v.city, v.buyer, v.email].some((x) => String(x ?? "").toLowerCase().includes(q))) return false;
      return true;
    })
    .sort((a, b) => {
      // Due follow-ups first, then tier, then pipeline stage, then name.
      const d = Number(isFollowUpDue(b.values, today)) - Number(isFollowUpDue(a.values, today));
      if (d) return d;
      const t = String(a.values.tier ?? "9").localeCompare(String(b.values.tier ?? "9"));
      if (t) return t;
      const s = SHOP_STATUSES.indexOf(a.values.status as never) - SHOP_STATUSES.indexOf(b.values.status as never);
      return s || String(a.values.name).localeCompare(String(b.values.name));
    });

  const link = (o: Record<string, string>) => {
    const s = new URLSearchParams({ ...(status ? { status } : {}), ...(region ? { region } : {}), ...(tier ? { tier } : {}), ...(q ? { q } : {}), ...(view ? { view } : {}), ...o });
    for (const [k, v] of [...s]) if (!v) s.delete(k);
    return `/wholesale${s.size ? `?${s}` : ""}`;
  };
  const count = (s: string) => rows.filter((r) => r.values.status === s).length;
  const active = rows.filter((r) => r.values.status === "Active Account");
  const canEdit = user.can("outreach.edit");

  return (
    <>
      <div className="sales-funnel">
        {SHOP_STATUSES.map((s) => (
          <Link key={s} href={link({ status: status === s ? "" : s, view: "" })} className={`funnel-step ${status === s ? "active" : ""}`}>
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
      {canEdit && <RefreshShopifyButton label="Sync with Shopify" />}
      </div>
      {!rows.length ? (
        <p className="card muted">
          No shops yet. {user.can("import") ? <>Import the old outreach sheet from <Link className="po-link" href="/admin/import">Import</Link>, or add one with New shop.</> : "Add one with New shop."}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr>
                <th>Shop</th><th>Region</th><th>Tier</th><th>Status</th><th className="num">Orders</th><th className="num">Spent</th>
                <th>Last touch</th><th>Next action</th><th>Follow up</th><th>Sample</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const v = r.values;
                const late = isFollowUpDue(v, today);
                return (
                  <tr key={r.rowNumber} className={late ? "overdue" : undefined}>
                    <td className="wrap">
                      <Link className="po-link" href={`/wholesale/${encodeURIComponent(String(v.id))}`}>{v.name}</Link>
                      {v.destination && <div className="muted small">{v.destination}</div>}
                    </td>
                    <td>{v.region}</td>
                    <td>{v.tier}</td>
                    <td><span className={pill(String(v.status ?? ""))}>{v.status}</span></td>
                    <td className="num">{v.totalOrders ?? ""}</td>
                    <td className="num">{v.totalSpent ? fmtMoney(v.totalSpent) : ""}</td>
                    <td>{v.lastTouch}</td>
                    <td className="wrap small">{v.nextAction}</td>
                    <td>{v.followUp}{late && <span className="pill pill-overdue">Due</span>}</td>
                    <td>{v.sampleSent ?? (v.sampleOrder ? "Sent" : "")}{v.sampleStatus && <div className="muted small">{v.sampleStatus}</div>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!shown.length && <p className="muted">No shops match these filters.</p>}
        </div>
      )}
    </>
  );
}
