import { Suspense } from "react";
import Link from "next/link";
import { ISSUE_EDITABLE_FIELDS, productIssues, products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fieldDefs } from "@/lib/fields";
import { RecordForm } from "@/components/RecordForm";
import { NoteBody } from "@/components/NoteBody";
import { SheetError } from "@/components/SheetError";
import { quickIssueAction } from "../actions";

export default function IssuePage({ params }: PageProps<"/products/issues/[id]">) {
  return (
    <section>
      <p><Link href="/products/issues" className="back">← All product issues</Link></p>
      <Suspense fallback={<p className="muted">Loading issue…</p>}>
        <Issue params={params} />
      </Suspense>
    </section>
  );
}

async function Issue({ params }: { params: PageProps<"/products/issues/[id]">["params"] }) {
  const user = await getCurrentUser("products.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const id = decodeURIComponent((await params).id);
  let all, productRows;
  try {
    const db = getDb();
    [all, productRows] = await Promise.all([db.readTableIfExists(productIssues), db.readTable(products)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const issue = all.find((r) => r.values.id === id);
  if (!issue) return <p className="error">No issue {id}.</p>;
  const v = issue.values;
  const sku = String(v.sku);
  const name = productRows.find((r) => r.values.sku === sku)?.values.name;
  const done = v.status === "Done";
  return (
    <>
      <div className="page-head">
        <h1>{String(v.title)}</h1>
        {user.can("products.edit") && (
          <form action={quickIssueAction} className="head-actions">
            <input type="hidden" name="id" value={id} />
            <button type="submit" name="status" value={done ? "Open" : "Done"} className={done ? "secondary" : ""}>{done ? "Reopen" : "Mark done"}</button>
          </form>
        )}
      </div>
      <p className="muted small">
        {id} · <Link className="po-link" href={`/products/${encodeURIComponent(sku)}`}>{sku}</Link> {name ? String(name) : ""} · {String(v.status)}
        {v.priority ? ` · ${v.priority}` : ""}{v.assignedRole ? ` · ${v.assignedRole}` : ""}
        {v.createdAt ? ` · opened ${v.createdAt}${v.createdBy ? ` by ${v.createdBy}` : ""}` : ""}{v.closedAt ? ` · closed ${v.closedAt}` : ""}
        {v.source ? <> · <a className="plain-link" href={String(v.source)} target="_blank" rel="noreferrer">Trello card</a></> : null}
      </p>
      {v.details ? <article className="card"><NoteBody text={String(v.details)} /></article> : null}
      <details className="edit-note" open={!v.details}>
        <summary className="button secondary">Edit issue</summary>
        <RecordForm
          mode="edit"
          table="issues"
          id={id}
          rowNumber={issue.rowNumber}
          values={v}
          fields={fieldDefs(productIssues, ISSUE_EDITABLE_FIELDS, { sku: productRows.map((r) => String(r.values.sku)) })}
          readOnly={!user.can("products.edit")}
        />
      </details>
    </>
  );
}
