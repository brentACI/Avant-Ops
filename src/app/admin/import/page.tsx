import { SettingsTabs } from "@/components/SettingsTabs";
import { io } from "next/cache";
import { Suspense } from "react";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { planImport } from "@/lib/migrate";
import { readLegacy } from "@/lib/legacy-import";
import { todayIso } from "@/lib/forms";
import { fmtNum } from "@/lib/po";
import { SheetError } from "@/components/SheetError";
import { ImportButton } from "@/components/ImportButton";
import { ProtectTabsButton } from "@/components/ProtectTabsButton";
import { TicketImportForm } from "@/components/TicketImportForm";

export default function ImportPage() {
  return (
    <section>
      <h1>Settings</h1>
      <SettingsTabs current="import" />
      <h2>Import from the old sheets</h2>
      <p className="muted">
        Reads Product MASTER and the PO Tracker (read only, nothing in them changes) and shows what would go into the
        Avant Ops DB. Nothing is written until you press Import, and it only runs into an empty DB.
      </p>
      <h2>Tab warnings</h2>
      <p className="muted">
        Puts &quot;show a warning when editing&quot; on every tab of the Avant Ops Database, so a hand edit in Sheets
        asks first. The app&apos;s own saves aren&apos;t affected. Safe to press again; protected tabs are skipped.
      </p>
      <ProtectTabsButton />
      <h2>Customer service tickets</h2>
      <p className="muted">
        Adds desk tickets from a .json file, such as the old desk artifact&apos;s tickets. Tickets already in the CS
        Tickets tab are skipped, so it&apos;s safe to run twice.
      </p>
      <TicketImportForm />
      <h2>Product issues from Trello</h2>
      <p className="muted">
        Adds the cards of the Trello &quot;Product Issue Tracker&quot; board export (.json) to Product Issues: the list gives
        the SKU, the Fix ASAP / Fix Soon / Monitor label the priority, archived cards come in as Done. Safe to run twice.
      </p>
      <TicketImportForm kind="issues" />
      <h2>Team Notes and checklists</h2>
      <p className="muted">Adds notes from a .json list (title, category, body, assigned role, repeats). Notes already there are skipped.</p>
      <TicketImportForm kind="notes" />
      <h2>Product developer notes</h2>
      <p className="muted">Adds notes to product pages from a .json list (sku, topic, at, by, text). Notes already there are skipped.</p>
      <TicketImportForm kind="productNotes" />
      <h2>Marketing weekly history</h2>
      <p className="muted">Adds past weeks from the old Weekly Metrics Tracker sheet (.json) to the Marketing tab, as submitted weeks. Weeks already there are skipped.</p>
      <TicketImportForm kind="marketing" />
      <h2>Wholesale shop outreach list</h2>
      <p className="muted small">The &ldquo;Winter 2026 Shop Outreach List&rdquo; sheet as .json (shop-outreach.json in the project files). Adds every shop to the Wholesale tab; shops already there (same name) are skipped.</p>
      <TicketImportForm kind="shops" />
      <Suspense fallback={<p className="muted">Reading the old sheets…</p>}>
        <Preview />
      </Suspense>
    </section>
  );
}

async function Preview() {
  const user = await getCurrentUser("import");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  await io(); // reads today's date below

  let plan;
  try {
    plan = planImport(await readLegacy(getDb()), todayIso());
  } catch (error) {
    return <SheetError error={error} />;
  }

  return (
    <>
      <h2>Totals check</h2>
      <table className="grid narrow">
        <thead>
          <tr><th>What</th><th className="num">Old sheets</th><th className="num">Import</th><th></th></tr>
        </thead>
        <tbody>
          {plan.totals.map((t) => (
            <tr key={t.label}>
              <td>{t.label}</td>
              <td className="num">{fmtNum(t.legacy)}</td>
              <td className="num">{fmtNum(t.imported)}</td>
              <td>{t.matches ? "✓" : <span className="fail">differs</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        Shipping per PO line is taken as the old sheet&apos;s landed cost minus its subtotal, so each line&apos;s landed
        cost carries over exactly. Order qty, subtotal, landed cost and expected arrival are calculated by the app, so
        an old line whose total was typed over shows up as a difference here. Differences don&apos;t block the import.
      </p>

      {plan.errors.length > 0 && (
        <>
          <h2>Fix these in the old sheets first ({plan.errors.length})</h2>
          <ul className="error">{plan.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </>
      )}

      <h2>Cleaned up during import ({plan.warnings.length})</h2>
      {plan.warnings.length ? (
        <ul className="small">{plan.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
      ) : (
        <p className="muted">Nothing.</p>
      )}

      <ImportButton disabled={plan.errors.length > 0} />
    </>
  );
}
