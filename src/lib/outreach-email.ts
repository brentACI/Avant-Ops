/** Bulk outreach emails (Brent, 2026-12-11): one Gmail draft per shop, with its buyer's first name filled in. */
import type { CellValue } from "@/schema/types";

export const firstName = (buyer: CellValue | undefined) => {
  const w = String(buyer ?? "").trim().split(/\s+/)[0] ?? "";
  return w && /[a-z]/i.test(w) ? w.replace(/[,;:]+$/, "") : "there";
};

/** Fills {first_name}, {name} (buyer's full name) and {shop} in a template. */
export function fillTemplate(t: string, shop: Record<string, CellValue>): string {
  return t
    .replace(/\{\s*first_name\s*\}/gi, firstName(shop.buyer))
    .replace(/\{\s*name\s*\}/gi, String(shop.buyer ?? "").trim() || "there")
    .replace(/\{\s*shop\s*\}/gi, String(shop.name ?? "").trim());
}

/** First email address in the shop's buyer/store email cell. */
export const shopEmail = (shop: Record<string, CellValue>) => (String(shop.email ?? "").match(/[^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+/) ?? [""])[0];
