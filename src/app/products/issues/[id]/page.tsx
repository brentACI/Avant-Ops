import { Suspense } from "react";
import { ScrollDetails } from "@/components/ScrollDetails";
import Link from "next/link";
import { ISSUE_EDITABLE_FIELDS, productIssues, products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fieldDefs, skuLabels } from "@/lib/fields";
import { RecordForm } from "@/components/RecordForm";
import { NoteBody } from "@/components/NoteBody";
import { SheetError } from "@/components/SheetError";
import { addIssueComment, quickIssueAction } from "../actions";
import { readComments } from "@/lib/issues";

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
  let all, productRows, comments;
  try {
    const db = getDb();
    [all, productRows, comments] = await Promise.all([db.readTableIfExists(productIssues), db.readTable(products), readComments(db, id)]);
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
        {v.priority ? ` · ${v.priority}` : ""}
        {v.createdAt ? ` · opened ${v.createdAt}${v.createdBy ? ` by ${v.createdBy}` : ""}` : ""}{v.closedAt ? ` · closed ${v.closedAt}` : ""}
        {v.source ? <> · <a className="plain-link" href={String(v.source)} target="_blank" rel="noreferrer">Trello card</a></> : null}
      </p>
      {v.details ? <article className="card"><NoteBody text={String(v.details)} /></article> : null}
      <article className="card">
        <h3>Comments {comments.length ? <span className="muted">{comments.length}</span> : null}</h3>
        {comments.length ? (
          <ul className="comments">
            {comments.map((c, i) => (
              <li key={i}>
                <div className="who">{String(c.by ?? "Someone")} · {fmtWhen(String(c.at))}</div>
                <NoteBody text={String(c.text)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">No comments yet.</p>
        )}
        {user.can("products.edit") && (
          <form action={addIssueComment} className="comment-form">
            <input type="hidden" name="id" value={id} />
            <textarea data-draft name="text" required placeholder="Add a comment (what you found, what the vendor said…)" aria-label="New comment" />
            <button type="submit">Add comment</button>
          </form>
        )}
      </article>
      <ScrollDetails className="edit-note" open={!v.details}>
        <summary className="button secondary">Edit issue</summary>
        <RecordForm
          mode="edit"
          table="issues"
          id={id}
          rowNumber={issue.rowNumber}
          values={v}
          fields={fieldDefs(productIssues, ISSUE_EDITABLE_FIELDS, { sku: productRows.map((r) => String(r.values.sku)) }, {}, { sku: skuLabels(productRows) })}
          readOnly={!user.can("products.edit")}
        />
      </ScrollDetails>
    </>
  );
}

/** "2026-12-11 07:40" in Pacific time; plain dates stay as they are. */
function fmtWhen(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime()) || iso.length <= 10) return iso;
  return d.toLocaleString("sv-SE", { timeZone: "America/Los_Angeles", dateStyle: "short", timeStyle: "short" });
}
