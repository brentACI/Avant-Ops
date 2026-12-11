import { connection } from "next/server";
import { baseUrl } from "@/lib/mcp/config";
import { protectedResourceMetadata } from "@/lib/mcp/oauth";

// Also answers /.well-known/oauth-protected-resource/api/mcp (the per-resource form).
export async function GET(req: Request) {
  await connection(); // the address comes from the request
  return Response.json(protectedResourceMetadata(baseUrl(req)), { headers: { "access-control-allow-origin": "*" } });
}
