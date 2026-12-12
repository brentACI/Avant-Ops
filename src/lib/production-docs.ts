/**
 * Production documents (Brent's Drive folder "Production Documents"): one subfolder per SKU family,
 * named by its number ("1016 Rip Strip Rope Protector"). The product page lists the family's files.
 * The app's service account is Content manager on the "Avant Products" shared drive: it reads files, makes
 * the template folders for new families, and keeps a copy of each spec PDF it emails. It never renames,
 * moves or deletes anything there.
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
  folder: { id: string; name: string; url: string } | null;
  files: DocFile[];
  /** Template folders (DOC_TEMPLATE) the family folder doesn't have yet. */
  missing: string[];
}

/**
 * The folders every family gets (Brent, 2026-12-11). Labels stay in HQ (live generator), so no Labels
 * folder. "01 Specs/Sent" is made when HQ first saves a sent spec there.
 */
export const DOC_TEMPLATE = ["00 Archive", "01 Specs", "02 Design Files", "03 Vendor Communications & Samples"] as const;

/** Archive folders ("00 Archive", or an older "ARCHIVE" subfolder) are a dumping ground: HQ lists none of their files (Brent, 2026-12-11). */
export const isArchiveFolder = (name: string) => /\barchive\b/i.test(name);

/** Creates folders and uploads files (service account, full Drive scope: it's Content manager on the shared drive). */
export interface DriveWriter {
  createFolder(parentId: string, name: string): Promise<{ id: string; url: string }>;
  upload(parentId: string, name: string, mimeType: string, data: Buffer): Promise<void>;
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
  if (!folder) return { folder: null, files: [], missing: [...DOC_TEMPLATE] };
  const files: DocFile[] = [];
  const folders = new Set<string>();
  const walk = async (id: string, path: string, depth: number) => {
    for (const f of await list(id)) {
      if (f.mimeType === FOLDER) {
        const sub = path ? `${path} / ${f.name}` : f.name;
        folders.add(sub.replace(/ \/ /g, "/"));
        if (isArchiveFolder(f.name)) continue;
        if (depth < 2) await walk(f.id, sub, depth + 1);
      } else files.push({ id: f.id, name: f.name, url: f.webViewLink, mimeType: f.mimeType, modified: f.modifiedTime.slice(0, 10), path });
    }
  };
  await walk(folder.id, "", 0);
  files.sort((a, b) => a.path.localeCompare(b.path) || b.modified.localeCompare(a.modified));
  const missing = DOC_TEMPLATE.filter((t) => !folders.has(t));
  return { folder: { id: folder.id, name: folder.name, url: folder.webViewLink }, files, missing };
}

/** Finds a child folder by name, or makes it. */
async function childFolder(parentId: string, name: string, list: ListChildren, writer: DriveWriter): Promise<string> {
  const hit = (await list(parentId)).find((f) => f.mimeType === FOLDER && f.name === name);
  return hit ? hit.id : (await writer.createFolder(parentId, name)).id;
}

/**
 * Makes the family folder ("1016 Rip Strip Rope Protector") with the template inside, or adds the template
 * folders an existing family folder is missing. Never renames, moves or deletes anything.
 */
export async function ensureFamilyFolder(rootId: string, family: string, productName: string, list: ListChildren, writer: DriveWriter): Promise<{ url: string; created: string[] }> {
  const created: string[] = [];
  const top = await list(rootId);
  const fam = top.find((f) => f.mimeType === FOLDER && familyOfFolder(f.name) === family);
  let famId: string;
  let url: string;
  if (fam) {
    famId = fam.id;
    url = fam.webViewLink;
  } else {
    const name = `${family} ${productName.replace(/[\\/]+/g, " ").trim()}`.trim();
    const made = await writer.createFolder(rootId, name);
    famId = made.id;
    url = made.url;
    created.push(name);
  }
  for (const path of DOC_TEMPLATE) {
    let parent = famId;
    const parts = path.split("/");
    for (const part of parts) {
      const before = (await list(parent)).find((f) => f.mimeType === FOLDER && f.name === part);
      if (before) parent = before.id;
      else {
        parent = (await writer.createFolder(parent, part)).id;
        created.push(path);
      }
    }
  }
  return { url, created };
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

/** Demo files (DEMO_DATA=1): 1016 follows the template, 1001 is an older folder missing some of it. */
export const demoLister: ListChildren = async (id) => {
  const t = "2026-11-02T10:00:00Z";
  const folder = (fid: string, name: string) => ({ id: fid, name, mimeType: FOLDER, modifiedTime: t, webViewLink: "#" });
  const file = (fid: string, name: string, mimeType: string, modifiedTime = t) => ({ id: fid, name, mimeType, modifiedTime, webViewLink: "#" });
  switch (id) {
    case "demo-root": return [folder("f1016", "1016 Rip Strip Rope Protector"), folder("f1001", "1001 Quick Fire Cam Release")];
    case "f1016": return [folder("f1016-s", "01 Specs"), folder("f1016-d", "02 Design Files"), folder("f1016-v", "03 Vendor Communications & Samples")];
    case "f1016-s": return [file("spec1016", "1016 Production Specifications", "application/vnd.google-apps.presentation")];
    case "f1016-d": return [folder("f1016-a", "ARCHIVE"), file("cad1016", "Rope Protector Clamp v7.step", "application/octet-stream")];
    case "f1016-v": return [file("v1016", "Sample 02 Comments", "application/vnd.google-apps.presentation", "2026-10-12T10:00:00Z")];
    case "f1001": return [file("spec1001", "1001 Production Specifications", "application/vnd.google-apps.presentation", "2025-06-01T10:00:00Z")];
    default: return [];
  }
};

/** Fetches a file's bytes as PDF (Google Slides/Docs are exported). */
export type FetchPdf = (file: DocFile) => Promise<Buffer>;

const EXPORTABLE = ["application/vnd.google-apps.presentation", "application/vnd.google-apps.document", "application/vnd.google-apps.spreadsheet"];

/**
 * The production specification for a family: the newest file with "spec" in its name that is a PDF or a
 * Google Slides/Doc (exported to PDF). Top level of the family folder first, then subfolders.
 */
export function pickSpec(files: DocFile[]): DocFile | null {
  const ok = files.filter((f) => /spec/i.test(f.name) && !/sent|archive|published/i.test(f.path) && (f.mimeType === "application/pdf" || EXPORTABLE.includes(f.mimeType)));
  // "01 Specs" first, then the top of the family folder, then anywhere else; newest first.
  const rank = (f: DocFile) => (/^01 Specs/i.test(f.path) ? 0 : f.path === "" ? 1 : 2);
  ok.sort((a, b) => rank(a) - rank(b) || b.modified.localeCompare(a.modified));
  return ok[0] ?? null;
}

export interface SpecAttachments {
  attachments: { filename: string; mimeType: string; content: Buffer }[];
  /** Families with no spec found (or that failed to download), for the result message. */
  missing: string[];
  /** Copies saved to "01 Specs/Sent". */
  saved: string[];
  /** Specs older than a later change to the product (see staleSpec), as "1016 (Case Qty changed 2026-04-02)". */
  stale: string[];
  /** Families with no published version: the live deck was sent instead. */
  unpublished: string[];
  /** Families whose live deck changed after the version that was sent, as "1016 (sent V3; deck edited 2026-12-12)". */
  drafts: string[];
  /** The same PDFs by family (for the production package zips). */
  byFamily: { family: string; filename: string; content: Buffer }[];
}

/** "1016 Production Specifications - Rev 2026-12-11.pdf": the deck's last edit date tells versions apart. */
export function specFilename(spec: DocFile): string {
  const base = spec.name.replace(/\.pdf$/i, "").replace(/\s*-\s*Rev\s+\S+$/i, "").replace(/[\\/:*?"<>|]+/g, " ").trim();
  return `${base} - Rev ${spec.modified}.pdf`;
}

/**
 * Production specifications PDFs for the SKU families on a PO, for attaching to the PO email: the newest
 * published version (01 Specs/Published), else the live deck exported. Never throws: failures go to
 * `missing`. With `save`, each PDF sent is also kept in the family's "01 Specs/Sent" as "PO 85 - <file>".
 */
export async function specAttachments(
  rootId: string,
  families: string[],
  list: ListChildren,
  fetchPdf: FetchPdf,
  opts: { maxBytes?: number; save?: { writer: DriveWriter; poNumber: string }; log?: Parameters<typeof staleSpec>[2] } = {},
): Promise<SpecAttachments> {
  const maxBytes = opts.maxBytes ?? 20_000_000;
  const out: SpecAttachments = { attachments: [], missing: [], saved: [], stale: [], unpublished: [], drafts: [], byFamily: [] };
  let total = 0;
  for (const fam of [...new Set(families)]) {
    try {
      const docs = await familyDocs(rootId, fam, list);
      const live = pickSpec(docs.files);
      const pub = latestPublished(docs.files);
      const send = pub ?? live;
      if (!send || !docs.folder) {
        out.missing.push(fam);
        continue;
      }
      if (!pub) out.unpublished.push(fam);
      else if (live && live.modified > pub.modified) out.drafts.push(`${fam} (sent V${versionOf(pub.name)}; deck edited ${live.modified})`);
      const old = opts.log ? staleSpec(send, fam, opts.log) : null;
      if (old) out.stale.push(`${fam} (${old.field} changed ${old.date})`);
      const data = await fetchPdf(send);
      if (total + data.length > maxBytes) {
        out.missing.push(`${fam} (too large to attach)`);
        continue;
      }
      total += data.length;
      const filename = pub ? pub.name : specFilename(send);
      out.attachments.push({ filename, mimeType: "application/pdf", content: data });
      out.byFamily.push({ family: fam, filename, content: data });
      if (opts.save) {
        try {
          const specs = await childFolder(docs.folder.id, "01 Specs", list, opts.save.writer);
          const sent = await childFolder(specs, "Sent", list, opts.save.writer);
          const name = `PO ${opts.save.poNumber} - ${filename}`;
          if (!(await list(sent)).some((f) => f.name === name)) await opts.save.writer.upload(sent, name, "application/pdf", data);
          out.saved.push(name);
        } catch {
          /* the email still goes; saving a copy is a bonus */
        }
      }
    } catch {
      out.missing.push(fam);
    }
  }
  return out;
}

/** Product fields a spec describes: a change after the spec's last edit means the spec may be stale. */
export const SPEC_FIELDS = ["Name", "Primary Vendor", "Unit Barcode", "Case Qty", "Case ID Barcode", "Country of Origin", "HS Code", "Weight (lbs)", "Height (in)", "Width (in)", "Length (in)"];

/**
 * The newest Change Log change to a spec field on the family's SKUs that is later than the spec's last
 * edit, or null when the spec is up to date.
 */
export function staleSpec(spec: DocFile | null, family: string, log: { timestamp?: unknown; table?: unknown; recordId?: unknown; field?: unknown }[]): { date: string; field: string; sku: string } | null {
  if (!spec) return null;
  let best: { date: string; field: string; sku: string } | null = null;
  for (const r of log) {
    const sku = String(r.recordId ?? "");
    if (r.table !== "Products" || (/^(\d+)/.exec(sku)?.[1] ?? sku) !== family || !SPEC_FIELDS.includes(String(r.field))) continue;
    const date = String(r.timestamp ?? "").slice(0, 10);
    if (date > spec.modified && (!best || date > best.date)) best = { date, field: String(r.field), sku };
  }
  return best;
}

/** Folder creation and uploads as the app's service account. */
export function driveWriter(): DriveWriter {
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/drive"] });
  return {
    async createFolder(parentId, name) {
      const client = await auth.getClient();
      const r = await client.request<{ id: string; webViewLink: string }>({
        url: "https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,webViewLink",
        method: "POST",
        data: { name, mimeType: FOLDER, parents: [parentId] },
      });
      return { id: r.data.id, url: r.data.webViewLink };
    },
    async upload(parentId, name, mimeType, data) {
      const client = await auth.getClient();
      const boundary = `avant${Date.now()}`;
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parentId] })}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
        data,
        Buffer.from(`\r\n--${boundary}--`),
      ]);
      await client.request({ url: "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id", method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body });
    },
  };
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

/**
 * Master production specifications (Brent, 2026-12-12): a Google Slides deck named this, at the top of the
 * Production Documents folder. "Create production specifications" on a product page copies it into the
 * family's 01 Specs and fills its {{fields}} from HQ. Brent edits the master to change every new deck.
 */
export const SPECS_TEMPLATE_NAME = "Master Production Specifications";
const SLIDES = "application/vnd.google-apps.presentation";

type Row = Record<string, unknown>;
const str = (v: unknown) => String(v ?? "").trim();

/** "12/11/2026", the date style the existing decks use. */
export function specDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${m}/${d}/${y}`;
}

/**
 * The {{field}} values for a new production specifications deck. `family` is every product in the SKU
 * family (variants share one deck); discontinued variants are left out. Blank HQ fields read "[not set in HQ]".
 */
export function specFields(product: Row, family: Row[], vendor: Row | null, author: string, today: string): Record<string, string> {
  const unset = "[not set in HQ]";
  const v = (x: unknown) => str(x) || unset;
  const sku = str(product.sku);
  const variants = family.filter((p) => str(p.sku) && str(p.status) !== "Discontinued");
  if (!variants.some((p) => str(p.sku) === sku)) variants.unshift(product);
  variants.sort((a, b) => str(a.sku).localeCompare(str(b.sku)));
  return {
    productName: v(product.name),
    sku,
    skuList: variants.map((p) => str(p.sku)).join(", "),
    upc: v(product.unitBarcode),
    upcList: variants.map((p) => `${str(p.sku)}: ${v(p.unitBarcode)}`).join("\n"),
    caseQty: v(product.caseQty),
    caseBarcode: v(product.caseIdBarcode),
    countryOfOrigin: v(product.countryOfOrigin),
    hsCode: v(product.hsCode),
    vendor: v(product.primaryVendor),
    vendorContact: v(vendor?.contactName),
    vendorEmail: v(vendor?.email),
    vendorPhone: v(vendor?.phone),
    vendorAddress: v(vendor?.addressEnglish),
    vendorAddressChinese: str(vendor?.addressChinese),
    author,
    date: specDate(today),
  };
}

/** Copies a file and fills a Slides deck's {{fields}}, as the app's service account. */
export interface SpecsWriter extends DriveWriter {
  copy(fileId: string, parentId: string, name: string): Promise<{ id: string; url: string }>;
  fillFields(presentationId: string, fields: Record<string, string>): Promise<void>;
}

/**
 * Makes the family's production specifications from the master deck. Refuses when the family already has
 * one (any file with "spec" in its name outside archive and Sent folders, the same file PO emails attach).
 * Makes the family folder and template folders first when they're missing.
 */
export async function createProductionSpecs(
  rootId: string,
  family: string,
  productName: string,
  fields: Record<string, string>,
  list: ListChildren,
  writer: SpecsWriter,
): Promise<{ name: string; url: string }> {
  const before = await familyDocs(rootId, family, list);
  const existing = pickSpec(before.files) ?? latestPublished(before.files);
  if (existing) throw new Error(`Family ${family} already has production specifications: ${existing.name}.`);
  const template = (await list(rootId)).find((f) => f.mimeType === SLIDES && f.name.trim().toLowerCase() === SPECS_TEMPLATE_NAME.toLowerCase());
  if (!template) throw new Error(`No "${SPECS_TEMPLATE_NAME}" deck at the top of the Production Documents folder.`);
  await ensureFamilyFolder(rootId, family, productName, list, writer);
  const fam = (await list(rootId)).find((f) => f.mimeType === FOLDER && familyOfFolder(f.name) === family);
  if (!fam) throw new Error(`Couldn't find the folder for family ${family}.`);
  const specs = await childFolder(fam.id, "01 Specs", list, writer);
  const name = `${productName.replace(/[\\/]+/g, " ").trim()} Production Specifications`;
  const made = await writer.copy(template.id, specs, name);
  await writer.fillFields(made.id, fields);
  return { name, url: made.url };
}

/** driveWriter plus copying files and filling Slides fields (Drive + Slides APIs). */
export function specsWriter(): SpecsWriter {
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/drive"] });
  return {
    ...driveWriter(),
    async copy(fileId, parentId, name) {
      const client = await auth.getClient();
      const r = await client.request<{ id: string; webViewLink: string }>({
        url: `https://www.googleapis.com/drive/v3/files/${fileId}/copy?supportsAllDrives=true&fields=id,webViewLink`,
        method: "POST",
        data: { name, parents: [parentId] },
      });
      return { id: r.data.id, url: r.data.webViewLink };
    },
    async fillFields(presentationId, fields) {
      const client = await auth.getClient();
      const requests = Object.entries(fields).map(([k, text]) => ({ replaceAllText: { containsText: { text: `{{${k}}}`, matchCase: true }, replaceText: text } }));
      try {
        await client.request({ url: `https://slides.googleapis.com/v1/presentations/${presentationId}:batchUpdate`, method: "POST", data: { requests } });
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        if (/has not been used|is disabled/i.test(m)) throw new Error("The deck was copied but its fields weren't filled: the Google Slides API is off. One time, in Cloud Shell: gcloud services enable slides.googleapis.com --project avant-ops");
        throw e;
      }
    },
  };
}

/**
 * Published versions (Brent, 2026-12-12): the live deck is a draft; "Publish new version" stamps the next V
 * number and today's date on its cover, adds a Revision Log row, and saves a PDF named
 * "<Product> Production Specifications V3.pdf" in 01 Specs/Published. Version numbers only go up on publish,
 * and PO emails attach the newest published PDF.
 */
export const PUBLISHED_FOLDER = "Published";

/** The V number in a file name ("… Production Specifications V3.pdf" → 3). */
export function versionOf(name: string): number | null {
  const m = /\bV(\d+)\b/i.exec(name.replace(/\.pdf$/i, ""));
  return m ? Number(m[1]) : null;
}

/** Published PDFs, newest version first. */
export function publishedVersions(files: DocFile[]): DocFile[] {
  return files
    .filter((f) => /^01 Specs \/ Published$/i.test(f.path) && f.mimeType === "application/pdf" && versionOf(f.name) != null)
    .sort((a, b) => (versionOf(b.name) ?? 0) - (versionOf(a.name) ?? 0));
}
export const latestPublished = (files: DocFile[]) => publishedVersions(files)[0] ?? null;

/** "Clip Brush Production Specifications V2" → "Clip Brush Production Specifications V3.pdf". */
export function publishedName(specName: string, version: number): string {
  const base = specName.replace(/\.pdf$/i, "").replace(/\s*-\s*Rev\s+\S+$/i, "").replace(/\s+V\d+\b/i, "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return `${base} V${version}.pdf`;
}

type SlidesText = { textElements?: { textRun?: { content?: string } }[] };
type SlidesElement = {
  objectId: string;
  shape?: { text?: SlidesText };
  table?: { columns?: number; tableRows?: { tableCells?: { text?: SlidesText }[] }[] };
  elementGroup?: { children?: SlidesElement[] };
};
export interface SlidesDeck {
  slides?: { objectId: string; pageElements?: SlidesElement[] }[];
}
export interface DeckInfo {
  coverId: string;
  /** "Production Specifications V3" exactly as on the cover. */
  versionText: string | null;
  version: number | null;
  coverDate: string | null;
  log: { id: string; columns: number; rows: string[][] } | null;
}

const textOf = (t?: SlidesText) => (t?.textElements ?? []).map((e) => e.textRun?.content ?? "").join("");
const flat = (els: SlidesElement[] = []): SlidesElement[] => els.flatMap((e) => [e, ...flat(e.elementGroup?.children)]);

/** The cover's version and date, and the Revision Log table (first row starts "Version"). */
export function readDeck(deck: SlidesDeck): DeckInfo {
  const slides = deck.slides ?? [];
  const cover = slides[0];
  const coverText = flat(cover?.pageElements).map((e) => textOf(e.shape?.text)).join("\n");
  const vm = /Production Specifications[ \t]+V(\d+)/i.exec(coverText);
  const dm = /\b\d{1,2}\/\d{1,2}\/\d{4}\b/.exec(coverText);
  let log: DeckInfo["log"] = null;
  for (const sl of slides) {
    for (const e of flat(sl.pageElements)) {
      const rows = (e.table?.tableRows ?? []).map((r) => (r.tableCells ?? []).map((c) => textOf(c.text).trim()));
      if (!log && rows.length && /^version$/i.test(rows[0][0] ?? "")) log = { id: e.objectId, columns: e.table?.columns ?? rows[0].length, rows };
    }
  }
  return { coverId: cover?.objectId ?? "", versionText: vm ? vm[0] : null, version: vm ? Number(vm[1]) : null, coverDate: dm ? dm[0] : null, log };
}

/** Slides API requests that stamp version `next` and today's date on the cover and add the Revision Log row. */
export function publishRequests(info: DeckInfo, next: number, note: string, author: string, today: string): object[] {
  const out: object[] = [];
  const page = info.coverId ? { pageObjectIds: [info.coverId] } : {};
  if (info.versionText && info.version !== next) {
    out.push({ replaceAllText: { containsText: { text: info.versionText, matchCase: true }, replaceText: info.versionText.replace(/V\d+$/i, `V${next}`), ...page } });
  }
  const date = specDate(today);
  if (info.coverDate && info.coverDate !== date) out.push({ replaceAllText: { containsText: { text: info.coverDate, matchCase: true }, replaceText: date, ...page } });
  const log = info.log;
  if (log && !log.rows.slice(1).some((r) => (r[0] ?? "").toUpperCase() === `V${next}`)) {
    const row = log.rows.length >= 2 ? 1 : 0;
    out.push({ insertTableRows: { tableObjectId: log.id, cellLocation: { rowIndex: row }, insertBelow: row === 0, number: 1 } });
    [`V${next}`, date, note, author].slice(0, log.columns).forEach((text, columnIndex) => {
      if (text) out.push({ insertText: { objectId: log.id, cellLocation: { rowIndex: 1, columnIndex }, text, insertionIndex: 0 } });
    });
  }
  return out;
}

export interface SlidesApi {
  get(presentationId: string): Promise<SlidesDeck>;
  batchUpdate(presentationId: string, requests: object[]): Promise<void>;
}

/**
 * Publishes the family's live deck as the next version (see PUBLISHED_FOLDER). The first publish keeps the
 * cover's number (V1 on a new deck, V4 on an older one); after that it's the last published + 1.
 */
export async function publishSpecs(
  rootId: string,
  family: string,
  note: string,
  author: string,
  today: string,
  list: ListChildren,
  deps: { slides: SlidesApi; fetchPdf: FetchPdf; writer: DriveWriter },
): Promise<{ version: number; name: string }> {
  const docs = await familyDocs(rootId, family, list);
  const live = pickSpec(docs.files);
  if (!live || !docs.folder) throw new Error(`Family ${family} has no production specifications yet.`);
  if (live.mimeType !== SLIDES) throw new Error(`Publishing works on a Google Slides deck; ${live.name} isn't one.`);
  const last = latestPublished(docs.files);
  const info = readDeck(await deps.slides.get(live.id));
  if (info.version == null) throw new Error(`Put "Production Specifications V1" (or the current V number) on the cover of ${live.name} first.`);
  const next = last ? (versionOf(last.name) ?? 0) + 1 : info.version;
  const text = note.trim() || (last ? "" : "First release");
  if (!text) throw new Error("Add a short note on what changed in this version.");
  const requests = publishRequests(info, next, text, author, today);
  if (requests.length) await deps.slides.batchUpdate(live.id, requests);
  const pdf = await deps.fetchPdf(live);
  const specs = await childFolder(docs.folder.id, "01 Specs", list, deps.writer);
  const folder = await childFolder(specs, PUBLISHED_FOLDER, list, deps.writer);
  const name = publishedName(live.name, next);
  if ((await list(folder)).some((f) => f.name === name)) throw new Error(`${name} is already published.`);
  await deps.writer.upload(folder, name, "application/pdf", pdf);
  return { version: next, name };
}

/** Slides API as the app's service account. */
export function slidesApi(): SlidesApi {
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/drive"] });
  const call = async <T>(url: string, data?: object) => {
    const client = await auth.getClient();
    try {
      return (await client.request<T>({ url, method: data ? "POST" : "GET", data })).data;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (/has not been used|is disabled/i.test(m)) throw new Error("The Google Slides API is off. One time, in Cloud Shell: gcloud services enable slides.googleapis.com --project avant-ops");
      throw e;
    }
  };
  return {
    get: (id) => call<SlidesDeck>(`https://slides.googleapis.com/v1/presentations/${id}?fields=slides(objectId,pageElements)`),
    async batchUpdate(id, requests) {
      await call(`https://slides.googleapis.com/v1/presentations/${id}:batchUpdate`, { requests });
    },
  };
}
