/**
 * API keys the app needs, kept in Google Secret Manager (project avant-ops), never in the sheets or code.
 *
 * Admins paste a key once on Settings → Connections; the app stores it as a new secret version and
 * never shows it again. The app reads the latest version (cached 5 minutes), so a new key takes effect
 * within minutes, with no redeploy. The env var (Cloud Run --update-secrets, or local dev) is the fallback.
 *
 * One-time permission (docs/SETUP.md §11): the app's service account needs Secret Manager Admin.
 */
import { GoogleAuth } from "google-auth-library";

export const KEYS = {
  shopify: {
    secret: "shopify-admin-token",
    env: "SHOPIFY_ACCESS_TOKEN",
    label: "Shopify Admin API token",
    hint: "Starts with shpat_. Shopify admin → Settings → Apps → Develop apps → your app → API credentials.",
    pattern: /^shp(at|ca|pa)_[A-Za-z0-9]{16,}$/,
  },
  anthropic: {
    secret: "anthropic-api-key",
    env: "ANTHROPIC_API_KEY",
    label: "Claude API key",
    hint: "Starts with sk-ant-. console.anthropic.com → Settings → API keys. Billed separately from a Claude plan.",
    pattern: /^sk-ant-[A-Za-z0-9_-]{20,}$/,
  },
  googleOAuth: {
    secret: "google-oauth-client-secret",
    env: "GOOGLE_OAUTH_CLIENT_SECRET",
    label: "Google sign-in client secret (Claude connector)",
    hint: "Starts with GOCSPX-. Google Cloud → APIs & Services → Credentials → the \"Avant HQ connector\" OAuth client (docs/SETUP.md §12).",
    pattern: /^GOCSPX-[A-Za-z0-9_-]{20,}$/,
  },
  mcpSigning: {
    secret: "mcp-signing-key",
    env: "MCP_SIGNING_KEY",
    label: "Claude connector signing key",
    hint: "Any long random text (40+ characters), e.g. from a password generator. Changing it signs everyone out of the connector.",
    pattern: /^.{40,}$/,
  },
  // Stored now, used by roadmap 20 (ShipHero POs). The app swaps the refresh token for a new access token when it expires.
  shipheroAccess: {
    secret: "shiphero-access-token",
    env: "SHIPHERO_ACCESS_TOKEN",
    label: "ShipHero API access token",
    hint: "From ShipHero (Brent's API user, admin@). A long token that starts with eyJ. It expires after about 28 days; the app renews it with the refresh token.",
    pattern: /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/,
  },
  shipheroRefresh: {
    secret: "shiphero-refresh-token",
    env: "SHIPHERO_REFRESH_TOKEN",
    label: "ShipHero API refresh token",
    hint: "From ShipHero, sent with the access token. It doesn't expire on its own; it stops working only if ShipHero revokes it or the API user's password changes.",
    pattern: /^\S{20,}$/,
  },
  // Instant PO receipts: saved by "Turn on instant receipts" (ShipHero shows it once, when the webhook is registered), not pasted.
  shipheroWebhook: {
    secret: "shiphero-webhook-secret",
    env: "SHIPHERO_WEBHOOK_SECRET",
    label: "ShipHero webhook signing secret",
    hint: "Saved by Turn on instant receipts.",
    pattern: /^\S{8,}$/,
    hidden: true,
  },
  // Finance → Invoices & payments: drafts Wise transfers. A personal API token (Wise → Settings → Integrations and tools → API tokens).
  wise: {
    secret: "wise-api-token",
    env: "WISE_API_TOKEN",
    label: "Wise API token",
    hint: "Wise → Settings → Integrations and tools → API tokens → Add new token. Pick Full access so HQ can make draft transfers (it never funds them: you pay each one in Wise). For a trial, use a sandbox token and set Settings → Wise payments → environment to Sandbox.",
    pattern: /^[A-Za-z0-9-]{30,}$/,
  },
  // Live package tracking (customer orders on the desk, inbound PO shipments). 17TRACK Tracking API v2.4.
  track17: {
    secret: "17track-api-key",
    env: "TRACK17_API_KEY",
    label: "17TRACK API key",
    hint: "17TRACK API dashboard (api.17track.net) → Settings → Security → Access key. Then paste the webhook address shown on the 17TRACK card above into 17TRACK's Webhook URL box.",
    pattern: /^[A-Za-z0-9]{16,64}$/,
  },
  // iPhone app digest notifications (roadmap 28): Apple's push key (.p8). Key ID and Team ID are in Settings → General, iPhone app.
  apns: {
    secret: "apns-auth-key",
    env: "APNS_AUTH_KEY",
    label: "Apple push key (iPhone app notifications)",
    hint: "developer.apple.com → Certificates, IDs & Profiles → Keys → + → Apple Push Notifications service (APNs) → download the .p8 file, open it in TextEdit and paste everything, including the BEGIN and END lines. Then put its Key ID and your Team ID in Settings → General, iPhone app.",
    pattern: /PRIVATE KEY|^[A-Za-z0-9+/=\s]{150,}$/,
  },
  // Stored now, used by roadmap 24 (Finance → P&L). After both are saved, a "Connect QuickBooks" button will do the Intuit sign-in.
  quickbooksClientId: {
    secret: "quickbooks-client-id",
    env: "QUICKBOOKS_CLIENT_ID",
    label: "QuickBooks Online app Client ID",
    hint: "developer.intuit.com → Dashboard → your app (e.g. \"Avant HQ\") → Keys and credentials → Production → Client ID.",
    pattern: /^[A-Za-z0-9]{20,}$/,
  },
  quickbooksClientSecret: {
    secret: "quickbooks-client-secret",
    env: "QUICKBOOKS_CLIENT_SECRET",
    label: "QuickBooks Online app Client Secret",
    hint: "Same page as the Client ID → Client Secret.",
    pattern: /^[A-Za-z0-9]{20,}$/,
  },
  // Saved by "Connect QuickBooks" (the Intuit sign-in), not pasted, so not shown as a box.
  quickbooksRefresh: {
    secret: "quickbooks-refresh-token",
    env: "QUICKBOOKS_REFRESH_TOKEN",
    label: "QuickBooks refresh token",
    hint: "Saved by Connect QuickBooks.",
    pattern: /^\S{20,}$/,
    hidden: true,
  },
  quickbooksRealm: {
    secret: "quickbooks-realm-id",
    env: "QUICKBOOKS_REALM_ID",
    label: "QuickBooks company id",
    hint: "Saved by Connect QuickBooks.",
    pattern: /^\d+$/,
    hidden: true,
  },
} as const;
export type KeyId = keyof typeof KEYS;
export const isKeyId = (s: string): s is KeyId => s in KEYS;
/** Keys an admin pastes on Settings → Connections (the rest are saved by a sign-in flow). */
export const PASTED_KEYS = (Object.keys(KEYS) as KeyId[]).filter((k) => !("hidden" in KEYS[k]));

const CACHE_MS = 5 * 60_000;
const cache = new Map<KeyId, { at: number; value: string | null }>();
const secretManagerOn = () => process.env.NODE_ENV === "production" || process.env.SECRET_MANAGER === "1";

const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
const SM = "https://secretmanager.googleapis.com/v1";

export async function projectId(): Promise<string> {
  return process.env.GOOGLE_CLOUD_PROJECT || (await auth.getProjectId());
}

async function sm<T>(path: string, init: { method?: string; data?: unknown } = {}): Promise<T> {
  const client = await auth.getClient();
  const r = await client.request<T>({ url: `${SM}/${path}`, method: (init.method ?? "GET") as "GET" | "POST", data: init.data });
  return r.data;
}

const status = (e: unknown) => (e as { status?: number; response?: { status?: number } })?.response?.status ?? (e as { status?: number })?.status;

/** The key's current value: Secret Manager's latest version, else the env var, else null. */
export async function getSecret(id: KeyId): Promise<string | null> {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  let value: string | null = null;
  if (secretManagerOn()) {
    try {
      const p = await projectId();
      const r = await sm<{ payload: { data: string } }>(`projects/${p}/secrets/${KEYS[id].secret}/versions/latest:access`);
      value = Buffer.from(r.payload.data, "base64").toString("utf8").trim() || null;
    } catch {
      value = null; // not created yet, or no access: fall back to the env var
    }
  }
  value ??= process.env[KEYS[id].env]?.trim() || null;
  cache.set(id, { at: Date.now(), value });
  return value;
}

/** Forget cached values (after saving a new key). */
export function clearSecretCache(id?: KeyId) {
  if (id) cache.delete(id);
  else cache.clear();
}

/** When the key was last set, without reading it. */
export async function secretInfo(id: KeyId): Promise<{ set: boolean; updatedAt: string | null; source: "secret manager" | "env" | null }> {
  if (secretManagerOn()) {
    try {
      const p = await projectId();
      const v = await sm<{ createTime: string; state: string }>(`projects/${p}/secrets/${KEYS[id].secret}/versions/latest`);
      if (v.state === "ENABLED") return { set: true, updatedAt: v.createTime, source: "secret manager" };
    } catch {
      // fall through
    }
  }
  return process.env[KEYS[id].env] ? { set: true, updatedAt: null, source: "env" } : { set: false, updatedAt: null, source: null };
}

/** Stores a new version of the key (creating the secret the first time) and disables the older versions. */
export async function setSecret(id: KeyId, value: string): Promise<void> {
  if (!secretManagerOn()) {
    // Local dev and demo: keep it in memory for this process only.
    process.env[KEYS[id].env] = value;
    clearSecretCache(id);
    return;
  }
  const p = await projectId();
  const name = KEYS[id].secret;
  try {
    await sm(`projects/${p}/secrets?secretId=${name}`, { method: "POST", data: { replication: { automatic: {} }, labels: { app: "avant-ops" } } });
  } catch (e) {
    if (status(e) !== 409) throw permissionHint(e); // 409 = already exists
  }
  let added: { name: string };
  try {
    added = await sm<{ name: string }>(`projects/${p}/secrets/${name}:addVersion`, { method: "POST", data: { payload: { data: Buffer.from(value, "utf8").toString("base64") } } });
  } catch (e) {
    throw permissionHint(e);
  }
  try {
    const { versions = [] } = await sm<{ versions?: { name: string; state: string }[] }>(`projects/${p}/secrets/${name}/versions?filter=state:ENABLED`);
    for (const v of versions) if (v.name !== added.name) await sm(`${v.name}:disable`, { method: "POST", data: {} });
  } catch {
    // Old versions stay enabled; the app reads "latest", so this is only tidiness.
  }
  clearSecretCache(id);
}

function permissionHint(e: unknown): Error {
  const s = status(e);
  if (s === 403) return new Error("The app isn't allowed to store keys yet. Run the one-time command shown under Key storage (docs/SETUP.md §11).");
  return e instanceof Error ? e : new Error(String(e));
}

/** Whether the app may create secrets and add versions (for the Key storage status row). */
export async function canStoreSecrets(): Promise<boolean> {
  const p = await projectId();
  const client = await auth.getClient();
  const r = await client.request<{ permissions?: string[] }>({
    url: `https://cloudresourcemanager.googleapis.com/v1/projects/${p}:testIamPermissions`,
    method: "POST",
    data: { permissions: ["secretmanager.secrets.create", "secretmanager.versions.add", "secretmanager.versions.access"] },
  });
  return (r.data.permissions ?? []).length === 3;
}
