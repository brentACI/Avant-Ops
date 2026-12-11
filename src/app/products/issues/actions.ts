"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { saveRecord } from "@/lib/records";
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
