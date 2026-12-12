import { connection } from "next/server";
import { signingKey } from "@/lib/mcp/config";
import { getDb } from "@/lib/sheets";
import { sessionToken, shouldRenew } from "@/lib/phone/auth";
import { touchDevice } from "@/lib/phone/devices";
import { json, withPhone } from "@/lib/phone/api";
import { navData, notifications } from "@/lib/nav-data";
import { isOwner } from "@/lib/my-gmail";
import { getDeskMail } from "@/lib/services";

/**
 * The app calls this when it opens or comes back to the front: who's signed in, the red count for the
 * icon badge, the to-do list by section, and (once a month) a fresh session token so a phone in daily
 * use never has to sign in again. A 401 here means the app shows Sign in.
 */
export async function GET(req: Request) {
  await connection();
  return withPhone(req, async (caller, user) => {
    const q = new URL(req.url).searchParams;
    await touchDevice(getDb(), caller.deviceId, { appVersion: q.get("v") }).catch(() => undefined);
    const mailbox = (() => {
      try {
        return getDeskMail().mailbox;
      } catch {
        return "";
      }
    })();
    const nav = await navData(user, { ownsGmail: isOwner(user.email, mailbox) }).catch(() => null);
    const token = shouldRenew(caller.session) ? sessionToken(caller.email, caller.deviceId, await signingKey()) : undefined;
    return json({
      email: user.email,
      name: user.name ?? user.email.split("@")[0],
      roles: user.roles,
      badge: nav?.total ?? 0,
      todo: nav ? notifications(nav.items).map((g) => ({ section: g.section, rows: g.rows })) : [],
      canNotes: user.can("products.edit"),
      ...(token ? { token } : {}),
    });
  });
}
