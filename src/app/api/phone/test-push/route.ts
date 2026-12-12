import { connection } from "next/server";
import { getDb } from "@/lib/sheets";
import { runDigests } from "@/lib/phone/digest";
import { json, withPhone } from "@/lib/phone/api";

/** POST: sends this phone its digest now ("Send a test now" on the Notifications screen). */
export async function POST(req: Request) {
  await connection();
  return withPhone(req, async (caller) => json({ result: await runDigests(getDb(), { force: { deviceIds: [caller.deviceId] } }) }));
}
