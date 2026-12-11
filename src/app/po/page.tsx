import { Suspense } from "react";
import Link from "next/link";
import { OPEN_PO_STATUSES, PO_STATUSES, poLines } from "@/schema/db";
import { expectedLabel, fmtMoney, fmtNum, lineTotals, receiveState } from "@/lib/po";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";
import type { SheetRecord } from "@/schema/types";
import { SortTh } from "@/components/SortTh";
import { parseSort, sortBy } from "@/lib/sort";
import { io } from "next/cache";
import { todayIso } from "@/lib/forms";
import { isOverdueLine } from "@/lib/kpis";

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
  const user = await getCurrentUser("po.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;

  const params = await searchParams;
  const status = typeof params.status === "string" ? params.status : "open";

  let records: SheetRecord[];
  try {
    records = await getDb().readTable(poLines);
  } catch (error) {
    return <SheetError error={error} />;
  }

  await io(); // today's date
  const today = todayIso();
  const overdueCount = records.filter((r) => isOverdueLine(r.values, today)).length;
  const shown = records.filter((r) => {
    const s = String(r.values.status ?? "");
    if (status === "overdue") return isOverdueLine(r.values, today);
    if (status === "open") return OPEN_PO_STATUSES.includes(s);
    if (status === "all") return true;
    return s === status;
  });

  const sort = parseSort(params, PO_SORTS, null);
  const ordered = sort.key === null ? shown : sortBy(shown, (r) => poSortValue(r, sort.key as PoSort), sort.dir);
  const th = (label: string, col: PoSort, num?: boolean) => (
    <SortTh label={label} col={col} path="/po" params={params} sort={sort} num={num} />
  );
  const filters = ["open", "overdue", ...PO_STATUSES, "all"];
  return (
    <>
      <nav className="filters" aria-label="Filter by status">
        {filters.map((f) => (
          <Link key={f} href={`/po?status=${encodeURIComponent(f)}${sort.key ? `&sort=${sort.key}&dir=${sort.dir}` : ""}`} className={f === status ? "active" : ""}>
            {f === "open" ? "Open" : f === "all" ? "All" : f === "overdue" ? <>Overdue{overdueCount > 0 && <span className="nav-badge">{overdueCount}</span>}</> : f}
          </Link>
        ))}
      </nav>
      <p className="muted">
        {shown.length} lines
        {overdueCount > 0 && status !== "overdue" && <> · <Link href="/po?status=overdue" className="overdue-link">{overdueCount} overdue</Link> (Ordered, past expected arrival)</>}
      </p>
      <div className="table-wrap">
<table className="grid">
        <thead>
          <tr>
            {th("PO #", "po")}{th("SKU", "sku")}{th("Product", "product")}{th("Vendor", "vendor")}{th("Status", "status")}
            {th("Units", "units", true)}{th("Unit cost", "unitCost", true)}
            {th("Landed cost", "landed", true)}{th("Expected", "expected")}
          </tr>
        </thead>
        <tbody>
          {ordered.map((r) => {
            const t = lineTotals(r.values);
            const late = isOverdueLine(r.values, today);
            return (
            <tr key={r.rowNumber} className={late ? "overdue" : undefined}>
              <td><Link href={`/po/${encodeURIComponent(String(r.values.poNumber))}`} className="po-link">{r.values.poNumber}</Link></td>
              <td>{r.values.sku}</td>
              <td>{r.values.productName}</td>
              <td>{r.values.vendor}</td>
              <td><span className={`pill pill-${String(r.values.status ?? "").toLowerCase().replace(/\s+/g, "-")}`}>{r.values.status}</span>{r.values.status === "Ordered" && receiveState(r.values) === "partial" && <span className="pill pill-partial">Partly received</span>}</td>
              <td className="num">{fmtNum(t.orderQty)}</td>
              <td className="num">{fmtMoney(r.values.unitCost)}</td>
              <td className="num">{fmtMoney(t.landed)}</td>
              <td title={t.overridden ? `Manual override. Calculated from lead time: ${t.calculatedArrival ?? "—"}` : undefined}>{expectedLabel(t)}{late && <span className="pill pill-overdue">Overdue</span>}</td>
            </tr>
            );
          })}
        </tbody>
      </table>
</div>
    </>
  );
}

const PO_SORTS = ["po", "sku", "product", "vendor", "status", "units", "unitCost", "landed", "expected"] as const;
type PoSort = (typeof PO_SORTS)[number];

function poSortValue(r: SheetRecord, key: PoSort): string | number | null {
  const v = r.values;
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  const t = lineTotals(v);
  switch (key) {
    case "po": return String(v.poNumber ?? "");
    case "sku": return String(v.sku ?? "");
    case "product": return String(v.productName ?? "");
    case "vendor": return String(v.vendor ?? "");
    case "status": return PO_STATUSES.indexOf(String(v.status ?? "") as (typeof PO_STATUSES)[number]);
    case "units": return n(t.orderQty);
    case "unitCost": return n(v.unitCost);
    case "landed": return n(t.landed);
    case "expected": return t.expectedArrival ?? null;
  }
}
