"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/sheets";
import { getCurrentUser, teamWith } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { saveRecord } from "@/lib/records";
import { askChanges, moveCard, nextId, typeFromTitle } from "@/lib/content";
import { readCards, ensureContentTables } from "@/lib/marketing-content";
import { reportTimeZone } from "@/lib/reports";
import { CONTENT_EDITABLE_FIELDS, CONTENT_STAGES, CONTENT_TYPES, contentCards, contentComments } from "@/schema/db";
import type { CellValue } from "@/schema/types";

type Values = Record<string, CellValue>;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const today = () => todayIso(reportTimeZone());

async function findCard(id: string) {
  const db = getDb();
  const record = (await readCards(db)).find((r) => r.values.id === id);
  return { db, record };
}

/** Drag and drop on the content board, and the stage buttons on a card. Refuses moves the approval rule doesn't allow. */
export async function moveContent(id: string, to: string): Promise<{ ok: boolean; message?: string }> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return { ok: false, message: "Your role can't change marketing content." };
  const { db, record } = await findCard(id);
  if (!record) return { ok: false, message: "That card isn't there any more. Reload the page." };
  const { names } = await teamWith("marketing.edit").catch(() => ({ names: {} as Record<string, string> }));
  const r = moveCard(record.values, to, user, new Date().toISOString(), today(), names);
  if (!r.ok) return r;
  if (Object.keys(r.changes ?? {}).length) await saveRecord(db, user.email, contentCards, record, { ...r.changes, updatedAt: today(), updatedBy: user.email });
  refresh();
  return { ok: true };
}

/** The stage buttons on a card page (Send for approval, Approve, Mark posted…). */
export async function moveContentForm(form: FormData): Promise<void> {
  const r = await moveContent(str(form, "id"), str(form, "to"));
  if (!r.ok) redirect(`/marketing/content/${encodeURIComponent(str(form, "id"))}?error=${encodeURIComponent(r.message ?? "Couldn't move it.")}`);
}

/** "Ask for changes": back to In progress with the reason, which also goes in the comments. */
export async function askContentChanges(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const id = str(form, "id");
  const note = str(form, "note");
  const { db, record } = await findCard(id);
  if (!record) return;
  const r = askChanges(record.values, user, note);
  if (!r.ok) redirect(`/marketing/content/${encodeURIComponent(id)}?error=${encodeURIComponent(r.message ?? "")}`);
  await saveRecord(db, user.email, contentCards, record, { ...r.changes, updatedAt: today(), updatedBy: user.email });
  await db.appendRows(contentComments, [{ cardId: id, at: new Date().toISOString(), by: user.name || user.email, text: `Changes asked: ${note}`.slice(0, 20000) }]);
  refresh();
}

/** Quick add from the board ("In progress") or the ideas tab ("Idea"). The type comes from the title prefix when not picked. */
export async function createContent(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const title = str(form, "title").slice(0, 500);
  if (!title) return;
  const db = getDb();
  const existing = await readCards(db);
  const stage = (CONTENT_STAGES as readonly string[]).includes(str(form, "stage")) ? str(form, "stage") : "Idea";
  const picked = str(form, "type");
  const type = (CONTENT_TYPES as readonly string[]).includes(picked) ? picked : (typeFromTitle(title) ?? "Other");
  const id = nextId("C", existing.map((r) => String(r.values.id)));
  const values: Values = {
    id,
    title,
    type,
    stage,
    theme: str(form, "theme") || null,
    details: str(form, "details") || null,
    postDate: /^\d{4}-\d{2}-\d{2}$/.test(str(form, "postDate")) ? str(form, "postDate") : null,
    owner: stage === "Idea" ? null : user.email,
    createdAt: today(),
    createdBy: user.email,
    updatedAt: today(),
    updatedBy: user.email,
  };
  await db.appendRows(contentCards, [values]);
  refresh();
}

/** Saves the edit form on a card page. */
export async function saveContent(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const id = str(form, "id");
  const { db, record } = await findCard(id);
  if (!record) return;
  const changes: Values = {};
  for (const k of CONTENT_EDITABLE_FIELDS) {
    if (!form.has(k)) continue;
    let v: CellValue = str(form, k) || null;
    if (k === "type" && v && !(CONTENT_TYPES as readonly string[]).includes(String(v))) v = null;
    if (k === "postDate" && v && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) v = null;
    if (k === "title" && !v) continue;
    if ((record.values[k] ?? null) !== v) changes[k] = v;
  }
  if (Object.keys(changes).length) await saveRecord(db, user.email, contentCards, record, { ...changes, updatedAt: today(), updatedBy: user.email });
  refresh();
}

/** "Start" on an idea: moves it onto the board as In progress, owned by whoever started it. */
export async function startIdea(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const { db, record } = await findCard(str(form, "id"));
  if (!record || record.values.stage !== "Idea") return;
  await saveRecord(db, user.email, contentCards, record, { stage: "In progress", owner: record.values.owner || user.email, updatedAt: today(), updatedBy: user.email });
  refresh();
}

/** Deletes an idea that isn't worth keeping. Only ideas: cards past that stage have history worth keeping. */
export async function deleteIdea(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const { db, record } = await findCard(str(form, "id"));
  if (!record || record.values.stage !== "Idea") return;
  await db.deleteRecord(contentCards, record);
  refresh();
}

export async function addContentComment(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const id = str(form, "id");
  const text = str(form, "text");
  if (!id || !text) return;
  const db = getDb();
  await ensureContentTables(db);
  await db.appendRows(contentComments, [{ cardId: id, at: new Date().toISOString(), by: user.name || user.email, text: text.slice(0, 20000) }]);
  refresh();
}
