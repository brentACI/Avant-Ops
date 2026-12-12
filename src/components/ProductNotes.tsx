import Link from "next/link";
import { PRODUCT_NOTE_TOPICS } from "@/schema/db";
import type { SheetRecord } from "@/schema/types";
import { NOTES_VISIBLE, canChangeNote, notePhotos, notePreview } from "@/lib/product-notes";
import { NoteBody } from "@/components/NoteBody";
import { AddNoteForm, EditNoteForm } from "@/components/NoteForms";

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
        {rows.length > 0 && (
          <span className="note-export small">
            <a href={`/products/notes/export/${encodeURIComponent(family)}`} className="plain-link" title="notes.md plus every photo, ready to hand to Claude">Export (zip)</a>
            {" · "}
            <a href={`/products/notes/export/${encodeURIComponent(family)}?format=md`} className="plain-link">Markdown</a>
          </span>
        )}
      </h3>
      {user.canEdit && <AddNoteForm family={family} topic={topic || "Note"} />}
      {rows.length > 0 && (
        <p className="chips">
          {chip(null, "All", rows.length)}
          {PRODUCT_NOTE_TOPICS.filter((t) => counts.has(t)).map((t) => chip(t, t, counts.get(t)!))}
        </p>
      )}
      {shown.length ? (
        <>
          <ul className="dev-feed">{shown.slice(0, NOTES_VISIBLE).map((r) => <NoteItem key={String(r.values.id)} r={r} user={user} />)}</ul>
          {shown.length > NOTES_VISIBLE && (
            <details className="dev-older">
              <summary>Show {shown.length - NOTES_VISIBLE} older note{shown.length - NOTES_VISIBLE === 1 ? "" : "s"}</summary>
              <ul className="dev-feed">{shown.slice(NOTES_VISIBLE).map((r) => <NoteItem key={String(r.values.id)} r={r} user={user} />)}</ul>
            </details>
          )}
        </>
      ) : (
        <p className="muted small">{rows.length ? "No notes with this topic." : "No notes yet."}</p>
      )}
    </article>
  );
}

function NoteItem({ r, user }: { r: SheetRecord; user: { email: string; isAdmin: boolean; canEdit: boolean } }) {
  const v = r.values;
  const who = String(v.by || v.byEmail || "Someone");
  const mine = user.canEdit && canChangeNote(v, user.email, user.isAdmin);
  const text = String(v.text ?? "");
  const preview = notePreview(text);
  const photos = notePhotos(v);
  return (
    <li>
      <span className="avatar" style={{ background: hue(who) }} aria-hidden>{initials(who)}</span>
      <div className="dev-note">
        <div className="who">
          <strong>{who}</strong> · {fmtWhen(String(v.at))}
          {v.editedAt ? <span title={`Edited ${fmtWhen(String(v.editedAt))}`}> · edited</span> : null}
          <span className={`topic topic-${String(v.topic || "Note").toLowerCase()}`}>{String(v.topic || "Note")}</span>
        </div>
        {preview ? (
          <details className="note-more">
            <summary>
              <span className="preview"><NoteBody text={preview} /></span>
              <span className="plain-link small more-label">Show more</span>
            </summary>
            <NoteBody text={text} />
          </details>
        ) : (
          <NoteBody text={text} />
        )}
        {photos.length > 0 && (
          <div className="note-photos">
            {photos.map((p) => (
              <a key={p} href={`/files/${p.split("/").map(encodeURIComponent).join("/")}`} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/files/${p.split("/").map(encodeURIComponent).join("/")}`} alt={p.split("/").pop()} loading="lazy" />
              </a>
            ))}
          </div>
        )}
        {mine && (
          <details className="dev-edit">
            <summary className="plain-link small">Edit</summary>
            <EditNoteForm id={String(v.id)} text={text} topic={String(v.topic || "Note")} photos={photos} />
          </details>
        )}
      </div>
    </li>
  );
}
