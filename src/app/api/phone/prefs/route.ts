import { connection } from "next/server";
import { getDb } from "@/lib/sheets";
import { readPref, writePref } from "@/lib/prefs";
import { readSettings } from "@/lib/records";
import { DEFAULT_PREFS, parsePrefs, PREF_KEY } from "@/lib/phone/digest";
import { apnsConfig } from "@/lib/phone/apns";
import { reportTimeZone } from "@/lib/reports";
import { json, withPhone } from "@/lib/phone/api";

/** GET: this person's digest settings (the app's Notifications screen), and whether HQ can send pushes yet. */
export async function GET(req: Request) {
  await connection();
  return withPhone(req, async (_caller, user) => {
    const db = getDb();
    const prefs = parsePrefs(await readPref(db, user.email, PREF_KEY).catch(() => null));
    const cfg = await apnsConfig((await readSettings(db)).values).catch((e) => String(e));
    return json({ prefs, defaults: DEFAULT_PREFS, timeZone: reportTimeZone(), canSeeSales: user.can("sales.view"), pushReady: typeof cfg !== "string", pushProblem: typeof cfg === "string" ? cfg : null });
  });
}

/** PUT { on, hours, days, sales, skipEmpty }: saves them (per person, so every phone of theirs follows). */
export async function PUT(req: Request) {
  await connection();
  return withPhone(req, async (_caller, user) => {
    const prefs = parsePrefs(await req.json().catch(() => ({})));
    await writePref(getDb(), user.email, PREF_KEY, JSON.stringify(prefs));
    return json({ prefs });
  });
}
