import { canSeeNote } from "@/lib/note-access";
import { ScrollDetails } from "@/components/ScrollDetails";
import { Suspense } from "react";
import Link from "next/link";
import { canonicalRole, NOTE_EDITABLE_FIELDS, notes } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fieldDefs } from "@/lib/fields";
import { RecordForm } from "@/components/RecordForm";
import { connection } from "next/server";
import { NoteChecklist } from "@/components/NoteChecklist";
import { nextPeriod, periodOf, progress, repeatLabel } from "@/lib/checklist";
import { todayIso } from "@/lib/forms";
import { SheetError } from "@/components/SheetError";
import { DeleteNoteButton } from "@/components/DeleteNoteButton";
import { setNoteArchived } from "@/app/notes/actions";
import { PendingButton } from "@/components/PendingButton";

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
  if (!note || !canSeeNote(user, note.values)) return <p className="error">No note {id}.</p>;
  // Old role names (Purchasing, Product developer) show as the merged role.
  const v: typeof note.values = { ...note.values, assignedRole: canonicalRole(note.values.assignedRole) ?? note.values.assignedRole };
  await connection(); // a monthly checklist depends on today's date
  const today = todayIso();
  const period = periodOf(v.repeats, today, v.repeatOn);
  const next = nextPeriod(v.repeats, today, v.repeatOn);
  const body = String(v.body ?? "");
  const p = progress(body, period);
  const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  return (
    <>
      <h1>{v.title}</h1>
      <p className="muted small">
        {v.category}{v.assignedRole ? ` · for ${v.assignedRole}` : " · for all"}{v.updatedAt ? ` · updated ${v.updatedAt}` : ""}{v.updatedBy ? ` by ${v.updatedBy}` : ""}
      </p>
      {v.archivedAt && (
        <form action={setNoteArchived} className="archived-banner">
          <span>Archived {String(v.archivedAt)}. It&apos;s hidden from the Team Notes list.</span>
          {user.can("notes.edit") && (<><input type="hidden" name="id" value={id} /><input type="hidden" name="archive" value="no" /><PendingButton className="secondary" pendingText="Restoring…">Unarchive</PendingButton></>)}
        </form>
      )}
      {p.total > 0 && (
        <p className={`checklist-progress ${p.done === p.total ? "ok" : ""}`}>
          {period ? `${repeatLabel(v.repeats, v.repeatOn)} · since ${fmt(period)}: ` : "Checklist: "}<strong>{p.done} of {p.total}</strong> done{next ? `. It starts over ${fmt(next)}.` : "."}
        </p>
      )}
      <article className="card"><NoteChecklist id={id} body={body} period={period} /></article>
      <ScrollDetails className="edit-note">
        <summary className="button secondary">Edit note</summary>
        <RecordForm mode="edit" table="notes" id={id} rowNumber={note.rowNumber} values={v} fields={fieldDefs(notes, NOTE_EDITABLE_FIELDS)} readOnly={!user.can("notes.edit")} />
        {user.can("notes.edit") && !v.archivedAt && (
          <form action={setNoteArchived} className="archive-note">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="archive" value="yes" />
            <PendingButton className="secondary" pendingText="Archiving…">Archive note</PendingButton>
          </form>
        )}
        {user.can("notes.edit") && <DeleteNoteButton id={id} title={String(v.title ?? "")} />}
      </ScrollDetails>
    </>
  );
}
