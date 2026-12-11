import type { NextRequest } from "next/server";
import { products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { buildLabels, isLabelType } from "@/lib/labels";
import { labelDownload } from "@/lib/label-pdf";
import { dateInZone, reportTimeZone } from "@/lib/reports";

/** Label PDFs: one PDF for one label, or a .zip with a separate PDF per label (old script's file names). */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser("labels.edit");
  if (!user) return new Response("No access. Ask an Avant Ops admin.", { status: 403 });
  const type = req.nextUrl.searchParams.get("type");
  if (!isLabelType(type)) return new Response("Unknown label type.", { status: 400 });
  const skus = req.nextUrl.searchParams.getAll("sku");
  const rows = await getDb().readTable(products);
  const chosen = skus.map((s) => rows.find((r) => r.values.sku === s)?.values).filter((v) => !!v);
  const { labels } = buildLabels(type, chosen);
  if (!labels.length) return new Response("None of the chosen products has the barcode this label needs.", { status: 404 });
  const { body, fileName, contentType } = await labelDownload(type, labels, dateInZone(new Date(), reportTimeZone()));
  const ascii = fileName.replace(/[^\w .,()+-]/g, "_");
  return new Response(Buffer.from(body), {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "no-store",
    },
  });
}
