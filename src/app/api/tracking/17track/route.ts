import { connection } from "next/server";
import { getDb } from "@/lib/sheets";
import { getSecret } from "@/lib/secrets";
import { getTrack17 } from "@/lib/services";
import { applyPush } from "@/lib/tracking";
import { parsePush, parseTrackInfo, signatureMatches, tokenMatches } from "@/lib/track17";

/**
 * 17TRACK webhook: 17TRACK posts here each time a followed number changes. It answers on the connector
 * service (no IAP in front; see src/proxy.ts), at the address shown on Settings → Connections, which
 * carries a secret derived from the API key. Only numbers HQ already follows are touched, and pushed data
 * is used only when 17TRACK's signature checks out; otherwise HQ reads the number again from 17TRACK.
 */
export async function POST(req: Request) {
  await connection();
  const key = await getSecret("track17");
  const url = new URL(req.url);
  // Same answer for a wrong address as for no route at all.
  if (!key || !tokenMatches(key, url.searchParams.get("k"))) return new Response("Not found", { status: 404 });
  const raw = await req.text();
  if (raw.length > 1_000_000) return new Response("Too large", { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ ok: false, error: "not JSON" }, { status: 400 });
  }
  const push = parsePush(body);
  if (!push) return Response.json({ ok: true, result: "ignored" });
  const client = await getTrack17();
  if (!client) return new Response("Not found", { status: 404 });
  try {
    const result = await applyPush(getDb(), client, push, signatureMatches(raw, key, req.headers.get("sign")), parseTrackInfo);
    return Response.json({ ok: true, result });
  } catch (e) {
    // A 5xx makes 17TRACK try again later.
    console.error("17TRACK webhook failed:", e instanceof Error ? e.message : e);
    return Response.json({ ok: false }, { status: 500 });
  }
}
