import { getDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { driveLister, folderIdOf } from "@/lib/production-docs";
import { applyTidy, moveWriter, type TidyStep } from "@/lib/docs-tidy";
import { clearDocsCache } from "@/lib/docs-cache";
import plan from "@/data/docs-tidy-plan.json";
import type { OneTimeAction } from "./types";

const steps = plan as TidyStep[];

/** Production Documents tidy to the family template (2026-12-12). Applied by Brent the same night. */
export const docsTidy: OneTimeAction = {
  id: "docs-tidy-2026-12",
  legacyPref: "docsTidy.v1",
  owners: ["brent@avantclimbing.com"],
  title: "Tidy Production Documents to the template",
  summary: `${steps.length} renames and moves across ${new Set(steps.map((s) => s.family)).size} product families: template folder names, loose files moved in, each production specifications deck into 01 Specs without a version in its name, versioned PDFs into 01 Specs/Published. Nothing is deleted; safe to press again.`,
  details: steps.map((s) => `${s.family}: ${s.name} → ${s.to ?? "same folder"}${s.newName ? ` as "${s.newName}"` : ""}`),
  async run() {
    const { values: settings } = await readSettings(getDb());
    const root = folderIdOf(settings["products.docsFolder"] ?? "");
    if (!root) throw new Error("Set the Production Documents folder in Settings → Products first.");
    try {
      const r = await applyTidy(root, steps, driveLister(), moveWriter());
      return `Done: ${r.done.length} renames and moves${r.skipped.length ? `; skipped ${r.skipped.length} that had moved since` : ""}. Nothing was deleted.`;
    } finally {
      clearDocsCache();
    }
  },
};
