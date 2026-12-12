import { connection } from "next/server";
import { getDb } from "@/lib/sheets";
import { setPushToken } from "@/lib/phone/devices";
import { fail, json, withPhone } from "@/lib/phone/api";

/** POST { pushToken, env: "production" | "sandbox", appVersion }: the phone's Apple push address, for the digests. */
export async function POST(req: Request) {
  await connection();
  return withPhone(req, async (caller) => {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const token = String(b.pushToken ?? "");
    if (!token) return fail("No push token.");
    await setPushToken(getDb(), caller.deviceId, token, b.env === "sandbox" ? "sandbox" : "production", { appVersion: b.appVersion });
    return json({ ok: true });
  });
}
