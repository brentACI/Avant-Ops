/** Finance tab helpers (pure): which POs still need paying, and the monthly finance checklists. */
import type { CellValue } from "@/schema/types";
import { lineTotals } from "./po";

type Values = Record<string, CellValue>;

export interface PoToPay {
  poNumber: string;
  vendor: string;
  created: string;
  status: string;
  lines: number;
  goods: number;
  shipping: number;
  landed: number;
  expected: string | null;
}

/**
 * POs that are ordered but not yet received or closed, one row per PO, oldest first. Until payments
 * are tracked on the PO (roadmap 24), this is the list of what's owed or partly owed.
 */
export function posToPay(lines: Values[]): PoToPay[] {
  const by = new Map<string, PoToPay>();
  for (const v of lines) {
    if (v.status !== "Ordered") continue;
    const n = String(v.poNumber ?? "");
    if (!n) continue;
    const t = lineTotals(v);
    const p = by.get(n) ?? { poNumber: n, vendor: String(v.vendor ?? ""), created: String(v.dateCreated ?? ""), status: "Ordered", lines: 0, goods: 0, shipping: 0, landed: 0, expected: null };
    p.lines++;
    p.goods = Math.round((p.goods + t.subtotal) * 100) / 100;
    p.shipping = Math.round((p.shipping + (Number(v.shippingCost) || 0)) * 100) / 100;
    p.landed = Math.round((p.landed + t.landed) * 100) / 100;
    if (t.expectedArrival && (!p.expected || t.expectedArrival > p.expected)) p.expected = t.expectedArrival;
    if (p.vendor !== String(v.vendor ?? "")) p.vendor = p.vendor || String(v.vendor ?? "");
    by.set(n, p);
  }
  return [...by.values()].sort((a, b) => a.created.localeCompare(b.created) || a.poNumber.localeCompare(b.poNumber));
}

/** Monthly Team Notes checklists for Finance: assigned to Finance, or a finance title. */
export function isFinanceChecklist(v: Values): boolean {
  if (v.repeats !== "Monthly" && v.repeats !== "Weekly") return false;
  return String(v.assignedRole ?? "").toLowerCase() === "finance" || /financ|bookkeep|accounting|vat/i.test(String(v.title ?? ""));
}
