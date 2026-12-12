"use server";

import { refresh } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { readDevices, signOutDevice } from "@/lib/phone/devices";
import { runDigests } from "@/lib/phone/digest";

/** Signs a phone out of the iPhone app. Your own phones, or anyone's for admins. */
export async function signOutPhoneAction(form: FormData): Promise<void> {
  const user = await getCurrentUser();
  if (!user) return;
  const id = String(form.get("id") ?? "");
  const db = getDb();
  const row = (await readDevices(db)).find((r) => r.values.id === id);
  if (!row) return;
  if (String(row.values.email).toLowerCase() !== user.email && !user.can("users")) return;
  await signOutDevice(db, id, user.email);
  refresh();
}

export interface TestResult {
  ok: boolean;
  message: string;
}

/** Sends your digest to your phones now. */
export async function testDigestAction(): Promise<TestResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "Sign in first." };
  const db = getDb();
  const ids = (await readDevices(db)).filter((r) => String(r.values.email).toLowerCase() === user.email && !r.values.signedOutAt && r.values.pushToken).map((r) => String(r.values.id));
  if (!ids.length) return { ok: false, message: "None of your phones has notifications on yet. Open the app and allow notifications." };
  const result = await runDigests(db, { force: { deviceIds: ids } });
  return { ok: !/Problems:/.test(result), message: result };
}
