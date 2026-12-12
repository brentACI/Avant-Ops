"use server";

import { refresh } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { logChanges } from "@/lib/changelog";
import { settings } from "@/schema/db";
import { isKeyId, KEYS, PASTED_KEYS, setSecret, type KeyId } from "@/lib/secrets";
import { createShopifyClient } from "@/lib/shopify";
import { claudeClient, DESK_MODEL } from "@/lib/cs/claude";
import { isDemo } from "@/lib/services";
import { Track17Client } from "@/lib/track17";
import { normalizeP8, providerToken } from "@/lib/phone/apns";

export interface KeyResult {
  ok: boolean;
  message: string;
}

/** Tries the key before saving it, so a typo can't replace a working key. */
async function test(id: KeyId, value: string): Promise<string | null> {
  if (isDemo()) return null;
  try {
    if (id === "shopify") await createShopifyClient({ token: value }).graphql(`query KeyTest { shop { name } }`);
    if (id === "anthropic") await (await claudeClient(value)).models.retrieve(DESK_MODEL);
    if (id === "track17") await new Track17Client(value).quota();
    // Signs a token with it: proves it's a working Apple key (Apple itself is asked by the Connections check).
    if (id === "apns") providerToken({ key: value, keyId: "CHECK00000", teamId: "CHECK00000" });
    return null;
  } catch (e) {
    return (e instanceof Error ? e.message : String(e)).slice(0, 200);
  }
}

/** Saves an API key to Secret Manager. The value is never shown again or written anywhere else. */
export async function saveKeyAction(_prev: KeyResult | null, form: FormData): Promise<KeyResult> {
  const user = await getCurrentUser("settings.edit");
  if (!user) return { ok: false, message: "Only admins can change connections." };
  const id = String(form.get("key") ?? "");
  if (!isKeyId(id) || !PASTED_KEYS.includes(id)) return { ok: false, message: "Unknown key." };
  let value = String(form.get("value") ?? "").trim();
  if (!value) return { ok: false, message: "Paste the key first." };
  if (id === "apns") {
    try {
      value = normalizeP8(value); // a password box turns the key's line breaks into spaces
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }
  if (!KEYS[id].pattern.test(value)) return { ok: false, message: `That doesn't look like a ${KEYS[id].label}. ${KEYS[id].hint}` };
  const problem = await test(id, value);
  if (problem) return { ok: false, message: `The key didn't work, so it wasn't saved: ${problem}` };
  try {
    await setSecret(id, value);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  await logChanges(getDb(), user.email, settings, `connection:${id}`, { [KEYS[id].label]: "(hidden)" }, { [KEYS[id].label]: "(new key saved)" }).catch(() => undefined);
  refresh();
  return { ok: true, message: "Saved and tested. The app uses it within 5 minutes." };
}

/** Instant PO receipts: registers (or re-registers) ShipHero's PO Update webhook and saves its signing secret. */
export async function shipheroWebhookAction(_prev: KeyResult | null, form: FormData): Promise<KeyResult> {
  const user = await getCurrentUser("settings.edit");
  if (!user) return { ok: false, message: "Only admins can change connections." };
  if (isDemo()) return { ok: false, message: "Not in demo mode." };
  const turnOn = String(form.get("mode") ?? "on") !== "off";
  try {
    const [{ registerPoWebhook, unregisterPoWebhook }, { shipheroGraphql, shipheroConfigured }, { shipheroWebhookUrl }] = await Promise.all([
      import("@/lib/shiphero-webhook"),
      import("@/lib/shiphero"),
      import("@/lib/config"),
    ]);
    if (!(await shipheroConfigured())) return { ok: false, message: "Paste the ShipHero tokens below first." };
    const gql = <T,>(q: string, v?: Record<string, unknown>) => shipheroGraphql<T>(q, v);
    const message = turnOn ? await registerPoWebhook(gql, shipheroWebhookUrl(), (s) => setSecret("shipheroWebhook", s)) : await unregisterPoWebhook(gql);
    await logChanges(getDb(), user.email, settings, "connection:shipheroWebhook", { "ShipHero instant receipts": turnOn ? "(before)" : "on" }, { "ShipHero instant receipts": turnOn ? "on (new signing secret saved)" : "off" }).catch(() => undefined);
    refresh();
    return { ok: true, message };
  } catch (e) {
    return { ok: false, message: (e instanceof Error ? e.message : String(e)).slice(0, 300) };
  }
}
