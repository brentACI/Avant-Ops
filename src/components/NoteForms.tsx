"use client";

import { useActionState, useState } from "react";
import { PRODUCT_NOTE_TOPICS } from "@/schema/db";
import { addProductNoteAction, editProductNoteAction, type NoteState } from "@/app/products/notes/actions";

const MAX_SIDE = 2048;

/** Phone photos are big: shrink each to at most 2048 px (JPEG) before upload. Leaves files it can't read. */
async function shrink(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) || file.size < 600_000) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/** A file input for photos (camera on a phone) that shrinks them and shows how many are ready. */
export function PhotoPicker({ label = "Add photos" }: { label?: string }) {
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  return (
    <label className="photo-pick">
      <span className="secondary-btn">{busy ? "Preparing…" : count ? `${count} photo${count === 1 ? "" : "s"} ready` : `📷 ${label}`}</span>
      <input
        type="file"
        name="photos"
        accept="image/*"
        multiple
        onChange={async (e) => {
          const input = e.currentTarget;
          const files = [...(input.files ?? [])];
          setBusy(true);
          const small = await Promise.all(files.map(shrink));
          const dt = new DataTransfer();
          small.forEach((f) => dt.items.add(f));
          input.files = dt.files;
          setCount(small.length);
          setBusy(false);
        }}
      />
    </label>
  );
}

export function AddNoteForm({ family, topic }: { family: string; topic: string }) {
  const [state, action, pending] = useActionState<NoteState | null, FormData>(addProductNoteAction, null);
  return (
    <form key={state?.ok ? state.at : "add"} action={action} className="comment-form dev-note-form">
      <input type="hidden" name="family" value={family} />
      <textarea data-draft name="text" placeholder="Add a note: a quote, a test result, a prototype photo, a decision…" aria-label="New note" />
      <div className="row">
        <label>
          Topic{" "}
          <select name="topic" defaultValue={topic || "Note"}>
            {PRODUCT_NOTE_TOPICS.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        <PhotoPicker />
        <button type="submit" disabled={pending}>{pending ? "Saving…" : "Add note"}</button>
      </div>
      {state && <p className={state.ok ? "ok small" : "fail small"} role="status">{state.message}</p>}
    </form>
  );
}

export function EditNoteForm({ id, text, topic, photos }: { id: string; text: string; topic: string; photos: string[] }) {
  const [state, action, pending] = useActionState<NoteState | null, FormData>(editProductNoteAction, null);
  return (
    <form action={action} className="comment-form">
      <input type="hidden" name="id" value={id} />
      <textarea data-draft name="text" required defaultValue={text} aria-label="Note text" />
      {photos.length > 0 && (
        <p className="small photo-remove">
          Remove:{" "}
          {photos.map((p) => (
            <label key={p}>
              <input type="checkbox" name="removePhoto" value={p} /> {p.split("/").pop()?.replace(/^[a-z0-9]+-\d+-/, "")}
            </label>
          ))}
        </p>
      )}
      <div className="row">
        <select name="topic" defaultValue={topic} aria-label="Topic">
          {PRODUCT_NOTE_TOPICS.map((t) => <option key={t}>{t}</option>)}
        </select>
        <PhotoPicker label="More photos" />
        <button type="submit" className="secondary" disabled={pending}>{pending ? "Saving…" : "Save"}</button>
      </div>
      {state && <p className={state.ok ? "ok small" : "fail small"} role="status">{state.message}</p>}
    </form>
  );
}
