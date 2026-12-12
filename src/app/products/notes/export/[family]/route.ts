import { connection } from "next/server";
import { zipSync, strToU8 } from "fflate";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { getFiles } from "@/lib/services";
import { products } from "@/schema/db";
import { notePhotos, notesMarkdown, photoFileName, readProductNotes, skuFamily } from "@/lib/product-notes";

/**
 * A family's notes for reprocessing (Claude or elsewhere): a zip with notes.md and every photo in photos/,
 * or ?format=md for the Markdown alone.
 */
export async function GET(req: Request, { params }: RouteContext<"/products/notes/export/[family]">) {
  await connection();
  const user = await getCurrentUser("products.view");
  if (!user) return new Response("Your role doesn't include products.", { status: 403 });
  const family = decodeURIComponent((await params).family);
  const db = getDb();
  const [notes, prods] = await Promise.all([readProductNotes(db, family), db.readTableIfExists(products)]);
  const names = [...new Set(prods.filter((p) => skuFamily(String(p.values.sku ?? "")) === family).map((p) => String(p.values.name ?? "")).filter(Boolean))].slice(0, 6);
  const md = notesMarkdown(family, names, notes.map((r) => r.values));
  const base = `Avant ${family} notes ${new Date().toISOString().slice(0, 10)}`;
  if (new URL(req.url).searchParams.get("format") === "md") {
    return new Response(md, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `attachment; filename="${base}.md"` } });
  }
  const files: Record<string, Uint8Array> = { "notes.md": strToU8(md) };
  const store = getFiles();
  const missing: string[] = [];
  for (const p of notes.flatMap((r) => notePhotos(r.values))) {
    try {
      if (!store) throw new Error("no storage");
      files[`photos/${photoFileName(p)}`] = new Uint8Array((await store.get(p)).data);
    } catch {
      missing.push(p);
    }
  }
  if (missing.length) files["notes.md"] = strToU8(`${md}\n\n_Photos not found: ${missing.join(", ")}_\n`);
  return new Response(new Uint8Array(zipSync(files, { level: 0 })), {
    headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${base}.zip"`, "Cache-Control": "private, no-store" },
  });
}
