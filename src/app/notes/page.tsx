import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { NOTE_CATEGORIES, notes } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "App Notes" };

export default function NotesPage({ searchParams }: PageProps<"/notes">) {
  return (
    <section>
      <div className="page-head">
        <h1>App Notes</h1>
        <Link href="/notes/new" className="button">New note</Link>
      </div>
      <p className="muted">Brand standards, how-tos and reference info, in one place instead of stray sheet cells.</p>
      <Suspense fallback={<p className="muted">Loading notes…</p>}>
        <NoteList searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function NoteList({ searchParams }: { searchParams: PageProps<"/notes">["searchParams"] }) {
  const user = await getCurrentUser("notes.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant Ops admin to give you a role that includes it.</p>;
  const q = String((await searchParams).q ?? "").trim().toLowerCase();
  let rows;
  try {
    rows = await getDb().readTable(notes);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const shown = rows.filter((r) => !q || `${r.values.title} ${r.values.body}`.toLowerCase().includes(q));
  return (
    <>
      <form className="search">
        <input name="q" defaultValue={q} placeholder="Search notes" />
        <button type="submit" className="secondary">Search</button>
      </form>
      {shown.length === 0 && <p className="muted">No notes yet.</p>}
      {NOTE_CATEGORIES.map((cat) => {
        const inCat = shown.filter((r) => r.values.category === cat);
        if (!inCat.length) return null;
        return (
          <div key={cat}>
            <h2>{cat}</h2>
            <ul className="cards">
              {inCat.map((r) => (
                <li key={r.rowNumber}>
                  <Link href={`/notes/${encodeURIComponent(String(r.values.id))}`}>
                    <strong>{r.values.title}</strong>
                    <span>{String(r.values.body ?? "").slice(0, 120)}{String(r.values.body ?? "").length > 120 ? "…" : ""}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </>
  );
}
