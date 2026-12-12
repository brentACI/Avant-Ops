"use server";

import { refresh } from "next/cache";
import { getAppUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { writePref } from "@/lib/prefs";
import { ONE_TIME_ACTIONS } from "@/one-time";
import { prefKey } from "@/one-time/types";

export interface OneTimeResult {
  ok: boolean;
  message: string;
}

async function mine(id: string) {
  const user = await getAppUser().catch(() => null);
  const action = ONE_TIME_ACTIONS.find((a) => a.id === id);
  if (!user || !action || !action.owners.includes(user.email.toLowerCase())) return null;
  return { user, action };
}

/** Apply on a one-time pop-up. */
export async function applyOneTime(_prev: OneTimeResult | null, form: FormData): Promise<OneTimeResult> {
  const m = await mine(String(form.get("id") ?? ""));
  if (!m) return { ok: false, message: "This one isn't yours to run." };
  try {
    const message = await m.action.run(m.user.email);
    await writePref(getDb(), m.user.email, prefKey(m.action), `${new Date().toISOString()} applied: ${message}`.slice(0, 500));
    refresh();
    return { ok: true, message };
  } catch (e) {
    return { ok: false, message: `Stopped: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** "Not now, don't ask again". */
export async function dismissOneTime(form: FormData): Promise<void> {
  const m = await mine(String(form.get("id") ?? ""));
  if (!m) return;
  await writePref(getDb(), m.user.email, prefKey(m.action), `${new Date().toISOString()} dismissed`);
  refresh();
}
