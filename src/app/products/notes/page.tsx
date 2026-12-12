import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { ProductsNav } from "@/components/ProductsNav";
import { productNotes, products } from "@/schema/db";
import type { SheetRecord } from "@/schema/types";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";
import { fmtWhen } from "@/components/ProductNotes";
import { draftLaunchGroups, skuFamily, summarize } from "@/lib/product-notes";
import { checklistFromSteps, progress } from "@/lib/checklist";
import { readSettings } from "@/lib/records";
import { NoteChecklist } from "@/components/NoteChecklist";
import { tickLaunchItem } from "../actions";

export const metadata: Metadata = { title: "Product Developer Notes" };

export default function DevNotesPage({ searchParams }: PageProps<"/products/notes">) {
  return (
    <section>
      <div className="page-head">
        <h1>Product Developer Notes</h1>
      </div>
      <ProductsNav active="/products/notes" />
      <Suspense fallback={<p className="muted">Loading notes…</p>}>
        <List searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/products/notes">["searchParams"] }) {
  const user = await getCurrentUser("products.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const all = (await searchParams).show === "all";
  let productRows: SheetRecord[], noteRows: SheetRecord[], settings: Record<string, string>;
  try {
    const db = getDb();
    [productRows, noteRows, { values: settings }] = await Promise.all([db.readTable(products), db.readTableIfExists(productNotes), readSettings(db)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const summary = summarize(noteRows);
  // One row per product family: its first SKU (for the link), a name, and whether it's still in development.
  const families = new Map<string, { sku: string; name: string; skus: string[]; draft: boolean }>();
  for (const r of productRows) {
    const sku = String(r.values.sku);
    const f = skuFamily(sku);
    const had = families.get(f);
    const draft = r.values.status === "Draft" || r.values.status === "Idea";
    if (!had) families.set(f, { sku, name: String(r.values.name ?? "").replace(/\s+-\s+[^-]+$/, "").replace(/\s*\((?:BLK|Red|Grey|Teal)\)$/i, ""), skus: [sku], draft });
    else {
      had.skus.push(sku);
      had.draft = had.draft && draft;
    }
  }
  const rows = [...families.entries()]
    .filter(([f, v]) => all || summary.has(f) || v.draft)
    .sort(([fa, a], [fb, b]) => (summary.get(fb)?.lastAt ?? "").localeCompare(summary.get(fa)?.lastAt ?? "") || Number(b.draft) - Number(a.draft) || fa.localeCompare(fb));
  const orphans = [...summary.keys()].filter((f) => !families.has(f));
  const drafts = draftLaunchGroups(productRows.map((r) => r.values), checklistFromSteps(settings["products.launchChecklist"] ?? ""));
  const canEdit = user.can("products.edit");
  const draftCount = drafts.reduce((n, g) => n + g.products.length, 0);
  return (
    <>
      <h2 className="gap-head">In development <span className="pill">{draftCount} draft{draftCount === 1 ? "" : "s"}</span></h2>
      {drafts.length ? (
        <div className="draft-groups">
          {drafts.map((g) => {
            const p = progress(g.body, null);
            const lead = g.products[0].sku;
            return (
              <div key={g.group || lead} className="card launch-checklist">
                <h3>
                  {g.group || `${lead} · ${g.products[0].name}`}{" "}
                  {p.total > 0 && <span className={`pill ${p.done === p.total ? "pill-closed" : ""}`}>{p.done}/{p.total}</span>}
                </h3>
                <p className="small draft-skus">
                  {g.products.map((x, i) => (
                    <span key={x.sku}>{i ? " · " : ""}<Link className="plain-link" href={`/products/${encodeURIComponent(x.sku)}`} title={x.name}>{g.group ? `${x.sku} ${x.name}` : "Open product"}</Link></span>
                  ))}
                </p>
                {p.total === 0 ? (
                  <p className="muted small">No launch steps yet. Add them in Settings → Products.</p>
                ) : canEdit ? (
                  <NoteChecklist id={lead} body={g.body} period={null} action={tickLaunchItem} />
                ) : (
                  <ul className="checklist">{g.body.split("\n").map((l, i) => <li key={i}>{l.replace(/^- \[[ xX]\] /, "")}</li>)}</ul>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="muted">No draft products right now.</p>
      )}
      <p className="muted small">Products with the same Launch Group share one checklist: a tick counts for all of them. Set the group on each product page.</p>

      <h2 className="gap-head">Notes history</h2>
      <p className="muted">
        Every product&apos;s running notes: quotes, tests, timelines and decisions, signed by whoever wrote them. Colors and spare
        parts of a product share one feed. {all ? <Link className="plain-link" href="/products/notes">Show only products in development or with notes</Link> : <Link className="plain-link" href="/products/notes?show=all">Show every product</Link>}
      </p>
      <table className="grid dev-list">
        <thead><tr><th>Product</th><th>Stage</th><th className="num">Notes</th><th>Latest note</th></tr></thead>
        <tbody>
          {rows.map(([f, v]) => {
            const s = summary.get(f);
            return (
              <tr key={f}>
                <td><Link className="po-link" href={`/products/${encodeURIComponent(v.sku)}#dev-notes`}>{f} · {v.name}</Link>{v.skus.length > 1 && <span className="muted small">{v.skus.join(", ")}</span>}</td>
                <td>{v.draft ? "In development" : "Launched"}</td>
                <td className="num">{s?.count ?? 0}</td>
                <td className="small">{s ? <><span className="muted">{s.lastBy || "Someone"} · {fmtWhen(s.lastAt)}</span><span>{s.lastText.length > 140 ? `${s.lastText.slice(0, 140)}…` : s.lastText}</span></> : <span className="muted">No notes yet</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {orphans.length > 0 && <p className="muted small">Notes for products not in the product list: {orphans.join(", ")}.</p>}
    </>
  );
}
