import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { getShopify } from "@/lib/services";
import { products, vendors } from "@/schema/db";
import { cogsMap, dealPaidSummary, dealPayments, dealSkus, fetchRoyaltyLines, periodRange, readDeals, royaltyReport, type DealRoyalty } from "@/lib/licensing";
import { readBills, type Bill } from "@/lib/bills";
import { skuFamily } from "@/lib/product-notes";
import { todayIso } from "@/lib/forms";
import { FinanceNav } from "@/components/FinanceNav";
import { SheetError } from "@/components/SheetError";
import { AddDealForm, DealFileUpload, EditDealForm, RemoveDealFile, RoyaltyBillButton } from "@/components/LicensingForms";
import { getFiles } from "@/lib/services";
import type { StoredFile } from "@/lib/files";

export const metadata: Metadata = { title: "Licensing" };

export default function LicensingPage({ searchParams }: PageProps<"/finance/licensing">) {
  return (
    <section>
      <h1>Finance</h1>
      <FinanceNav active="/finance/licensing" />
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Licensing searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Quick period links: last 3 months, last 2 quarters, this year so far. */
function periodLinks(today: string): { key: string; label: string }[] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const out: { key: string; label: string }[] = [];
  for (let i = 1; i <= 3; i++) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    out.push({ key, label: d.toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) });
  }
  let q = Math.floor((m - 1) / 3);
  let qy = y;
  for (let i = 0; i < 2; i++) {
    if (q === 0) {
      q = 4;
      qy--;
    }
    out.push({ key: `${qy}-Q${q}`, label: `Q${q} ${qy}` });
    q--;
  }
  out.push({ key: String(y), label: `${y} so far` });
  return out;
}

async function Licensing({ searchParams }: { searchParams: PageProps<"/finance/licensing">["searchParams"] }) {
  const user = await getCurrentUser("finance.view");
  if (!user) return <p className="error">Your role doesn&apos;t include Finance. Ask an Avant HQ admin.</p>;
  const params = await searchParams;
  await io(); // today's date
  const today = todayIso();
  const period = periodRange(typeof params.period === "string" ? params.period : undefined, today);
  let deals, prods, vendorRows, allBills: Bill[];
  try {
    const db = getDb();
    [deals, prods, vendorRows, allBills] = await Promise.all([readDeals(db), db.readTableIfExists(products), db.readTable(vendors), readBills(db).catch(() => [] as Bill[])]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const canEdit = user.can("finance.edit");
  const billIds = new Set(allBills.map((b) => b.id));
  // Each deal's papers (signed contract and the like) live in file storage under licensing/<deal>/.
  const store = getFiles();
  const filesOf = new Map<string, StoredFile[]>(
    await Promise.all(deals.map(async (d) => [d.id, store ? await store.list(`licensing/${d.id}/`).catch(() => []) : []] as [string, StoredFile[]])),
  );
  const allSkus = prods.map((p) => String(p.values.sku ?? "")).filter(Boolean);
  const nameOf = new Map(prods.map((p) => [String(p.values.sku ?? "").toUpperCase(), String(p.values.name ?? "")]));
  const families = [...new Set(allSkus.map(skuFamily).filter((f) => /^\d+$/.test(f)))].sort();
  const skuOptions = [...new Map([
    ...families.map((f) => ({ value: f, label: `${f} family · ${nameOf.get(allSkus.find((k) => skuFamily(k) === f)!.toUpperCase()) ?? ""}` })),
    ...allSkus.map((k) => ({ value: k, label: nameOf.get(k.toUpperCase()) ?? "" })),
  ].map((o) => [o.value, o] as const)).values()];
  let report: DealRoyalty[] = [];
  let shopError = "";
  if (deals.length) {
    try {
      const skus = [...new Set(deals.flatMap((d) => dealSkus(d, allSkus)))];
      const lines = await fetchRoyaltyLines(getShopify(), period.from, period.to, skus);
      report = royaltyReport(deals, lines, cogsMap(prods.map((p) => p.values)));
    } catch (e) {
      shopError = e instanceof Error ? e.message : String(e);
    }
  }
  const over = period.to < today;
  return (
    <>
      <p className="muted">
        License deals pay an inventor a percentage of <strong>net sales</strong> on a SKU or a whole family. Net sales = what was collected (price −
        discounts − refunds) − COGS, line by line from Shopify orders, so retail and wholesale each count at their own price. Orders count in the period
        they were placed; cancelled orders don&apos;t count. COGS comes from Products (COGS, else unit cost). Each month, once it ends, the morning run adds every deal&apos;s royalty to Invoices to pay with the reconciliation; when Wise shows it paid, the inventor gets one email with a short summary and the statement PDF (page 2 is the reconciliation).
      </p>

      <article className="card">
        <h2>Deals</h2>
        {deals.length ? (
          <table className="grid">
            <thead>
              <tr>
                <th>Licensor</th>
                <th>SKU or family</th>
                <th className="num">% of net sales</th>
                <th>Dates</th>
                <th className="num">Paid to date</th>
                <th className="num">Paid last month</th>
                <th>Note</th>
                <th>Contract and files</th>
                {canEdit && <th></th>}
              </tr>
            </thead>
            <tbody>
              {deals.map((d) => {
                const paid = dealPaidSummary(dealPayments(d.id, allBills), today);
                return (
                <tr key={d.id}>
                  <td>
                    <Link href={`/finance/licensing/${encodeURIComponent(d.id)}`}>{d.licensor}</Link>
                  </td>
                  <td>
                    {d.sku} <span className="muted small">{/^\d+$/.test(d.sku) ? `family (${dealSkus(d, allSkus).length} SKUs)` : nameOf.get(d.sku) ?? ""}</span>
                  </td>
                  <td className="num">{d.ratePct}%</td>
                  <td className="small">{d.startDate || d.endDate ? `${d.startDate || "…"} to ${d.endDate || "no end"}` : "No end"}</td>
                  <td className="num">{usd(paid.total)}</td>
                  <td className="num">{usd(paid.lastMonth)}</td>
                  <td className="small">{d.note}</td>
                  <td className="small deal-files">
                    {(filesOf.get(d.id) ?? []).map((f) => (
                      <div key={f.path}>
                        <a href={`/files/${f.path.split("/").map(encodeURIComponent).join("/")}`} target="_blank" rel="noreferrer">{f.name}</a>
                        {canEdit && <> <RemoveDealFile path={f.path} name={f.name} /></>}
                      </div>
                    ))}
                    {!store ? <span className="muted">File storage isn&apos;t set up.</span> : canEdit ? <DealFileUpload id={d.id} /> : !(filesOf.get(d.id) ?? []).length ? <span className="muted">None</span> : null}
                  </td>
                  {canEdit && (
                    <td>
                      <details>
                        <summary className="plain-link small">Edit</summary>
                        <EditDealForm id={d.id} ratePct={d.ratePct} startDate={d.startDate} endDate={d.endDate} note={d.note} />
                      </details>
                    </td>
                  )}
                </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="muted">No deals yet.</p>
        )}
        {canEdit && (
          <>
            <h3>Add a deal</h3>
            <AddDealForm vendors={vendorRows.map((v) => String(v.values.name ?? "").trim()).filter(Boolean).sort()} skus={skuOptions} />
            <p className="muted small">The licensor must be in Vendors, so Wise pays them from their vendor row like any other payee.</p>
          </>
        )}
      </article>

      {deals.length > 0 && (
        <article className="card">
          <h2>Royalties: {period.label}</h2>
          <p className="chips">
            {periodLinks(today).map((p) => (
              <Link key={p.key} href={`/finance/licensing?period=${p.key}`} className={`chip${p.key === period.key ? " active" : ""}`} scroll={false}>
                {p.label}
              </Link>
            ))}
          </p>
          {shopError ? (
            <p className="error">Couldn&apos;t read Shopify orders: {shopError}</p>
          ) : (
            report.map((r) => {
              const billed = billIds.has(`ROY-${r.deal.id}-${period.key}`);
              return (
                <section key={r.deal.id} className="lic-deal">
                  <h3>
                    {r.deal.licensor} · {r.deal.sku} · {r.deal.ratePct}%
                  </h3>
                  <table className="grid">
                    <thead>
                      <tr>
                        <th>SKU</th>
                        <th className="num">Units</th>
                        <th className="num">Gross</th>
                        <th className="num">Discounts</th>
                        <th className="num">Refunds</th>
                        <th className="num">Collected</th>
                        <th className="num">COGS each</th>
                        <th className="num">COGS</th>
                        <th className="num">Net sales</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.skus.map((x) => (
                        <tr key={x.sku}>
                          <td>
                            <Link href={`/products/${encodeURIComponent(x.sku)}`}>{x.sku}</Link> <span className="muted small">{nameOf.get(x.sku) ?? ""}</span>
                          </td>
                          <td className="num">{x.units}</td>
                          <td className="num">{usd(x.gross)}</td>
                          <td className="num">{usd(x.discounts)}</td>
                          <td className="num">{usd(x.refunds)}</td>
                          <td className="num">{usd(x.collected)}</td>
                          <td className="num">{x.cogsEach == null ? <span className="fail">not set</span> : usd(x.cogsEach)}</td>
                          <td className="num">{usd(x.cogs)}</td>
                          <td className="num">{usd(x.net)}</td>
                        </tr>
                      ))}
                      {!r.skus.length && (
                        <tr>
                          <td colSpan={9} className="muted">No sales in {period.label}.</td>
                        </tr>
                      )}
                    </tbody>
                    <tfoot>
                      <tr>
                        <th>Total ({r.orders} orders)</th>
                        <th className="num">{r.units}</th>
                        <th className="num">{usd(r.gross)}</th>
                        <th className="num">{usd(r.discounts)}</th>
                        <th className="num">{usd(r.refunds)}</th>
                        <th className="num">{usd(r.collected)}</th>
                        <th></th>
                        <th className="num">{usd(r.cogs)}</th>
                        <th className="num">{usd(r.net)}</th>
                      </tr>
                    </tfoot>
                  </table>
                  <p className="lic-total">
                    Royalty owed: <strong>{usd(r.royalty)}</strong> <span className="muted small">({r.deal.ratePct}% of {usd(Math.max(0, r.net))})</span>
                  </p>
                  {r.missingCogs.length > 0 && <p className="fail small">COGS isn&apos;t set for {r.missingCogs.join(", ")}, so it counts as $0 here. Set it on the product page.</p>}
                  {/* A div, not a p: the bill button is a form. */}
                  <div className="row-actions">
                    <a className="plain-link small" href={`/finance/licensing/statement?id=${encodeURIComponent(r.deal.id)}&period=${encodeURIComponent(period.key)}`}>
                      Download statement (CSV)
                    </a>
                    {canEdit && (
                      <RoyaltyBillButton
                        id={r.deal.id}
                        period={period.key}
                        label={period.label}
                        disabled={billed ? `${period.label} is already in Invoices to pay.` : !over ? `${period.label} isn't over yet.` : !(r.royalty > 0) ? "Nothing owed." : undefined}
                      />
                    )}
                  </div>
                </section>
              );
            })
          )}
        </article>
      )}
    </>
  );
}
