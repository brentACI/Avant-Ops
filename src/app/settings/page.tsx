import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { jobRuns, SETTING_DEFS, SETTING_GROUPS } from "@/schema/db";
import { JOBS } from "@/lib/jobs";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { readSettings } from "@/lib/records";
import { SettingsForm } from "@/components/SettingsForm";
import { SheetError } from "@/components/SheetError";
import { SettingsTabs } from "@/components/SettingsTabs";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <section>
      <h1>Settings</h1>
      <SettingsTabs current="general" />
      <p className="muted">Grouped by what they control. Changes are saved to the Settings tab and logged in the Change Log.</p>
      <Suspense fallback={<p className="muted">Loading settings…</p>}>
        <Settings />
      </Suspense>
    </section>
  );
}

async function Settings() {
  const user = await getCurrentUser("settings.edit");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  let values, runs;
  try {
    const db = getDb();
    [{ values }, runs] = await Promise.all([readSettings(db), user.can("jobs.view") ? db.readTableIfExists(jobRuns) : []]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const groups = SETTING_GROUPS.map((g) => ({
    id: g.id,
    title: g.title,
    text: g.text,
    defs: SETTING_DEFS.filter((d) => d.group === g.id).map((d) => ({
      key: d.key,
      label: d.label,
      multiline: /address|terms|billTo|requirements|signature|links|Checklist|sampleKit/.test(d.key) || d.key.startsWith("warehouse."),
    })),
  }));
  return (
    <>
      {user.can("jobs.view") && <JobsCard runs={runs.map((r) => r.values)} />}
      <SettingsForm
        groups={groups}
        values={values}
        pages={[
          ...(user.can("users") ? [{ href: "/feedback", title: "Feedback (features and bugs)" }] : []),
          ...(user.can("jobs.view") ? [{ href: "/admin/jobs", title: "Scheduled jobs" }] : []),
          ...(user.can("users") ? [{ href: "/admin/users", title: "Users & access" }] : []),
          // Admin only: bring old sheets, Trello, notes and checklists into the app.
          ...(user.can("import") ? [{ href: "/admin/import", title: "Import data (admin)" }] : []),
          { href: "/settings/brand", title: "Brand assets" },
          { href: "/admin/vat", title: "VAT export (download)" },
        ]}
      />
    </>
  );
}

const SHOWN_JOBS = ["sync-inventory", "daily-report", "weekly-report", "cs-triage", "connection-check"] as const;

/** Scheduled jobs live on their own page (run history, Run now); this card makes them easy to find. */
function JobsCard({ runs }: { runs: Record<string, unknown>[] }) {
  const last = (job: string) => runs.filter((r) => r.job === job || (r.job === "morning" && job !== "weekly-report")).at(-1);
  return (
    <Link href="/admin/jobs" className="settings-banner jobs-card">
      <span>
        <strong>Scheduled jobs →</strong>
        <span className="muted">Nightly Shopify sync and the report emails. Open for run history and Run now.</span>
        <span className="job-status">
          {SHOWN_JOBS.map((j) => {
            const r = last(j);
            const cls = !r ? "pill" : r.status === "OK" ? "pill ok" : "pill bad";
            return (
              <span key={j} className={cls}>
                {JOBS[j].title}: {r ? `${String(r.status)} · ${String(r.startedAt).replace("T", " ").slice(0, 16)}` : "no runs yet"}
              </span>
            );
          })}
        </span>
      </span>
    </Link>
  );
}
