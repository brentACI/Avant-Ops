import { signingKey } from "@/lib/mcp/config";
import { oauthJsonError } from "@/lib/mcp/http";
import { registerClient } from "@/lib/mcp/oauth";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    return Response.json(registerClient(body, await signingKey()), { status: 201, headers: { "cache-control": "no-store" } });
  } catch (e) {
    return oauthJsonError(e);
  }
}
