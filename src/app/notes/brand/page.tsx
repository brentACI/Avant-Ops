import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { connection } from "next/server";
import { getCurrentUser } from "@/lib/user";
import { getFiles } from "@/lib/services";
import { BRAND_KINDS, BRAND_LABELS, listBrandAssets } from "@/lib/files";
import { BrandFiles, BrandUpload } from "@/components/BrandAssets";

export const metadata: Metadata = { title: "Brand assets" };

/** Logos and other brand files, for screens (web) and for printers (print). The desk attaches them to donation replies. */
export default function BrandPage() {
  return (
    <section>
      <p><Link href="/notes" className="back">← All team notes</Link></p>
      <div className="page-head">
        <h1>Brand assets</h1>
      </div>
      <p className="muted">
        Logos for anyone who asks: donations, sponsorships, events, shops. <strong>Web</strong> is for screens and email (PNG, SVG). <strong>Print</strong> is
        for printers (PDF, EPS, AI, SVG). <strong>Black &amp; white</strong> is one color, for engraving, stamps and one-color printing. The
        customer service desk attaches one of each when a customer asks for logos.
      </p>
      <Suspense fallback={<p className="muted">Loading files…</p>}>
        <Assets />
      </Suspense>
    </section>
  );
}

async function Assets() {
  // Everyone with Team Notes can see and download them; Edit on Team Notes uploads and deletes.
  const user = await getCurrentUser("notes.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  await connection();
  const store = getFiles();
  if (!store) {
    return <p className="warn">File storage isn&apos;t set up yet. An admin creates the bucket once: docs/SETUP.md §11.</p>;
  }
  let assets;
  try {
    assets = await listBrandAssets(store);
  } catch (e) {
    return <p className="error">Couldn&apos;t list files: {e instanceof Error ? e.message : String(e)}</p>;
  }
  return (
    <>
      {BRAND_KINDS.map((kind) => (
        <div className="card" key={kind}>
          <h2>{BRAND_LABELS[kind]}</h2>
          <BrandFiles files={assets[kind]} canEdit={user.can("notes.edit")} />
          {user.can("notes.edit") && <BrandUpload kind={kind} />}
        </div>
      ))}
    </>
  );
}
