import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { products } from "@/schema/db";
import { skuFamily } from "@/lib/product-notes";
import { drivePdfFetcher, driveLister, familyDocs, folderIdOf, latestPublished, pickSpec, specFilename } from "@/lib/production-docs";
import { productionPackage } from "@/lib/production-package";

/** "Download production package": the family's production specifications PDF plus every active SKU's barcodes. */
export async function GET(_req: Request, ctx: RouteContext<"/products/[sku]/package">) {
  const user = await getCurrentUser("products.view");
  if (!user) return new Response("Not allowed", { status: 403 });
  const { sku } = await ctx.params;
  const family = skuFamily(decodeURIComponent(sku));
  const db = getDb();
  const [{ values: settings }, rows] = await Promise.all([readSettings(db), db.readTable(products)]);
  const family_ = rows.map((r) => r.values).filter((p) => skuFamily(String(p.sku ?? "")) === family && !["Discontinued", "Concept"].includes(String(p.status ?? "")));
  let spec: { filename: string; content: Uint8Array } | null = null;
  const root = folderIdOf(settings["products.docsFolder"] ?? "");
  if (root) {
    try {
      const docs = await familyDocs(root, family, driveLister());
      const send = latestPublished(docs.files) ?? pickSpec(docs.files);
      if (send) spec = { filename: send.mimeType === "application/pdf" ? send.name.replace(/(\.pdf)?$/i, ".pdf") : specFilename(send), content: await drivePdfFetcher()(send) };
    } catch {
      /* barcodes alone still help */
    }
  }
  const pkg = await productionPackage(family, spec, family_);
  return new Response(new Uint8Array(pkg.content), {
    headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(pkg.filename)}` },
  });
}
