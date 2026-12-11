import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { logChanges } from "@/lib/changelog";
import { settings } from "@/schema/db";
import { publicOrigin, qbConnect, qbRedirectUri } from "@/lib/quickbooks";

const STATE_COOKIE = "avant_qb_state";

/** Intuit sends the admin back here with a code and the company id; the tokens go to Secret Manager. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (q: string) => Response.redirect(new URL(`/settings/connections?${q}`, publicOrigin(req)), 303);
  const fail = (msg: string) => back(`qbError=${encodeURIComponent(msg)}`);
  const user = await getCurrentUser("settings.edit");
  if (!user) return fail("Only admins can connect QuickBooks.");
  const jar = await cookies();
  const expected = jar.get(STATE_COOKIE)?.value;
  jar.delete({ name: STATE_COOKIE, path: "/api/quickbooks" });
  if (url.searchParams.get("error")) return fail(`Intuit said: ${url.searchParams.get("error")}`);
  const state = url.searchParams.get("state");
  if (!expected || !state || state !== expected) return fail("The sign-in link expired. Click Connect QuickBooks again.");
  const code = url.searchParams.get("code") ?? "";
  const realm = url.searchParams.get("realmId") ?? "";
  try {
    await qbConnect(code, realm, qbRedirectUri(publicOrigin(req)));
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
  await logChanges(getDb(), user.email, settings, "connection:quickbooks", { QuickBooks: "(not connected)" }, { QuickBooks: "(connected)" }).catch(() => undefined);
  return back("qbOk=1");
}
