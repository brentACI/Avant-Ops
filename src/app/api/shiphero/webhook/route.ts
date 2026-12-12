/**
 * ShipHero's "PO Update" webhook: instant PO receipts (src/lib/shiphero-webhook.ts). Public on the
 * connector service; every call must carry ShipHero's signature, checked before anything else.
 */
import { connection } from "next/server";
import { jobRuns } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getSecret, clearSecretCache } from "@/lib/secrets";
import { shipheroGraphql } from "@/lib/shiphero";
import { syncShipheroPos } from "@/lib/jobs/shiphero-sync";
import { handlePoWebhook, KeyedQueue, MAX_BODY_BYTES, RecentIds } from "@/lib/shiphero-webhook";
import { todayIso } from "@/lib/forms";
import { reportTimeZone } from "@/lib/reports";

const recent = new RecentIds();
const queue = new KeyedQueue();

/** ShipHero checks the address with a HEAD request when the webhook is registered. */
export async function HEAD() {
  await connection();
  return new Response(null, { status: 200 });
}

export async function POST(req: Request) {
  await connection();
  // Refuse an oversized body before reading it (the handler checks the real size too).
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return Response.json({ error: "Too large" }, { status: 413 });
  const raw = await req.text();
  const db = getDb();
  const r = await handlePoWebhook(raw, req.headers, {
    db,
    secret: async (fresh) => {
      if (fresh) clearSecretCache("shipheroWebhook");
      return getSecret("shipheroWebhook");
    },
    sync: (poNumber) => syncShipheroPos(db, (q, v) => shipheroGraphql(q, v), { by: "ShipHero (instant)", today: todayIso(reportTimeZone()), poNumber }),
    log: async (status, summary, seconds) => {
      await db.ensureTables([jobRuns]);
      await db.appendRows(jobRuns, [{ startedAt: new Date().toISOString(), job: "shiphero-po-sync", trigger: "ShipHero webhook", status, seconds: Math.round(seconds * 10) / 10, summary: summary.slice(0, 2000) }]);
    },
    recent,
    queue,
  }).catch((e) => ({ status: 503, body: { error: "Couldn't handle it yet" }, note: `error: ${e instanceof Error ? e.message : String(e)}` }));
  console.log(`[shiphero-webhook] ${r.status} ${r.note}`);
  return Response.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
