import { Suspense } from "react";
import Link from "next/link";
import { NOTE_EDITABLE_FIELDS, notes } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fieldDefs } from "@/lib/fields";
import { RecordForm } from "@/components/RecordForm";
import { NoteBody } from "@/components/NoteBody";
import { SheetError } from "@/components/SheetError";

export default function NotePage({ params }: PageProps<"/notes/[id]">) {
  return (
    <section>
      <p><Link href="/notes" className="back">← All app notes</Link></p>
      <Suspense fallback={<p className="muted">Loading note…</p>}>
        <Note params={params} />
      </Suspense>
    </section>
  );
}

async function Note({ params }: { params: PageProps<"/notes/[id]">["params"] }) {
  const user = await getCurrentUser("notes.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant Ops admin to give you a role that includes it.</p>;
  const id = decodeURIComponent((await params).id);
  let all;
  try {
    all = await getDb().readTable(notes);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const note = all.find((r) => r.values.id === id);
  if (!note) return <p className="error">No note {id}.</p>;
  const v = note.values;
  return (
    <>
      <h1>{v.title}</h1>
      <p className="muted small">
        {v.category}{v.updatedAt ? ` · updated ${v.updatedAt}` : ""}{v.updatedBy ? ` by ${v.updatedBy}` : ""}
      </p>
      <article className="card"><NoteBody text={String(v.body ?? "")} /></article>
      <details className="edit-note">
        <summary className="button secondary">Edit note</summary>
        <RecordForm mode="edit" table="notes" id={id} rowNumber={note.rowNumber} values={v} fields={fieldDefs(notes, NOTE_EDITABLE_FIELDS)} readOnly={!user.can("notes.edit")} />
      </details>
    </>
  );
}
