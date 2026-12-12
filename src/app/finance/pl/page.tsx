import { Suspense } from "react";
import type { Metadata } from "next";
import { FinanceNav } from "@/components/FinanceNav";
import { QbReport } from "@/components/QbReportPage";

export const metadata: Metadata = { title: "Profit and loss" };

export default function Page() {
  return (
    <section>
      <h1>Finance</h1>
      <FinanceNav active="/finance/pl" />
      <Suspense fallback={<p className="muted">Reading QuickBooks…</p>}>
        <QbReport kind="pl" />
      </Suspense>
    </section>
  );
}
