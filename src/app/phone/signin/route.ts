import { connection } from "next/server";
import { baseUrl, googleClientId, NotSetUpError, signingKey } from "@/lib/mcp/config";
import { errorPage } from "@/lib/mcp/http";
import { PhoneAuthError, phoneSessionsOn, phoneSignInUrl } from "@/lib/phone/auth";

/** The iPhone app opens this in Apple's sign-in sheet; we send the person on to Google (src/lib/phone/auth.ts). */
export async function GET(req: Request) {
  await connection(); // per request, never prerendered
  if (!phoneSessionsOn()) return new Response("Not found", { status: 404 });
  try {
    const q = new URL(req.url).searchParams;
    return Response.redirect(phoneSignInUrl(q.get("challenge"), await signingKey(), googleClientId(), baseUrl(req)), 302);
  } catch (e) {
    if (e instanceof PhoneAuthError || e instanceof NotSetUpError) return errorPage("Can't sign in yet", e.message);
    console.error("phone signin", e);
    return errorPage("Something went wrong", "Close this and tap Sign in again.", 500);
  }
}
