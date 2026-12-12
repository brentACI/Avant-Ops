import { getAppUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { readPref } from "@/lib/prefs";
import { TIDY_OWNER, TIDY_PREF } from "@/lib/docs-tidy";
import plan from "@/data/docs-tidy-plan.json";
import { DocsTidyPopup } from "./DocsTidyPopup";

/** The one-time Production Documents tidy, shown only to Brent until he applies or dismisses it. */
export async function DocsTidyNotice() {
  const user = await getAppUser().catch(() => null);
  if (!user || user.email.toLowerCase() !== TIDY_OWNER || user.viewingAs) return null;
  const done = await readPref(getDb(), user.email, TIDY_PREF).catch(() => "x");
  if (done) return null;
  const steps = plan as { family: string; name: string; to?: string; newName?: string }[];
  const families = new Set(steps.map((s) => s.family)).size;
  return <DocsTidyPopup count={steps.length} families={families} sample={steps.slice(0, 200).map((s) => `${s.family}: ${s.name} → ${s.to ?? "same folder"}${s.newName ? ` as "${s.newName}"` : ""}`)} />;
}
