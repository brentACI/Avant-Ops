import { connection } from "next/server";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { getShopify } from "@/lib/services";
import { products } from "@/schema/db";
import { cogsMap, dealSkus, fetchRoyaltyLines, periodRange, readDeals, royaltyReport, statementCsv } from "@/lib/licensing";
import { todayIso } from "@/lib/forms";

/** A royalty statement for one deal and period, as CSV (opens in Sheets or Excel; send it to the licensor). */
export async function GET(req: Request) {
  await connection();
  const user = await getCurrentUser("finance.view");
  if (!user) return new Response("Your role doesn't include Finance.", { status: 403 });
  const url = new URL(req.url);
  const db = getDb();
  const [deals, prods] = await Promise.all([readDeals(db), db.readTableIfExists(products)]);
  const deal = deals.find((d) => d.id === url.searchParams.get("id"));
  if (!deal) return new Response("Deal not found", { status: 404 });
  const period = periodRange(url.searchParams.get("period") ?? undefined, todayIso());
  const lines = await fetchRoyaltyLines(getShopify(), period.from, period.to, dealSkus(deal, prods.map((p) => String(p.values.sku ?? ""))));
  const [r] = royaltyReport([deal], lines, cogsMap(prods.map((p) => p.values)));
  const name = `Royalty ${deal.licensor} ${period.label}`.replace(/[^\w .-]+/g, "");
  return new Response(statementCsv(r, period), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"`, "Cache-Control": "private, no-store" },
  });
}
