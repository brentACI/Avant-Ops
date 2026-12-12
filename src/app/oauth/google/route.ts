import { connection } from "next/server";
import { baseUrl, googleEmail, NotSetUpError, signingKey } from "@/lib/mcp/config";
import { errorPage } from "@/lib/mcp/http";
import { errorRedirect, finishAuthorize, OAuthError, readState } from "@/lib/mcp/oauth";
import { phoneErrorUrl, phoneReturnUrl, phoneSessionsOn, readPhoneState } from "@/lib/phone/auth";
import { userForEmail } from "@/lib/user";

/**
 * Google sends the person back here, both from Claude's connector sign-in and from the iPhone app's.
 * Claude gets a one-time code if their Avant role allows the desk; the app gets one if they have an
 * active Avant HQ account.
 */
export async function GET(req: Request) {
  await connection(); // per request, never prerendered
  const q = new URL(req.url).searchParams;
  const base = baseUrl(req);
  let key: string;
  try {
    key = await signingKey();
  } catch (e) {
    return errorPage("Can't sign in yet", e instanceof Error ? e.message : String(e));
  }
  const phone = phoneSessionsOn() ? readPhoneState(q.get("state"), key) : null;
  if (phone) {
    if (q.get("error")) return Response.redirect(phoneErrorUrl("Google sign-in was cancelled."), 302);
    try {
      const email = await googleEmail(String(q.get("code") ?? ""), base);
      const user = await userForEmail(email);
      if (!user?.can("home")) return Response.redirect(phoneErrorUrl(`${email} doesn't have an active Avant HQ account. Ask an admin to add it under Users.`), 302);
      return Response.redirect(phoneReturnUrl(email, phone.cc, key), 302);
    } catch (e) {
      return Response.redirect(phoneErrorUrl(e instanceof Error ? e.message : String(e)), 302);
    }
  }
  let st;
  try {
    st = readState(q.get("state"), key);
  } catch (e) {
    return errorPage("Sign-in expired", e instanceof Error ? e.message : "Start again from Claude.");
  }
  if (q.get("error")) return Response.redirect(errorRedirect(st, "access_denied", "Google sign-in was cancelled."), 302);
  try {
    const email = await googleEmail(String(q.get("code") ?? ""), base);
    const user = await userForEmail(email);
    if (!user?.can("home")) return errorPage("No Avant HQ access", `${email} doesn't have an active Avant HQ account. Ask an admin to add it under Users.`, 403);
    return Response.redirect(finishAuthorize(st, email, key, base), 302);
  } catch (e) {
    if (e instanceof OAuthError || e instanceof NotSetUpError) return errorPage("Can't connect Claude", e.message);
    return errorPage("Sign-in failed", e instanceof Error ? e.message : String(e), 403);
  }
}
