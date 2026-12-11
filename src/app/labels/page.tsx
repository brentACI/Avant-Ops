import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { buildLabels, isLabelType, LABEL_TYPES, type Label, type LabelType } from "@/lib/labels";
import { PrintButton } from "@/components/PrintButton";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "Labels" };

/**
 * Printable labels, one per page at the label's real size. Print to the label
 * printer, or "Save as PDF". Replaces the old "Avant Labels" menu.
 */
export default function LabelsPage({ searchParams }: PageProps<"/labels">) {
  return (
    <Suspense fallback={<p className="muted">Drawing labels…</p>}>
      <Labels searchParams={searchParams} />
    </Suspense>
  );
}

const list = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);

async function Labels({ searchParams }: { searchParams: PageProps<"/labels">["searchParams"] }) {
  const user = await getCurrentUser("labels.edit");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant Ops admin to give you a role that includes it.</p>;
  const params = await searchParams;
  const type: LabelType = isLabelType(params.type) ? params.type : "case";
  const skus = list(params.sku);
  if (!skus.length) {
    return (
      <p className="error">
        No products chosen. <Link className="po-link" href="/products">Tick products on the Products page</Link>, then pick a label.
      </p>
    );
  }
  let rows;
  try {
    rows = await getDb().readTable(products);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const chosen = skus.map((s) => rows.find((r) => r.values.sku === s)?.values).filter((v) => !!v);
  const { labels, skipped } = buildLabels(type, chosen);
  const size = LABEL_TYPES[type].size;
  return (
    <>
      <style>{`@media print { @page { size: ${size.w} ${size.h}; margin: 0; } .content { padding: 0 !important; } }`}</style>
      <div className="print-bar no-print">
        <Link href="/products" className="back">← Products</Link>
        <strong>{LABEL_TYPES[type].title}</strong>
        <span className="muted">{labels.length} label{labels.length === 1 ? "" : "s"} · {size.w} × {size.h}, one per page</span>
        <nav className="filters">
          {(Object.keys(LABEL_TYPES) as LabelType[]).map((t) => (
            <Link key={t} className={t === type ? "active" : ""} href={`/labels?type=${t}&${skus.map((s) => `sku=${encodeURIComponent(s)}`).join("&")}`}>
              {LABEL_TYPES[t].title}
            </Link>
          ))}
        </nav>
        {labels.length > 0 && (
          <span className="head-actions">
            <a className="button" href={`/labels/pdf?type=${type}&${labels.map((l) => `sku=${encodeURIComponent(l.sku)}`).join("&")}`}>
              {labels.length === 1 ? "Download PDF" : `Download ${labels.length} PDFs (.zip)`}
            </a>
            <PrintButton label="Print" />
          </span>
        )}
      </div>
      {skipped.length > 0 && (
        <div className="no-print fail small">
          <p>Skipped:</p>
          <ul>{skipped.map((s) => <li key={s}>{s}</li>)}</ul>
        </div>
      )}
      <div className="label-sheet">
        {labels.map((l) => (type === "case" ? <CaseLabel key={l.sku} l={l} /> : <UnitLabel key={l.sku} l={l} withOrigin={type === "unit-origin"} />))}
      </div>
    </>
  );
}

/** 4 × 6 in master carton label, laid out like "Case Label Template - Avant". */
function CaseLabel({ l }: { l: Label }) {
  return (
    <section className="label label-case">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/avant-logo.png" alt="Avant Climbing Innovations" className="label-logo" />
      <div className="label-barcode" dangerouslySetInnerHTML={{ __html: l.svg }} />
      <p className="label-code">{l.code}</p>
      <div className={`label-fields ${l.name.length > 35 ? "long" : ""}`}>
        <p>Product SKU: {l.sku}</p>
        <p>Product Name: &quot;{l.name}&quot;</p>
        <p>Case Quantity:</p>
        <p>{l.caseQty}pcs</p>
        <p>Case: ___/___</p>
        <p>PO: ______</p>
      </div>
      <p className="label-origin">{l.origin}</p>
    </section>
  );
}

/** 60 × 25 mm unit label, like the two "Unit Barcode … Template - Avant" slides. */
function UnitLabel({ l, withOrigin }: { l: Label; withOrigin: boolean }) {
  const nameScale = l.name.length > 34 ? Math.max(0.58, 34 / l.name.length) : 1;
  const codeScale = !l.showCodeText || l.code.length <= 12 ? 1 : 12 / l.code.length;
  return (
    <section className={`label label-unit ${withOrigin ? "with-origin" : ""}`}>
      <p className="unit-name" style={{ fontSize: `${(7 * nameScale).toFixed(2)}pt` }}>{l.name}</p>
      <div className={`unit-barcode ${l.showCodeText ? "" : "gtin"}`} dangerouslySetInnerHTML={{ __html: l.svg }} />
      {l.showCodeText && <p className="unit-code" style={{ fontSize: `${(7.5 * codeScale).toFixed(2)}pt` }}>{l.code}</p>}
      {withOrigin && <p className="unit-origin">{l.origin}</p>}
      {withOrigin && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/avant-logo.png" alt="Avant" className="unit-logo" />
      )}
    </section>
  );
}
