/**
 * Phones signed in to the iPhone app (Phone Devices table): sign in, push address, sign out.
 */
import { randomBytes } from "node:crypto";
import { phoneDevices } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";
import type { SheetsDb } from "@/lib/sheets";

type Values = Record<string, CellValue>;

export interface DeviceInfo {
  name?: unknown;
  model?: unknown;
  appVersion?: unknown;
}

const clip = (v: unknown, n = 80) => String(v ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, n) || null;

export async function readDevices(db: SheetsDb): Promise<SheetRecord[]> {
  return db.readTableIfExists(phoneDevices);
}

/** A new row for this phone; returns its id (named in the phone's session token). */
export async function addDevice(db: SheetsDb, email: string, info: DeviceInfo, now = new Date()): Promise<string> {
  const id = `PH-${now.toISOString().replace(/\D/g, "").slice(0, 12)}-${randomBytes(4).toString("hex")}`;
  await db.ensureTables([phoneDevices]);
  await db.appendRows(phoneDevices, [
    {
      id,
      email: email.toLowerCase(),
      name: clip(info.name),
      model: clip(info.model, 40),
      appVersion: clip(info.appVersion, 20),
      createdAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
    },
  ]);
  return id;
}

export const isActive = (v: Values) => !v.signedOutAt;

const CACHE_MS = 60_000;
const activeCache = new Map<string, { at: number; email: string | null }>();

/**
 * The email a device id belongs to, if it's still signed in (cached a minute, so a sign-out from HQ
 * takes effect within a minute without a table read on every page load).
 */
export async function activeDeviceEmail(db: SheetsDb, id: string, now = Date.now()): Promise<string | null> {
  const hit = activeCache.get(id);
  if (hit && now - hit.at < CACHE_MS) return hit.email;
  const row = (await readDevices(db)).find((r) => r.values.id === id);
  const email = row && isActive(row.values) ? String(row.values.email).toLowerCase() : null;
  activeCache.set(id, { at: now, email });
  return email;
}

export function forgetDevice(id?: string) {
  if (id) activeCache.delete(id);
  else activeCache.clear();
}

async function findRow(db: SheetsDb, id: string): Promise<SheetRecord | undefined> {
  return (await readDevices(db)).find((r) => r.values.id === id);
}

/** Saves the phone's Apple push address (and that it was seen). Another row with the same address (an old sign-in on the same phone) gives it up. */
export async function setPushToken(db: SheetsDb, id: string, token: string, env: "production" | "sandbox", info: DeviceInfo = {}, now = new Date()): Promise<void> {
  if (!/^[0-9a-f]{32,200}$/i.test(token)) throw new Error("That isn't an Apple push token.");
  const rows = await readDevices(db);
  for (const r of rows) if (r.values.id !== id && r.values.pushToken === token) await db.updateFields(phoneDevices, r, { pushToken: null });
  const row = rows.find((r) => r.values.id === id);
  if (!row) throw new Error("Unknown phone. Sign in again.");
  await db.updateFields(phoneDevices, row, {
    pushToken: token.toLowerCase(),
    pushEnv: env,
    pushError: null,
    lastSeenAt: now.toISOString(),
    ...(info.appVersion ? { appVersion: clip(info.appVersion, 20) } : {}),
  });
}

/** Marks the phone seen, at most once an hour (it's a write). */
export async function touchDevice(db: SheetsDb, id: string, info: DeviceInfo = {}, now = new Date()): Promise<void> {
  const row = await findRow(db, id);
  if (!row) return;
  const last = Date.parse(String(row.values.lastSeenAt ?? ""));
  const version = info.appVersion ? clip(info.appVersion, 20) : null;
  if (!isNaN(last) && now.getTime() - last < 3600_000 && (!version || version === row.values.appVersion)) return;
  await db.updateFields(phoneDevices, row, { lastSeenAt: now.toISOString(), ...(version ? { appVersion: version } : {}) });
}

/** Signs a phone out: its session stops working within a minute and it gets no more notifications. */
export async function signOutDevice(db: SheetsDb, id: string, by: string, now = new Date()): Promise<boolean> {
  const row = await findRow(db, id);
  if (!row || !isActive(row.values)) return false;
  await db.updateFields(phoneDevices, row, { signedOutAt: now.toISOString(), signedOutBy: by, pushToken: null });
  forgetDevice(id);
  return true;
}
