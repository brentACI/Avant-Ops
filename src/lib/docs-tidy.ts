/**
 * One-time tidy of the Production Documents folder to the family template (Brent, 2026-12-12): renames
 * old folders ("ARCHIVE" → "00 Archive", "Vendor Comments" → "03 Vendor Communications & Samples",
 * "Design Files_…" → "02 Design Files"), moves loose files into the template folders, moves each live
 * production specifications deck into 01 Specs without a version in its name, and versioned PDFs into
 * 01 Specs/Published. The plan (src/data/docs-tidy-plan.json) was made by Claude from a listing of the
 * folder; each step names the file's id and the folder it was in, so a file that has moved since is skipped.
 * Nothing is deleted.
 */
import { GoogleAuth } from "google-auth-library";
import { driveWriter, ensureFamilyFolder, familyOfFolder, type DriveWriter, type ListChildren } from "./production-docs";

export interface TidyStep {
  family: string;
  id: string;
  /** Name when the plan was made. */
  name: string;
  /** The folder it was in when the plan was made. */
  parentId: string;
  folder: boolean;
  /** Template folder to move into ("01 Specs", "01 Specs/Published", …), relative to the family folder. */
  to?: string;
  newName?: string;
}

export interface MoveWriter extends DriveWriter {
  /** Moves (toParent) and/or renames (name) a file or folder. */
  move(id: string, fromParent: string, toParent: string | null, name?: string): Promise<void>;
}

const FOLDER = "application/vnd.google-apps.folder";

async function folderAt(parentId: string, path: string, list: ListChildren, writer: DriveWriter): Promise<string> {
  let id = parentId;
  for (const part of path.split("/")) {
    const hit = (await list(id)).find((f) => f.mimeType === FOLDER && f.name === part);
    id = hit ? hit.id : (await writer.createFolder(id, part)).id;
  }
  return id;
}

/** Applies the plan family by family: renames first, then the missing template folders, then moves. */
export async function applyTidy(rootId: string, steps: TidyStep[], list: ListChildren, writer: MoveWriter): Promise<{ done: string[]; skipped: string[] }> {
  const done: string[] = [];
  const skipped: string[] = [];
  const families = [...new Set(steps.map((s) => s.family))];
  for (const fam of families) {
    const mine = steps.filter((s) => s.family === fam);
    const here = async (s: TidyStep) => (await list(s.parentId)).find((f) => f.id === s.id);
    for (const s of mine.filter((x) => !x.to && x.newName)) {
      const now = await here(s);
      if (!now) { skipped.push(`${fam}: ${s.name} (not where it was)`); continue; }
      if (now.name === s.newName) continue;
      await writer.move(s.id, s.parentId, null, s.newName);
      done.push(`${fam}: renamed ${s.name} → ${s.newName}`);
    }
    const famFolder = (await list(rootId)).find((f) => f.mimeType === FOLDER && familyOfFolder(f.name) === fam);
    if (!famFolder) { skipped.push(`${fam}: family folder not found`); continue; }
    await ensureFamilyFolder(rootId, fam, "", list, writer);
    for (const s of mine.filter((x) => x.to)) {
      if (!(await here(s))) { skipped.push(`${fam}: ${s.name} (not where it was)`); continue; }
      const target = await folderAt(famFolder.id, s.to!, list, writer);
      if (target === s.parentId && !s.newName) continue;
      await writer.move(s.id, s.parentId, target === s.parentId ? null : target, s.newName);
      done.push(`${fam}: ${s.name} → ${s.to}${s.newName ? ` as ${s.newName}` : ""}`);
    }
  }
  return { done, skipped };
}

/** Drive moves and renames as the app's service account (Content manager on the shared drive). */
export function moveWriter(): MoveWriter {
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/drive"] });
  return {
    ...driveWriter(),
    async move(id, fromParent, toParent, name) {
      const client = await auth.getClient();
      const q = new URLSearchParams({ supportsAllDrives: "true", fields: "id" });
      if (toParent) {
        q.set("addParents", toParent);
        q.set("removeParents", fromParent);
      }
      await client.request({ url: `https://www.googleapis.com/drive/v3/files/${id}?${q}`, method: "PATCH", data: name ? { name } : {} });
    },
  };
}

/** Only Brent sees the one-time pop-up (his ask, 2026-12-12); his pref records that it ran or was dismissed. */
export const TIDY_OWNER = "brent@avantclimbing.com";
export const TIDY_PREF = "docsTidy.v1";
