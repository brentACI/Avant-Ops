import { canSeeNote } from "@/lib/note-access";
import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { connection } from "next/server";
import { canonicalRole, NOTE_CATEGORIES, notes } from "@/schema/db";
import type { SheetRecord } from "@/schema/types";
import { periodOf, progress, repeatLabel } from "@/lib/checklist";
import { todayIso } from "@/lib/forms";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "Team Notes" };

export default function NotesPage({ searchParams }: PageProps<"/notes">) {
  return (
    <section>
      <div className="page-head">
        <h1>Team Notes</h1>
        <Link href="/notes/new" className="button">New note</Link>
      </div>
      <p className="muted">Brand standards, how-tos, reference info and checklists. Notes assigned to your role come first.</p>
      <Suspense fallback={<p className="muted">Loading notes…</p>}>
        <NoteList searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function NoteList({ searchParams }: { searchParams: PageProps<"/notes">["searchParams"] }) {
  const user = await getCurrentUser("notes.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const sp = await searchParams;
  const q = String(sp.q ?? "").trim().toLowerCase();
  const deleted = typeof sp.deleted === "string" ? sp.deleted : "";
  const justArchived = typeof sp.archived === "string" ? sp.archived : "";
  const showArchived = sp.show === "archived";
  let rows;
  try {
    rows = (await getDb().readTable(notes)).filter((r) => canSeeNote(user, r.values));
  } catch (e) {
    return <SheetError error={e} />;
  }
  const matching = rows.filter((r) => !q || `${r.values.title} ${r.values.body}`.toLowerCase().includes(q));
  // Archived notes stay out of the list until "Show archived" at the bottom.
  const shown = matching.filter((r) => !r.values.archivedAt);
  const archived = matching.filter((r) => r.values.archivedAt);
  const toggleHref = (show: boolean) => `/notes?${new URLSearchParams({ ...(q ? { q } : {}), ...(show ? { show: "archived" } : {}) })}`;
  await connection(); // checklist progress depends on today's month
  const today = todayIso();
  const mine = shown.filter((r) => r.values.assignedRole && (user.roles as readonly string[]).includes(canonicalRole(r.values.assignedRole) ?? ""));
  const rest = shown.filter((r) => !mine.includes(r));
  const card = (r: SheetRecord) => {
    const body = String(r.values.body ?? "");
    const period = periodOf(r.values.repeats, today, r.values.repeatOn);
    const p = progress(body, period);
    return (
      <li key={r.rowNumber}>
        <Link href={`/notes/${encodeURIComponent(String(r.values.id))}`}>
          <strong>
            {r.values.title}
            {/* A repeating checklist with steps left counts as one thing to do today, however many steps it has. */}
            {period && p.total > 0 && p.done < p.total && !r.values.archivedAt ? <span className="nav-badge inline-badge" title={`Due: ${repeatLabel(r.values.repeats, r.values.repeatOn)}`}>1</span> : null}
          </strong>
          {(r.values.assignedRole || p.total > 0) && (
            <em className="note-tags">
              {r.values.assignedRole ? <span className="pill">{canonicalRole(r.values.assignedRole) ?? String(r.values.assignedRole)}</span> : null}
              {p.total > 0 ? <span className={`pill ${p.done === p.total ? "pill-closed" : ""}`}>{period ? `${repeatLabel(r.values.repeats, r.values.repeatOn)} · ` : ""}{p.done}/{p.total}</span> : null}
            </em>
          )}
          <span>{body.replace(/^\s*[-*] \[[ xX]\] /gm, "☐ ").replace(/ — ✓ \S+ \d{4}-\d{2}-\d{2}/g, "").slice(0, 120)}{body.length > 120 ? "…" : ""}</span>
        </Link>
      </li>
    );
  };
  return (
    <>
      {justArchived && <p className="ok card">Note archived. Find it under &ldquo;Show archived&rdquo; at the bottom.</p>}
      {deleted && <p className="ok card">Note deleted. Its text is still in the Change Log if you need it back.</p>}
      {/* Brand assets: logos for donations, sponsors, shops and print. */}
      <Link href="/notes/brand" className="card brand-card">
        <strong>Brand assets</strong>
        <span className="muted small">Web, print and black &amp; white logos to download or send</span>
      </Link>
      <form className="search">
        <input name="q" defaultValue={q} placeholder="Search notes" />
        <button type="submit" className="secondary">Search</button>
      </form>
      {shown.length === 0 && <p className="muted">No notes yet.</p>}
      {mine.length > 0 && (
        <div>
          <h2>For you ({user.roles.join(", ")})</h2>
          <ul className="cards">{mine.map(card)}</ul>
        </div>
      )}
      {NOTE_CATEGORIES.map((cat) => {
        const inCat = rest.filter((r) => r.values.category === cat);
        if (!inCat.length) return null;
        return (
          <div key={cat}>
            <h2>{cat}</h2>
            <ul className="cards">{inCat.map(card)}</ul>
          </div>
        );
      })}
      {showArchived && (
        <div className="archived-notes">
          <h2>Archived ({archived.length})</h2>
          {archived.length ? <ul className="cards">{archived.map(card)}</ul> : <p className="muted">No archived notes{q ? " match that search" : ""}.</p>}
        </div>
      )}
      <p className="show-archived">
        <Link href={toggleHref(!showArchived)} className="muted small">{showArchived ? "Hide archived" : `Show archived (${archived.length})`}</Link>
      </p>
    </>
  );
}
