/** Wires My Gmail to the app's stores: which threads the CS desk owns, and the auto-archive setting. */
import type { SheetsDb } from "./sheets";
import type { CsMail } from "./cs/gmail";
import type { AskJson } from "./cs/claude";
import { readSettings } from "./records";
import { readTickets } from "./cs/store";
import { isHidden } from "./cs/triage";
import { syncMyGmail } from "./my-gmail";
import { makeVendorLane } from "./po-suggest";

export async function runMyGmail(db: SheetsDb, mail: CsMail, ask: AskJson): Promise<string> {
  const [tickets, { values }] = await Promise.all([readTickets(db), readSettings(db)]);
  const csThreads = new Set(tickets.filter((t) => !isHidden(t) && t.threadId).map((t) => String(t.threadId)));
  return syncMyGmail({ db, mail, ask, csThreads, autoArchive: /^y/i.test(values["myGmail.autoArchive"] ?? ""), vendorLane: makeVendorLane(db, ask) });
}
