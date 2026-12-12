import { connection } from "next/server";
import { getDb } from "@/lib/sheets";
import { PRODUCT_NOTE_TOPICS, productNotes, products } from "@/schema/db";
import { skuFamily, summarize } from "@/lib/product-notes";
import { fail, json, withPhone } from "@/lib/phone/api";

/**
 * GET: products by family for the app's quick note picker (a family's colors and spare parts share one
 * notes feed), most recently noted first. Names only: no costs or vendors.
 */
export async function GET(req: Request) {
  await connection();
  return withPhone(req, async (_caller, user) => {
    if (!user.can("products.view")) return fail("Your role can't see products.", 403);
    const db = getDb();
    const [rows, notes] = await Promise.all([db.readTableIfExists(products), db.readTableIfExists(productNotes)]);
    const last = summarize(notes);
    const fam = new Map<string, { family: string; name: string; skus: string[]; status: string }>();
    for (const { values: v } of rows) {
      const sku = String(v.sku ?? "").trim();
      if (!sku) continue;
      const f = skuFamily(sku);
      const had = fam.get(f);
      if (!had) fam.set(f, { family: f, name: String(v.name ?? sku), skus: [sku], status: String(v.status ?? "") });
      else {
        had.skus.push(sku);
        if (sku === f) had.name = String(v.name ?? had.name); // the family's own SKU names it best
        if (had.status !== "Active" && v.status === "Active") had.status = "Active";
      }
    }
    const list = [...fam.values()]
      .map((x) => ({ ...x, notes: last.get(x.family)?.count ?? 0, lastNoteAt: last.get(x.family)?.lastAt ?? "" }))
      .sort((a, b) => b.lastNoteAt.localeCompare(a.lastNoteAt) || a.family.localeCompare(b.family, "en", { numeric: true }));
    return json({ families: list, topics: PRODUCT_NOTE_TOPICS, canWrite: user.can("products.edit") });
  });
}
