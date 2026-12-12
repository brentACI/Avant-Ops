/**
 * Checklists inside Team Notes. A note's body is plain text; lines like "- [ ] Do this" are
 * checklist items. Ticking one rewrites that line as "- [x] Do this — ✓ brent 2026-12-03", so the
 * sheet shows who ticked it and when. A repeating checklist counts only ticks since its cycle
 * started (its "repeat on" day: a weekday for Weekly, a day of the month for Monthly; default Monday
 * and the 1st), so it starts over without any job touching the data.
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

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-12
/** The date in month (y, m 1-12) for a "repeat on" value: 1–28, or Last. */
const dayInMonth = (y: number, m: number, on: string) => {
  const last = daysIn(y, m);
  const n = on === "Last" ? last : Math.min(Math.max(1, Number(on) || 1), last);
  return `${y}-${String(m).padStart(2, "0")}-${String(n).padStart(2, "0")}`;
};

/**
 * The date the current cycle of a repeating checklist started (YYYY-MM-DD), on or before today;
 * null when it doesn't repeat. Ticks on or after it count.
 */
export function periodOf(repeats: unknown, today: string, repeatOn?: unknown): string | null {
  const on = repeatOn === null || repeatOn === undefined ? "" : String(repeatOn).trim();
  if (repeats === "Weekly") {
    const want = WEEKDAYS.includes(on) ? WEEKDAYS.indexOf(on) : 1;
    const now = new Date(`${today}T12:00:00Z`).getUTCDay();
    return addDays(today, -((now - want + 7) % 7));
  }
  if (repeats === "Monthly") {
    const day = /^\d+$/.test(on) || on === "Last" ? on : "1";
    const y = Number(today.slice(0, 4));
    const m = Number(today.slice(5, 7));
    const here = dayInMonth(y, m, day);
    return here <= today ? here : dayInMonth(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1, day);
  }
  return null;
}

/** When the next cycle starts (the checklist resets), for "starts over …" hints. */
export function nextPeriod(repeats: unknown, today: string, repeatOn?: unknown): string | null {
  const start = periodOf(repeats, today, repeatOn);
  if (!start) return null;
  if (repeats === "Weekly") return addDays(start, 7);
  const y = Number(start.slice(0, 4));
  const m = Number(start.slice(5, 7));
  const on = String(repeatOn ?? "").trim();
  return dayInMonth(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, /^\d+$/.test(on) || on === "Last" ? on : "1");
}

/** "Every Wednesday", "Monthly on the 15th", "Monthly on the last day". */
export function repeatLabel(repeats: unknown, repeatOn?: unknown): string {
  const on = String(repeatOn ?? "").trim();
  if (repeats === "Weekly") {
    const full = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" } as Record<string, string>;
    return `Every ${full[on] ?? "Monday"}`;
  }
  if (repeats === "Monthly") {
    if (on === "Last") return "Monthly on the last day";
    const n = /^\d+$/.test(on) ? Number(on) : 1;
    const suf = n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th";
    return `Monthly on the ${n}${suf}`;
  }
  return "";
}

function item(line: string, index: number, period: string | null): ChecklistItem | null {
  const m = ITEM.exec(line);
  if (!m) return null;
  const ticked = m[2] !== " ";
  const at = m[5] ?? null;
  // A tick from an earlier cycle doesn't count on a repeating list (period = the cycle's start date).
  const done = ticked && (!period || (at ?? "") >= period);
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
