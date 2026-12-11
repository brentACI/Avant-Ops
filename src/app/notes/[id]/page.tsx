import { Suspense } from "react";
import Link from "next/link";
import { canonicalRole, NOTE_EDITABLE_FIELDS, notes } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fieldDefs } from "@/lib/fields";
import { RecordForm } from "@/components/RecordForm";
import { connection } from "next/server";
import { NoteChecklist } from "@/components/NoteChecklist";
import { periodOf, progress } from "@/lib/checklist";
import { todayIso } from "@/lib/forms";
import { SheetError } from "@/components/SheetError";
import { DeleteNoteButton } from "@/components/DeleteNoteButton";

export default function NotePage({ params }: PageProps<"/notes/[id]">) {
  return (
    <section>
      <p><Link href="/notes" className="back">← All team notes</Link></p>
      <Suspense fallback={<p className="muted">Loading note…</p>}>
        <Note params={params} />
      </Suspense>
    </section>
  );
}

async function Note({ params }: { params: PageProps<"/notes/[id]">["params"] }) {
  const user = await getCurrentUser("notes.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const id = decodeURIComponent((await params).id);
  let all;
  try {
    all = await getDb().readTable(notes);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const note = all.find((r) => r.values.id === id);
  if (!note) return <p className="error">No note {id}.</p>;
  // Old role names (Purchasing, Product developer) show as the merged role.
  const v: typeof note.values = { ...note.values, assignedRole: canonicalRole(note.values.assignedRole) ?? note.values.assignedRole };
  await connection(); // a monthly checklist depends on today's date
  const period = periodOf(v.repeats, todayIso());
  const body = String(v.body ?? "");
  const p = progress(body, period);
  const month = period ? new Date(`${period}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : null;
  return (
    <>
      <h1>{v.title}</h1>
      <p className="muted small">
        {v.category}{v.assignedRole ? ` · for ${v.assignedRole}` : " · for all"}{v.updatedAt ? ` · updated ${v.updatedAt}` : ""}{v.updatedBy ? ` by ${v.updatedBy}` : ""}
      </p>
      {p.total > 0 && (
        <p className={`checklist-progress ${p.done === p.total ? "ok" : ""}`}>
          {month ? `Monthly checklist · ${month}: ` : "Checklist: "}<strong>{p.done} of {p.total}</strong> done{month ? ". It starts over on the 1st." : "."}
        </p>
      )}
      <article className="card"><NoteChecklist id={id} body={body} period={period} /></article>
      <details className="edit-note">
        <summary className="button secondary">Edit note</summary>
        <RecordForm mode="edit" table="notes" id={id} rowNumber={note.rowNumber} values={v} fields={fieldDefs(notes, NOTE_EDITABLE_FIELDS)} readOnly={!user.can("notes.edit")} />
        {user.can("notes.edit") && <DeleteNoteButton id={id} title={String(v.title ?? "")} />}
      </details>
    </>
  );
}
