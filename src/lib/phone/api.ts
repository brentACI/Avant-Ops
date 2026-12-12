/** Shared bits of the iPhone app's JSON API (/api/phone/*). */
import type { AppUser } from "@/lib/user";
import { phoneCaller, type PhoneCaller } from "./session";

export const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
export const fail = (message: string, status = 400) => json({ error: message }, status);

/** Runs `fn` for a signed-in phone whose person still has an active account; 401 otherwise (the app then shows Sign in). */
export async function withPhone(req: Request, fn: (caller: PhoneCaller, user: AppUser) => Promise<Response>): Promise<Response> {
  // The app's own screens send the Bearer header. The web view's cookie doesn't count here, so a page
  // can never call these on someone's behalf.
  if (!/^Bearer\s/i.test(req.headers.get("authorization") ?? "")) return fail("Signed out. Sign in again.", 401);
  const caller = await phoneCaller(req.headers).catch(() => null);
  if (!caller) return fail("Signed out. Sign in again.", 401);
  const { userForEmail } = await import("@/lib/user");
  const user = await userForEmail(caller.email);
  if (!user?.can("home")) return fail("This account no longer has access to Avant HQ.", 401);
  try {
    return await fn(caller, user);
  } catch (e) {
    console.error("phone api", e);
    return fail(e instanceof Error ? e.message : String(e), 500);
  }
}
