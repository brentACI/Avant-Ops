/**
 * Reading and writing desk tickets in the "CS Tickets" tab. Like the artifact's database, a save
 * merges the given top-level fields into the ticket as it is now in the sheet (re-read first), so
 * two people working on different parts of a ticket don't undo each other.
 */
import { csTickets } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";
import type { SheetsDb } from "../sheets";
import { readSettings, setSetting } from "../records";
import type { CsSettings, Ticket } from "./types";

const MAX_CELL = 49_000; // Google Sheets allows 50,000 characters per cell.

export function ticketFromRow(r: SheetRecord): Ticket | null {
  const v = r.values;
  let data: Partial<Ticket> = {};
  try {
    data = v.data ? (JSON.parse(String(v.data)) as Partial<Ticket>) : {};
  } catch {
    data = {};
  }
  const id = String(v.id ?? "").trim();
  if (!id) return null;
  return {
    ...data,
    id,
    status: v.status === "done" ? "done" : "open",
    priority: (v.priority as Ticket["priority"]) ?? data.priority ?? "normal",
    category: (v.category as string) ?? data.category,
    title: (v.title as string) ?? data.title,
    threadId: (v.threadId as string) ?? data.threadId,
    receivedAt: (v.receivedAt as string) ?? data.receivedAt,
    updatedAt: (v.updatedAt as string) ?? data.updatedAt,
    updatedBy: (v.updatedBy as string) ?? data.updatedBy,
    closedAt: (v.closedAt as string) ?? data.closedAt,
  };
}

/** The sheet row for a ticket: basics as columns, everything else as JSON. */
export function rowFromTicket(t: Ticket): Record<string, CellValue> {
  const { id, status, priority, category, title, threadId, receivedAt, updatedAt, updatedBy, closedAt, ...rest } = t;
  let data = JSON.stringify(rest);
  if (data.length > MAX_CELL) {
    // Keep the ticket usable: trim long free text (facts, results) rather than fail the save.
    const slim = { ...rest, facts: (rest.facts ?? []).map((f) => f.slice(0, 300)), actions: (rest.actions ?? []).map((a) => ({ ...a, detail: a.detail?.slice(0, 600), result: a.result && { ...a.result, text: a.result.text?.slice(0, 300) } })) };
    data = JSON.stringify(slim);
    if (data.length > MAX_CELL) throw new Error("This ticket is too large to save in one sheet cell. Shorten the reply or the notes.");
  }
  return {
    id,
    status,
    priority: priority ?? "normal",
    category: category ?? null,
    customerName: t.customer?.name ?? null,
    customerEmail: t.customer?.email ?? null,
    orderName: t.order?.name ?? null,
    title: title ?? null,
    threadId: threadId ?? null,
    receivedAt: receivedAt ?? null,
    updatedAt: updatedAt ?? null,
    updatedBy: updatedBy ?? null,
    closedAt: closedAt ?? null,
    data,
  };
}

export async function readTickets(db: SheetsDb): Promise<Ticket[]> {
  const rows = await db.readTableIfExists(csTickets);
  return rows.map(ticketFromRow).filter((t): t is Ticket => !!t);
}

/** Merges `patch` into the ticket as it is in the sheet now, and writes it back. Returns the saved ticket. */
export async function saveTicket(db: SheetsDb, id: string, patch: Partial<Ticket>, email: string): Promise<Ticket> {
  const rows = await db.readTable(csTickets);
  const row = rows.find((r) => String(r.values.id) === id);
  if (!row) throw new Error("That ticket isn't in the CS Tickets tab any more. Reload the desk.");
  const current = ticketFromRow(row)!;
  const next: Ticket = { ...current, ...patch, id, updatedAt: new Date().toISOString(), updatedBy: email };
  const values = rowFromTicket(next);
  const changes = Object.fromEntries(Object.entries(values).filter(([k, v]) => k !== "id" && String(row.values[k] ?? "") !== String(v ?? "")));
  if (Object.keys(changes).length) await db.updateRows(csTickets, [{ record: row, changes }]);
  return next;
}

/** Adds tickets whose IDs aren't in the tab yet. Returns how many were added. */
export async function addTickets(db: SheetsDb, tickets: Ticket[]): Promise<number> {
  await db.ensureTables([csTickets]);
  const existing = new Set((await db.readTable(csTickets)).map((r) => String(r.values.id)));
  const fresh = tickets.filter((t) => t.id && !existing.has(t.id));
  if (fresh.length) await db.appendRows(csTickets, fresh.map(rowFromTicket));
  return fresh.length;
}

/**
 * Tickets from a JSON file: a list of tickets, or the old desk artifact's export ({ id, data } per ticket).
 * Gmail thread ids double as ticket ids there, so they become threadId too.
 */
export function parseTicketImport(text: string): Ticket[] {
  const raw: unknown = JSON.parse(text);
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as { tickets?: unknown }).tickets) ? (raw as { tickets: unknown[] }).tickets : null;
  if (!list) throw new Error("Expected a list of tickets.");
  return list.flatMap((item): Ticket[] => {
    if (!item || typeof item !== "object") return [];
    const o = item as Record<string, unknown>;
    const data = (o.data && typeof o.data === "object" ? o.data : o) as Record<string, unknown>;
    const id = String(o.id ?? data.id ?? "").trim();
    if (!id) return [];
    const category = data.category === "Not customer service" ? "not CS" : data.category;
    const threadId = typeof data.threadId === "string" ? data.threadId : /^[0-9a-f]{16}$/.test(id) ? id : undefined;
    return [{ ...(data as Partial<Ticket>), id, status: data.status === "done" ? "done" : "open", ...(typeof category === "string" ? { category } : {}), ...(threadId ? { threadId } : {}) }];
  });
}

const num = (s: string | undefined, fallback: number | null): number | null => {
  const t = String(s ?? "").trim().toLowerCase();
  if (t === "" ) return fallback;
  if (t === "none" || t === "no limit" || t === "no cap") return null;
  const n = Number(t.replace(/[$,]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export function csSettingsFrom(values: Record<string, string>): CsSettings {
  return {
    autoApprove: /^(yes|true|on|1)$/i.test(String(values["cs.autoApprove"] ?? "").trim()),
    editWindowHours: num(values["cs.editWindowHours"], 3),
    cancelWindowHours: num(values["cs.cancelWindowHours"], 3),
    editCap: num(values["cs.editCap"], 75),
    cancelCap: num(values["cs.cancelCap"], null),
    signature: String(values["cs.signature"] ?? "").replace(/\\n/g, "\n"),
    archivePitches: !/^(no|false|off|0)$/i.test(String(values["cs.archivePitches"] ?? "").trim()),
    wholesaleTags: String(values["shopify.wholesaleTag"] ?? "wholesale").split(/[,;\n]/).map((t) => t.trim()).filter(Boolean),
  };
}

export async function readCsSettings(db: SheetsDb): Promise<CsSettings> {
  return csSettingsFrom((await readSettings(db)).values);
}

export async function saveCsSettings(db: SheetsDb, email: string, s: Omit<CsSettings, "signature" | "archivePitches">): Promise<void> {
  const str = (n: number | null) => (n === null ? "none" : String(n));
  const { values, records } = await readSettings(db);
  const next: Record<string, string> = {
    "cs.autoApprove": s.autoApprove ? "Yes" : "No",
    "cs.editWindowHours": str(s.editWindowHours),
    "cs.cancelWindowHours": str(s.cancelWindowHours),
    "cs.editCap": str(s.editCap),
    "cs.cancelCap": str(s.cancelCap),
  };
  for (const [key, value] of Object.entries(next)) {
    if (values[key] !== value) await setSetting(db, email, key, value, values[key], records);
  }
}
