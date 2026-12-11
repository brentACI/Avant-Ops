import { Suspense } from "react";
import Link from "next/link";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";
import { ensureOrderChangeTables, loadGuardrailSettings } from "@/lib/order-changes/service";
import type { GuardrailSettings } from "@/lib/order-changes/guardrails";
import { saveSettings } from "../actions";

export const metadata = { title: "Order change guardrails" };

export default function GuardrailSettingsPage({ searchParams }: PageProps<"/changes/settings">) {
  return (
    <section>
      <p><Link href="/changes" className="back">← Order changes</Link></p>
      <h1>Order change guardrails</h1>
      <p className="muted">
        A request is done automatically only when auto-approve is on and every check passes: the order is paid,
        unfulfilled and not yet sent to the warehouse; it was placed within the window below; added products are
        active and in stock; the request came from the order&apos;s email; the amount is within the cap; and no
        earlier change on the order was automatic. Everything else waits for approval. Saved in the Settings tab.
      </p>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <SettingsForm searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function SettingsForm({ searchParams }: { searchParams: PageProps<"/changes/settings">["searchParams"] }) {
  const user = await getCurrentUser();
  if (!user) return <p className="error">You need an Avant Climbing Google account to view this.</p>;
  const sp = await searchParams;
  let s: GuardrailSettings;
  try {
    const db = getDb();
    await ensureOrderChangeTables(db);
    s = await loadGuardrailSettings(db);
  } catch (error) {
    return <SheetError error={error} />;
  }
  return (
    <form action={saveSettings} className="change-form">
      {typeof sp.ok === "string" && <p className="notice ok" role="status">{sp.ok}</p>}
      {typeof sp.err === "string" && <p className="error" role="alert">{sp.err}</p>}
      <label className="check">
        <input type="checkbox" name="autoApprove" defaultChecked={s.autoApprove} />
        <span><strong>Auto-approve</strong>: make changes that pass every guardrail without asking</span>
      </label>
      <div className="fields">
        <label>
          Edit window (hours after the order)
          <input name="editWindowHours" type="number" min="0" step="0.25" defaultValue={s.editWindowHours} required />
        </label>
        <label>
          Edit price cap ($, blank = no cap)
          <input name="editCapUsd" inputMode="decimal" defaultValue={s.editCapUsd ?? ""} />
        </label>
        <label>
          Cancel window (hours after the order)
          <input name="cancelWindowHours" type="number" min="0" step="0.25" defaultValue={s.cancelWindowHours} required />
        </label>
        <label>
          Cancel refund cap ($, blank = no cap)
          <input name="cancelCapUsd" inputMode="decimal" defaultValue={s.cancelCapUsd ?? ""} />
        </label>
      </div>
      <p className="muted small">
        The windows are there because the warehouses start picking without telling Shopify. A cap applies to the
        price difference in either direction (extra charge or refund). Cancellations refund in full and can&apos;t be undone.
      </p>
      <button type="submit">Save guardrails</button>
    </form>
  );
}
