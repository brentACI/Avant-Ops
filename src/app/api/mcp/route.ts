/**
 * The Claude connector (remote MCP server) for Avant HQ: the customer service desk and the other sections. Claude calls this with the
 * access token from the connector's Google sign-in. See src/lib/mcp/ and docs/SETUP.md §12.
 */
import { baseUrl, NotSetUpError, signingKey } from "@/lib/mcp/config";
import { bearerEmail } from "@/lib/mcp/oauth";
import { handleMcp } from "@/lib/mcp/server";
import { userForEmail } from "@/lib/user";
import { deskDeps, getAsk, jobDeps } from "@/lib/services";

function unauthorized(req: Request, detail = "Sign in to Avant HQ from Claude's connector settings.") {
  const meta = `${baseUrl(req)}/.well-known/oauth-protected-resource`;
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message: detail } },
    { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${meta}", error="invalid_token"` } },
  );
}

export async function POST(req: Request) {
  let key: string;
  try {
    key = await signingKey();
  } catch (e) {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: e instanceof NotSetUpError ? e.message : "Connector not set up." } }, { status: 503 });
  }
  const email = bearerEmail(req.headers.get("authorization"), key);
  if (!email) return unauthorized(req);
  // Roles are read fresh on every call, so taking someone off the desk takes effect right away.
  const user = await userForEmail(email);
  // Anyone with an active Avant HQ account may connect; each tool then checks the area's own access.
  if (!user?.can("home")) return unauthorized(req, "This account no longer has access to Avant HQ.");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  const reply = await handleMcp(body, {
    user,
    deps: deskDeps(),
    ask: getAsk(),
    checkInbox: async () => {
      const { runJob } = await import("@/lib/jobs");
      return runJob("cs-triage", jobDeps(false), `Claude connector (${user.email})`);
    },
  });
  if (reply === null) return new Response(null, { status: 202 });
  return Response.json(reply, { headers: { "cache-control": "no-store" } });
}

// Stateless server: no server-sent event stream and no sessions to end.
export function GET() {
  return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });
}
export const DELETE = GET;
