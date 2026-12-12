/**
 * Checklists inside Team Notes. A note's body is plain text; lines like "- [ ] Do this" are
 * checklist items. Ticking one rewrites that line as "- [x] Do this — ✓ brent 2026-12-03", so the
 * sheet shows who ticked it and when. A monthly checklist counts only this month's ticks, so it
 * starts over on the 1st without any job touching the sheet.
 */
import { canonicalRole } from "@/schema/db";

export interface ChecklistItem {
  line: number;
  text: string;
  indent: number;
  done: boolean;
  by: string | null;
  at: string | null;
}

export type BodyPart = { kind: "text"; text: string } | { kind: "items"; items: ChecklistItem[] };

const ITEM = /^(\s*)[-*] \[( |x|X)\] (.*?)(?: — ✓ (\S+) (\d{4}-\d{2}-\d{2}))?\s*$/;

/** The month a monthly checklist is in, "YYYY-MM"; null when it doesn't repeat. */
export const periodOf = (repeats: unknown, today: string): string | null => (repeats === "Monthly" ? today.slice(0, 7) : null);

function item(line: string, index: number, period: string | null): ChecklistItem | null {
  const m = ITEM.exec(line);
  if (!m) return null;
  const ticked = m[2] !== " ";
  const at = m[5] ?? null;
  // A tick from an earlier month doesn't count on a monthly list.
  const done = ticked && (!period || (at ?? "").startsWith(period));
  return { line: index, text: m[3], indent: m[1].length, done, by: done ? (m[4] ?? null) : null, at: done ? at : null };
}

export function checklistItems(body: string, period: string | null): ChecklistItem[] {
  return body.split("\n").flatMap((l, i) => item(l, i, period) ?? []);
}

/** The body split into plain text and runs of checklist items, in order. */
export function bodyParts(body: string, period: string | null): BodyPart[] {
  const parts: BodyPart[] = [];
  body.split("\n").forEach((l, i) => {
    const it = item(l, i, period);
    const last = parts.at(-1);
    if (it) {
      if (last?.kind === "items") last.items.push(it);
      else parts.push({ kind: "items", items: [it] });
    } else if (last?.kind === "text") last.text += `\n${l}`;
    else parts.push({ kind: "text", text: l });
  });
  return parts.filter((p) => p.kind === "items" || p.text.trim());
}

export function progress(body: string, period: string | null): { done: number; total: number } {
  const items = checklistItems(body, period);
  return { done: items.filter((i) => i.done).length, total: items.length };
}

/**
 * Ticks or unticks line `line`, which must still read `text` (someone may have edited the note
 * since the page loaded). Returns the new body, or null when the line changed.
 */
export function setItem(body: string, line: number, text: string, done: boolean, who: string, today: string): string | null {
  const lines = body.split("\n");
  const m = ITEM.exec(lines[line] ?? "");
  if (!m || m[3] !== text) return null;
  const name = who.split("@")[0].replace(/\s+/g, "");
  lines[line] = `${m[1]}- [${done ? "x" : " "}] ${text}${done ? ` — ✓ ${name} ${today}` : ""}`;
  return lines.join("\n");
}

/** Notes for these roles come first; a note with no role is for everyone. */
export const forRoles = (assigned: unknown, roles: readonly string[]) => !assigned || roles.includes(canonicalRole(assigned) ?? String(assigned));

/** A checklist body ("- [ ] step" lines) from plain steps, one per line; lines already in "- [ ]" form are kept. */
export function checklistFromSteps(steps: string): string {
  return steps
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => (ITEM.test(l) ? l : `- [ ] ${l.replace(/^[-*]\s+/, "")}`))
    .join("\n");
}

/**
 * The current steps (template) with ticks carried over from a saved copy where a step's wording still
 * matches (Brent, 2026-12-11: editing the steps in Settings must not lose ticks). Reworded steps start
 * unticked; removed steps drop out. An empty template keeps the saved copy as it is.
 */
export function mergeTicks(saved: string, template: string): string {
  if (!template.trim()) return saved;
  const key = (t: string) => t.trim().toLowerCase();
  const ticked = new Map<string, string>();
  saved.split("\n").forEach((l) => {
    const m = ITEM.exec(l);
    if (m && m[2] !== " ") ticked.set(key(m[3]), l.trim());
  });
  return template
    .split("\n")
    .map((l) => {
      const m = ITEM.exec(l);
      const hit = m ? ticked.get(key(m[3])) : undefined;
      return hit ? `${m![1]}${hit}` : l;
    })
    .join("\n");
}
