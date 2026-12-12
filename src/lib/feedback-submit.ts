import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { addFeedback, checkFeedback, guessKind, newFeedbackId, MAX_SHOTS, SHOT_TYPES, type FeedbackKind } from "@/lib/feedback";
import { FEEDBACK_KINDS } from "@/schema/db";
import { getFiles } from "@/lib/services";
import { MAX_FILE_BYTES, safeName } from "@/lib/files";

export type FeedbackResult = { ok: boolean; message: string; id?: string };

/** Saves one item from the + button's form: text, page, optional screenshots. The type is guessed from the words. */
export async function submitFeedbackForm(form: FormData): Promise<FeedbackResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "Sign in with your Avant account first." };
  const text = String(form.get("text") ?? "");
  const asked = form.get("kind");
  const kind: FeedbackKind = FEEDBACK_KINDS.includes(asked as FeedbackKind) ? (asked as FeedbackKind) : guessKind(text);
  const problem = checkFeedback(kind, text);
  if (problem) return { ok: false, message: problem };
  const shots = form.getAll("shots").filter((f): f is File => f instanceof File && f.size > 0);
  if (shots.length > MAX_SHOTS) return { ok: false, message: `Up to ${MAX_SHOTS} screenshots, please.` };
  const bad = shots.find((f) => !SHOT_TYPES.test(f.type) || f.size > MAX_FILE_BYTES);
  if (bad) return { ok: false, message: `${bad.name} isn't a PNG, JPG, GIF or WebP image under 15 MB.` };
  try {
    const id = newFeedbackId(kind);
    const files: string[] = [];
    const store = shots.length ? getFiles() : null;
    if (store) {
      const used = new Set<string>();
      for (const [n, f] of shots.entries()) {
        let name = safeName(f.name || `screenshot-${n + 1}.png`);
        if (used.has(name)) name = `${n + 1}-${name}`;
        used.add(name);
        files.push((await store.put(`feedback/${id}/${name}`, Buffer.from(await f.arrayBuffer()), f.type)).path);
      }
    }
    await addFeedback(getDb(), { id, kind, text, page: String(form.get("page") ?? ""), by: user.name ?? user.email, byEmail: user.email, files });
    const note = shots.length && !store ? " Screenshots weren't saved: file storage isn't set up yet." : files.length ? ` With ${files.length} screenshot${files.length === 1 ? "" : "s"}.` : "";
    return { ok: !(shots.length && !store), id, message: `${kind === "Bug" ? "Bug" : "Idea"} logged.${note}` };
  } catch (e) {
    return { ok: false, message: `Couldn't save it: ${e instanceof Error ? e.message : String(e)}` };
  }
}
