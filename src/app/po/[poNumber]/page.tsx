import { Suspense } from "react";
import Link from "next/link";
import { poLines } from "@/schema/tables";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";
import { LineEditor } from "@/components/LineEditor";
import { PoStatusForm } from "@/components/PoStatusForm";
import type { SheetRecord } from "@/schema/types";

export default function PoDetailPage({ params }: PageProps<"/po/[poNumber]">) {
  return (
    <section>
      <p><Link href="/po" className="back">← All PO lines</Link></p>
      <Suspense fallback={<p className="muted">Loading from the PO Tracker…</p>}>
        <PoDetail params={params} />
      </Suspense>
    </section>
  );
}

async function PoDetail({ params }: { params: PageProps<"/po/[poNumber]">["params"] }) {
  const user = await getCurrentUser();
  if (!user) return <p className="error">You need an Avant Climbing Google account to view this.</p>;

  const { poNumber: raw } = await params;
  const poNumber = decodeURIComponent(raw);

  let all: SheetRecord[];
  try {
    all = await getDb().readTable(poLines);
  } catch (error) {
    return <SheetError error={error} />;
  }
  const lines = all.filter((r) => r.values.poNumber === poNumber);
  if (lines.length === 0) {
    return <p className="error">No lines found for PO {poNumber}. It may have been renamed in the sheet.</p>;
  }

  const shippingMethods = [...new Set(all.map((r) => String(r.values.shippingMethod ?? "")).filter(Boolean))].sort();
  const vendors = [...new Set(lines.map((r) => String(r.values.vendor ?? "")))].join(", ");
  const statuses = [...new Set(lines.map((r) => String(r.values.status ?? "")))];
  const total = lines.reduce((sum, r) => sum + (typeof r.values.totalLandedCost === "number" ? r.values.totalLandedCost : 0), 0);
  const units = lines.reduce((sum, r) => sum + (typeof r.values.orderQty === "number" ? r.values.orderQty : 0), 0);

  return (
    <>
      <h1>PO {poNumber}</h1>
      <p className="muted">
        {vendors} · {lines.length} line{lines.length === 1 ? "" : "s"} · {units.toLocaleString("en-US")} units ·{" "}
        {total.toLocaleString("en-US", { style: "currency", currency: "USD" })} landed · Status: {statuses.join(" / ")}
      </p>
      <PoStatusForm poNumber={poNumber} current={statuses.length === 1 ? statuses[0] : ""} />
      <p className="muted small">
        Order qty, landed cost, line subtotal and expected arrival are calculated by the sheet. Saving stamps today&apos;s
        date in Last Updated.
      </p>
      {lines.map((line) => (
        <LineEditor key={line.rowNumber} rowNumber={line.rowNumber} values={line.values} shippingMethods={shippingMethods} />
      ))}
    </>
  );
}
