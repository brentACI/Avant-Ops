import { Suspense } from "react";
import Link from "next/link";
import { OPEN_PO_STATUSES, PO_STATUSES, poLines } from "@/schema/db";
import { fmtMoney, fmtNum, lineTotals } from "@/lib/po";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";
import type { SheetRecord } from "@/schema/types";

export default function PoLinesPage({ searchParams }: PageProps<"/po">) {
  return (
    <section>
      <div className="page-head">
        <h1>PO Lines</h1>
        <div className="actions">
          <Link className="button secondary" href="/inventory?view=order">Reorder</Link>
          <Link className="button" href="/po/new">New PO</Link>
        </div>
      </div>
      <Suspense fallback={<p className="muted">Loading from the Avant Ops DB…</p>}>
        <PoLinesTable searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function PoLinesTable({ searchParams }: { searchParams: PageProps<"/po">["searchParams"] }) {
  const user = await getCurrentUser();
  if (!user) return <p className="error">You need an Avant Climbing Google account to view this.</p>;

  const params = await searchParams;
  const status = typeof params.status === "string" ? params.status : "open";

  let records: SheetRecord[];
  try {
    records = await getDb().readTable(poLines);
  } catch (error) {
    return <SheetError error={error} />;
  }

  const shown = records.filter((r) => {
    const s = String(r.values.status ?? "");
    if (status === "open") return OPEN_PO_STATUSES.includes(s);
    if (status === "all") return true;
    return s === status;
  });

  const filters = ["open", ...PO_STATUSES, "all"];
  return (
    <>
      <nav className="filters" aria-label="Filter by status">
        {filters.map((f) => (
          <Link key={f} href={`/po?status=${encodeURIComponent(f)}`} className={f === status ? "active" : ""}>
            {f === "open" ? "Open" : f === "all" ? "All" : f}
          </Link>
        ))}
      </nav>
      <p className="muted">{shown.length} lines</p>
      <table className="grid">
        <thead>
          <tr>
            <th>PO #</th><th>SKU</th><th>Product</th><th>Vendor</th><th>Status</th>
            <th className="num">Units</th><th className="num">Unit cost</th>
            <th className="num">Landed cost</th><th>Expected</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const t = lineTotals(r.values);
            return (
            <tr key={r.rowNumber}>
              <td><Link href={`/po/${encodeURIComponent(String(r.values.poNumber))}`} className="po-link">{r.values.poNumber}</Link></td>
              <td>{r.values.sku}</td>
              <td>{r.values.productName}</td>
              <td>{r.values.vendor}</td>
              <td><span className={`pill pill-${String(r.values.status ?? "").toLowerCase().replace(/\s+/g, "-")}`}>{r.values.status}</span></td>
              <td className="num">{fmtNum(t.orderQty)}</td>
              <td className="num">{fmtMoney(r.values.unitCost)}</td>
              <td className="num">{fmtMoney(t.landed)}</td>
              <td>{t.expectedArrival}</td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
