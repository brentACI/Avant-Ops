import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { SETTING_DEFS, SETTING_GROUPS } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { readSettings } from "@/lib/records";
import { SettingsForm } from "@/components/SettingsForm";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <section>
      <h1>Settings</h1>
      <p className="muted">Grouped by what they control. Changes are saved to the Settings tab and logged in the Change Log.</p>
      <Suspense fallback={<p className="muted">Loading settings…</p>}>
        <Settings />
      </Suspense>
    </section>
  );
}

async function Settings() {
  const user = await getCurrentUser("settings.edit");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant Ops admin to give you a role that includes it.</p>;
  let values;
  try {
    ({ values } = await readSettings(getDb()));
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
      multiline: /address|terms|billTo|requirements/.test(d.key) || d.key.startsWith("warehouse."),
    })),
  }));
  return (
    <>
      <SettingsForm
        groups={groups}
        values={values}
        pages={[
          ...(user.can("jobs.view") ? [{ href: "/admin/jobs", title: "Scheduled jobs" }] : []),
          ...(user.can("users") ? [{ href: "/admin/users", title: "Users & access" }] : []),
        ]}
      />
      <Link href="/admin/jobs" className="settings-banner">
        <span>
          <strong>Scheduled jobs</strong>
          <span className="muted">Nightly Shopify sync, daily and weekly report emails: last runs, and Run now.</span>
        </span>
        <span aria-hidden="true">→</span>
      </Link>
    </>
  );
}
