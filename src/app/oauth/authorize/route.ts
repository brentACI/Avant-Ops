import { connection } from "next/server";
import { baseUrl, googleClientId, NotSetUpError, signingKey } from "@/lib/mcp/config";
import { errorPage } from "@/lib/mcp/http";
import { OAuthError, startAuthorize } from "@/lib/mcp/oauth";

/** Claude sends the person here; we send them on to Google sign-in. */
export async function GET(req: Request) {
  await connection(); // per request, never prerendered
  try {
    const url = startAuthorize(new URL(req.url).searchParams, await signingKey(), googleClientId(), baseUrl(req));
    return Response.redirect(url, 302);
  } catch (e) {
    if (e instanceof OAuthError || e instanceof NotSetUpError) return errorPage("Can't connect Claude yet", e.message);
    console.error("connector authorize", e);
    return errorPage("Something went wrong", "Try again from Claude.", 500);
  }
}
