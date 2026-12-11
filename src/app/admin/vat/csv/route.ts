import type { NextRequest } from "next/server";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { getShopify } from "@/lib/services";
import { buildVat } from "@/lib/jobs/vat-export";
import { vatFileName } from "@/lib/vat";

/** One month's VAT export as a CSV download (admins). */
export async function GET(req: NextRequest) {
  const user = (await getCurrentUser("settings.edit")) ?? (await getCurrentUser("finance.view"));
  if (!user) return new Response("No access. Ask an Avant HQ admin.", { status: 403 });
  const month = req.nextUrl.searchParams.get("month") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return new Response("Pick a month like 2026-11.", { status: 400 });
  try {
    const { csv } = await buildVat(getDb(), getShopify(), month);
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${vatFileName(month)}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return new Response(`Couldn't build the export: ${e instanceof Error ? e.message : String(e)}`, { status: 502 });
  }
}
