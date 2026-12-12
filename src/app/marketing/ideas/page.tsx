import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { readCards } from "@/lib/marketing-content";
import { shortTitle } from "@/lib/content";
import { CONTENT_TYPES } from "@/schema/db";
import { SheetError } from "@/components/SheetError";
import { MarketingNav } from "@/components/MarketingNav";
import { PendingButton } from "@/components/PendingButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { createContent, deleteIdea, startIdea } from "../content/actions";

export const metadata: Metadata = { title: "Content ideas" };

export default function IdeasPage({ searchParams }: PageProps<"/marketing/ideas">) {
  return (
    <section>
      <h1>Marketing</h1>
      <MarketingNav active="/marketing/ideas" />
      <Suspense fallback={<p className="muted">Loading ideas…</p>}>
        <Ideas searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Ideas({ searchParams }: { searchParams: PageProps<"/marketing/ideas">["searchParams"] }) {
  const user = await getCurrentUser("marketing.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const sp = await searchParams;
  const type = typeof sp.type === "string" ? sp.type : "";
  const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase() : "";
  let records;
  try {
    records = await readCards(getDb());
  } catch (e) {
    return <SheetError error={e} />;
  }
  const ideas = records.map((r) => r.values).filter((c) => c.stage === "Idea");
  const shown = ideas
    .filter((c) => !type || c.type === type)
    .filter((c) => !q || `${c.title} ${c.details ?? ""} ${c.theme ?? ""}`.toLowerCase().includes(q))
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")) || Number(String(b.id).slice(2)) - Number(String(a.id).slice(2)));
  const themes = [...new Set(ideas.map((c) => String(c.theme ?? "")).filter(Boolean))].sort();
  const canEdit = user.can("marketing.edit");
  const link = (o: Record<string, string>) => {
    const s = new URLSearchParams({ ...(type ? { type } : {}), ...(q ? { q } : {}), ...o });
    for (const [k, v] of [...s]) if (!v) s.delete(k);
    return `/marketing/ideas${s.size ? `?${s}` : ""}`;
  };

  return (
    <>
      <p className="muted small">The brain dump: anything worth making some day. <strong>Start</strong> moves an idea onto the <Link className="po-link" href="/marketing/content">Content flow</Link> board as In progress. Shot ideas for a shoot day go on <Link className="po-link" href="/marketing/shots">Shot lists</Link>.</p>
      {canEdit && (
        <form action={createContent} className="card stack-form idea-form">
          <input type="hidden" name="stage" value="Idea" />
          <input name="title" required placeholder='Idea, e.g. "REEL | Do Flip Stops make cams walk?"' aria-label="Idea" />
          <div className="form-row">
            <select name="type" aria-label="Type" defaultValue="">
              <option value="">Type from title</option>
              {CONTENT_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
            <input name="theme" list="idea-themes" placeholder="Theme (optional)" aria-label="Theme" />
            <datalist id="idea-themes">{themes.map((t) => <option key={t} value={t} />)}</datalist>
          </div>
          <textarea name="details" rows={2} placeholder="Notes, links, the hook… (optional)" aria-label="Notes" />
          <PendingButton pendingText="Adding…">Add idea</PendingButton>
        </form>
      )}
      <form className="inline-form" action="/marketing/ideas">
        {type ? <input type="hidden" name="type" value={type} /> : null}
        <input type="search" name="q" defaultValue={q} placeholder="Search ideas" aria-label="Search ideas" />
      </form>
      <nav className="filters" aria-label="Type">
        <Link href={link({ type: "" })} className={type ? "" : "active"}>All ({ideas.length})</Link>
        {CONTENT_TYPES.filter((t) => ideas.some((c) => c.type === t)).map((t) => (
          <Link key={t} href={link({ type: t })} className={t === type ? "active" : ""}>{t} ({ideas.filter((c) => c.type === t).length})</Link>
        ))}
      </nav>
      {!shown.length ? (
        <p className="muted">{ideas.length ? "No ideas match." : "No ideas yet."}</p>
      ) : (
        <ul className="idea-list">
          {shown.map((c) => {
            const id = String(c.id);
            return (
              <li key={id} className="card">
                <div className="idea-main">
                  <span className="muted small">{String(c.type ?? "")}{c.theme ? ` · ${c.theme}` : ""}</span>
                  <Link className="plain-link idea-title" href={`/marketing/content/${encodeURIComponent(id)}`}>{shortTitle(String(c.title))}</Link>
                  {c.details ? <span className="small muted idea-details">{String(c.details).slice(0, 220)}{String(c.details).length > 220 ? "…" : ""}</span> : null}
                </div>
                {canEdit && (
                  <div className="idea-actions">
                    <form action={startIdea}>
                      <input type="hidden" name="id" value={id} />
                      <PendingButton pendingText="…">Start</PendingButton>
                    </form>
                    <ConfirmButton action={deleteIdea} fields={{ id }} label="Delete" />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
