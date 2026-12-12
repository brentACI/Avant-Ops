/**
 * Product developer notes: a signed, Trello-style history of notes per product family.
 * A family is the SKU's leading number (1026-BLK, 1026-RED and 1026-SP1 share "1026"), so
 * colors and spare parts of one product share one feed. SKUs without a leading number
 * (shirts, inserts) keep their own feed.
 */
import { PRODUCT_NOTE_TOPICS, productNotes } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";
import { saveRecord } from "./records";
import type { SheetsDb } from "./sheets";

export type NoteTopic = (typeof PRODUCT_NOTE_TOPICS)[number];
import { mergeTicks } from "./checklist";

type Row = Record<string, CellValue>;

export function skuFamily(sku: string): string {
  const m = /^(\d+)/.exec(sku.trim());
  return m ? m[1] : sku.trim();
}

export function asTopic(v: unknown): NoteTopic {
  return (PRODUCT_NOTE_TOPICS as readonly string[]).includes(String(v)) ? (v as NoteTopic) : "Note";
}

/** A family's notes, newest first. */
export async function readProductNotes(db: SheetsDb, family: string): Promise<SheetRecord[]> {
  const rows = await db.readTableIfExists(productNotes);
  return rows.filter((r) => r.values.family === family).sort((a, b) => String(b.values.at).localeCompare(String(a.values.at)));
}

export interface FamilySummary {
  count: number;
  lastAt: string;
  lastBy: string;
  lastText: string;
}

/** Per family: how many notes, and the newest one. */
export function summarize(rows: SheetRecord[]): Map<string, FamilySummary> {
  const out = new Map<string, FamilySummary>();
  for (const { values: v } of rows) {
    const f = String(v.family);
    const at = String(v.at ?? "");
    const had = out.get(f);
    if (!had) out.set(f, { count: 1, lastAt: at, lastBy: String(v.by ?? ""), lastText: String(v.text ?? "") });
    else {
      had.count++;
      if (at > had.lastAt) Object.assign(had, { lastAt: at, lastBy: String(v.by ?? ""), lastText: String(v.text ?? "") });
    }
  }
  return out;
}

function newId(at: string): string {
  return `PN-${at.replace(/\D/g, "").slice(0, 14)}-${Math.random().toString(36).slice(2, 6)}`;
}

export const newNoteId = () => newId(new Date().toISOString());

export async function addProductNote(
  db: SheetsDb,
  note: { id?: string; family: string; topic: unknown; by: string; byEmail: string; text: string; photos?: string[] },
): Promise<string> {
  const at = new Date().toISOString();
  const id = note.id ?? newId(at);
  await db.ensureTables([productNotes]);
  await db.appendRows(productNotes, [{
    id,
    family: note.family,
    topic: asTopic(note.topic),
    at,
    by: note.by,
    byEmail: note.byEmail,
    text: note.text.slice(0, 20000),
    photos: (note.photos ?? []).join("\n") || null,
  }]);
  return id;
}

/** A note's photo paths (notes/<id>/<file>). */
export const notePhotos = (v: Row): string[] => String(v.photos ?? "").split("\n").map((p) => p.trim()).filter(Boolean);

/** Notes show the newest this many; older ones fold away. */
export const NOTES_VISIBLE = 8;
/** A note longer than this (characters or lines) shows a preview with "Show more". */
export const LONG_NOTE_CHARS = 600;
export const LONG_NOTE_LINES = 8;

export function notePreview(text: string): string | null {
  const lines = text.split("\n");
  if (text.length <= LONG_NOTE_CHARS && lines.length <= LONG_NOTE_LINES) return null;
  let out = lines.slice(0, LONG_NOTE_LINES).join("\n");
  if (out.length > LONG_NOTE_CHARS) out = out.slice(0, LONG_NOTE_CHARS).replace(/\s+\S*$/, "");
  return `${out.trimEnd()}…`;
}

/**
 * A family's notes as one Markdown file, oldest first, for pasting into Claude or keeping. Photos are
 * listed by file name (the zip export puts them in photos/ next to it).
 */
export function notesMarkdown(family: string, products: string[], rows: Row[], now = new Date()): string {
  const sorted = [...rows].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const head = [
    `# Product notes: ${family}${products.length ? ` (${products.join(", ")})` : ""}`,
    "",
    `Exported from Avant HQ on ${now.toISOString().slice(0, 10)}. ${sorted.length} note${sorted.length === 1 ? "" : "s"}, oldest first.`,
    "",
  ];
  const body = sorted.flatMap((v) => {
    const photos = notePhotos(v);
    return [
      `## ${String(v.at).slice(0, 16).replace("T", " ")} · ${asTopic(v.topic)} · ${String(v.by || v.byEmail || "Someone")}`,
      "",
      String(v.text ?? "").trim(),
      ...(photos.length ? ["", ...photos.map((p) => `![${p.split("/").pop()}](photos/${photoFileName(p)})`)] : []),
      "",
    ];
  });
  return [...head, ...body].join("\n");
}

/** notes/PN-123/IMG_1.jpg → PN-123-IMG_1.jpg (unique inside the export's photos/ folder). */
export const photoFileName = (path: string) => path.split("/").slice(-2).join("-");


/** Who may change a note: its author, or an admin. */
export function canChangeNote(values: Row, email: string, isAdmin: boolean): boolean {
  return isAdmin || (!!values.byEmail && String(values.byEmail).toLowerCase() === email.toLowerCase());
}

export async function editProductNote(
  db: SheetsDb,
  user: { email: string; isAdmin: boolean },
  id: string,
  changes: { text: string; topic: unknown; removePhotos?: string[]; addPhotos?: string[] },
): Promise<string | null> {
  const record = (await db.readTableIfExists(productNotes)).find((r) => r.values.id === id);
  if (!record) return "That note isn't there any more.";
  if (!canChangeNote(record.values, user.email, user.isAdmin)) return "Only the note's author can change it.";
  const text = changes.text.trim().slice(0, 20000);
  if (!text) return "A note can't be empty.";
  const drop = new Set(changes.removePhotos ?? []);
  const photos = [...notePhotos(record.values).filter((p) => !drop.has(p)), ...(changes.addPhotos ?? [])];
  await saveRecord(db, user.email, productNotes, record, { text, topic: asTopic(changes.topic), photos: photos.join("\n") || null, editedAt: new Date().toISOString() });
  return null;
}

/**
 * Parses an import file: a list of { sku (or family), topic, at, by, text }. Dates may be plain
 * (2026-08-18) or full ISO times.
 */
export function parseProductNotes(text: string): Row[] {
  const raw: unknown = JSON.parse(text);
  if (!Array.isArray(raw)) throw new Error("Expected a list of notes.");
  return raw.flatMap((n) => {
    if (!n || typeof n !== "object") return [];
    const o = n as Record<string, unknown>;
    const family = skuFamily(String(o.family ?? o.sku ?? ""));
    const body = String(o.text ?? "").trim();
    if (!family || !body) return [];
    const at = String(o.at ?? "").trim() || new Date().toISOString();
    return [{ family, topic: asTopic(o.topic), at, by: o.by ? String(o.by) : null, byEmail: o.byEmail ? String(o.byEmail) : null, text: body.slice(0, 20000) }];
  });
}

/** Adds imported notes; a note already there (same product, time and text) is skipped. */
export async function addImportedNotes(db: SheetsDb, rows: Row[]): Promise<{ added: number; skipped: number }> {
  await db.ensureTables([productNotes]);
  const key = (v: Row) => `${v.family}|${v.at}|${String(v.text).trim()}`;
  const had = new Set((await db.readTable(productNotes)).map((r) => key(r.values)));
  const fresh = rows.filter((r) => !had.has(key(r))).map((r, i) => ({ ...r, id: `${newId(String(r.at))}${i}` }));
  if (fresh.length) await db.appendRows(productNotes, fresh);
  return { added: fresh.length, skipped: rows.length - fresh.length };
}

/** Products that share a SKU's launch checklist: the others with the same Launch Group (none when it's blank). */
export function launchSiblings(rows: Row[], sku: string): Row[] {
  const group = String(rows.find((r) => r.sku === sku)?.launchGroup ?? "").trim().toLowerCase();
  if (!group) return [];
  return rows.filter((r) => r.sku !== sku && String(r.launchGroup ?? "").trim().toLowerCase() === group);
}

/**
 * The launch checklist a SKU shares with its launch group (Brent, 2026-12-11: colors launched together
 * share one; later colors can be their own group). The steps always come from Settings; ticks come from
 * this SKU's saved copy, else the first sibling's, wherever a step's wording still matches.
 */
export function groupChecklist(rows: Row[], sku: string, defaultBody: string): { body: string; siblings: string[] } {
  const own = rows.find((r) => r.sku === sku);
  const kin = launchSiblings(rows, sku);
  const saved = [own, ...kin].map((r) => String(r?.launchChecklist ?? "")).find(Boolean);
  return { body: saved ? mergeTicks(saved, defaultBody) : defaultBody, siblings: kin.map((r) => String(r.sku)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })) };
}

export interface DraftGroup {
  /** The Launch Group name, or blank when the product launches on its own. */
  group: string;
  products: { sku: string; name: string }[];
  /** The shared launch checklist (saved ticks, or the steps from Settings). */
  body: string;
  /** The earliest Target Launch in the group, "" when none is set. */
  targetLaunch: string;
  /** "Draft" when any product in the group is Draft, else "Concept". */
  stage: "Concept" | "Draft";
}

/**
 * Concept and Draft products paired by Launch Group, each with its shared launch checklist (Brent, 2026-12-11:
 * the Product Developer Notes tab lists every draft above the notes). Products with no group stand alone.
 * Named groups come first, A–Z, then lone products by SKU.
 */
export function draftLaunchGroups(rows: Row[], defaultBody: string): DraftGroup[] {
  const byKey = new Map<string, DraftGroup>();
  const sorted = rows
    .filter((r) => (r.status === "Draft" || r.status === "Concept") && String(r.sku ?? "").trim())
    .sort((a, b) => String(a.sku).localeCompare(String(b.sku), "en", { numeric: true }));
  for (const r of sorted) {
    const sku = String(r.sku).trim();
    const group = String(r.launchGroup ?? "").trim();
    const key = group ? `g:${group.toLowerCase()}` : `s:${sku}`;
    const g: DraftGroup = byKey.get(key) ?? { group, products: [], body: groupChecklist(rows, sku, defaultBody).body, stage: "Concept", targetLaunch: "" };
    const t = String(r.targetLaunch ?? "").slice(0, 10);
    if (t && (!g.targetLaunch || t < g.targetLaunch)) g.targetLaunch = t;
    g.products.push({ sku, name: String(r.name ?? "") });
    if (r.status === "Draft") g.stage = "Draft";
    byKey.set(key, g);
  }
  return [...byKey.values()].sort(
    (a, b) => Number(!a.group) - Number(!b.group) || (a.group || a.products[0].sku).localeCompare(b.group || b.products[0].sku, "en", { numeric: true }),
  );
}
