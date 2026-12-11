"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { saveRecordEdits } from "@/lib/records";
import { OTW_FIELDS, planOtwFill, readOtwFile, type OtwPlan } from "@/lib/otw-import";
import { products } from "@/schema/db";
import type { CellValue } from "@/schema/types";

export interface OtwImportState {
  ok: boolean;
  message: string;
  plan?: OtwPlan;
  /** The uploaded files, kept so "Apply" uses exactly what was previewed. */
  files?: { name: string; text: string }[];
}

async function readFiles(form: FormData): Promise<{ name: string; text: string }[]> {
  const kept = form.get("kept");
  if (typeof kept === "string" && kept) return JSON.parse(kept);
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  // Oldest first, so the newest file wins for a SKU in several files.
  files.sort((a, b) => a.lastModified - b.lastModified);
  const out = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
  const pasted = String(form.get("pasted") ?? "").trim();
  if (pasted) out.push({ name: "pasted rows", text: pasted });
  return out;
}

export async function otwImportAction(_prev: OtwImportState | null, form: FormData): Promise<OtwImportState> {
  const user = await getCurrentUser("products.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow editing products. Ask an Avant Ops admin." };
  try {
    const files = await readFiles(form);
    if (!files.length) return { ok: false, message: "Choose one or more OTW / ShipHero upload CSV files, or paste the rows." };
    const rows = files.flatMap((f) => readOtwFile(f.text, f.name));
    const db = getDb();
    const plan = planOtwFill(rows, await db.readTable(products));
    if (form.get("intent") !== "apply") {
      return { ok: true, message: "", plan, files };
    }
    const byRow = new Map((await db.readTable(products)).map((r) => [r.rowNumber, r]));
    const edits = plan.items.flatMap((item) => {
      const record = byRow.get(item.rowNumber);
      if (!record || String(record.values.sku) !== item.sku) return [];
      const changes: Record<string, CellValue> = { ...item.fills };
      for (const f of OTW_FIELDS) {
        if (item.conflicts[f.key] && form.get(`ow_${item.sku}_${f.key}`) === "yes") changes[f.key] = item.conflicts[f.key]!.file;
      }
      return Object.keys(changes).length ? [{ record, changes }] : [];
    });
    const fields = edits.reduce((n, e) => n + Object.keys(e.changes).length, 0);
    const { changed, warning } = await saveRecordEdits(db, user.email, products, edits);
    refresh();
    return {
      ok: !warning,
      message: warning ?? `Filled ${fields} field${fields === 1 ? "" : "s"} on ${changed} product${changed === 1 ? "" : "s"}. Each change is in that product's History.`,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
