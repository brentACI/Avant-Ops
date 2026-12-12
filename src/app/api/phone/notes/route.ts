import { connection } from "next/server";
import { getDb } from "@/lib/sheets";
import { productNotes } from "@/schema/db";
import { addProductNote } from "@/lib/product-notes";
import { savePhotos } from "@/lib/note-photos";
import { fail, json, withPhone } from "@/lib/phone/api";

/**
 * POST (multipart): a product developer note from the app's Quick note or the share sheet: family,
 * topic, text, photos. `clientId` makes it safe to retry: the app keeps notes written offline and sends
 * them when it's back online, and a note that already arrived isn't added twice.
 */
export async function POST(req: Request) {
  await connection();
  return withPhone(req, async (_caller, user) => {
    if (!user.can("products.edit")) return fail("Your role doesn't allow product notes. Ask an Avant HQ admin.", 403);
    const form = await req.formData();
    const family = String(form.get("family") ?? "").trim().slice(0, 40);
    let text = String(form.get("text") ?? "").trim();
    const clientId = String(form.get("clientId") ?? "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 40);
    const hasPhotos = form.getAll("photos").some((f) => f instanceof File && f.size > 0);
    if (!family) return fail("Pick a product.");
    if (!text && !hasPhotos) return fail("Write a note or add a photo.");
    const db = getDb();
    const id = clientId ? `PN-APP-${clientId}` : undefined;
    if (id && (await db.readTableIfExists(productNotes)).some((r) => r.values.id === id)) return json({ ok: true, id, duplicate: true });
    const noteId = id ?? `PN-APP-${Date.now().toString(36)}`;
    const { paths, problem } = await savePhotos(form, noteId);
    if (problem && !text) return fail(problem);
    if (!text) text = paths.length === 1 ? "Photo" : `${paths.length} photos`;
    await addProductNote(db, { id: noteId, family, topic: form.get("topic"), by: user.name || user.email, byEmail: user.email, text, photos: paths });
    return json({ ok: true, id: noteId, photos: paths.length, warning: problem ?? null });
  });
}
