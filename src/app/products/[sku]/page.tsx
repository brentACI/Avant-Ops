import { Suspense } from "react";
import Link from "next/link";
import { splitVendors } from "@/lib/subvendors";
import type { SheetRecord } from "@/schema/types";
import { changeLog, cogsHistory, issuePriority, PRODUCT_EDITABLE_FIELDS, poLines, productIssues, products, shopifyInventory, vendors } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import { applyAutoTicks, autoFacts, docsRootOf } from "@/lib/checklist-auto";
import { connection } from "next/server";
import { todayIso } from "@/lib/forms";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fieldDefs } from "@/lib/fields";
import { getColumn } from "@/lib/schema";
import { fmtMoney } from "@/lib/po";
import { RecordForm } from "@/components/RecordForm";
import { SheetError } from "@/components/SheetError";
import { cogsMismatch } from "@/lib/cogs-check";
import { maskProductCosts, PRODUCT_COST_FIELDS, seesProductCosts } from "@/lib/access";
import { groupChecklist, readProductNotes, skuFamily } from "@/lib/product-notes";
import { ProductNotes } from "@/components/ProductNotes";
import { ProductFiles } from "@/components/ProductFiles";
import { NoteChecklist } from "@/components/NoteChecklist";
import { checklistFromSteps, progress } from "@/lib/checklist";
import { readSettings } from "@/lib/records";
import { tickLaunchItem } from "../actions";

export default function ProductPage({ params, searchParams }: PageProps<"/products/[sku]">) {
  return (
    <section>
      <p><Link href="/products" className="back">← All products</Link></p>
      <Suspense fallback={<p className="muted">Loading product…</p>}>
        <Product params={params} searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Product({ params, searchParams }: { params: PageProps<"/products/[sku]">["params"]; searchParams: PageProps<"/products/[sku]">["searchParams"] }) {
  const user = await getCurrentUser("products.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const sku = decodeURIComponent((await params).sku);
  const topicParam = (await searchParams).topic;
  const topic = typeof topicParam === "string" ? topicParam : undefined;
  const family = skuFamily(sku);

  let all, vendorRows, history, log, issueRows, noteRows, settings;
  try {
    const db = getDb();
    [all, vendorRows, history, log, issueRows, noteRows, { values: settings }] = await Promise.all([
      db.readTable(products),
      db.readTable(vendors),
      db.readTable(cogsHistory),
      db.readTable(changeLog),
      db.readTableIfExists(productIssues),
      readProductNotes(db, family),
      readSettings(db),
    ]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const found = all.find((r) => r.values.sku === sku);
  if (!found) return <p className="error">No product with SKU {sku}.</p>;
  // Sales and other roles without Vendors access see no costs or vendors (Brent, 2026-12-12).
  const costs = seesProductCosts(user);
  const product = costs ? found : { ...found, values: maskProductCosts(found.values) };
  const costHeaders = new Set(PRODUCT_COST_FIELDS.flatMap((k) => { const c = getColumn(products, k); return [c.header, c.label ?? c.header]; }));
  const costChange = (r: { values: Record<string, unknown> }) => costHeaders.has(String(r.values.field)) || (r.values.table === "Shopify" && /cost|cogs|vendor/i.test(String(r.values.field)));
  const vendorNames = vendorRows.map((r) => String(r.values.name));
  const cogs = history.filter((r) => r.values.sku === sku).reverse();
  // Every change to this product, from the Change Log: edits here and pushes to Shopify.
  const changes = log
    .filter((r) => (r.values.table === products.name || r.values.table === "Shopify") && r.values.recordId === sku)
    .filter((r) => !["Last Updated", "Updated By"].includes(String(r.values.field)))
    .filter((r) => costs || !costChange(r))
    .reverse()
    .slice(0, 100);

  return (
    <>
      <div className="page-head">
        <h1>{sku} · {String(product.values.name ?? "")}</h1>
        {user.can("labels.edit") && <span className="head-actions auto-create" role="group" aria-label="Auto Create">
          <span className="auto-create-title">Auto Create</span>
          <Link className="button secondary" href={`/labels?type=case&sku=${encodeURIComponent(sku)}`}>Case label</Link>
          <Link className="button secondary" href={`/labels?type=unit&sku=${encodeURIComponent(sku)}`}>Unit barcode</Link>
          <Link className="button secondary" href={`/labels?type=unit-origin&sku=${encodeURIComponent(sku)}`}>With origin</Link>
          <Link className="button secondary" href={`/products/otw-upload?sku=${encodeURIComponent(sku)}`}>OTW upload</Link>
        </span>}
      </div>
      {costs && <VendorLinks primary={product.values.primaryVendor} subs={product.values.subvendors} known={vendorNames} canView={user.can("vendors.view")} />}
      {costs && cogsMismatch(product.values) && <p className="cell-warn warn-line">⚠ {cogsMismatch(product.values)}</p>}
      <OpenIssues sku={sku} rows={issueRows.filter((r) => r.values.sku === sku)} canEdit={user.can("products.edit")} />
      {(product.values.status === "Draft" || product.values.status === "Concept") && (
        <Suspense fallback={null}>
          <LaunchChecklist sku={sku} {...groupChecklist(all.map((r) => r.values), sku, checklistFromSteps(settings["products.launchChecklist"] ?? ""))} products={all.map((r) => r.values)} docsSetting={settings["products.docsFolder"]} canEdit={user.can("products.edit")} />
        </Suspense>
      )}
      {costs && <p className="muted small">Changing COGS also adds a row to COGS History. Every change is listed under History below.</p>}
      <RecordForm
        mode="edit"
        table="products"
        id={sku}
        rowNumber={product.rowNumber}
        values={product.values}
        fields={fieldDefs(products, costs ? PRODUCT_EDITABLE_FIELDS : PRODUCT_EDITABLE_FIELDS.filter((k) => !(PRODUCT_COST_FIELDS as readonly string[]).includes(k)), { primaryVendor: vendorNames }, { subvendors: vendorNames })}
        readOnly={!user.can("products.edit")}
        highlightEmpty
      />
      <Suspense fallback={<p className="muted">Loading production documents…</p>}>
        <ProductFiles sku={sku} family={family} folderSetting={settings["products.docsFolder"] ?? ""} log={log.map((r) => r.values)} canEdit={user.can("products.edit")} />
      </Suspense>
      {costs && <h2>COGS history</h2>}
      {!costs ? null : cogs.length ? (
        <table className="grid narrow">
          <thead><tr><th>When</th><th className="num">Previous</th><th className="num">New</th><th>By</th><th>Notes</th></tr></thead>
          <tbody>
            {cogs.map((r) => (
              <tr key={r.rowNumber}>
                <td>{String(r.values.timestamp ?? "").slice(0, 10)}</td>
                <td className="num">{fmtMoney(r.values.previousCogs)}</td>
                <td className="num">{fmtMoney(r.values.newCogs)}</td>
                <td>{r.values.changedBy}</td>
                <td className="small">{r.values.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No COGS changes recorded.</p>
      )}
      <ProductNotes
        family={family}
        rows={noteRows}
        topic={topic}
        basePath={`/products/${encodeURIComponent(sku)}`}
        user={{ email: user.email, isAdmin: user.roles.includes("Admin") || user.setupMode, canEdit: user.can("products.edit") }}
      />
      {/* Collapsed by default (Brent, 2026-12-11): long checklist diffs took over the page. */}
      <details className="history-box">
        <summary><h2>History <span className="muted small">({changes.length} change{changes.length === 1 ? "" : "s"})</span></h2></summary>
      {changes.length ? (
        <table className="grid">
          <thead><tr><th>When (UTC)</th><th>Field</th><th>Old</th><th>New</th><th>By</th></tr></thead>
          <tbody>
            {changes.map((r) => (
              <tr key={r.rowNumber}>
                <td>{String(r.values.timestamp ?? "").replace("T", " ").slice(0, 16)}</td>
                <td>{r.values.table === "Shopify" ? `Shopify: ${r.values.field}` : r.values.field}</td>
                <td className="wrap small">{r.values.oldValue}</td>
                <td className="wrap small">{r.values.newValue}</td>
                <td className="small">{r.values.user}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No changes recorded since the import.</p>
      )}
      </details>
    </>
  );
}

/** The product's vendors, each linking to its vendor page (the reverse of the vendor page's product list). */
function VendorLinks({ primary, subs, known, canView }: { primary: unknown; subs: unknown; known: string[]; canView: boolean }) {
  const p = String(primary ?? "").trim();
  const others = splitVendors(subs).filter((s) => s !== p);
  if (!p && !others.length) return <p className="muted small">No vendor yet.</p>;
  const link = (name: string) =>
    canView && known.includes(name) ? (
      <Link className="po-link" href={`/vendors/${encodeURIComponent(name)}`}>{name}</Link>
    ) : (
      <span>{name}</span>
    );
  return (
    <p className="vendor-links">
      {p && <>Vendor: {link(p)}</>}
      {others.length > 0 && (
        <>
          {p ? " · " : ""}Subvendors:{" "}
          {others.map((o, i) => (
            <span key={o}>{i > 0 ? ", " : ""}{link(o)}</span>
          ))}
        </>
      )}
    </p>
  );
}

/** This product's open issues (the old Trello board), worst first, with a link to add one. */
function OpenIssues({ sku, rows, canEdit }: { sku: string; rows: SheetRecord[]; canEdit: boolean }) {
  const order = ["Fix ASAP", "Fix on Next PO", "Monitor"];
  const rank = (p: unknown) => { const s = issuePriority(p) ?? ""; return order.includes(s) ? order.indexOf(s) : order.length; };
  const open = rows.filter((r) => r.values.status !== "Done").sort((a, b) => rank(a.values.priority) - rank(b.values.priority));
  const done = rows.length - open.length;
  const q = encodeURIComponent(sku);
  return (
    <div className="card product-issues">
      <h3>
        Open issues ({open.length})
        <span className="head-actions small">
          {done > 0 && <Link className="plain-link" href={`/products/issues?sku=${q}&view=done`}>{done} done</Link>}
          {canEdit && <Link className="plain-link" href={`/products/issues/new?sku=${q}`}>+ New issue</Link>}
        </span>
      </h3>
      {open.length ? (
        <ul className="small">
          {open.map((r) => (
            <li key={String(r.values.id)}>
              {r.values.priority ? <span className={`issue-prio prio-${String(r.values.priority).replace(/\W+/g, "-").toLowerCase()}`}>{String(r.values.priority)}</span> : null}{" "}
              <Link className="plain-link" href={`/products/issues/${encodeURIComponent(String(r.values.id))}`}>{String(r.values.title)}</Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">None.</p>
      )}
    </div>
  );
}

/** Steps to take a Draft product live (steps from Settings → Products). Shown only while the product is Draft. */
async function LaunchChecklist({ sku, body: saved, siblings, products: productValues, docsSetting, canEdit }: { sku: string; body: string; siblings: string[]; products: Record<string, CellValue>[]; docsSetting?: string; canEdit: boolean }) {
  // Steps HQ can tick from its own data show as "✓ auto" (never saved).
  await connection();
  const db = getDb();
  const [lineRows, shopRows] = await Promise.all([db.readTableIfExists(poLines).catch(() => []), db.readTableIfExists(shopifyInventory).catch(() => [])]);
  const facts = await autoFacts([sku, ...siblings], { products: productValues, poLines: lineRows.map((r) => r.values), shopify: shopRows.map((r) => r.values), docsRoot: docsRootOf(docsSetting) });
  const body = applyAutoTicks(saved, facts, todayIso());
  const p = progress(body, null);
  if (!p.total) return null;
  return (
    <div className="card launch-checklist">
      <h3>
        Development checklist <span className={`pill ${p.done === p.total ? "pill-closed" : ""}`}>{p.done}/{p.total}</span>
      </h3>
      {siblings.length > 0 && (
        <p className="muted small">
          Shared with {siblings.map((s, i) => <span key={s}>{i ? ", " : ""}<Link className="plain-link" href={`/products/${encodeURIComponent(s)}`}>{s}</Link></span>)} (same Launch Group): one tick counts for all of them.
        </p>
      )}
      {canEdit ? (
        <NoteChecklist id={sku} body={body} period={null} action={tickLaunchItem} />
      ) : (
        <ul className="checklist">
          {body.split("\n").map((l, i) => <li key={i}>{l.replace(/^- \[[ xX]\] /, "")}</li>)}
        </ul>
      )}
      <p className="muted small">Shown while the product is a Concept or Draft. Steps are set in Settings → Products.</p>
    </div>
  );
}
