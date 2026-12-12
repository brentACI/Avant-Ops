"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { savePhotos } from "@/lib/note-photos";
import { addProductNote, editProductNote, newNoteId } from "@/lib/product-notes";

export interface NoteState {
  ok: boolean;
  message: string;
  at?: number;
}

/** Adds a developer note (text and/or photos) to a product family's feed, signed with the person's name. */
export async function addProductNoteAction(_prev: NoteState | null, form: FormData): Promise<NoteState> {
  const user = await getCurrentUser("products.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow notes. Ask an Avant HQ admin." };
  const family = String(form.get("family") ?? "").trim();
  let text = String(form.get("text") ?? "").trim();
  const hasPhotos = form.getAll("photos").some((f) => f instanceof File && f.size > 0);
  if (!family || (!text && !hasPhotos)) return { ok: false, message: "Write a note or add a photo." };
  try {
    const id = newNoteId();
    const { paths, problem } = await savePhotos(form, id);
    if (problem && !text) return { ok: false, message: problem };
    if (!text) text = paths.length === 1 ? "Photo" : `${paths.length} photos`;
    await addProductNote(getDb(), { id, family, topic: form.get("topic"), by: user.name || user.email, byEmail: user.email, text, photos: paths });
    refresh();
    return { ok: !problem, message: problem ? `Note saved, but: ${problem}` : `Note added${paths.length ? ` with ${paths.length} photo${paths.length === 1 ? "" : "s"}` : ""}.`, at: Date.now() };
  } catch (e) {
    return { ok: false, message: `Couldn't save the note: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Changes a note's text, topic or photos. Only its author (or an admin) can. */
export async function editProductNoteAction(_prev: NoteState | null, form: FormData): Promise<NoteState> {
  const user = await getCurrentUser("products.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow notes." };
  const id = String(form.get("id") ?? "");
  if (!id) return { ok: false, message: "Which note?" };
  try {
    const { paths, problem } = await savePhotos(form, id);
    const err = await editProductNote(getDb(), { email: user.email, isAdmin: user.roles.includes("Admin") || user.setupMode }, id, {
      text: String(form.get("text") ?? ""),
      topic: form.get("topic"),
      removePhotos: form.getAll("removePhoto").map(String),
      addPhotos: paths,
    });
    if (err) return { ok: false, message: err };
    refresh();
    return { ok: !problem, message: problem ?? "Saved.", at: Date.now() };
  } catch (e) {
    return { ok: false, message: `Couldn't save: ${e instanceof Error ? e.message : String(e)}` };
  }
}
