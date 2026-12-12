/**
 * Reading and seeding the Marketing content tools' tables (Content Cards, Content Comments, Shoots, Shoot
 * Items, To-dos). The tables are new (December 2026); the first read creates them and, when a table is
 * still empty, fills it once from src/data/marketing-seed.json: the open cards, past shot lists and to-dos
 * copied from Trello, so the tabs start with the team's real work instead of a blank page.
 */
import seed from "@/data/marketing-seed.json";
import { contentCards, contentComments, shootItems, shoots, todos } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";
import type { SheetsDb } from "./sheets";
import { typeFromTitle } from "./content";
import { todayIso } from "./forms";
import { readSettings, setSetting } from "./records";

type Values = Record<string, CellValue>;
export const CONTENT_TABLES = [contentCards, contentComments, shoots, shootItems, todos] as const;

interface SeedFile {
  cards: Values[];
  shoots: (Values & { items: Values[] })[];
  todos: Values[];
}

/** The seed rows for each table, ready to append (ids, types, stamps filled in). Pure; tested. */
export function seedRows(data: SeedFile = seed as unknown as SeedFile, today = todayIso()): { cards: Values[]; shoots: Values[]; items: Values[]; todos: Values[] } {
  const by = "Trello import";
  const cards = data.cards.map((c, i) => ({
    ...c,
    id: `C-${i + 1}`,
    type: c.type ?? typeFromTitle(String(c.title)) ?? "Other",
    stage: c.stage ?? "Idea",
    createdAt: today,
    createdBy: by,
  }));
  const shootRows = data.shoots.map((s) => {
    const { items, ...rest } = s;
    void items;
    return { ...rest, createdAt: today, createdBy: by };
  });
  const items = data.shoots.flatMap((s) => s.items.map((it, i) => ({ ...it, id: `${s.id}-${i + 1}`, shootId: s.id, position: it.position ?? i + 1 })));
  const todoRows = data.todos.map((t, i) => ({ ...t, id: `T-${i + 1}`, status: t.status ?? "Open", createdAt: today, createdBy: by }));
  return { cards, shoots: shootRows, items, todos: todoRows };
}

let ready: Promise<void> | null = null;

/** The setting that remembers which tables were seeded, so emptying one later never brings Trello's rows back. */
export const SEEDED_KEY = "marketing.seeded";

/**
 * Creates the tables if needed and seeds each one once, the first time it's seen empty. A table that
 * already has rows counts as seeded too. Once per server start.
 */
export function ensureContentTables(db: SheetsDb): Promise<void> {
  ready ??= (async () => {
    await db.ensureTables(CONTENT_TABLES);
    const [c, s, t, st] = await Promise.all([db.readTable(contentCards), db.readTable(shoots), db.readTable(todos), readSettings(db)]);
    const before = st.values[SEEDED_KEY] ?? "";
    const done = new Set(before.split(",").map((x) => x.trim()).filter(Boolean));
    const rows = seedRows();
    if (!done.has("cards")) {
      if (!c.length) await db.appendRows(contentCards, rows.cards);
      done.add("cards");
    }
    if (!done.has("shoots")) {
      if (!s.length) {
        await db.appendRows(shoots, rows.shoots);
        if (!(await db.readTable(shootItems)).length) await db.appendRows(shootItems, rows.items);
      }
      done.add("shoots");
    }
    if (!done.has("todos")) {
      if (!t.length) await db.appendRows(todos, rows.todos);
      done.add("todos");
    }
    const after = [...done].sort().join(",");
    if (after !== before) await setSetting(db, "hq@system", SEEDED_KEY, after, before, st.records);
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

/** Test hook: forget that the tables were checked. */
export function resetContentTables(): void {
  ready = null;
}

export async function readCards(db: SheetsDb): Promise<SheetRecord[]> {
  await ensureContentTables(db);
  return db.readTable(contentCards);
}

export async function cardComments(db: SheetsDb, cardId?: string): Promise<Values[]> {
  await ensureContentTables(db);
  const rows = (await db.readTable(contentComments)).map((r) => r.values);
  return (cardId ? rows.filter((r) => r.cardId === cardId) : rows).sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

export async function readShoots(db: SheetsDb): Promise<{ shoots: SheetRecord[]; items: SheetRecord[] }> {
  await ensureContentTables(db);
  const [s, i] = await Promise.all([db.readTable(shoots), db.readTable(shootItems)]);
  return { shoots: s, items: i };
}

export async function readTodos(db: SheetsDb): Promise<SheetRecord[]> {
  await ensureContentTables(db);
  return db.readTable(todos);
}

/** Like the readers above, but never creates or seeds anything: for menu badges. Empty when a table isn't there yet. */
export async function peekTable(db: SheetsDb, table: (typeof CONTENT_TABLES)[number]): Promise<Values[]> {
  return (await db.readTableIfExists(table).catch(() => [])).map((r) => r.values);
}
