import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { ProductsNav } from "@/components/ProductsNav";
import { poLines, productNotes, products, shopifyInventory } from "@/schema/db";
import { applyAutoTicks, autoFacts, docsRootOf } from "@/lib/checklist-auto";
import type { SheetRecord } from "@/schema/types";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";
import { fmtWhen } from "@/components/ProductNotes";
import { draftLaunchGroups, skuFamily, summarize } from "@/lib/product-notes";
import { checklistFromSteps, progress } from "@/lib/checklist";
import { readSettings } from "@/lib/records";
import { NoteChecklist } from "@/components/NoteChecklist";
import { setTargetLaunch, tickLaunchItem } from "../actions";
import { TargetLaunchPicker } from "@/components/TargetLaunchPicker";
import { SpecsTile } from "@/components/SpecsTile";
import { connection } from "next/server";
import { todayIso } from "@/lib/forms";
import { daysBetween } from "@/lib/po";

const fmtDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const untilText = (d: string, today: string) => {
  const n = daysBetween(today, d) ?? 0;
  return n === 0 ? "today" : n > 0 ? `in ${n} day${n === 1 ? "" : "s"}` : `${-n} day${n === -1 ? "" : "s"} past`;
};

export const metadata: Metadata = { title: "Developer Zone" };

export default function DevNotesPage({ searchParams }: PageProps<"/products/notes">) {
  return (
    <section>
      <div className="page-head">
        <h1>Developer Zone</h1>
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
  const sp = await searchParams;
  const all = sp.show === "all";
  const stage = sp.stage === "concept" ? "Concept" : sp.stage === "draft" ? "Draft" : "";
  const order = sp.order === "least" ? "least" : sp.order === "name" ? "name" : sp.order === "launch" ? "launch" : "most";
  let productRows: SheetRecord[], noteRows: SheetRecord[], settings: Record<string, string>, poLineRows: SheetRecord[], shopRows: SheetRecord[];
  try {
    const db = getDb();
    [productRows, noteRows, { values: settings }, poLineRows, shopRows] = await Promise.all([
      db.readTable(products),
      db.readTableIfExists(productNotes),
      readSettings(db),
      db.readTableIfExists(poLines).catch(() => []),
      db.readTableIfExists(shopifyInventory).catch(() => []),
    ]);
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
    const draft = r.values.status === "Draft" || r.values.status === "Concept";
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
  const pct = (body: string) => {
    const p = progress(body, null);
    return p.total ? p.done / p.total : 0;
  };
  await connection(); // "in N days" and auto ticks depend on today
  const today = todayIso();
  const ctx = { products: productRows.map((r) => r.values), poLines: poLineRows.map((r) => r.values), shopify: shopRows.map((r) => r.values), docsRoot: docsRootOf(settings["products.docsFolder"]) };
  // Steps HQ can tick from its own data show as "✓ auto" (never saved).
  const everyDraft = await Promise.all(
    draftLaunchGroups(ctx.products, checklistFromSteps(settings["products.launchChecklist"] ?? "")).map(async (g) => ({
      ...g,
      body: applyAutoTicks(g.body, await autoFacts(g.products.map((x) => x.sku), ctx), today),
    })),
  );
  const label = (g: (typeof everyDraft)[number]) => g.group || `${g.products[0].sku} ${g.products[0].name}`;
  const drafts = everyDraft
    .filter((g) => !stage || g.stage === stage)
    .sort((a, b) => (order === "name" ? 0 : order === "launch" ? (a.targetLaunch || "9999").localeCompare(b.targetLaunch || "9999") : order === "most" ? pct(b.body) - pct(a.body) : pct(a.body) - pct(b.body)) || label(a).localeCompare(label(b), "en", { numeric: true }));
  const link = (o: Record<string, string>) => {
    const u = new URLSearchParams({ ...(all ? { show: "all" } : {}), ...(stage ? { stage: stage.toLowerCase() } : {}), ...(order !== "most" ? { order } : {}), ...o });
    for (const [k, v] of [...u]) if (!v) u.delete(k);
    return `/products/notes${u.size ? `?${u}` : ""}`;
  };
  const stageCount = (s: string) => everyDraft.filter((g) => g.stage === s).length;
  const canEdit = user.can("products.edit");
  const draftCount = drafts.reduce((n, g) => n + g.products.length, 0);
  return (
    <>
      <h2 className="gap-head">In development <span className="pill">{draftCount} product{draftCount === 1 ? "" : "s"}</span></h2>
      <div className="dev-tools">
        <nav className="filters" aria-label="Stage">
          <Link href={link({ stage: "" })} className={stage ? "" : "active"}>All ({everyDraft.length})</Link>
          <Link href={link({ stage: "concept" })} className={stage === "Concept" ? "active" : ""}>Concept ({stageCount("Concept")})</Link>
          <Link href={link({ stage: "draft" })} className={stage === "Draft" ? "active" : ""}>Draft ({stageCount("Draft")})</Link>
        </nav>
        <nav className="filters" aria-label="Sort">
          <span className="muted small">Sort:</span>
          <Link href={link({ order: "" })} className={order === "most" ? "active" : ""}>Most done</Link>
          <Link href={link({ order: "least" })} className={order === "least" ? "active" : ""}>Least done</Link>
          <Link href={link({ order: "launch" })} className={order === "launch" ? "active" : ""}>Launch date</Link>
          <Link href={link({ order: "name" })} className={order === "name" ? "active" : ""}>Name</Link>
        </nav>
      </div>
      {drafts.length ? (
        <div className="draft-groups">
          {drafts.map((g) => {
            const p = progress(g.body, null);
            const lead = g.products[0].sku;
            return (
              <div key={g.group || lead} className="card launch-checklist">
                <h3>
                  {g.group || `${lead} · ${g.products[0].name}`}{" "}
                  <span className={`pill ${g.stage === "Concept" ? "pill-concept" : ""}`}>{g.stage}</span>
                </h3>
                <div className={`small target-launch${g.targetLaunch && g.targetLaunch < today ? " late" : ""}`}>
                  {canEdit ? (
                    <TargetLaunchPicker sku={lead} value={g.targetLaunch} action={setTargetLaunch}>
                      {g.targetLaunch ? <>Target launch <strong>{fmtDay(g.targetLaunch)}</strong> · {untilText(g.targetLaunch, today)}</> : <span className="muted">No target launch date yet (click to set)</span>}
                    </TargetLaunchPicker>
                  ) : g.targetLaunch ? <>Target launch <strong>{fmtDay(g.targetLaunch)}</strong> · {untilText(g.targetLaunch, today)}</> : <span className="muted">No target launch date yet</span>}
                </div>
                {p.total > 0 && (
                  <div className="dev-progress" title={`${p.done} of ${p.total} steps done`}>
                    <div className="dev-bar" role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done} aria-label={`${p.done} of ${p.total} steps`}>
                      <span style={{ width: `${Math.round((p.done / p.total) * 100)}%` }} className={p.done === p.total ? "full" : undefined} />
                    </div>
                    <span className="small">{p.done}/{p.total}</span>
                  </div>
                )}
                <SpecsTile root={ctx.docsRoot} families={[...new Map(g.products.map((x) => [skuFamily(x.sku), { family: skuFamily(x.sku), sku: x.sku }])).values()]} canEdit={canEdit} />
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
        <p className="muted">{stage ? `No ${stage.toLowerCase()} products right now.` : "No concept or draft products right now."}</p>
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
