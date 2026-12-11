import { signingKey } from "@/lib/mcp/config";
import { oauthJsonError } from "@/lib/mcp/http";
import { exchange } from "@/lib/mcp/oauth";
import { userForEmail } from "@/lib/user";

export async function POST(req: Request) {
  try {
    const type = req.headers.get("content-type") ?? "";
    const form = type.includes("application/json") ? new URLSearchParams((await req.json()) as Record<string, string>) : new URLSearchParams(await req.text());
    const tokens = await exchange(form, await signingKey(), async (email) => !!(await userForEmail(email))?.can("cs.view"));
    return Response.json(tokens, { headers: { "cache-control": "no-store", pragma: "no-cache" } });
  } catch (e) {
    return oauthJsonError(e);
  }
}
