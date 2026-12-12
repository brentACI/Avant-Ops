import { connection } from "next/server";
import { NotSetUpError, signingKey } from "@/lib/mcp/config";
import { getDb } from "@/lib/sheets";
import { userForEmail } from "@/lib/user";
import { PhoneAuthError, phoneSessionsOn, redeemPhoneCode, sessionToken } from "@/lib/phone/auth";
import { addDevice, signOutDevice } from "@/lib/phone/devices";
import { fail, json, withPhone } from "@/lib/phone/api";

/**
 * POST: the app trades its one-time sign-in code (plus its PKCE secret) for a session token, and the
 * phone gets a row in Phone Devices. Body: { code, verifier, name, model, appVersion }.
 */
export async function POST(req: Request) {
  await connection();
  if (!phoneSessionsOn()) return fail("Not found", 404);
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("Send JSON.");
  }
  try {
    const key = await signingKey();
    const email = redeemPhoneCode(body.code, body.verifier, key);
    const user = await userForEmail(email);
    if (!user?.can("home")) return fail(`${email} doesn't have an active Avant HQ account.`, 403);
    const id = await addDevice(getDb(), email, { name: body.name, model: body.model, appVersion: body.appVersion });
    return json({ token: sessionToken(email, id, key), email, name: user.name ?? email.split("@")[0], deviceId: id });
  } catch (e) {
    if (e instanceof PhoneAuthError || e instanceof NotSetUpError) return fail(e.message, 400);
    console.error("phone session", e);
    return fail("Couldn't finish signing in. Try again.", 500);
  }
}

/** DELETE: Sign out on the phone. The token stops working everywhere right away. */
export async function DELETE(req: Request) {
  await connection();
  return withPhone(req, async (caller, user) => {
    await signOutDevice(getDb(), caller.deviceId, user.email);
    return json({ ok: true });
  });
}
