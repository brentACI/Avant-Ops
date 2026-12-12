import { getCurrentUser } from "@/lib/user";
import { fetchShipheroProducts, shipheroProductsCsv } from "@/lib/shiphero-export";

/** Downloads ShipHero's product data (read only) as a CSV the product data import reads. */
export async function GET() {
  const user = await getCurrentUser("import");
  if (!user) return new Response("No access. Ask an Avant HQ admin.", { status: 403 });
  try {
    const { csv } = shipheroProductsCsv(await fetchShipheroProducts());
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="shiphero-products-${new Date().toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return new Response(`Couldn't read ShipHero: ${e instanceof Error ? e.message : String(e)}`, { status: 502 });
  }
}
