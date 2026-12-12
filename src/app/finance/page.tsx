import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { io } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { notes, poLines } from "@/schema/db";
import { canSeeNote } from "@/lib/note-access";
import { periodOf, progress } from "@/lib/checklist";
import { todayIso } from "@/lib/forms";
import { isFinanceChecklist, posToPay } from "@/lib/finance";
import { fmtMoney } from "@/lib/po";
import { billsToDraft, readBills } from "@/lib/bills";
import { FinanceNav } from "@/components/FinanceNav";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "Finance" };

export default function FinancePage() {
  return (
    <section>
      <h1>Finance</h1>
      <FinanceNav active="/finance" />
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Overview />
      </Suspense>
    </section>
  );
}

async function Overview() {
  const user = await getCurrentUser("finance.view");
  if (!user) return <p className="error">Your role doesn&apos;t include Finance. Ask an Avant HQ admin.</p>;
  await io(); // this month
  const today = todayIso();
  let noteRows, lines;
  try {
    [noteRows, lines] = await Promise.all([getDb().readTable(notes), getDb().readTable(poLines)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const lists = noteRows
    .filter((r) => isFinanceChecklist(r.values) && canSeeNote(user, r.values))
    .map((r) => ({ r, p: progress(String(r.values.body ?? ""), periodOf(r.values.repeats, today, r.values.repeatOn)) }));
  const toPay = posToPay(lines.map((r) => r.values));
  const allBills = await readBills(getDb()).catch(() => []);
  const toDraft = billsToDraft(allBills);
  const drafts = allBills.filter((b) => b.status === "Wise draft").length;
  const owed = toPay.reduce((t, p) => t + p.landed, 0);
  return (
    <>
      <h2 className="home-h">This month</h2>
      <div className="kpis">
        {lists.map(({ r, p }) => (
          <Link key={r.rowNumber} href={`/notes/${encodeURIComponent(String(r.values.id))}`} className={`kpi ${p.total && p.done < p.total ? "alert" : "good"}`}>
            <span className="kpi-label">{String(r.values.title)}</span>
            <strong className="kpi-value">{p.done}/{p.total}</strong>
            <span className="kpi-note">{p.done < p.total ? "Checklist, starts over on the 1st" : "Done for this month"}</span>
          </Link>
        ))}
        {!lists.length && (
          <Link href="/notes" className="kpi">
            <span className="kpi-label">Monthly finance checklist</span>
            <strong className="kpi-value">–</strong>
            <span className="kpi-note">Add a monthly checklist in Team Notes, assigned to Finance</span>
          </Link>
        )}
        <Link href="/finance/invoices" className={`kpi ${toDraft.length ? "alert" : "good"}`}>
          <span className="kpi-label">Invoices to pay</span>
          <strong className="kpi-value">{toDraft.length}</strong>
          <span className="kpi-note">{toDraft.length ? "Draft them in Wise, then approve in Wise" : drafts ? `${drafts} waiting for you in Wise` : "All drafted or paid"}</span>
        </Link>
        <Link href="/finance/invoices" className={`kpi ${toPay.length ? "alert" : "good"}`}>
          <span className="kpi-label">Open POs (ordered, not received)</span>
          <strong className="kpi-value">{toPay.length}</strong>
          <span className="kpi-note">{fmtMoney(owed)} landed</span>
        </Link>
        <Link href="/admin/vat" className="kpi">
          <span className="kpi-label">EU VAT export</span>
          <strong className="kpi-value">Monthly</strong>
          <span className="kpi-note">NL orders with VAT invoice numbers, CSV</span>
        </Link>
      </div>
      <h2 className="home-h">Coming next</h2>
      <ul className="muted">
        <li>Invoices from other vendors and freight forwarders read from email, matched to their POs.</li>
        <li>Batch payments: one Wise batch for several bills.</li>
      </ul>
    </>
  );
}
