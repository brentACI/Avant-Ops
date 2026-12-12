import { SettingsTabs } from "@/components/SettingsTabs";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/user";
import { ProtectTabsButton } from "@/components/ProtectTabsButton";
import { TicketImportForm } from "@/components/TicketImportForm";

export default function ImportPage() {
  return (
    <section>
      <h1>Settings</h1>
      <SettingsTabs current="import" />
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <ImportTools />
      </Suspense>
    </section>
  );
}

async function ImportTools() {
  const user = await getCurrentUser("import");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  return (
    <>
      <h2>Tab warnings</h2>
      <p className="muted">
        Puts &quot;show a warning when editing&quot; on every tab of the Avant Ops Database, so a hand edit in Sheets
        asks first. The app&apos;s own saves aren&apos;t affected. Safe to press again; protected tabs are skipped.
      </p>
      <ProtectTabsButton />
      <h2>Customer service tickets</h2>
      <p className="muted">
        Adds desk tickets from a .json file. Tickets already in the CS
        Tickets tab are skipped, so it&apos;s safe to run twice.
      </p>
      <TicketImportForm />
      <h2>Product issues from Trello</h2>
      <p className="muted">
        Adds the cards of the Trello &quot;Product Issue Tracker&quot; board export (.json) to Product Issues: the list gives
        the SKU, the Fix ASAP / Fix Soon (now Fix on Next PO) / Monitor label the priority, archived cards come in as Done. Safe to run twice.
      </p>
      <TicketImportForm kind="issues" />
      <h2>Team Notes and checklists</h2>
      <p className="muted">Adds notes from a .json list (title, category, body, assigned role, repeats). Notes already there are skipped.</p>
      <TicketImportForm kind="notes" />
      <h2>Product developer notes</h2>
      <p className="muted">Adds notes to product pages from a .json list (sku, topic, at, by, text). Notes already there are skipped.</p>
      <TicketImportForm kind="productNotes" />
      <h2>Marketing weekly history</h2>
      <p className="muted">Adds past weeks from a .json file to the Marketing tab, as submitted weeks. Weeks already there are skipped.</p>
      <TicketImportForm kind="marketing" />
      <h2>Wholesale shop outreach list</h2>
      <p className="muted small">A .json list of shops. Adds every shop to the Wholesale tab; shops already there (same name) are skipped.</p>
      <TicketImportForm kind="shops" />
      <h2>Product customs &amp; dimensions</h2>
      <p className="muted small">
        A .json list (sku, countryOfOrigin, hsCode, customsDescription, weightLbs, heightIn, widthIn, lengthIn). Fills only blank fields;
        values that differ from the app are listed and left alone. Safe to run twice.
      </p>
      <TicketImportForm kind="productData" />
      <h2>Warehouse product export (.csv)</h2>
      <p className="muted small">
        A product CSV from the warehouse (ShipHero product table export or upload sheet). Uses the SKU, Tariff Code, Country Of Manufacture,
        Customs Description, Weight (lb), Height, Width and Length columns it has; other columns are ignored. Fills only blank fields, lists
        differences, safe to run twice.
      </p>
      <p className="small">
        <a className="button secondary" href="/admin/import/shiphero-products" download>Download product data from ShipHero</a>{" "}
        <span className="muted">Read only: ShipHero is never changed. Then choose that file below.</span>
      </p>
      <TicketImportForm kind="productData" />
    </>
  );
}
