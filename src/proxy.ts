import { NextResponse, type NextRequest } from "next/server";

/**
 * On the Claude connector service (MCP_ONLY=1, no IAP in front), only the connector's own paths
 * answer, plus ShipHero's signed webhook (instant PO receipts; it checks its own signature).
 * Every page, file and server action of the app is a plain 404 there.
 */
const CONNECTOR_PATHS = [/^\/api\/mcp$/, /^\/oauth\/(register|authorize|google|token)$/, /^\/\.well-known\/oauth-(protected-resource|authorization-server)(\/.*)?$/, /^\/api\/shiphero\/webhook$/];

export function proxy(req: NextRequest) {
  if (process.env.MCP_ONLY !== "1") return NextResponse.next();
  if (CONNECTOR_PATHS.some((r) => r.test(req.nextUrl.pathname))) return NextResponse.next();
  return new NextResponse("Not found", { status: 404 });
}
