/**
 * The marketing to-do scratch pad (Marketing → To-dos). Pure helpers: repeating due dates, who has
 * something due, and reading the "Action Items" lists out of the team meeting notes doc.
 *
 * The doc ("Avant Marketing Team Meeting Notes") has one tab per meeting, newest first, each ending with:
 *
 *   ### Action Items (Move to Trello after meeting)
 *   Mantas
 *     - YouTube Shorts Google Campaign
 *         - Test best performers from Meta
 *   Brent
 *     - ~~Create Slack Channel for Avant~~
 *
 * A name on its own line starts that person's list; top-level bullets are to-dos, deeper bullets become
 * the to-do's notes, struck-through lines are already done and skipped.
 */
import type { CellValue } from "@/schema/types";
import { isMe } from "./people";

type Values = Record<string, CellValue>;

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const addMonth = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // days in the next month
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
};

/** The next due date for a repeating to-do ticked today: one step after its due date, and after today. */
export function nextDue(due: string | null, repeats: string, today: string): string | null {
  const step = (d: string) => (repeats === "Weekly" ? addDays(d, 7) : repeats === "Every 2 weeks" ? addDays(d, 14) : repeats === "Monthly" ? addMonth(d) : null);
  let d = /^\d{4}-\d{2}-\d{2}/.test(due ?? "") ? due!.slice(0, 10) : today;
  for (let i = 0; i < 400; i++) {
    const n = step(d);
    if (!n) return null;
    d = n;
    if (d > today) return d;
  }
  return d;
}

export type DueTone = "overdue" | "today" | "soon" | "later" | "none";
export function dueTone(due: CellValue | undefined, today: string): DueTone {
  const d = String(due ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return "none";
  if (d < today) return "overdue";
  if (d === today) return "today";
  return d <= addDays(today, 7) ? "soon" : "later";
}

/** Open to-dos owned by this person that are due today or late: the To-dos menu badge (red = do today). */
export function todosDue(rows: Values[], me: { email: string; name?: string }, today: string): Values[] {
  return rows.filter((r) => r.status !== "Done" && isMe(r.owner, me) && ["overdue", "today"].includes(dueTone(r.due, today)));
}

export interface ActionItem {
  owner: string;
  text: string;
  notes: string;
}
export interface MeetingItems {
  meeting: string;
  items: ActionItem[];
}

const BULLET = /^(\s*)(?:[-*+•]|\d+[.)])\s+(.*)$/;
const struck = (s: string) => /^~~.*~~$/.test(s.replace(/\\~/g, "~").trim());
const clean = (s: string) =>
  s
    .replace(/\\([~*_\\[\]!#.-])/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1 ($2)")
    .replace(/<(https?:[^>]+)>/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
const isHeading = (l: string) => /^\s*#{1,6}\s/.test(l);
const DATEISH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(st|nd|rd|th)?,?\s+\d{4}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/i;

/**
 * Every meeting's Action Items in the doc's text (Drive's Markdown or plain-text export, or text pasted
 * from the doc), in document order (newest meeting first in Avant's doc). `meeting` is the nearest
 * date heading above the list.
 */
export function parseActionItems(text: string): MeetingItems[] {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: MeetingItems[] = [];
  let meeting = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isHeading(line) && DATEISH.test(line) && !/action items/i.test(line)) meeting = clean(line.replace(/^\s*#+\s*/, ""));
    else if (!isHeading(line) && DATEISH.test(line) && line.trim().length < 40 && !BULLET.test(line)) meeting ||= clean(line);
    if (!/action items/i.test(line)) continue;
    const items: ActionItem[] = [];
    let owner = "";
    let topIndent: number | null = null;
    let current: ActionItem | null = null;
    for (i = i + 1; i < lines.length; i++) {
      const l = lines[i];
      if (isHeading(l) || /^\s*-{3,}\s*$/.test(l)) {
        i--;
        break;
      }
      if (!l.trim()) continue;
      const b = BULLET.exec(l);
      if (!b) {
        // A short line that isn't a bullet is the next person's name ("Mantas", "Brent:").
        const name = clean(l).replace(/:$/, "");
        if (name.length <= 40 && !/\s{2,}/.test(name)) {
          owner = name;
          topIndent = null;
          current = null;
        }
        continue;
      }
      const indent = b[1].replace(/\t/g, "    ").length;
      const body = b[2].trim();
      topIndent ??= indent;
      if (indent <= topIndent) {
        current = null;
        if (!body || struck(body)) continue;
        const t = clean(body);
        if (!t) continue;
        current = { owner, text: t.slice(0, 500), notes: "" };
        items.push(current);
      } else if (current && body && !struck(body)) {
        current.notes = [current.notes, `- ${clean(body)}`].filter(Boolean).join("\n").slice(0, 2000);
      }
    }
    out.push({ meeting, items });
  }
  return out;
}

/** The to-do's source for an action item, so pulling the same meeting twice doesn't add it again. */
export const meetingSource = (meeting: string, item: ActionItem) => `Meeting notes ${meeting || "(undated)"}: ${item.owner} | ${item.text}`.slice(0, 600);

/** The doc id from a Google Docs link (or a bare id). */
export function docIdOf(linkOrId: string): string | null {
  const s = linkOrId.trim();
  const m = /\/document\/d\/([\w-]{20,})/.exec(s);
  if (m) return m[1];
  return /^[\w-]{20,}$/.test(s) ? s : null;
}
