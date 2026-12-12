/**
 * Apple push notifications (APNs) for the iPhone app's digests, over HTTP/2 with a token (.p8 key).
 * The key is pasted once on Settings → Connections ("Apple push key"); its Key ID and the Team ID are in
 * Settings → General, iPhone app. Nothing else to set up: no certificates to renew.
 */
import { connect } from "node:http2";
import { createPrivateKey, sign } from "node:crypto";

export interface ApnsConfig {
  /** The .p8 key's text (PEM). */
  key: string;
  keyId: string;
  teamId: string;
  /** The app's bundle ID, Apple's "topic". */
  topic: string;
}

export interface PushMessage {
  title: string;
  body: string;
  /** The number on the app icon. */
  badge?: number;
  /** HQ page the app opens when the notification is tapped. */
  path?: string;
  /** Notifications with the same id replace each other on the lock screen (the latest digest wins). */
  collapseId?: string;
}

export type PushResult = { ok: true } | { ok: false; status: number; reason: string; /** The phone's address is dead: forget it. */ gone: boolean };

/**
 * Rebuilds the PEM text of a .p8 key, however it was pasted: a password box turns its line breaks
 * into spaces, and some people paste only the middle part.
 */
export function normalizeP8(raw: string): string {
  const body = raw
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "")
    .replace(/[^A-Za-z0-9+/=]/g, "");
  if (body.length < 100) throw new Error("That doesn't look like an Apple .p8 key.");
  const lines = body.match(/.{1,64}/g) ?? [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----\n`;
}

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** The provider token Apple wants: an ES256 JWT, good for up to an hour (we make a fresh one per run). */
export function providerToken(cfg: Pick<ApnsConfig, "key" | "keyId" | "teamId">, now = Date.now()): string {
  const head = b64(JSON.stringify({ alg: "ES256", kid: cfg.keyId }));
  const claims = b64(JSON.stringify({ iss: cfg.teamId, iat: Math.floor(now / 1000) }));
  const key = createPrivateKey(normalizeP8(cfg.key));
  const sig = sign("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `${head}.${claims}.${b64(sig)}`;
}

export function apnsPayload(m: PushMessage) {
  return {
    aps: {
      alert: { title: m.title.slice(0, 120), body: m.body.slice(0, 900) },
      ...(m.badge !== undefined ? { badge: m.badge } : {}),
      sound: "default",
      "thread-id": "digest",
    },
    ...(m.path ? { path: m.path } : {}),
  };
}

export const apnsHost = (env: "production" | "sandbox") => (env === "sandbox" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com");

/** Reasons that mean the address will never work again. */
const GONE = new Set(["BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic"]);

export type Sender = (env: "production" | "sandbox", deviceToken: string, m: PushMessage) => Promise<PushResult>;

/** A sender for one run: one HTTP/2 connection per environment, closed by `close()`. */
export function apnsSender(cfg: ApnsConfig, now = Date.now()): { send: Sender; close: () => void } {
  const jwt = providerToken(cfg, now);
  const sessions = new Map<string, ReturnType<typeof connect>>();
  const session = (env: "production" | "sandbox") => {
    let s = sessions.get(env);
    if (!s || s.closed || s.destroyed) {
      s = connect(apnsHost(env));
      s.on("error", () => sessions.delete(env));
      sessions.set(env, s);
    }
    return s;
  };
  const send: Sender = (env, deviceToken, m) =>
    new Promise((resolve) => {
      const body = JSON.stringify(apnsPayload(m));
      let req;
      try {
        req = session(env).request({
          ":method": "POST",
          ":path": `/3/device/${deviceToken}`,
          authorization: `bearer ${jwt}`,
          "apns-topic": cfg.topic,
          "apns-push-type": "alert",
          "apns-priority": "10",
          ...(m.collapseId ? { "apns-collapse-id": m.collapseId } : {}),
          "content-type": "application/json",
        });
      } catch (e) {
        resolve({ ok: false, status: 0, reason: e instanceof Error ? e.message : String(e), gone: false });
        return;
      }
      let status = 0;
      let data = "";
      req.setTimeout(15_000, () => req.close());
      req.on("response", (h) => (status = Number(h[":status"] ?? 0)));
      req.on("data", (c) => (data += c));
      req.on("error", (e) => resolve({ ok: false, status, reason: e.message, gone: false }));
      req.on("close", () => {
        if (status === 200) return resolve({ ok: true });
        let reason = data || `HTTP ${status || "no answer"}`;
        try {
          reason = (JSON.parse(data) as { reason?: string }).reason ?? reason;
        } catch {
          // not JSON
        }
        resolve({ ok: false, status, reason, gone: status === 410 || GONE.has(reason) });
      });
      req.end(body);
    });
  return { send, close: () => sessions.forEach((s) => s.close()) };
}

/**
 * The push setup from Secret Manager and Settings, or a sentence saying what's missing.
 * `settings` is Settings' values (phone.apnsKeyId, phone.apnsTeamId, phone.bundleId).
 */
export async function apnsConfig(settings: Record<string, unknown>): Promise<ApnsConfig | string> {
  const { getSecret } = await import("@/lib/secrets");
  const key = await getSecret("apns");
  const keyId = String(settings["phone.apnsKeyId"] ?? "").trim();
  const teamId = String(settings["phone.apnsTeamId"] ?? "").trim();
  const topic = String(settings["phone.bundleId"] ?? "").trim() || "com.avantclimbing.hq";
  if (!key) return "No Apple push key yet (Settings → Connections).";
  if (!/^[A-Z0-9]{10}$/.test(keyId)) return "The Apple push key ID isn't set (Settings → General, iPhone app).";
  if (!/^[A-Z0-9]{10}$/.test(teamId)) return "The Apple Team ID isn't set (Settings → General, iPhone app).";
  return { key, keyId, teamId, topic };
}

/**
 * Asks Apple whether the key works, without notifying anyone: a push to a made-up address. Apple answers
 * "BadDeviceToken" when the key is fine (it only rejects the address) and "InvalidProviderToken" (or
 * similar) when the key, Key ID or Team ID is wrong.
 */
export async function apnsPing(cfg: ApnsConfig, send?: Sender): Promise<{ ok: boolean; detail: string }> {
  const s = send ? { send, close: () => undefined } : apnsSender(cfg);
  try {
    const r = await s.send("production", "0".repeat(64), { title: "Avant HQ connection check", body: "Not sent to anyone." });
    if (r.ok || r.reason === "BadDeviceToken") return { ok: true, detail: `Apple accepts the key (Key ID ${cfg.keyId}, Team ${cfg.teamId}, app ${cfg.topic}).` };
    if (r.reason === "TopicDisallowed" || r.reason === "BadTopic") return { ok: false, detail: `Apple accepts the key but not for ${cfg.topic}. Check the bundle ID in Settings → General, iPhone app.` };
    return { ok: false, detail: `Apple refused the key: ${r.reason}.` };
  } finally {
    s.close();
  }
}
