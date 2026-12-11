import { Suspense } from "react";
import Link from "next/link";
import { OPEN_PO_STATUSES, PO_STATUSES, poLines } from "@/schema/db";
import { expectedLabel, fmtMoney, fmtNum, lineTotals, receiveState } from "@/lib/po";
import type { CellValue } from "@/schema/types";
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
  // Brent 2026-12-11: counts on Open, Draft and Quote Requested; no separate Ordered tab (Open covers it);
  // "Partially received" instead of Received. Fully received lines waiting to be closed get a tab only when there are some.
  const matches = (f: string, v: Record<string, CellValue>) => {
    const s = String(v.status ?? "");
    if (f === "overdue") return isOverdueLine(v, today);
    if (f === "open") return OPEN_PO_STATUSES.includes(s);
    if (f === "partial") return OPEN_PO_STATUSES.includes(s) && receiveState(v) === "partial";
    if (f === "all") return true;
    return s === f;
  };
  const countOf = (f: string) => records.filter((r) => matches(f, r.values)).length;
  const shown = records.filter((r) => matches(status, r.values));

  const sort = parseSort(params, PO_SORTS, null);
  const ordered = sort.key === null ? shown : sortBy(shown, (r) => poSortValue(r, sort.key as PoSort), sort.dir);
  const th = (label: string, col: PoSort, num?: boolean) => (
    <SortTh label={label} col={col} path="/po" params={params} sort={sort} num={num} />
  );
  const receivedWaiting = countOf("Received");
  const filters = ["open", "overdue", "Draft", "Quote Requested", "partial", ...(receivedWaiting || status === "Received" ? ["Received"] : []), "Closed", "Canceled", "all"];
  const COUNTED = new Set(["open", "Draft", "Quote Requested", "partial", "Received"]);
  const LABEL: Record<string, string> = { open: "Open", overdue: "Overdue", partial: "Partially received", Received: "Received, not closed", all: "All" };
  return (
    <>
      <nav className="filters" aria-label="Filter by status">
        {filters.map((f) => (
          <Link key={f} href={`/po?status=${encodeURIComponent(f)}${sort.key ? `&sort=${sort.key}&dir=${sort.dir}` : ""}`} className={f === status ? "active" : ""}>
            {LABEL[f] ?? f}
            {f === "overdue" && overdueCount > 0 && <span className="nav-badge">{overdueCount}</span>}
            {COUNTED.has(f) && <span className="filter-count">{countOf(f)}</span>}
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
              <td className={t.overridden ? "overridden-cell" : undefined} title={t.overridden ? `Manual override. Calculated from lead time: ${t.calculatedArrival ?? "—"}` : undefined}>{expectedLabel(t)}{late && <span className="pill pill-overdue">Overdue</span>}</td>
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
