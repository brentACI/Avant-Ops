import { getAppUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { readPref } from "@/lib/prefs";
import { ONE_TIME_ACTIONS } from "@/one-time";
import { prefKey } from "@/one-time/types";
import { OneTimePopup } from "./OneTimePopup";

/** The signed-in person's next pending one-time admin action (src/one-time), as a pop-up by the bell. */
export async function OneTimeNotice() {
  const user = await getAppUser().catch(() => null);
  if (!user || user.viewingAs) return null;
  const email = user.email.toLowerCase();
  const db = getDb();
  for (const a of ONE_TIME_ACTIONS.filter((x) => x.owners.includes(email))) {
    const done = (await readPref(db, user.email, prefKey(a)).catch(() => "x")) || (a.legacyPref ? await readPref(db, user.email, a.legacyPref).catch(() => "x") : null);
    if (!done) return <OneTimePopup id={a.id} title={a.title} summary={a.summary} details={a.details} />;
  }
  return null;
}
