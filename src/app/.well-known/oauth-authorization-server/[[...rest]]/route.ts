import { connection } from "next/server";
import { baseUrl } from "@/lib/mcp/config";
import { authServerMetadata } from "@/lib/mcp/oauth";

export async function GET(req: Request) {
  await connection(); // the address comes from the request
  return Response.json(authServerMetadata(baseUrl(req)), { headers: { "access-control-allow-origin": "*" } });
}
