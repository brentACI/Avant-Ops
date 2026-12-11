import type { NextRequest } from "next/server";
import { products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { otwFileName, otwUploadRows, SHIPHERO_HEADERS, toCsv } from "@/lib/labels";

/** The ShipHero upload as a CSV download. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser("labels.edit");
  if (!user) return new Response("No access. Ask an Avant Ops admin.", { status: 403 });
  const skus = req.nextUrl.searchParams.getAll("sku");
  const rows = await getDb().readTable(products);
  const chosen = skus.map((s) => rows.find((r) => r.values.sku === s)?.values).filter((v) => !!v);
  const { rows: out } = otwUploadRows(chosen);
  const name = otwFileName(skus).replace(/[^\w .,+-]/g, "_");
  return new Response(toCsv([SHIPHERO_HEADERS, ...out]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
