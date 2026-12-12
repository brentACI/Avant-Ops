import { connection } from "next/server";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { readBills } from "@/lib/bills";
import { royaltyStatementPdf } from "@/lib/royalties";

/** A royalty bill's statement PDF (page 1 the payment, page 2 the reconciliation): the same file the licensor gets. */
export async function GET(_req: Request, { params }: RouteContext<"/finance/invoices/statement/[id]">) {
  await connection();
  const user = await getCurrentUser("finance.view");
  if (!user) return new Response("Your role doesn't include Finance.", { status: 403 });
  const id = decodeURIComponent((await params).id);
  const db = getDb();
  const bill = (await readBills(db)).find((b) => b.id === id && b.kind === "Royalty");
  if (!bill) return new Response("Not found", { status: 404 });
  const company = (await readSettings(db)).values["company.name"] || "Avant Climbing";
  const pdf = await royaltyStatementPdf(bill, company);
  return new Response(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="Royalty ${bill.payee} ${bill.invoiceNumber}.pdf"`.replace(/[^\x20-\x7E]/g, ""), "Cache-Control": "private, no-store" },
  });
}
