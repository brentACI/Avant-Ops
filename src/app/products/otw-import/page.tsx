import Link from "next/link";
import type { Metadata } from "next";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/user";
import { OtwImportForm } from "@/components/OtwImportForm";

export const metadata: Metadata = { title: "Fill from OTW files" };

export default function OtwImportPage() {
  return (
    <section>
      <Link href="/products">← All products</Link>
      <h1>Fill product info from OTW upload files</h1>
      <p className="muted">
        Pick the product upload CSVs sent to OTW / ShipHero (download a Google Sheet as CSV first). The app reads customs
        description, HS (tariff) code, country, weight and dimensions per SKU, fills only the blanks, and shows any value
        that differs so you can choose to replace it. Nothing is saved until you press Apply.
      </p>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Gate />
      </Suspense>
    </section>
  );
}

async function Gate() {
  const user = await getCurrentUser("products.edit");
  if (!user) return <p className="error">Your role doesn&apos;t allow editing products. Ask an Avant Ops admin.</p>;
  return <OtwImportForm />;
}
