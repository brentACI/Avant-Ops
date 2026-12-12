/**
 * ShipHero public API (US warehouse). Brent, 2026-12-11: a light touch. The app only creates and reads
 * purchase orders there (roadmap 20) and NEVER writes product data. Keep every mutation in this file
 * to purchase orders.
 *
 * Auth: an access token (a JWT, about 28 days) plus a refresh token, both in Settings → Connections.
 * When the access token is missing, expired or about to expire, the app trades the refresh token for a
 * new one and saves it, so nobody has to paste a token every month.
 */
import { getSecret, setSecret } from "./secrets";

const API = "https://public-api.shiphero.com";
const RENEW_BEFORE_MS = 2 * 86_400_000;

type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface ShipHeroDeps {
  get: (id: "shipheroAccess" | "shipheroRefresh") => Promise<string | null>;
  save: (value: string) => Promise<void>;
  fetch: Fetcher;
  now?: () => number;
}

const defaults = (): ShipHeroDeps => ({
  get: getSecret,
  save: (v) => setSecret("shipheroAccess", v),
  fetch: (url, init) => fetch(url, init),
});

/** When a JWT expires (ms), or null if it can't be read. */
export function jwtExpiry(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")) as { exp?: number };
    return typeof payload.exp === "number" ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export async function shipheroConfigured(deps: Pick<ShipHeroDeps, "get"> = defaults()): Promise<boolean> {
  return Boolean((await deps.get("shipheroAccess")) || (await deps.get("shipheroRefresh")));
}

/** A working access token, renewed with the refresh token when needed. Returns whether it was renewed. */
export async function shipheroToken(deps: ShipHeroDeps = defaults()): Promise<{ token: string; renewed: boolean; expiresAt: number | null }> {
  const now = (deps.now ?? Date.now)();
  const access = await deps.get("shipheroAccess");
  const exp = access ? jwtExpiry(access) : null;
  if (access && (exp === null || exp - now > RENEW_BEFORE_MS)) return { token: access, renewed: false, expiresAt: exp };
  const refresh = await deps.get("shipheroRefresh");
  if (!refresh) {
    if (access && exp !== null && exp > now) return { token: access, renewed: false, expiresAt: exp };
    throw new Error("The ShipHero access token has expired and there's no refresh token to renew it. Paste both in Settings → Connections.");
  }
  const r = await deps.fetch(`${API}/auth/refresh`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: refresh }) });
  const body = (await r.json().catch(() => ({}))) as { access_token?: string; message?: string; error?: string };
  if (!r.ok || !body.access_token) {
    throw new Error(`ShipHero didn't renew the access token (HTTP ${r.status}${body.message || body.error ? `: ${body.message ?? body.error}` : ""}). Ask ShipHero for a new refresh token and paste it in Settings → Connections.`);
  }
  await deps.save(body.access_token);
  return { token: body.access_token, renewed: true, expiresAt: jwtExpiry(body.access_token) };
}

/** The only writes HQ may make in ShipHero: purchase orders, and webhooks (which only tell HQ what happened). */
const ALLOWED_MUTATION = /^(purchase_order_\w+|webhook_(create|delete))$/;

/** The top-level fields of a GraphQL mutation (aliases resolved), or [] for a query. */
export function mutationFields(query: string): string[] {
  const src = query.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/#[^\n]*/g, "");
  const m = /\bmutation\b[^{]*\{/.exec(src);
  if (!m) return [];
  const out: string[] = [];
  let depth = 1;
  let paren = 0;
  let expectField = true;
  for (let i = m.index + m[0].length; i < src.length && depth > 0; i++) {
    const ch = src[i];
    if (ch === "(") paren++;
    else if (ch === ")") paren--;
    else if (paren === 0 && ch === "{") depth++;
    else if (paren === 0 && ch === "}") {
      depth--;
      if (depth === 1) expectField = true;
    } else if (paren === 0 && depth === 1 && /[A-Za-z_]/.test(ch)) {
      const word = /^[A-Za-z_]\w*/.exec(src.slice(i))![0];
      const rest = src.slice(i + word.length).trimStart();
      if (rest.startsWith(":")) {
        i += word.length; // an alias: the field name comes next
        continue;
      }
      if (expectField) out.push(word);
      expectField = false;
      i += word.length - 1;
    }
  }
  return out;
}

/** Throws unless every write in the query is one HQ is allowed to make (Brent: never product data). */
export function assertAllowedShipheroWrite(query: string): void {
  const bad = mutationFields(query).filter((f) => !ALLOWED_MUTATION.test(f));
  if (bad.length) throw new Error(`HQ only writes purchase orders to ShipHero; refused: ${bad.join(", ")}.`);
}

/** Runs a ShipHero GraphQL query (reads, and purchase orders only). */
export async function shipheroGraphql<T>(query: string, variables: Record<string, unknown> = {}, deps: ShipHeroDeps = defaults()): Promise<T> {
  assertAllowedShipheroWrite(query);
  const { token } = await shipheroToken(deps);
  const r = await deps.fetch(`${API}/graphql`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ query, variables }) });
  const body = (await r.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[] };
  if (!r.ok || body.errors?.length) throw new Error(`ShipHero said ${body.errors?.map((e) => e.message).join("; ") || `HTTP ${r.status}`}`);
  return body.data as T;
}

/** For the connection check: who the token belongs to (read only). */
export async function shipheroPing(deps: ShipHeroDeps = defaults()): Promise<{ account: string; renewed: boolean; expiresAt: number | null }> {
  const t = await shipheroToken(deps);
  const data = await shipheroGraphql<{ account: { data: { email: string | null; username: string | null } } }>(
    `query ConnectionCheck { account { request_id data { email username } } }`,
    {},
    { ...deps, get: async (id) => (id === "shipheroAccess" ? t.token : deps.get(id)) },
  );
  return { account: data.account.data.email || data.account.data.username || "your account", renewed: t.renewed, expiresAt: t.expiresAt };
}
