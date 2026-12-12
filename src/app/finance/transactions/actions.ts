"use server";

import { refresh } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { getAsk, isDemo } from "@/lib/services";
import { claudeConfigured } from "@/lib/cs/claude";
import { readSettings, setSetting } from "@/lib/records";
import { qbStatus } from "@/lib/quickbooks";
import { getQbApi } from "@/lib/qb-api";
import { reportTimeZone } from "@/lib/reports";
import { todayIso } from "@/lib/forms";
import { approveTxns, reviewAccountIds, setTxnStatus, suggestAll, syncQbTransactions, writePlaybook, type Decision, type QbAccount } from "@/lib/qb-transactions";

export interface TxnResult {
  ok: boolean;
  message: string;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const NEEDS_EDIT = "Categorizing needs Finance Edit.";

async function ready(): Promise<string | null> {
  if (isDemo()) return null;
  const st = await qbStatus();
  return st === "connected" ? null : "QuickBooks isn't connected: Settings → Connections → Connect QuickBooks.";
}

async function claude() {
  return isDemo() || (await claudeConfigured().catch(() => false)) ? getAsk() : null;
}

/** Saves a setting from an action (reads the current value first, like the Settings page). */
async function saveSetting(email: string, key: string, value: string) {
  const db = getDb();
  const { values, records } = await readSettings(db);
  await setSetting(db, email, key, value, values[key] ?? "", records);
}

/** "Check QuickBooks now" (and "Relearn from all history" with full). */
export async function checkNowAction(full: boolean): Promise<TxnResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: NEEDS_EDIT };
  const notReady = await ready();
  if (notReady) return { ok: false, message: notReady };
  try {
    const db = getDb();
    const settings = (await readSettings(db)).values;
    const message = await syncQbTransactions({
      db,
      qb: getQbApi(),
      ask: await claude(),
      settings,
      today: todayIso(reportTimeZone()),
      full,
      saveSetting: (k, v) => saveSetting(user.email, k, v),
    });
    refresh();
    return { ok: true, message };
  } catch (e) {
    return { ok: false, message: `QuickBooks check failed: ${msg(e)}` };
  }
}

/** Approve: writes each picked category to QuickBooks. */
export async function approveAction(decisions: Decision[]): Promise<TxnResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: NEEDS_EDIT };
  const notReady = await ready();
  if (notReady) return { ok: false, message: notReady };
  const clean = (Array.isArray(decisions) ? decisions : []).map((d) => ({ id: String(d?.id ?? ""), accountId: String(d?.accountId ?? "") })).filter((d) => d.id);
  if (!clean.length) return { ok: false, message: "Nothing picked." };
  try {
    const db = getDb();
    const r = await approveTxns({ db, qb: getQbApi(), decisions: clean, settings: (await readSettings(db)).values, email: user.email, by: user.name || user.email });
    refresh();
    return r;
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Skip (leave it as is in QuickBooks) or put skipped ones back. */
export async function skipAction(ids: string[], back = false): Promise<TxnResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: NEEDS_EDIT };
  const n = await setTxnStatus(getDb(), user.email, (Array.isArray(ids) ? ids : []).map(String), back ? "To review" : "Skipped", user.name || user.email);
  refresh();
  return { ok: true, message: back ? `${n} back to review.` : `Skipped ${n}. Nothing changed in QuickBooks.` };
}

/** "Ask Claude again" on picked rows (ignores history matches). */
export async function suggestAgainAction(ids: string[]): Promise<TxnResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: NEEDS_EDIT };
  const notReady = await ready();
  if (notReady) return { ok: false, message: notReady };
  const ask = await claude();
  if (!ask) return { ok: false, message: "Claude isn't connected: add the Claude API key on Settings → Connections." };
  try {
    const db = getDb();
    const settings = (await readSettings(db)).values;
    const accounts = await getQbApi().query<QbAccount>("Account");
    const message = await suggestAll({ db, ask, accounts, review: reviewAccountIds(accounts, settings["qb.reviewAccounts"] ?? ""), settings, now: new Date(), cap: 60, ids: new Set(ids.map(String)) });
    refresh();
    return { ok: true, message: message || "Nothing to suggest." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Writes the categorizing rules from all history (Claude), replacing the current ones. */
export async function writePlaybookAction(): Promise<TxnResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: NEEDS_EDIT };
  const ask = await claude();
  if (!ask) return { ok: false, message: "Claude isn't connected: add the Claude API key on Settings → Connections." };
  try {
    const text = await writePlaybook(getDb(), ask);
    await saveSetting(user.email, "qb.playbook", text);
    refresh();
    return { ok: true, message: "Rules written from your history. Read them below and fix anything that's off." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function savePlaybookAction(_prev: TxnResult | null, form: FormData): Promise<TxnResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: NEEDS_EDIT };
  try {
    await saveSetting(user.email, "qb.playbook", String(form.get("playbook") ?? "").slice(0, 12_000));
    refresh();
    return { ok: true, message: "Saved. New suggestions follow these rules." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}
