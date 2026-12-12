/**
 * Production documents (Brent's Drive folder "Production Documents"): one subfolder per SKU family,
 * named by its number ("1016 Rip Strip Rope Protector"). The product page lists the family's files.
 * Read only: the app's service account needs Viewer on that folder (not on the private folder above it).
 */
import { GoogleAuth } from "google-auth-library";

export interface DocFile {
  id: string;
  name: string;
  url: string;
  mimeType: string;
  modified: string;
  /** Subfolder path inside the family folder ("" at the top). */
  path: string;
}
export interface FamilyDocs {
  folder: { name: string; url: string } | null;
  files: DocFile[];
}

/** Lists a folder's children (files and folders). */
export type ListChildren = (folderId: string) => Promise<{ id: string; name: string; mimeType: string; modifiedTime: string; webViewLink: string }[]>;

const FOLDER = "application/vnd.google-apps.folder";

/** The folder id from a setting that may be a Drive link or a bare id. */
export function folderIdOf(setting: string): string | null {
  const s = setting.trim();
  const m = /folders\/([\w-]{10,})/.exec(s) ?? /^([\w-]{10,})$/.exec(s);
  return m ? m[1] : null;
}

/** The family number at the start of a folder name ("1016 Rip Strip" → "1016"). */
export const familyOfFolder = (name: string) => /^(\d{3,})\b/.exec(name.trim())?.[1] ?? null;

export async function familyDocs(rootId: string, family: string, list: ListChildren): Promise<FamilyDocs> {
  const top = await list(rootId);
  const folder = top.find((f) => f.mimeType === FOLDER && familyOfFolder(f.name) === family);
  if (!folder) return { folder: null, files: [] };
  const files: DocFile[] = [];
  const walk = async (id: string, path: string, depth: number) => {
    for (const f of await list(id)) {
      if (f.mimeType === FOLDER) {
        if (depth < 2) await walk(f.id, path ? `${path} / ${f.name}` : f.name, depth + 1);
      } else files.push({ id: f.id, name: f.name, url: f.webViewLink, mimeType: f.mimeType, modified: f.modifiedTime.slice(0, 10), path });
    }
  };
  await walk(folder.id, "", 0);
  files.sort((a, b) => a.path.localeCompare(b.path) || b.modified.localeCompare(a.modified));
  return { folder: { name: folder.name, url: folder.webViewLink }, files };
}

/** Drive's files.list for one folder, as the app's service account (read-only scope). */
export function driveLister(): ListChildren {
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/drive.readonly"] });
  return async (folderId) => {
    const client = await auth.getClient();
    const out: Awaited<ReturnType<ListChildren>> = [];
    let page = "";
    do {
      const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
      const url = `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink)${page ? `&pageToken=${page}` : ""}`;
      try {
        const r = await client.request<{ files?: typeof out; nextPageToken?: string }>({ url });
        out.push(...(r.data.files ?? []));
        page = r.data.nextPageToken ?? "";
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        if (/has not been used|is disabled/i.test(m)) throw new Error("Google Drive API is off for the project. One time, in Cloud Shell: gcloud services enable drive.googleapis.com --project avant-ops");
        if (/not found|404|insufficient/i.test(m)) throw new Error("The app can't open the Production Documents folder. In Drive, share that folder (only that one) with avant-ops-app@avant-ops.iam.gserviceaccount.com as Viewer.");
        throw e;
      }
    } while (page);
    return out;
  };
}

/** Demo files (DEMO_DATA=1). */
export const demoLister: ListChildren = async (id) => {
  const t = "2026-11-02T10:00:00Z";
  if (id === "demo-root") return [{ id: "f1016", name: "1016 Rip Strip Rope Protector", mimeType: FOLDER, modifiedTime: t, webViewLink: "#" }, { id: "f1001", name: "1001 Quick Fire Cam Release", mimeType: FOLDER, modifiedTime: t, webViewLink: "#" }];
  if (id === "f1016" || id === "f1001")
    return [
      { id: `${id}-s`, name: `${id.slice(1)} Production Specifications`, mimeType: "application/vnd.google-apps.presentation", modifiedTime: t, webViewLink: "#" },
      { id: `${id}-l`, name: "Labels", mimeType: FOLDER, modifiedTime: t, webViewLink: "#" },
    ];
  if (id.endsWith("-l")) return [{ id: `${id}-1`, name: "Case label.pdf", mimeType: "application/pdf", modifiedTime: "2026-10-12T10:00:00Z", webViewLink: "#" }];
  return [];
};

/** Fetches a file's bytes as PDF (Google Slides/Docs are exported). */
export type FetchPdf = (file: DocFile) => Promise<Buffer>;

const EXPORTABLE = ["application/vnd.google-apps.presentation", "application/vnd.google-apps.document", "application/vnd.google-apps.spreadsheet"];

/**
 * The production specification for a family: the newest file with "spec" in its name that is a PDF or a
 * Google Slides/Doc (exported to PDF). Top level of the family folder first, then subfolders.
 */
export function pickSpec(files: DocFile[]): DocFile | null {
  const ok = files.filter((f) => /spec/i.test(f.name) && (f.mimeType === "application/pdf" || EXPORTABLE.includes(f.mimeType)));
  ok.sort((a, b) => (a.path === "" ? 0 : 1) - (b.path === "" ? 0 : 1) || b.modified.localeCompare(a.modified));
  return ok[0] ?? null;
}

export interface SpecAttachments {
  attachments: { filename: string; mimeType: string; content: Buffer }[];
  /** Families with no spec found (or that failed to download), for the result message. */
  missing: string[];
}

/** Spec PDFs for the SKU families on a PO, for attaching to the PO email. Never throws: failures go to `missing`. */
export async function specAttachments(rootId: string, families: string[], list: ListChildren, fetchPdf: FetchPdf, maxBytes = 20_000_000): Promise<SpecAttachments> {
  const out: SpecAttachments = { attachments: [], missing: [] };
  let total = 0;
  for (const fam of [...new Set(families)]) {
    try {
      const spec = pickSpec((await familyDocs(rootId, fam, list)).files);
      if (!spec) {
        out.missing.push(fam);
        continue;
      }
      const data = await fetchPdf(spec);
      if (total + data.length > maxBytes) {
        out.missing.push(`${fam} (too large to attach)`);
        continue;
      }
      total += data.length;
      const base = spec.name.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]+/g, " ").trim();
      out.attachments.push({ filename: `${base}.pdf`, mimeType: "application/pdf", content: data });
    } catch {
      out.missing.push(fam);
    }
  }
  return out;
}

/** Downloads a file as PDF with the app's service account (read-only scope). */
export function drivePdfFetcher(): FetchPdf {
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/drive.readonly"] });
  return async (f) => {
    const client = await auth.getClient();
    const url = EXPORTABLE.includes(f.mimeType)
      ? `https://www.googleapis.com/drive/v3/files/${f.id}/export?mimeType=application/pdf`
      : `https://www.googleapis.com/drive/v3/files/${f.id}?alt=media&supportsAllDrives=true`;
    const r = await client.request<ArrayBuffer>({ url, responseType: "arraybuffer" });
    return Buffer.from(r.data);
  };
}
