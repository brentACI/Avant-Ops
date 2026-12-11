import { connection } from "next/server";
import { baseUrl, googleEmail, NotSetUpError, signingKey } from "@/lib/mcp/config";
import { errorPage } from "@/lib/mcp/http";
import { errorRedirect, finishAuthorize, OAuthError, readState } from "@/lib/mcp/oauth";
import { userForEmail } from "@/lib/user";

/** Google sends the person back here; if their Avant role allows the desk, Claude gets a one-time code. */
export async function GET(req: Request) {
  await connection(); // per request, never prerendered
  const q = new URL(req.url).searchParams;
  const base = baseUrl(req);
  let st;
  try {
    st = readState(q.get("state"), await signingKey());
  } catch (e) {
    return errorPage("Sign-in expired", e instanceof Error ? e.message : "Start again from Claude.");
  }
  if (q.get("error")) return Response.redirect(errorRedirect(st, "access_denied", "Google sign-in was cancelled."), 302);
  try {
    const email = await googleEmail(String(q.get("code") ?? ""), base);
    const user = await userForEmail(email);
    if (!user?.can("cs.view")) return errorPage("No desk access", `${email} doesn't have customer service access in Avant HQ. Ask an admin to add it under Users.`, 403);
    return Response.redirect(finishAuthorize(st, email, await signingKey(), base), 302);
  } catch (e) {
    if (e instanceof OAuthError || e instanceof NotSetUpError) return errorPage("Can't connect Claude", e.message);
    return errorPage("Sign-in failed", e instanceof Error ? e.message : String(e), 403);
  }
}
