/** Bulk-adding Team Notes from a .json list (e.g. the old ops notes Google Doc, converted). */
import { canonicalRole, NOTE_CATEGORIES, NOTE_REPEATS, notes } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import { slugify } from "./migrate";
import { createRecords } from "./records";
import type { SheetsDb } from "./sheets";
import { todayIso } from "./forms";

const pick = <T extends string>(v: unknown, options: readonly T[]): T | null => (options as readonly string[]).includes(String(v)) ? (v as T) : null;

export function parseNotes(text: string): Record<string, CellValue>[] {
  const raw: unknown = JSON.parse(text);
  if (!Array.isArray(raw)) throw new Error("Expected a list of notes.");
  return raw.flatMap((n) => {
    if (!n || typeof n !== "object") return [];
    const o = n as Record<string, unknown>;
    const title = String(o.title ?? "").trim();
    if (!title) return [];
    return [{
      id: String(o.id ?? slugify(title)),
      title,
      category: pick(o.category, NOTE_CATEGORIES) ?? "Other",
      body: String(o.body ?? ""),
      assignedRole: canonicalRole(o.assignedRole),
      repeats: pick(o.repeats, NOTE_REPEATS),
    }];
  });
}

export async function addNotes(db: SheetsDb, email: string, text: string): Promise<{ added: number; skipped: number }> {
  const rows = parseNotes(text);
  const taken = new Set((await db.readTable(notes)).map((r) => String(r.values.id)));
  const fresh = rows.filter((r) => !taken.has(String(r.id))).map((r) => ({ ...r, updatedAt: todayIso(), updatedBy: email }));
  if (fresh.length) await createRecords(db, email, notes, fresh);
  return { added: fresh.length, skipped: rows.length - fresh.length };
}
