"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { saveRecord } from "@/lib/records";
import { nextId, typeFromTitle } from "@/lib/content";
import { nextItemId, PACK_TEMPLATES, parseShot, splitLines } from "@/lib/shoots";
import { readCards, readShoots } from "@/lib/marketing-content";
import { reportTimeZone } from "@/lib/reports";
import { contentCards, shootItems, shoots, SHOOT_STATUSES } from "@/schema/db";
import type { CellValue } from "@/schema/types";

type Values = Record<string, CellValue>;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const today = () => todayIso(reportTimeZone());
const dateOrNull = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);

/** New shoot day. Optionally copies another shoot's packing list (unticked), the usual way to start one. */
export async function createShoot(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const name = str(form, "name").slice(0, 200);
  if (!name) return;
  const db = getDb();
  const { shoots: all, items } = await readShoots(db);
  const id = nextId("S", all.map((r) => String(r.values.id)));
  await db.appendRows(shoots, [{ id, name, date: dateOrNull(str(form, "date")), location: str(form, "location") || null, crew: str(form, "crew") || null, status: "Planning", createdAt: today(), createdBy: user.email, updatedAt: today(), updatedBy: user.email }]);
  const from = str(form, "copyPackFrom");
  if (from) {
    const pack = items.map((r) => r.values).filter((i) => i.shootId === from && i.list === "Pack").sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
    if (pack.length) await db.appendRows(shootItems, pack.map((i, n) => ({ id: `${id}-${n + 1}`, shootId: id, list: "Pack", group: i.group ?? null, text: i.text, position: n + 1 })));
  }
  redirect(`/marketing/shots/${encodeURIComponent(id)}`);
}

export async function saveShoot(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const id = str(form, "id");
  const db = getDb();
  const record = (await readShoots(db)).shoots.find((r) => r.values.id === id);
  if (!record) return;
  const changes: Values = {};
  const set = (k: string, v: CellValue) => {
    if ((record.values[k] ?? null) !== v) changes[k] = v;
  };
  if (form.has("name") && str(form, "name")) set("name", str(form, "name").slice(0, 200));
  if (form.has("date")) set("date", dateOrNull(str(form, "date")));
  for (const k of ["location", "crew", "notes"]) if (form.has(k)) set(k, str(form, k) || null);
  if (form.has("status") && (SHOOT_STATUSES as readonly string[]).includes(str(form, "status"))) set("status", str(form, "status"));
  if (Object.keys(changes).length) await saveRecord(db, user.email, shoots, record, { ...changes, updatedAt: today(), updatedBy: user.email });
  refresh();
}

/** Adds lines to a scene or kit: one per line of the box, so a list can be pasted in at once. */
export async function addShootItems(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const shootId = str(form, "shootId");
  const list = str(form, "list") === "Pack" ? "Pack" : "Shot";
  const group = str(form, "group").slice(0, 120) || null;
  const lines = splitLines(str(form, "text"));
  if (!shootId || !lines.length) return;
  await appendItems(shootId, list, lines.map((text) => ({ group, text })));
  refresh();
}

/** Copies a packing list starter (camera, TRS kit…) into the shoot, skipping lines it already has. */
export async function addPackTemplate(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const shootId = str(form, "shootId");
  const t = PACK_TEMPLATES[str(form, "template")];
  if (!shootId || !t) return;
  const { items } = await readShoots(getDb());
  const have = new Set(items.map((r) => r.values).filter((i) => i.shootId === shootId && i.list === "Pack").map((i) => String(i.text).toLowerCase()));
  await appendItems(shootId, "Pack", t.items.filter((x) => !have.has(x.toLowerCase())).map((text) => ({ group: t.group, text })));
  refresh();
}

async function appendItems(shootId: string, list: "Shot" | "Pack", lines: { group: string | null; text: string }[]) {
  if (!lines.length) return;
  const db = getDb();
  const { shoots: all, items } = await readShoots(db);
  if (!all.some((r) => r.values.id === shootId)) return;
  const ids = items.map((r) => String(r.values.id));
  let pos = items.filter((r) => r.values.shootId === shootId).reduce((m, r) => Math.max(m, Number(r.values.position ?? 0)), 0);
  const rows = lines.map((l) => {
    const id = nextItemId(shootId, ids);
    ids.push(id);
    return { id, shootId, list, group: l.group, text: l.text, position: ++pos };
  });
  await db.appendRows(shootItems, rows);
}

/** Ticks or unticks one line (the tick shows at once on the phone; this saves it). */
export async function tickShootItem(id: string, done: boolean): Promise<{ ok: boolean; message?: string }> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return { ok: false, message: "Your role can't tick shot lists." };
  const db = getDb();
  const record = (await readShoots(db)).items.find((r) => r.values.id === id);
  if (!record) return { ok: false, message: "That line isn't there any more. Reload the page." };
  if (!!record.values.doneAt === done) return { ok: true };
  await db.updateFields(shootItems, record, done ? { doneAt: new Date().toISOString(), doneBy: user.name || user.email } : { doneAt: null, doneBy: null });
  refresh();
  return { ok: true };
}

export async function deleteShootItem(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const db = getDb();
  const record = (await readShoots(db)).items.find((r) => r.values.id === str(form, "id"));
  if (!record) return;
  await db.deleteRecord(shootItems, record);
  refresh();
}

/** Unticks every line of one list, to reuse a packing list for the next day out. */
export async function resetList(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const db = getDb();
  const shootId = str(form, "shootId");
  const list = str(form, "list");
  const ticked = (await readShoots(db)).items.filter((r) => r.values.shootId === shootId && r.values.list === list && r.values.doneAt);
  if (ticked.length) await db.updateRows(shootItems, ticked.map((record) => ({ record, changes: { doneAt: null, doneBy: null } })));
  refresh();
}

/**
 * "→ Content card" on a shot that's in the can: makes an In progress card on the Content flow board (the
 * edit queue) with the shot's text as its title, and links the two.
 */
export async function shotToCard(form: FormData): Promise<void> {
  const user = await getCurrentUser("marketing.edit");
  if (!user) return;
  const db = getDb();
  const { shoots: all, items } = await readShoots(db);
  const item = items.find((r) => r.values.id === str(form, "id"));
  if (!item || item.values.cardId) return;
  const shoot = all.find((r) => r.values.id === item.values.shootId)?.values;
  const text = String(item.values.text);
  const { kind, title } = parseShot(text);
  const cards = await readCards(db);
  const id = nextId("C", cards.map((r) => String(r.values.id)));
  const fullTitle = kind ? `${kind.toUpperCase()} | ${title}` : text;
  await db.appendRows(contentCards, [{
    id,
    title: fullTitle.slice(0, 500),
    type: typeFromTitle(fullTitle) ?? "Other",
    stage: "In progress",
    owner: user.email,
    details: shoot ? `Shot at ${shoot.name}${shoot.date ? ` (${shoot.date})` : ""}${item.values.group ? `, scene: ${item.values.group}` : ""}.` : null,
    createdAt: today(),
    createdBy: user.email,
    updatedAt: today(),
    updatedBy: user.email,
  }]);
  await db.updateFields(shootItems, item, { cardId: id });
  refresh();
}
