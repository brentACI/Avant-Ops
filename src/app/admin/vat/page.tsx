import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { io } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { reports } from "@/schema/db";
import { monthRange, previousMonth, VAT_TZ } from "@/lib/vat";

export const metadata: Metadata = { title: "VAT export" };

export default function VatPage() {
  return (
    <section>
      <p><Link href="/admin/jobs" className="back">← Scheduled jobs</Link></p>
      <h1>Monthly VAT export</h1>
      <p className="muted">
        NL-fulfilled orders with their Shopify VAT invoice numbers,. It&apos;s emailed
        automatically once a month to the recipients in <Link className="po-link" href="/settings">Settings → Monthly VAT export</Link>.
      </p>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Months />
      </Suspense>
    </section>
  );
}

async function Months() {
  const user = (await getCurrentUser("settings.edit")) ?? (await getCurrentUser("finance.view"));
  if (!user) return <p className="error">Only Finance and admins can download the VAT export.</p>;
  await io(); // this month
  const last = previousMonth(new Date(), VAT_TZ);
  const months: string[] = [];
  let [y, m] = last.split("-").map(Number);
  for (let i = 0; i < 12; i++) {
    months.push(`${y}-${String(m).padStart(2, "0")}`);
    if (--m === 0) [y, m] = [y - 1, 12];
  }
  const sent = new Map((await getDb().readTableIfExists(reports).catch(() => [])).filter((r) => r.values.kind === "vat").map((r) => [String(r.values.id).slice(4), r.values]));
  return (
    <table className="grid">
      <thead>
        <tr><th>Month</th><th>Emailed</th><th>Download</th></tr>
      </thead>
      <tbody>
        {months.map((mo) => {
          const s = sent.get(mo);
          return (
            <tr key={mo}>
              <td>{monthRange(mo).label}</td>
              <td className="small">{s ? (s.emailedTo ? `${String(s.createdAt ?? "").slice(0, 10)} to ${s.emailedTo}` : "Made, not emailed") : <span className="muted">—</span>}</td>
              <td><a className="po-link" href={`/admin/vat/csv?month=${mo}`}>CSV</a></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
