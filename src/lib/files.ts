/**
 * File storage for things that don't fit in a sheet cell: brand assets
 * (logos) and attachments on desk replies. A Cloud Storage bucket
 * (FILES_BUCKET, see docs/SETUP.md §11) in production, memory in demo mode
 * and tests.
 *
 * Paths:
 *   brand/web/<file>     logos for screens and email (PNG, SVG)
 *   brand/print/<file>   logos for print (PDF, EPS, AI, SVG)
 *   brand/bw/<file>      black and white logos (one-color printing, engraving, stamps)
 *   cs/<ticket>/<file>   files attached to a desk reply
 *   feedback/<id>/<file> screenshots on a bug report or feature idea
 *   notes/<id>/<file>    photos on a product developer note
 *   licensing/<deal>/<file> signed contracts and papers for a license deal (Finance only)
 */
import { GoogleAuth } from "google-auth-library";

export interface StoredFile {
  path: string;
  name: string;
  type: string;
  size: number;
  updated?: string;
}

export interface FileStore {
  put(path: string, data: Buffer, type: string): Promise<StoredFile>;
  get(path: string): Promise<{ data: Buffer; type: string }>;
  list(prefix: string): Promise<StoredFile[]>;
  remove(path: string): Promise<void>;
}

import { BRAND_KINDS, type BrandKind } from "./brand";
export { BRAND_KINDS, BRAND_LABELS, type BrandKind } from "./brand";
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
/** Gmail takes 25 MB per message; base64 adds a third. */
export const MAX_ATTACH_TOTAL = 18 * 1024 * 1024;

/** "My Logo (v2).png" -> "My-Logo-v2.png": safe as an object name and an email attachment name. */
export function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  const clean = base.normalize("NFKD").replace(/[^\w.\- ]+/g, "").trim().replace(/\s+/g, "-").replace(/-+/g, "-");
  return clean.replace(/^\.+/, "").slice(-120) || "file";
}

export const fileName = (path: string) => path.split("/").pop() ?? path;

/** Only paths the app itself writes: no "..", no leading slash, known top folders. */
export function validPath(path: string): boolean {
  return /^(brand\/(web|print|bw)|cs\/[\w-]+|feedback\/[\w-]+|notes\/[\w-]+|licensing\/[\w-]+)\/[\w.\- ]+$/.test(path) && !path.includes("..");
}

export class MemoryFiles implements FileStore {
  files = new Map<string, { data: Buffer; type: string; updated: string }>();
  async put(path: string, data: Buffer, type: string) {
    const updated = new Date().toISOString();
    this.files.set(path, { data, type, updated });
    return { path, name: fileName(path), type, size: data.length, updated };
  }
  async get(path: string) {
    const f = this.files.get(path);
    if (!f) throw new Error(`File not found: ${fileName(path)}`);
    return { data: f.data, type: f.type };
  }
  async list(prefix: string) {
    return [...this.files.entries()]
      .filter(([p]) => p.startsWith(prefix))
      .map(([path, f]) => ({ path, name: fileName(path), type: f.type, size: f.data.length, updated: f.updated }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }
  async remove(path: string) {
    this.files.delete(path);
  }
}

interface GcsObject {
  name: string;
  contentType?: string;
  size?: string;
  updated?: string;
}

const toStored = (o: GcsObject): StoredFile => ({ path: o.name, name: fileName(o.name), type: o.contentType ?? "application/octet-stream", size: Number(o.size ?? 0), updated: o.updated });

export class GcsFiles implements FileStore {
  private auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/devstorage.read_write"] });
  constructor(private bucket: string) {}

  private async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.auth.getAccessToken();
    const res = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` } });
    if (!res.ok && !(init.method === "DELETE" && res.status === 404)) {
      throw new Error(`Cloud Storage said HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    return res;
  }

  private obj = (path: string) => `https://storage.googleapis.com/storage/v1/b/${this.bucket}/o/${encodeURIComponent(path)}`;

  async put(path: string, data: Buffer, type: string) {
    const url = `https://storage.googleapis.com/upload/storage/v1/b/${this.bucket}/o?uploadType=media&name=${encodeURIComponent(path)}`;
    const res = await this.fetch(url, { method: "POST", headers: { "Content-Type": type || "application/octet-stream" }, body: new Uint8Array(data) });
    return toStored((await res.json()) as GcsObject);
  }

  async get(path: string) {
    const res = await this.fetch(`${this.obj(path)}?alt=media`);
    return { data: Buffer.from(await res.arrayBuffer()), type: res.headers.get("content-type") ?? "application/octet-stream" };
  }

  async list(prefix: string) {
    const out: StoredFile[] = [];
    let pageToken = "";
    do {
      const res = await this.fetch(`https://storage.googleapis.com/storage/v1/b/${this.bucket}/o?prefix=${encodeURIComponent(prefix)}${pageToken ? `&pageToken=${pageToken}` : ""}`);
      const j = (await res.json()) as { items?: GcsObject[]; nextPageToken?: string };
      out.push(...(j.items ?? []).map(toStored));
      pageToken = j.nextPageToken ?? "";
    } while (pageToken);
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  async remove(path: string) {
    await this.fetch(this.obj(path), { method: "DELETE" });
  }
}

/** Brand assets, web then print. */
export async function listBrandAssets(store: FileStore): Promise<Record<BrandKind, StoredFile[]>> {
  const [web, print, bw] = await Promise.all(BRAND_KINDS.map((k) => store.list(`brand/${k}/`)));
  return { web, print, bw };
}

/**
 * The logos a donation or sponsorship reply gets: one web, one print and one black and white file from Brand
 * assets, preferring names with "logo" in them. Empty when there's no storage or no assets.
 */
export async function brandLogos(store: FileStore | null | undefined): Promise<StoredFile[]> {
  if (!store) return [];
  const assets = await listBrandAssets(store);
  const pick = (files: StoredFile[]) => files.find((f) => /logo/i.test(f.name)) ?? files[0];
  return BRAND_KINDS.map((k) => pick(assets[k])).filter((f): f is StoredFile => !!f);
}
