"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { saveRecord } from "@/lib/records";
import { addComment } from "@/lib/issues";
import { ISSUE_PRIORITIES, ISSUE_STATUSES, productIssues } from "@/schema/db";
import type { CellValue } from "@/schema/types";

/** One-click card buttons on the board: Done / Reopen, or move to another priority. */
export async function quickIssueAction(form: FormData): Promise<void> {
  const user = await getCurrentUser("products.edit");
  if (!user) return;
  const id = String(form.get("id") ?? "");
  const status = form.get("status");
  const priority = form.get("priority");
  const changes: Record<string, CellValue> = {};
  if (typeof status === "string" && (ISSUE_STATUSES as readonly string[]).includes(status)) Object.assign(changes, { status, closedAt: status === "Done" ? todayIso() : null });
  if (typeof priority === "string") changes.priority = (ISSUE_PRIORITIES as readonly string[]).includes(priority) ? priority : null;
  if (!id || !Object.keys(changes).length) return;
  const db = getDb();
  const record = (await db.readTable(productIssues)).find((r) => r.values.id === id);
  if (!record) return;
  await saveRecord(db, user.email, productIssues, record, { ...changes, updatedAt: todayIso(), updatedBy: user.email });
  refresh();
}

/** Drag and drop on the board: a priority column, "No priority", or "Done". */
export async function moveIssue(id: string, to: string): Promise<{ ok: boolean; message?: string }> {
  const user = await getCurrentUser("products.edit");
  if (!user) return { ok: false, message: "Your role can't change issues." };
  const changes: Record<string, CellValue> =
    to === "Done"
      ? { status: "Done", closedAt: todayIso() }
      : { status: "Open", closedAt: null, priority: (ISSUE_PRIORITIES as readonly string[]).includes(to) ? to : null };
  const db = getDb();
  const record = (await db.readTable(productIssues)).find((r) => r.values.id === id);
  if (!record) return { ok: false, message: "That issue isn't there any more. Reload the page." };
  const same = Object.entries(changes).every(([k, v]) => (record.values[k] ?? null) === v || (k === "closedAt" && record.values.status === "Done" && to === "Done"));
  if (!same) await saveRecord(db, user.email, productIssues, record, { ...changes, updatedAt: todayIso(), updatedBy: user.email });
  refresh();
  return { ok: true };
}

/** Adds a comment to an issue's history, signed with the person's name. */
export async function addIssueComment(form: FormData): Promise<void> {
  const user = await getCurrentUser("products.edit");
  if (!user) return;
  const id = String(form.get("id") ?? "");
  const text = String(form.get("text") ?? "").trim();
  if (!id || !text) return;
  await addComment(getDb(), id, user.name || user.email, text);
  refresh();
}
