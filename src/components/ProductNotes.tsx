import Link from "next/link";
import { PRODUCT_NOTE_TOPICS } from "@/schema/db";
import type { SheetRecord } from "@/schema/types";
import { canChangeNote } from "@/lib/product-notes";
import { NoteBody } from "@/components/NoteBody";
import { addProductNoteAction, editProductNoteAction } from "@/app/products/notes/actions";

/** "2026-12-11 07:40" in Pacific time; plain dates stay as they are. */
export function fmtWhen(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime()) || iso.length <= 10) return iso;
  return d.toLocaleString("sv-SE", { timeZone: "America/Los_Angeles", dateStyle: "short", timeStyle: "short" });
}

const HUES = ["#c3091f", "#3d3e42", "#1f6f8b", "#6b4fa0", "#2e7d4f", "#b25d00", "#8a1c5c"];
function initials(name: string): string {
  const base = name.includes("@") ? name.split("@")[0] : name;
  const parts = base.split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}
function hue(name: string): string {
  let h = 0;
  for (const c of name.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

/**
 * A product family's developer notes, Trello-card style: an add box on top, then every note
 * newest first with who wrote it and when. Topic chips filter the feed (?topic=Quote).
 */
export function ProductNotes({
  family,
  rows,
  topic,
  basePath,
  user,
}: {
  family: string;
  rows: SheetRecord[];
  topic?: string;
  basePath: string;
  user: { email: string; isAdmin: boolean; canEdit: boolean };
}) {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(String(r.values.topic || "Note"), (counts.get(String(r.values.topic || "Note")) ?? 0) + 1);
  const shown = topic ? rows.filter((r) => String(r.values.topic || "Note") === topic) : rows;
  const chip = (t: string | null, label: string, n: number) => (
    <Link
      key={label}
      href={t ? `${basePath}?topic=${encodeURIComponent(t)}#dev-notes` : `${basePath}#dev-notes`}
      className={`chip${(t ?? "") === (topic ?? "") ? " active" : ""}`}
      scroll={false}
    >
      {label} <span className="muted">{n}</span>
    </Link>
  );
  return (
    <article className="card dev-notes" id="dev-notes">
      <h3>
        Product Developer Notes <span className="muted small">· {family} family (all colors and spare parts)</span>
      </h3>
      {user.canEdit && (
        <form action={addProductNoteAction} className="comment-form dev-note-form">
          <input type="hidden" name="family" value={family} />
          <textarea data-draft name="text" required placeholder="Add a note: a quote, a test result, a timeline change, a decision…" aria-label="New note" />
          <div className="row">
            <label>
              Topic{" "}
              <select name="topic" defaultValue={topic || "Note"}>
                {PRODUCT_NOTE_TOPICS.map((t) => <option key={t}>{t}</option>)}
              </select>
            </label>
            <button type="submit">Add note</button>
          </div>
        </form>
      )}
      {rows.length > 0 && (
        <p className="chips">
          {chip(null, "All", rows.length)}
          {PRODUCT_NOTE_TOPICS.filter((t) => counts.has(t)).map((t) => chip(t, t, counts.get(t)!))}
        </p>
      )}
      {shown.length ? (
        <ul className="dev-feed">
          {shown.map((r) => {
            const v = r.values;
            const who = String(v.by || v.byEmail || "Someone");
            const mine = user.canEdit && canChangeNote(v, user.email, user.isAdmin);
            return (
              <li key={String(v.id)}>
                <span className="avatar" style={{ background: hue(who) }} aria-hidden>{initials(who)}</span>
                <div className="dev-note">
                  <div className="who">
                    <strong>{who}</strong> · {fmtWhen(String(v.at))}
                    {v.editedAt ? <span title={`Edited ${fmtWhen(String(v.editedAt))}`}> · edited</span> : null}
                    <span className={`topic topic-${String(v.topic || "Note").toLowerCase()}`}>{String(v.topic || "Note")}</span>
                  </div>
                  <NoteBody text={String(v.text)} />
                  {mine && (
                    <details className="dev-edit">
                      <summary className="plain-link small">Edit</summary>
                      <form action={editProductNoteAction} className="comment-form">
                        <input type="hidden" name="id" value={String(v.id)} />
                        <textarea data-draft name="text" required defaultValue={String(v.text)} aria-label="Note text" />
                        <div className="row">
                          <select name="topic" defaultValue={String(v.topic || "Note")} aria-label="Topic">
                            {PRODUCT_NOTE_TOPICS.map((t) => <option key={t}>{t}</option>)}
                          </select>
                          <button type="submit" className="secondary">Save</button>
                        </div>
                      </form>
                    </details>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted small">{rows.length ? "No notes with this topic." : "No notes yet."}</p>
      )}
    </article>
  );
}
