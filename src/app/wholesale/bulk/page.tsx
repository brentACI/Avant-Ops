import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { readSettings } from "@/lib/records";
import { shops } from "@/schema/db";
import { firstName, shopEmail } from "@/lib/outreach-email";
import { SheetError } from "@/components/SheetError";
import { BulkEmailForm, BulkSampleForm } from "@/components/WholesaleBulkForms";

export const metadata: Metadata = { title: "Wholesale bulk" };

/** Bulk actions on ticked shops (Brent, 2026-12-11): outreach email drafts, and sample boxes. */
export default function WholesaleBulkPage({ searchParams }: PageProps<"/wholesale/bulk">) {
  return (
    <section>
      <p><Link href="/wholesale">← Wholesale</Link></p>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Bulk searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Bulk({ searchParams }: { searchParams: PageProps<"/wholesale/bulk">["searchParams"] }) {
  const user = await getCurrentUser("outreach.edit");
  if (!user) return <p className="error">Your role can&apos;t change shops. Ask an Avant HQ admin.</p>;
  const sp = await searchParams;
  const ids = new Set([sp.id].flat().filter((x): x is string => typeof x === "string"));
  const doWhat = sp.do === "samples" ? "samples" : "email";
  let rows, settings;
  try {
    const db = getDb();
    [rows, { values: settings }] = await Promise.all([db.readTable(shops), readSettings(db)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const picked = rows.filter((r) => ids.has(String(r.values.id)));
  if (!picked.length) return <p className="card muted">No shops ticked. Go back and tick some shops first.</p>;
  const list = picked.map((r) => ({
    id: String(r.values.id),
    name: String(r.values.name ?? ""),
    buyer: String(r.values.buyer ?? ""),
    firstName: firstName(r.values.buyer),
    email: shopEmail(r.values),
    sample: String(r.values.sampleOrder ?? ""),
  }));
  if (doWhat === "samples") {
    return (
      <>
        <h1>Send sample boxes</h1>
        <p className="muted">Each shop gets a $0 order of the sample kit under your sample customer, exactly as from the shop&apos;s own page.</p>
        <BulkSampleForm shops={list} kit={settings["sales.sampleKit"] ?? ""} />
      </>
    );
  }
  return (
    <>
      <h1>Outreach email drafts</h1>
      <p className="muted">
        One Gmail draft per shop, to its buyer/store email, with {"{first_name}"} and {"{shop}"} filled in. Nothing is sent: review and send them from
        Gmail. The default text lives in Settings → Wholesale.
      </p>
      <BulkEmailForm shops={list} subject={settings["sales.emailSubject"] ?? ""} body={settings["sales.emailBody"] ?? ""} />
    </>
  );
}
