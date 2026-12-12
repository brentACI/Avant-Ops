/** Product issues: ids, and turning the old Trello "Product Issue Tracker" export into rows. */
import { ISSUE_PRIORITIES, issuePriority } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import { issueComments, productIssues } from "@/schema/db";
import type { SheetsDb } from "./sheets";

type Row = Record<string, CellValue>;

/** "I-1", "I-2", …: one more than the highest number in use. */
export function nextIssueId(ids: string[]): string {
  const max = ids.reduce((m, id) => Math.max(m, Number(/^I-(\d+)$/.exec(id)?.[1] ?? 0)), 0);
  return `I-${max + 1}`;
}

interface TrelloCard {
  id: string;
  idShort: number;
  name: string;
  desc?: string;
  closed: boolean;
  idList: string;
  url?: string;
  shortUrl?: string;
  dateLastActivity?: string;
  labels?: { name?: string }[];
  attachments?: { name?: string; url?: string }[];
}
interface TrelloAction {
  type: string;
  date: string;
  data?: { card?: { id?: string; closed?: boolean }; old?: { closed?: boolean }; text?: string };
  memberCreator?: { fullName?: string };
}
interface TrelloBoard {
  lists: { id: string; name: string }[];
  cards: TrelloCard[];
  actions?: TrelloAction[];
}

const day = (iso: string | undefined | null) => (iso ? iso.slice(0, 10) : null);

/** Trello card ids start with the creation time in seconds (hex). */
const createdFromId = (id: string) => {
  const secs = parseInt(id.slice(0, 8), 16);
  return Number.isFinite(secs) && secs > 0 ? new Date(secs * 1000).toISOString() : null;
};

/**
 * One issue per Trello card. The list name ("1016 - Rip Strip Rope Protect") gives the SKU, a
 * "Fix ASAP" / "Fix Soon" / "Monitor" label the priority, archived cards are Done. Attachment links
 * go in the details; comments become Issue Comments rows (issueId is the card's I-<n> id).
 */
export function parseTrelloBoard(text: string): Row[] {
  return parseTrello(text).issues;
}

export function parseTrello(text: string): { issues: Row[]; comments: Row[] } {
  const board = JSON.parse(text) as TrelloBoard;
  if (!Array.isArray(board?.cards) || !Array.isArray(board?.lists)) throw new Error("This isn't a Trello board export.");
  const skuOf = new Map(board.lists.map((l) => [l.id, /^\s*([\w-]+)\s*-/.exec(l.name)?.[1] ?? l.name.trim()]));
  const actions = [...(board.actions ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  const byCard = new Map<string, TrelloAction[]>();
  for (const a of actions) {
    const id = a.data?.card?.id;
    if (id) (byCard.get(id) ?? byCard.set(id, []).get(id)!).push(a);
  }
  const comments: Row[] = [];
  const issues = board.cards
    .map((c) => {
      const acts = byCard.get(c.id) ?? [];
      const created = acts.find((a) => a.type === "createCard");
      const archived = [...acts].reverse().find((a) => a.type === "updateCard" && a.data?.card?.closed === true && a.data?.old?.closed === false);
      for (const a of acts) if (a.type === "commentCard" && a.data?.text) comments.push({ issueId: `I-${c.idShort}`, at: a.date, by: a.memberCreator?.fullName ?? null, text: a.data.text.slice(0, 20000) });
      const links = (c.attachments ?? []).filter((a) => a.url).map((a) => `${a.name || "Attachment"}: ${a.url}`);
      const details = [c.desc?.trim(), links.length ? `Attachments:\n${links.join("\n")}` : ""].filter(Boolean).join("\n\n");
      const priority = (c.labels ?? []).map((l) => issuePriority(l.name)).find((n): n is (typeof ISSUE_PRIORITIES)[number] => (ISSUE_PRIORITIES as readonly string[]).includes(n ?? "")) ?? null;
      return {
        id: `I-${c.idShort}`,
        sku: skuOf.get(c.idList) ?? "",
        title: c.name.trim().slice(0, 500),
        priority,
        status: c.closed ? "Done" : "Open",
        assignedRole: null,
        details: details || null,
        createdAt: day(created?.date ?? createdFromId(c.id)),
        createdBy: created?.memberCreator?.fullName ?? null,
        closedAt: c.closed ? day(archived?.date ?? c.dateLastActivity) : null,
        updatedAt: day(c.dateLastActivity),
        updatedBy: null,
        source: c.shortUrl ?? c.url ?? null,
      } satisfies Row;
    })
    .filter((r) => r.sku && r.title)
    .sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2)));
  const kept = new Set(issues.map((r) => r.id));
  return { issues, comments: comments.filter((c) => kept.has(String(c.issueId))) };
}

/** An issue's comments, oldest first. Older imports kept Trello comments in the details instead. */
export async function readComments(db: SheetsDb, issueId: string): Promise<Row[]> {
  const rows = await db.readTableIfExists(issueComments);
  return rows.map((r) => r.values).filter((v) => v.issueId === issueId).sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

export async function commentCounts(db: SheetsDb): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const r of await db.readTableIfExists(issueComments).catch(() => [])) out.set(String(r.values.issueId), (out.get(String(r.values.issueId)) ?? 0) + 1);
  return out;
}

export async function addComment(db: SheetsDb, issueId: string, by: string, text: string): Promise<void> {
  await db.ensureTables([issueComments]);
  await db.appendRows(issueComments, [{ issueId, at: new Date().toISOString(), by, text: text.slice(0, 20000) }]);
}

/**
 * Adds imported issues to the Product Issues tab. A card already imported (same Trello link) is
 * skipped; an id already taken by an issue made in the app gets the next free id.
 */
export async function addIssues(db: SheetsDb, rows: Row[], comments: Row[] = []): Promise<{ added: number; skipped: number; comments: number }> {
  await db.ensureTables([productIssues, issueComments]);
  const existing = await db.readTable(productIssues);
  const bySource = new Map(existing.filter((r) => r.values.source).map((r) => [String(r.values.source), String(r.values.id)]));
  const withComments = new Set((await db.readTable(issueComments)).map((r) => String(r.values.issueId)));
  const ids = existing.map((r) => String(r.values.id));
  const fresh: Row[] = [];
  const idMap = new Map<string, string>(); // card's I-<n> → id in the tab
  for (const r of rows) {
    const had = r.source ? bySource.get(String(r.source)) : undefined;
    if (had) {
      // Imported before: only bring in its comments, if it has none yet.
      if (!withComments.has(had)) idMap.set(String(r.id), had);
      continue;
    }
    const id = ids.includes(String(r.id)) ? nextIssueId(ids) : String(r.id);
    ids.push(id);
    idMap.set(String(r.id), id);
    fresh.push({ ...r, id });
  }
  if (fresh.length) await db.appendRows(productIssues, fresh);
  const newComments = comments.filter((c) => idMap.has(String(c.issueId))).map((c) => ({ ...c, issueId: idMap.get(String(c.issueId))! }));
  if (newComments.length) await db.appendRows(issueComments, newComments);
  return { added: fresh.length, skipped: rows.length - fresh.length, comments: newComments.length };
}

export interface OpenIssue {
  id: string;
  title: string;
  priority: string | null;
}

/** Open issues per SKU, worst first. Empty when the tab can't be read (a PO must never be blocked by it). */
export async function openIssuesBySku(db: SheetsDb): Promise<Record<string, OpenIssue[]>> {
  const order = ["Fix ASAP", "Fix on Next PO"];
  const rank = (p: string | null) => (p && order.includes(p) ? order.indexOf(p) : order.length);
  const rows = await db.readTableIfExists(productIssues).catch(() => []);
  const out: Record<string, OpenIssue[]> = {};
  for (const r of rows) {
    if (r.values.status === "Done") continue;
    // Only issues to fix before or on the next order (Brent, 2026-12-11): Monitor ones don't stop a PO.
    const priority = issuePriority(r.values.priority);
    if (!priority || !order.includes(priority)) continue;
    (out[String(r.values.sku)] ??= []).push({ id: String(r.values.id), title: String(r.values.title ?? ""), priority });
  }
  for (const list of Object.values(out)) list.sort((a, b) => rank(a.priority) - rank(b.priority));
  return out;
}
