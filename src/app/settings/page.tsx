import { Suspense } from "react";
import type { Metadata } from "next";
import { SETTING_DEFS } from "@/schema/db";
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
      <p className="muted">Company details and ship-to addresses printed on POs and RFQs, and the inventory rules.</p>
      <Suspense fallback={<p className="muted">Loading settings…</p>}>
        <Settings />
      </Suspense>
    </section>
  );
}

async function Settings() {
  const user = await getCurrentUser();
  if (!user) return <p className="error">You need an Avant Climbing Google account to view this.</p>;
  let values;
  try {
    ({ values } = await readSettings(getDb()));
  } catch (e) {
    return <SheetError error={e} />;
  }
  const defs = SETTING_DEFS.map((d) => ({ key: d.key, label: d.label, multiline: /address|terms|billTo|requirements/.test(d.key) || d.key.startsWith("warehouse.") }));
  return <SettingsForm defs={defs} values={values} />;
}
