"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { saveRecords } from "@/lib/records";
import { websiteFromEmail } from "@/lib/vendor-sites";
import { vendors } from "@/schema/db";

export interface FillResult {
  ok: boolean;
  message: string;
}

/**
 * Fills blank vendor websites from their email domains (company domains only; Gmail, QQ, 163 etc. are
 * skipped). Never overwrites a website that's already there. Each fill is logged.
 */
export async function fillWebsitesAction(): Promise<FillResult> {
  const user = await getCurrentUser("vendors.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow changing vendors." };
  try {
    const db = getDb();
    const rows = await db.readTable(vendors);
    const blank = rows.filter((r) => !String(r.values.website ?? "").trim());
    let changed = 0;
    // One bulk write per distinct value keeps it to a few requests.
    const byUrl = new Map<string, typeof rows>();
    for (const r of blank) {
      const url = websiteFromEmail(r.values.email);
      if (url) byUrl.set(url, [...(byUrl.get(url) ?? []), r]);
    }
    for (const [url, recs] of byUrl) {
      const res = await saveRecords(db, user.email, vendors, recs, { website: url });
      changed += res.changed;
    }
    refresh();
    const skipped = blank.length - changed;
    return {
      ok: true,
      message: `Filled ${changed} website${changed === 1 ? "" : "s"} from email domains.${skipped ? ` ${skipped} left blank (no email, or a free mail address like Gmail/QQ/163).` : ""} Check them; some may be mail-only domains.`,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
