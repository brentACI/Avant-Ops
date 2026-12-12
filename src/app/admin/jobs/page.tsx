import { SettingsTabs } from "@/components/SettingsTabs";
import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { jobRuns } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { JOBS } from "@/lib/jobs";
import { connections } from "@/lib/services";
import { RunJobButton } from "@/components/RunJobButton";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "Jobs" };

export default function JobsPage() {
  return (
    <section>
      <h1>Settings</h1>
      <SettingsTabs current="jobs" />
      <h2>Scheduled jobs</h2>
      <p className="muted">
        These run on their own on the schedule below (Pacific time); &quot;Run now&quot;
        runs the same code immediately. Every run is recorded in the Job Runs tab.
      </p>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Jobs />
      </Suspense>
    </section>
  );
}

async function Jobs() {
  const user = await getCurrentUser("jobs.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const c = await connections();
  let runs;
  try {
    runs = (await getDb().readTableIfExists(jobRuns)).slice(-25).reverse();
  } catch (e) {
    return <SheetError error={e} />;
  }
  return (
    <>
      <div className="kpis">
        <div className={`kpi ${c.shopify ? "good" : "alert"}`}>
          <span className="kpi-label">Shopify</span>
          <strong className="kpi-value">{c.shopify ? "Connected" : "Not set up"}</strong>
          <span className="kpi-note">{c.demo ? "Demo store" : c.shopify ? "Admin API token found" : "See docs/SETUP.md §6"}</span>
        </div>
        <div className={`kpi ${c.email ? "good" : "alert"}`}>
          <span className="kpi-label">Email</span>
          <strong className="kpi-value">{c.email ? "Ready" : "Not set up"}</strong>
          <span className="kpi-note">{c.demo ? "Demo outbox (nothing is sent)" : c.email ? "Sends through Gmail" : "See docs/SETUP.md §7"}</span>
        </div>
        <Link href="/settings#reports" className="kpi">
          <span className="kpi-label">Recipients</span>
          <strong className="kpi-value">Settings</strong>
          <span className="kpi-note">Who gets each report</span>
        </Link>
      </div>
      <table className="grid">
        <thead><tr><th>Job</th><th>Schedule (Pacific)</th><th>What it does</th><th></th></tr></thead>
        <tbody>
          {(["sync-inventory", "daily-report", "weekly-report"] as const).map((name) => (
            <tr key={name}>
              <td><strong>{JOBS[name].title}</strong></td>
              <td>{JOBS[name].schedule}</td>
              <td className="wrap small">{JOBS[name].text}</td>
              <td><RunJobButton job={name} emails={name !== "sync-inventory"} /></td>
            </tr>
          ))}
          <tr>
            <td><strong>{JOBS["fulfillment-orders"].title}</strong></td>
            <td>{JOBS["fulfillment-orders"].schedule}</td>
            <td className="wrap small">{JOBS["fulfillment-orders"].text}</td>
            <td><RunJobButton job="fulfillment-orders" emails={false} /></td>
          </tr>
          <tr>
            <td><strong>{JOBS["import-3pl-invoices"].title}</strong></td>
            <td>{JOBS["import-3pl-invoices"].schedule}</td>
            <td className="wrap small">{JOBS["import-3pl-invoices"].text}</td>
            <td><RunJobButton job="import-3pl-invoices" emails={false} /></td>
          </tr>
          <tr>
            <td><strong>{JOBS["shiphero-po-sync"].title}</strong></td>
            <td>{JOBS["shiphero-po-sync"].schedule}</td>
            <td className="wrap small">{JOBS["shiphero-po-sync"].text}</td>
            <td><RunJobButton job="shiphero-po-sync" emails={false} /></td>
          </tr>
          <tr>
            <td><strong>{JOBS.backup.title}</strong></td>
            <td>{JOBS.backup.schedule}</td>
            <td className="wrap small">{JOBS.backup.text} Takes a few minutes.</td>
            <td><RunJobButton job="backup" emails={false} /></td>
          </tr>
          <tr>
            <td><strong>{JOBS["monthly-report"].title}</strong></td>
            <td>{JOBS["monthly-report"].schedule}</td>
            <td className="wrap small">{JOBS["monthly-report"].text}</td>
            <td><Link className="button secondary" href="/finance/monthly-report">Open</Link></td>
          </tr>
          <tr>
            <td><strong>{JOBS["vat-export"].title}</strong></td>
            <td>{JOBS["vat-export"].schedule}</td>
            <td className="wrap small">{JOBS["vat-export"].text}</td>
            <td><Link className="button secondary" href="/admin/vat">Open / download</Link></td>
          </tr>
        </tbody>
      </table>
      <h2>Recent runs</h2>
      {runs.length ? (
        <table className="grid">
          <thead><tr><th>Started (UTC)</th><th>Job</th><th>Trigger</th><th>Status</th><th className="num">Seconds</th><th>Summary</th></tr></thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.rowNumber}>
                <td>{String(r.values.startedAt ?? "").replace("T", " ").slice(0, 16)}</td>
                <td>{r.values.job}</td>
                <td className="small">{r.values.trigger}</td>
                <td className={r.values.status === "OK" ? "ok" : "fail"}>{r.values.status}</td>
                <td className="num">{r.values.seconds}</td>
                <td className="wrap small">{r.values.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No runs yet.</p>
      )}
    </>
  );
}
