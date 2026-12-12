/**
 * Weekly marketing entry reminder (Brent, 2026-12-11): emails everyone with the Marketing role on
 * Monday morning when a week opens, and again Wednesday morning (the 4 pm due day) if it still
 * isn't submitted. Runs in the morning job; Run now sends it whenever weeks are waiting.
 */
import { marketingWeekly, users } from "@/schema/db";
import type { SheetsDb } from "../sheets";
import type { Mailer } from "../mail";
import { parseRoles } from "../access";
import { dueDate, pendingWeeks, shortDate, weekLabel } from "../marketing";
import { escapeHtml } from "../reports";

/** 0 = Sunday … 6 = Saturday, for a YYYY-MM-DD date. */
export const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Morning run: only Monday and Wednesday. */
export const reminderDay = (today: string) => [1, 3].includes(weekday(today));

export function marketingRecipients(rows: Record<string, unknown>[]): string[] {
  return rows
    .filter((r) => r.active !== "No" && parseRoles(r.roles).includes("Marketing"))
    .map((r) => String(r.email ?? "").trim())
    .filter((e) => e.includes("@"));
}

export function reminderHtml(weeks: string[], today: string, appUrl?: string): string {
  const items = weeks
    .map((w) => {
      const late = dueDate(w) < today;
      return `<li>${escapeHtml(weekLabel(w))}: ${late ? `<strong style="color:#c3091f">overdue</strong> (was due Wed ${escapeHtml(shortDate(dueDate(w)))})` : `due Wed ${escapeHtml(shortDate(dueDate(w)))}, 4 pm`}</li>`;
    })
    .join("");
  const link = appUrl ? `<p><a href="${escapeHtml(appUrl.replace(/\/$/, ""))}/marketing">Open the Marketing dashboard</a> and fill in the week card.</p>` : "<p>Open Avant HQ → Marketing and fill in the week card.</p>";
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222"><p>Weekly marketing numbers are waiting:</p><ul>${items}</ul>${link}<p style="color:#777;font-size:12px">Sent by Avant HQ to everyone with the Marketing role.</p></div>`;
}

export async function marketingReminder(db: SheetsDb, mailer: Mailer, today: string, opts: { force?: boolean; appUrl?: string } = {}): Promise<string> {
  if (!opts.force && !reminderDay(today)) return "Not a reminder day (Monday and Wednesday only).";
  const [weeks, people] = await Promise.all([db.readTableIfExists(marketingWeekly), db.readTableIfExists(users)]);
  const waiting = pendingWeeks(weeks.map((r) => r.values), today);
  if (!waiting.length) return "Every marketing week is submitted.";
  const to = marketingRecipients(people.map((r) => r.values));
  if (!to.length) return `${waiting.length} week(s) waiting, but nobody has the Marketing role.`;
  const overdue = waiting.some((w) => dueDate(w) < today);
  await mailer.send({
    to,
    subject: overdue ? "Overdue: weekly marketing numbers" : `Weekly marketing numbers due Wed ${shortDate(dueDate(waiting[waiting.length - 1]))}`,
    html: reminderHtml(waiting, today, opts.appUrl),
  });
  return `Reminder emailed to ${to.length} (${waiting.length} week${waiting.length === 1 ? "" : "s"} waiting).`;
}
