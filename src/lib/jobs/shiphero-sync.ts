/**
 * ShipHero PO sync (roadmap 20, read only there): for each open PO that was sent to ShipHero, reads the
 * PO back and brings the app up to date: US units received (lines become Received when everything is
 * in), and the tracking number and receipt on the PO timeline. Nothing is written to ShipHero.
 */
import { poLines } from "@/schema/db";
import type { SheetsDb } from "../sheets";
import { saveRecordEdits } from "../records";
import { fetchShipheroPo, receiveFromShiphero } from "../shiphero-po";
import { addPoEvent, eventsFor, readPoEvents } from "../po-timeline";

type Graphql = <T>(query: string, variables?: Record<string, unknown>) => Promise<T>;

export async function syncShipheroPos(db: SheetsDb, gql: Graphql, opts: { by: string; today: string; poNumber?: string }): Promise<string> {
  const all = await db.readTable(poLines);
  const open = all.filter((r) => r.values.shipheroPo && r.values.status !== "Closed" && r.values.status !== "Canceled" && (!opts.poNumber || r.values.poNumber === opts.poNumber));
  const byPo = new Map<string, typeof open>();
  for (const r of open) byPo.set(String(r.values.poNumber), [...(byPo.get(String(r.values.poNumber)) ?? []), r]);
  if (!byPo.size) return opts.poNumber ? `PO ${opts.poNumber} has no open lines in ShipHero.` : "No open POs in ShipHero.";
  const events = await readPoEvents(db).catch(() => []);
  const notes: string[] = [];
  const problems: string[] = [];
  for (const [po, lines] of byPo) {
    try {
      const sh = await fetchShipheroPo(String(lines[0].values.shipheroPo), gql);
      const edits = receiveFromShiphero(lines.map((l) => ({ rowKey: String(l.values.lineId), values: l.values })), sh, opts.today);
      const mine = eventsFor(events, po);
      if (edits.length) {
        const byKey = new Map(lines.map((l) => [String(l.values.lineId), l]));
        await saveRecordEdits(
          db,
          opts.by,
          poLines,
          edits.map((e) => ({ record: byKey.get(e.rowKey)!, changes: { ...e.changes, lastUpdated: opts.today, updatedBy: opts.by } })),
          "PO",
        );
        const units = edits.reduce((s, e) => s + Number(e.changes.usReceived) - Number(byKey.get(e.rowKey)!.values.usReceived ?? 0), 0);
        const allIn = lines.every((l) => edits.find((e) => e.rowKey === String(l.values.lineId))?.changes.status === "Received" || l.values.status === "Received");
        await addPoEvent(db, { poNumber: po, step: allIn ? "Received" : "Note", date: opts.today, amount: null, currency: "", fees: null, tracking: "", note: `ShipHero: ${units.toLocaleString("en-US")} more unit${units === 1 ? "" : "s"} received at the US warehouse${allIn ? ", everything is in" : ""}.`, by: opts.by });
        notes.push(`PO ${po}: ${units} units received${allIn ? " (all in)" : ""}`);
      }
      if (sh.tracking && !mine.some((e) => e.tracking === sh.tracking)) {
        await addPoEvent(db, { poNumber: po, step: "Shipped", date: opts.today, amount: null, currency: "", fees: null, tracking: sh.tracking, note: "Tracking from ShipHero.", by: opts.by });
        notes.push(`PO ${po}: tracking ${sh.tracking}`);
      }
    } catch (e) {
      problems.push(`PO ${po}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const head = `Checked ${byPo.size} PO${byPo.size === 1 ? "" : "s"} in ShipHero.`;
  const body = notes.length ? ` ${notes.join("; ")}.` : " Nothing new.";
  if (problems.length) throw new Error(`${head}${body} Problems: ${problems.join("; ")}`);
  return head + body;
}
