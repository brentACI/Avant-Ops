"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { addProductNote, editProductNote } from "@/lib/product-notes";

/** Adds a developer note to a product family's feed, signed with the person's name. */
export async function addProductNoteAction(form: FormData): Promise<void> {
  const user = await getCurrentUser("products.edit");
  if (!user) return;
  const family = String(form.get("family") ?? "").trim();
  const text = String(form.get("text") ?? "").trim();
  if (!family || !text) return;
  await addProductNote(getDb(), { family, topic: form.get("topic"), by: user.name || user.email, byEmail: user.email, text });
  refresh();
}

/** Changes a note's text or topic. Only its author (or an admin) can. */
export async function editProductNoteAction(form: FormData): Promise<void> {
  const user = await getCurrentUser("products.edit");
  if (!user) return;
  const id = String(form.get("id") ?? "");
  if (!id) return;
  await editProductNote(getDb(), { email: user.email, isAdmin: user.roles.includes("Admin") || user.setupMode }, id, {
    text: String(form.get("text") ?? ""),
    topic: form.get("topic"),
  });
  refresh();
}
