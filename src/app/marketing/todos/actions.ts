"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { readSettings, saveRecord } from "@/lib/records";
import { nextId } from "@/lib/content";
import { readTodos } from "@/lib/marketing-content";
import { docIdOf, meetingSource, nextDue, parseActionItems } from "@/lib/todos";
import { reportTimeZone } from "@/lib/reports";
import { TODO_REPEATS, todos } from "@/schema/db";
import type { CellValue } from "@/schema/types";

type Values = Record<string, CellValue>;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const today = () => todayIso(reportTimeZone());
const dateOrNull = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const repeatOrNull = (s: string) => ((TODO_REPEATS as readonly string[]).includes(s) ? s : null);

export async function addTodo(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const text = str(form, "text").slice(0, 500);
  if (!text) return;
  const db = getDb();
  const rows = await readTodos(db);
  await db.appendRows(todos, [{
    id: nextId("T", rows.map((r) => String(r.values.id))),
    text,
    owner: str(form, "owner") || user.email,
    due: dateOrNull(str(form, "due")),
    repeats: repeatOrNull(str(form, "repeats")),
    notes: str(form, "notes") || null,
    status: "Open",
    source: "Added in HQ",
    createdAt: today(),
    createdBy: user.email,
    updatedAt: today(),
    updatedBy: user.email,
  }]);
  refresh();
}

/**
 * Ticks a to-do. A repeating one stays open with its next due date (and remembers when it was last done),
 * like the rolling due dates on the Trello "Marketing Ongoing" cards. Unticking reopens a closed one.
 */
export async function tickTodo(id: string, done: boolean): Promise<{ ok: boolean; message?: string }> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return { ok: false, message: "Your role can't change to-dos." };
  const db = getDb();
  const record = (await readTodos(db)).find((r) => r.values.id === id);
  if (!record) return { ok: false, message: "That to-do isn't there any more. Reload the page." };
  const v = record.values;
  const stamp = { updatedAt: today(), updatedBy: user.email };
  let changes: Values;
  if (!done) changes = { status: "Open", doneAt: null, doneBy: null };
  else if (v.repeats) changes = { due: nextDue(v.due ? String(v.due) : null, String(v.repeats), today()), doneAt: new Date().toISOString(), doneBy: user.name || user.email };
  else changes = { status: "Done", doneAt: new Date().toISOString(), doneBy: user.name || user.email };
  await saveRecord(db, user.email, todos, record, { ...changes, ...stamp });
  refresh();
  return { ok: true };
}

export async function saveTodo(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const db = getDb();
  const record = (await readTodos(db)).find((r) => r.values.id === str(form, "id"));
  if (!record) return;
  const next: Values = {
    text: str(form, "text").slice(0, 500) || record.values.text,
    owner: str(form, "owner") || null,
    due: dateOrNull(str(form, "due")),
    repeats: repeatOrNull(str(form, "repeats")),
    notes: str(form, "notes") || null,
  };
  const changes = Object.fromEntries(Object.entries(next).filter(([k, val]) => (record.values[k] ?? null) !== val));
  if (Object.keys(changes).length) await saveRecord(db, user.email, todos, record, { ...changes, updatedAt: today(), updatedBy: user.email });
  refresh();
}

export async function deleteTodo(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const db = getDb();
  const record = (await readTodos(db)).find((r) => r.values.id === str(form, "id"));
  if (!record) return;
  await db.deleteRecord(todos, record);
  refresh();
}

/** The meeting notes doc's text, exported by the app's service account (it needs Viewer on the doc). */
async function exportDoc(docId: string): Promise<string> {
  const { GoogleAuth } = await import("google-auth-library");
  const client = await new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/drive.readonly"] }).getClient();
  for (const mime of ["text/markdown", "text/plain"]) {
    try {
      const r = await client.request<string>({ url: `https://www.googleapis.com/drive/v3/files/${docId}/export?mimeType=${encodeURIComponent(mime)}`, responseType: "text" });
      if (typeof r.data === "string" && r.data.trim()) return r.data;
    } catch (e) {
      if (mime === "text/plain") throw e;
    }
  }
  return "";
}

/**
 * "Pull from meeting notes": adds the newest meeting's Action Items as to-dos, each owned by the person
 * it's listed under. Reads the doc in Settings → Marketing, or text pasted into the box (when the app
 * can't open the doc). Pulling twice never adds the same item twice.
 */
export async function pullMeetingNotes(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const db = getDb();
  let text = str(form, "pasted");
  if (!text) {
    const { values } = await readSettings(db);
    const docId = docIdOf(values["marketing.meetingNotesDoc"] ?? "");
    if (!docId) redirect(`/marketing/todos?error=${encodeURIComponent("Set the meeting notes doc in Settings → Marketing first, or paste the Action Items below.")}`);
    try {
      text = await exportDoc(docId);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const sa = process.env.SERVICE_ACCOUNT_EMAIL;
      redirect(`/marketing/todos?error=${encodeURIComponent(`HQ couldn't open the meeting notes doc (${msg.slice(0, 120)}). Share it as Viewer with ${sa || "the app's service account"}, or paste the Action Items into the box instead.`)}`);
    }
  }
  const meetings = parseActionItems(text).filter((m) => m.items.length);
  if (!meetings.length) redirect(`/marketing/todos?error=${encodeURIComponent("No Action Items found. The list should sit under a heading with \"Action Items\", a name on its own line, then bullets.")}`);
  const latest = meetings[0];
  const rows = await readTodos(db);
  const have = new Set(rows.map((r) => String(r.values.source ?? "")));
  const ids = rows.map((r) => String(r.values.id));
  const fresh = latest.items.filter((it) => !have.has(meetingSource(latest.meeting, it))).map((it) => {
    const id = nextId("T", ids);
    ids.push(id);
    return {
      id,
      text: it.text,
      owner: it.owner || null,
      notes: it.notes || null,
      status: "Open",
      source: meetingSource(latest.meeting, it),
      createdAt: today(),
      createdBy: user.email,
      updatedAt: today(),
      updatedBy: user.email,
    } satisfies Values;
  });
  if (fresh.length) await db.appendRows(todos, fresh);
  const skipped = latest.items.length - fresh.length;
  redirect(`/marketing/todos?ok=${encodeURIComponent(`${latest.meeting || "Latest meeting"}: added ${fresh.length} to-do${fresh.length === 1 ? "" : "s"}${skipped ? `, ${skipped} already here` : ""}.`)}`);
}
