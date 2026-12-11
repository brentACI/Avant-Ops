"use server";

import { refresh } from "next/cache";
import { inventoryInputs } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { createRecords, saveRecord } from "@/lib/records";
import type { CellValue } from "@/schema/types";

export interface InputsResult {
  ok: boolean;
  message: string;
}

/**
 * Saves pre-books (for one warehouse) and order multiples from the Inventory
 * page. Fields per SKU: `pb_<sku>` / `o_pb_<sku>` and `om_<sku>` / `o_om_<sku>`.
 */
export async function saveInventoryInputs(_prev: InputsResult | null, form: FormData): Promise<InputsResult> {
  const user = await getCurrentUser("inventory.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant Ops admin." };
  const region = form.get("region") === "nl" ? "nl" : "us";
  const preKey = region === "nl" ? "nlPreBooks" : "usPreBooks";

  const parse = (raw: FormDataEntryValue | null): CellValue | undefined => {
    const t = String(raw ?? "").trim();
    if (t === "") return null;
    const x = Number(t);
    return Number.isFinite(x) && x >= 0 ? x : undefined;
  };
  const changes = new Map<string, Record<string, CellValue>>();
  const bad: string[] = [];
  for (const key of form.keys()) {
    const m = key.match(/^(pb|om)_(.+)$/);
    if (!m) continue;
    const [, kind, sku] = m;
    const next = parse(form.get(key));
    const before = parse(form.get(`o_${key}`));
    if (next === undefined) {
      bad.push(sku);
      continue;
    }
    if (next === before) continue;
    const c = changes.get(sku) ?? {};
    c[kind === "pb" ? preKey : "orderMultiple"] = next;
    changes.set(sku, c);
  }
  if (bad.length) return { ok: false, message: `Not saved. Use whole numbers for: ${bad.join(", ")}.` };
  if (changes.size === 0) return { ok: true, message: "No changes to save." };

  try {
    const db = getDb();
    await db.ensureTables([inventoryInputs]);
    const existing = await db.readTable(inventoryInputs);
    const stamp = { updatedAt: todayIso(), updatedBy: user.email };
    const toCreate: Record<string, CellValue>[] = [];
    for (const [sku, c] of changes) {
      const rec = existing.find((r) => r.values.sku === sku);
      if (rec) await saveRecord(db, user.email, inventoryInputs, rec, { ...c, ...stamp });
      else toCreate.push({ sku, ...c, ...stamp });
    }
    if (toCreate.length) await createRecords(db, user.email, inventoryInputs, toCreate);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  refresh();
  return { ok: true, message: `Saved ${changes.size} SKU${changes.size === 1 ? "" : "s"}.` };
}
