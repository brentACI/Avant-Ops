/** Photos on product developer notes: saved under notes/<note id>/ in file storage (web form and iPhone app). */
import { getFiles } from "@/lib/services";
import { MAX_FILE_BYTES, safeName } from "@/lib/files";

const PHOTO_TYPES = /^image\/(png|jpeg|gif|webp|heic|heif)$/;
const MAX_PHOTOS = 12;

/** Saves the form's photos under notes/<id>/. Returns the paths, or a reason nothing was saved. */
export async function savePhotos(form: FormData, id: string): Promise<{ paths: string[]; problem?: string }> {
  const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return { paths: [] };
  if (files.length > MAX_PHOTOS) return { paths: [], problem: `Up to ${MAX_PHOTOS} photos per note.` };
  const bad = files.find((f) => !PHOTO_TYPES.test(f.type) || f.size > MAX_FILE_BYTES);
  if (bad) return { paths: [], problem: `${bad.name} isn't a photo under 15 MB.` };
  const store = getFiles();
  if (!store) return { paths: [], problem: "Photos weren't saved: file storage isn't set up yet (SETUP §11)." };
  const stamp = Date.now().toString(36);
  const paths: string[] = [];
  for (const [n, f] of files.entries()) {
    const name = `${stamp}-${n + 1}-${safeName(f.name || `photo-${n + 1}.jpg`)}`;
    paths.push((await store.put(`notes/${id}/${name}`, Buffer.from(await f.arrayBuffer()), f.type)).path);
  }
  return { paths };
}

