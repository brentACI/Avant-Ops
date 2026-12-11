import { Suspense } from "react";
import Link from "next/link";
import { ProductsNav } from "@/components/ProductsNav";
import type { Metadata } from "next";
import { ISSUE_PRIORITIES, productIssues, products } from "@/schema/db";
import type { SheetRecord } from "@/schema/types";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";
import { quickIssueAction } from "./actions";

export const metadata: Metadata = { title: "Product issues" };

export default function IssuesPage({ searchParams }: PageProps<"/products/issues">) {
  return (
    <section>
      <div className="page-head">
        <h1>Product issues</h1>
        <span className="head-actions">
          <Link href="/products/issues/new" className="button">New issue</Link>
        </span>
      </div>
      <ProductsNav active="/products/issues" />
      <Suspense fallback={<p className="muted">Loading issues…</p>}>
        <Board searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

const COLUMNS = [...ISSUE_PRIORITIES, "No priority"] as const;
const short = (p: string) => p.replace("Fix ", "");

async function Board({ searchParams }: { searchParams: PageProps<"/products/issues">["searchParams"] }) {
  const user = await getCurrentUser("products.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const p = await searchParams;
  const sku = typeof p.sku === "string" ? p.sku : "";
  const view = p.view === "done" ? "done" : "open";
  let issues: SheetRecord[], productRows: SheetRecord[];
  try {
    const db = getDb();
    [issues, productRows] = await Promise.all([db.readTableIfExists(productIssues), db.readTable(products)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const names = new Map(productRows.map((r) => [String(r.values.sku), String(r.values.name ?? "")]));
  const forSku = issues.filter((r) => !sku || r.values.sku === sku);
  const open = forSku.filter((r) => r.values.status !== "Done");
  const done = forSku.filter((r) => r.values.status === "Done").sort((a, b) => String(b.values.closedAt ?? "").localeCompare(String(a.values.closedAt ?? "")));
  const skus = [...new Set(issues.filter((r) => r.values.status !== "Done").map((r) => String(r.values.sku)))].sort();
  const canEdit = user.can("products.edit");
  const q = (o: Record<string, string>) => {
    const s = new URLSearchParams({ ...(sku ? { sku } : {}), ...(view === "done" ? { view } : {}), ...o });
    for (const [k, v] of [...s]) if (!v) s.delete(k);
    return s.size ? `?${s}` : "";
  };

  return (
    <>
      <nav className="filters" aria-label="Show">
        <Link href={`/products/issues${q({ view: "" })}`} className={view === "open" ? "active" : ""}>Open ({open.length})</Link>
        <Link href={`/products/issues${q({ view: "done" })}`} className={view === "done" ? "active" : ""}>Done ({done.length})</Link>
      </nav>
      <nav className="filters" aria-label="SKU">
        <Link href={`/products/issues${q({ sku: "" })}`} className={sku ? "" : "active"}>All products</Link>
        {skus.map((s) => (
          <Link key={s} href={`/products/issues${q({ sku: s })}`} className={s === sku ? "active" : ""} title={names.get(s)}>{s}</Link>
        ))}
        {sku && !skus.includes(sku) && <Link href={`/products/issues${q({})}`} className="active">{sku}</Link>}
      </nav>
      {!issues.length && (
        <p className="card muted">No issues yet. Admins can bring in the old Trello board from <Link className="po-link" href="/admin/import">Import</Link>.</p>
      )}
      {view === "open" ? (
        <div className="board">
          {COLUMNS.map((col) => {
            const cards = open.filter((r) => (r.values.priority ?? "No priority") === col).sort((a, b) => String(a.values.createdAt ?? "").localeCompare(String(b.values.createdAt ?? "")));
            if (col === "No priority" && !cards.length) return null;
            return (
              <div key={col} className={`board-col prio-${col.replace(/\W+/g, "-").toLowerCase()}`}>
                <h3>{col} <span className="muted">{cards.length}</span></h3>
                {cards.map((r) => {
                  const v = r.values;
                  const id = String(v.id);
                  return (
                    <article key={id} className="issue-card">
                      <Link href={`/products/issues/${encodeURIComponent(id)}`} className="issue-title">{String(v.title)}</Link>
                      <p className="small muted">
                        <Link className="plain-link" href={`/products/${encodeURIComponent(String(v.sku))}`}>{String(v.sku)}</Link> {names.get(String(v.sku)) ?? ""}
                        {v.assignedRole ? ` · ${v.assignedRole}` : ""}{v.createdAt ? ` · since ${v.createdAt}` : ""}
                      </p>
                      {canEdit && (
                        <form action={quickIssueAction} className="issue-actions">
                          <input type="hidden" name="id" value={id} />
                          <span className="small muted">Move to</span>
                          {COLUMNS.filter((c) => c !== col && c !== "No priority").map((c) => (
                            <button key={c} type="submit" name="priority" value={c} className="pill" title={`Move to ${c}`}>{short(c)}</button>
                          ))}
                          <button type="submit" name="status" value="Done" className="pill good">Done</button>
                        </form>
                      )}
                    </article>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="grid">
            <thead><tr><th>Closed</th><th>SKU</th><th>Issue</th><th>Priority</th><th>Opened</th>{canEdit && <th></th>}</tr></thead>
            <tbody>
              {done.map((r) => {
                const v = r.values;
                const id = String(v.id);
                return (
                  <tr key={id}>
                    <td>{String(v.closedAt ?? "")}</td>
                    <td><Link className="po-link" href={`/products/${encodeURIComponent(String(v.sku))}`}>{String(v.sku)}</Link></td>
                    <td className="wrap"><Link className="plain-link" href={`/products/issues/${encodeURIComponent(id)}`}>{String(v.title)}</Link></td>
                    <td className="small">{String(v.priority ?? "")}</td>
                    <td className="small">{String(v.createdAt ?? "")}</td>
                    {canEdit && (
                      <td>
                        <form action={quickIssueAction}>
                          <input type="hidden" name="id" value={id} />
                          <button type="submit" name="status" value="Open" className="pill">Reopen</button>
                        </form>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
