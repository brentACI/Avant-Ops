import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/user";
import { publicOrigin, qbAuthorizeUrl, qbRedirectUri } from "@/lib/quickbooks";

const QB_STATE_COOKIE = "avant_qb_state";

/** "Connect QuickBooks": sends an admin to Intuit's sign-in, with a one-time state to check on return. */
export async function GET(req: Request) {
  const back = (msg: string) => Response.redirect(new URL(`/settings/connections?qbError=${encodeURIComponent(msg)}`, publicOrigin(req)), 303);
  if (!(await getCurrentUser("settings.edit"))) return back("Only admins can connect QuickBooks.");
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set(QB_STATE_COOKIE, state, { httpOnly: true, sameSite: "lax", path: "/api/quickbooks", maxAge: 15 * 60, secure: process.env.NODE_ENV === "production" });
  try {
    return Response.redirect(await qbAuthorizeUrl(state, qbRedirectUri(publicOrigin(req))), 303);
  } catch (e) {
    return back(e instanceof Error ? e.message : String(e));
  }
}
