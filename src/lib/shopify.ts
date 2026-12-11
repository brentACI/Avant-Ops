/**
 * Shopify Admin GraphQL API access.
 *
 * The app signs in as its own Shopify app, created in Shopify's Dev Dashboard
 * and installed on the store (docs/SETUP.md, "Shopify"). It exchanges the app's
 * client ID and secret for an access token (the "client credentials grant").
 * Tokens last 24 hours; this module caches one and fetches a new one an hour
 * before it expires. Nothing is stored on disk.
 *
 * Environment:
 * - SHOPIFY_STORE: the store's myshopify.com domain, e.g. "c75c99-4.myshopify.com"
 * - SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET: from the Dev Dashboard app (keep the secret in Secret Manager)
 * - SHOPIFY_API_VERSION (optional): defaults to API_VERSION below
 */
export const API_VERSION = "2026-10";

/** The one call the app makes to Shopify. Swappable in tests (tests/fake-shopify.ts). */
export interface ShopifyTransport {
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
}

/** Shopify answered with errors, or the request never got an answer. */
export class ShopifyError extends Error {
  constructor(
    message: string,
    /** True when the request may have gone through anyway (timeouts, 5xx). Check Shopify before retrying. */
    public readonly ambiguous = false,
  ) {
    super(message);
    this.name = "ShopifyError";
  }
}

export function shopifyConfigured(): boolean {
  return Boolean(process.env.SHOPIFY_STORE && process.env.SHOPIFY_CLIENT_ID && process.env.SHOPIFY_CLIENT_SECRET);
}

/** Admin URL of an order, for links. `orderId` is the GraphQL ID or the number at its end. */
export function adminOrderUrl(orderId: string): string | null {
  const store = process.env.SHOPIFY_STORE?.replace(/\.myshopify\.com$/, "");
  const id = orderId.split("/").pop();
  return store && id ? `https://admin.shopify.com/store/${store}/orders/${id}` : null;
}

export class ShopifyAdminTransport implements ShopifyTransport {
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private store = process.env.SHOPIFY_STORE ?? "",
    private clientId = process.env.SHOPIFY_CLIENT_ID ?? "",
    private clientSecret = process.env.SHOPIFY_CLIENT_SECRET ?? "",
    private version = process.env.SHOPIFY_API_VERSION ?? API_VERSION,
  ) {}

  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt) return this.token.value;
    if (!this.store || !this.clientId || !this.clientSecret) {
      throw new ShopifyError("Shopify isn't set up yet: SHOPIFY_STORE, SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET are needed. See docs/SETUP.md.");
    }
    const res = await fetch(`https://${this.store}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: this.clientId,
        client_secret: this.clientSecret,
      }),
    });
    if (!res.ok) {
      throw new ShopifyError(`Shopify sign-in failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
    }
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in - 3600) * 1000 };
    return this.token.value;
  }

  async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const token = await this.accessToken();
    let res: Response;
    try {
      res = await fetch(`https://${this.store}/admin/api/${this.version}/graphql.json`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      throw new ShopifyError(`No answer from Shopify: ${e instanceof Error ? e.message : String(e)}`, true);
    }
    if (res.status >= 500) throw new ShopifyError(`Shopify returned ${res.status}.`, true);
    if (res.status === 401) this.token = null;
    const body = (await res.json().catch(() => null)) as { data?: T; errors?: { message: string }[] } | null;
    if (!res.ok || !body || body.errors?.length || !body.data) {
      const msg = body?.errors?.map((e) => e.message).join("; ") ?? `HTTP ${res.status}`;
      throw new ShopifyError(`Shopify: ${msg}`);
    }
    return body.data;
  }
}

let shared: ShopifyTransport | undefined;
/** Shared instance for server code. */
export function getShopify(): ShopifyTransport {
  shared ??= new ShopifyAdminTransport();
  return shared;
}
