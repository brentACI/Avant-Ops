import { NextResponse, type NextRequest } from "next/server";

/**
 * On the Claude connector service (MCP_ONLY=1, no IAP in front), only the connector's own paths
 * answer, plus ShipHero's signed webhook (instant PO receipts; it checks its own signature) and the
 * 17TRACK webhook (live package tracking; it checks its own secret).
 *
 * The iPhone app (roadmap 28) also lives there: its sign-in paths answer to anyone, and every other
 * page, file and server action answers only to a request carrying a validly signed phone session
 * (the app's cookie or Bearer token). The page itself then checks that the phone wasn't signed out
 * and what the person's roles allow, exactly as behind IAP. Anyone else still gets a plain 404.
 */
const CONNECTOR_PATHS = [/^\/api\/mcp$/, /^\/oauth\/(register|authorize|google|token)$/, /^\/\.well-known\/oauth-(protected-resource|authorization-server)(\/.*)?$/, /^\/api\/shiphero\/webhook$/, /^\/api\/tracking\/17track$/];
const PHONE_PUBLIC = [/^\/phone\/(signin|signed-out)$/, /^\/api\/phone\/session$/];

async function signedPhoneSession(req: NextRequest): Promise<boolean> {
  const [{ phoneSessionsOn, readSession, tokenFrom }, { signingKey }] = await Promise.all([import("@/lib/phone/auth"), import("@/lib/mcp/config")]);
  if (!phoneSessionsOn()) return false;
  const token = tokenFrom(req.headers);
  if (!token) return false;
  const key = await signingKey().catch(() => null);
  return !!key && !!readSession(token, key);
}

export async function proxy(req: NextRequest) {
  if (process.env.MCP_ONLY !== "1") return NextResponse.next();
  const path = req.nextUrl.pathname;
  if (CONNECTOR_PATHS.some((r) => r.test(path))) return NextResponse.next();
  const { phoneSessionsOn } = await import("@/lib/phone/auth");
  if (phoneSessionsOn() && PHONE_PUBLIC.some((r) => r.test(path))) return NextResponse.next();
  if (await signedPhoneSession(req)) return NextResponse.next();
  // A page opened in the app after its session ended: the app sees this address and shows Sign in.
  if (phoneSessionsOn() && req.method === "GET" && (req.headers.get("user-agent") ?? "").includes("AvantHQ-iOS")) {
    return NextResponse.redirect(new URL("/phone/signed-out", req.url), 302);
  }
  return new NextResponse("Not found", { status: 404 });
}
