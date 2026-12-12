/**
 * Off-site backup every other week (roadmap 25): a plain copy anyone can open without the app.
 *
 * Into the Shared drive "Avant HQ backups" (the app's service account is a Content manager), each run
 * makes a dated folder with:
 *   - "Avant HQ data <date>": a Google Sheet with one tab per app table
 *   - Shopify CSVs: products (one row per variant), customers, orders, order lines, inventory
 * and keeps the newest KEEP_COPIES folders, moving older ones to the drive's trash (30 days to undo).
 * Read only everywhere except the backup drive.
 */
import { GoogleAuth } from "google-auth-library";
import { DB_TABLES } from "@/schema/db";
import type { TableSchema } from "@/schema/types";
import type { SheetsDb } from "./sheets";
import type { ShopifyClient } from "./shopify";
import { exportShopify } from "./shopify-export";

export const BACKUP_DRIVE_NAME = "Avant HQ backups";
export const KEEP_COPIES = 12;
/** Every other week; the morning run starts one once the last good one is this old. */
export const BACKUP_EVERY_DAYS = 14;

type Cell = string | number | boolean;
export interface BackupTab {
  title: string;
  rows: Cell[][];
}
export interface BackupFolder {
  id: string;
  name: string;
}

export interface BackupStore {
  /** The backup drive's id, or a clear error saying how to set it up. */
  root(): Promise<string>;
  createFolder(parent: string, name: string): Promise<string>;
  createSheet(folder: string, name: string, tabs: BackupTab[]): Promise<string>;
  uploadCsv(folder: string, name: string, csv: string): Promise<void>;
  listFolders(parent: string): Promise<BackupFolder[]>;
  trash(id: string): Promise<void>;
}

export function csvOf(rows: Cell[][]): string {
  const cell = (v: Cell) => {
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

const cellOf = (v: unknown): Cell => (v === null || v === undefined ? "" : typeof v === "number" || typeof v === "boolean" ? v : String(v));

/** One tab per table: the header row as the Sheet has it, then every record's values. */
export async function tableTabs(db: SheetsDb, tables: readonly TableSchema[] = DB_TABLES): Promise<{ tabs: BackupTab[]; rows: number }> {
  const tabs: BackupTab[] = [];
  let rows = 0;
  for (const t of tables) {
    const records = await db.readTableIfExists(t);
    tabs.push({ title: t.tab.slice(0, 100), rows: [t.columns.map((c) => c.header), ...records.map((r) => t.columns.map((c) => cellOf(r.values[c.key])))] });
    rows += records.length;
  }
  return { tabs, rows };
}

/** Folder names sort by date: "Avant HQ backup 2026-12-14". */
export const folderName = (date: string) => `Avant HQ backup ${date}`;
const isBackupFolder = (name: string) => /^Avant HQ backup \d{4}-\d{2}-\d{2}/.test(name);

/** The folders to move to trash: everything but the newest `keep` backup folders. Other folders are left alone. */
export function foldersToPrune(folders: BackupFolder[], keep = KEEP_COPIES): BackupFolder[] {
  return folders
    .filter((f) => isBackupFolder(f.name))
    .sort((a, b) => b.name.localeCompare(a.name))
    .slice(keep);
}

/** Whether a scheduled backup is due: no good run yet, or the last good one is 14+ days old (13.5 to allow for clock drift). */
export function backupDue(lastOkAt: string | null, now: Date): boolean {
  if (!lastOkAt) return true;
  const t = Date.parse(lastOkAt);
  return isNaN(t) || now.getTime() - t >= (BACKUP_EVERY_DAYS - 0.5) * 86_400_000;
}

export async function runBackup(opts: { db: SheetsDb; shopify: ShopifyClient | null; store: BackupStore; date: string; keep?: number }): Promise<string> {
  const { db, store, date } = opts;
  const root = await store.root();
  const name = folderName(date);
  const existing = (await store.listFolders(root)).filter((f) => f.name.startsWith(name)).length;
  const folder = await store.createFolder(root, existing ? `${name} (${existing + 1})` : name);

  const { tabs, rows } = await tableTabs(db);
  await store.createSheet(folder, `Avant HQ data ${date}`, tabs);
  const parts = [`App data: ${tabs.length} tables, ${rows.toLocaleString("en-US")} rows.`];

  if (opts.shopify) {
    try {
      const files = await exportShopify(opts.shopify);
      for (const f of files) await store.uploadCsv(folder, `Shopify ${f.name} ${date}.csv`, csvOf(f.rows));
      parts.push(`Shopify: ${files.map((f) => `${(f.rows.length - 1).toLocaleString("en-US")} ${f.name}`).join(", ")}.`);
    } catch (e) {
      parts.push(`Shopify export failed: ${e instanceof Error ? e.message : String(e)}`);
      throw new Error(`${parts.join(" ")} (the app data copy was saved)`);
    }
  } else {
    parts.push("Shopify skipped (not connected).");
  }

  const old = foldersToPrune(await store.listFolders(root), opts.keep ?? KEEP_COPIES);
  for (const f of old) await store.trash(f.id);
  if (old.length) parts.push(`Moved ${old.length} old cop${old.length === 1 ? "y" : "ies"} to the drive's trash.`);
  return `Saved "${name}". ${parts.join(" ")}`;
}

// ---------------------------------------------------------------------------
// Google Drive (the Shared drive) + Sheets.

const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const FOLDER = "application/vnd.google-apps.folder";

export class DriveBackupStore implements BackupStore {
  private auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/drive", "https://www.googleapis.com/auth/spreadsheets"] });

  private async req<T>(opts: { url: string; method?: "GET" | "POST" | "PATCH"; data?: unknown; headers?: Record<string, string>; body?: string }): Promise<T> {
    const client = await this.auth.getClient();
    try {
      const r = await client.request<T>({ url: opts.url, method: opts.method ?? "GET", data: opts.body ?? opts.data, headers: opts.headers });
      return r.data;
    } catch (e) {
      const err = e as { response?: { status?: number; data?: { error?: { message?: string } } }; message?: string };
      const m = err.response?.data?.error?.message ?? err.message ?? String(e);
      if (/has not been used|is disabled/i.test(m)) throw new Error(`Google Drive API is off for the project. One time, in Cloud Shell: gcloud services enable drive.googleapis.com --project avant-ops`);
      throw new Error(m);
    }
  }

  async root(): Promise<string> {
    // Matched without regard to capitals ("Avant HQ Backups" works too).
    const q = encodeURIComponent(`name contains 'Avant HQ'`);
    const r = await this.req<{ drives?: { id: string; name: string }[] }>({ url: `${DRIVE}/drives?q=${q}&pageSize=50` });
    const d = (r.drives ?? []).find((x) => x.name.trim().toLowerCase() === BACKUP_DRIVE_NAME.toLowerCase());
    if (!d) {
      throw new Error(
        `No Shared drive named "${BACKUP_DRIVE_NAME}" that the app can see. In Google Drive (as brent@avantclimbing.com): Shared drives → New → "${BACKUP_DRIVE_NAME}", then add avant-ops-app@avant-ops.iam.gserviceaccount.com as Content manager.`,
      );
    }
    return d.id;
  }

  async createFolder(parent: string, name: string): Promise<string> {
    const r = await this.req<{ id: string }>({ url: `${DRIVE}/files?supportsAllDrives=true&fields=id`, method: "POST", data: { name, mimeType: FOLDER, parents: [parent] } });
    return r.id;
  }

  async createSheet(folder: string, name: string, tabs: BackupTab[]): Promise<string> {
    const file = await this.req<{ id: string }>({
      url: `${DRIVE}/files?supportsAllDrives=true&fields=id`,
      method: "POST",
      data: { name, mimeType: "application/vnd.google-apps.spreadsheet", parents: [folder] },
    });
    const meta = await this.req<{ sheets: { properties: { sheetId: number } }[] }>({ url: `${SHEETS}/${file.id}?fields=sheets.properties.sheetId` });
    const firstId = meta.sheets[0]?.properties.sheetId;
    const requests: unknown[] = tabs.map((t, i) => ({
      addSheet: {
        properties: {
          title: t.title,
          index: i,
          gridProperties: { rowCount: Math.max(2, t.rows.length + 1), columnCount: Math.max(1, ...t.rows.map((r) => r.length)), frozenRowCount: 1 },
        },
      },
    }));
    if (firstId !== undefined) requests.push({ deleteSheet: { sheetId: firstId } });
    await this.req({ url: `${SHEETS}/${file.id}:batchUpdate`, method: "POST", data: { requests } });
    // Values in batches so one request never gets too big.
    let batch: { range: string; values: Cell[][] }[] = [];
    let size = 0;
    const flush = async () => {
      if (!batch.length) return;
      await this.req({ url: `${SHEETS}/${file.id}/values:batchUpdate`, method: "POST", data: { valueInputOption: "RAW", data: batch } });
      batch = [];
      size = 0;
    };
    for (const t of tabs) {
      for (let i = 0; i < t.rows.length; i += 5000) {
        const chunk = t.rows.slice(i, i + 5000);
        batch.push({ range: `'${t.title.replace(/'/g, "''")}'!A${i + 1}`, values: chunk });
        size += chunk.reduce((n, r) => n + r.length, 0);
        if (size > 200_000) await flush();
      }
    }
    await flush();
    return `https://docs.google.com/spreadsheets/d/${file.id}`;
  }

  async uploadCsv(folder: string, name: string, csv: string): Promise<void> {
    const boundary = `avant${Date.now().toString(36)}`;
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [folder], mimeType: "text/csv" })}\r\n` +
      `--${boundary}\r\nContent-Type: text/csv; charset=UTF-8\r\n\r\n${csv}\r\n--${boundary}--`;
    await this.req({ url: `${UPLOAD}?uploadType=multipart&supportsAllDrives=true&fields=id`, method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body });
  }

  async listFolders(parent: string): Promise<BackupFolder[]> {
    const q = encodeURIComponent(`'${parent}' in parents and mimeType = '${FOLDER}' and trashed = false`);
    const out: BackupFolder[] = [];
    let page = "";
    do {
      const r = await this.req<{ files?: BackupFolder[]; nextPageToken?: string }>({
        url: `${DRIVE}/files?q=${q}&corpora=drive&driveId=${parent}&includeItemsFromAllDrives=true&supportsAllDrives=true&pageSize=200&fields=nextPageToken,files(id,name)${page ? `&pageToken=${page}` : ""}`,
      });
      out.push(...(r.files ?? []));
      page = r.nextPageToken ?? "";
    } while (page);
    return out;
  }

  async trash(id: string): Promise<void> {
    await this.req({ url: `${DRIVE}/files/${id}?supportsAllDrives=true`, method: "PATCH", data: { trashed: true } });
  }
}

/** In memory, for tests and demo mode. */
export class MemoryBackupStore implements BackupStore {
  folders: { id: string; parent: string; name: string; trashed: boolean }[] = [];
  sheets: { folder: string; name: string; tabs: BackupTab[] }[] = [];
  csvs: { folder: string; name: string; csv: string }[] = [];
  constructor(private hasDrive = true) {}
  async root() {
    if (!this.hasDrive) throw new Error(`No Shared drive named "${BACKUP_DRIVE_NAME}" that the app can see.`);
    return "drive";
  }
  async createFolder(parent: string, name: string) {
    const id = `f${this.folders.length + 1}`;
    this.folders.push({ id, parent, name, trashed: false });
    return id;
  }
  async createSheet(folder: string, name: string, tabs: BackupTab[]) {
    this.sheets.push({ folder, name, tabs });
    return `memory://${name}`;
  }
  async uploadCsv(folder: string, name: string, csv: string) {
    this.csvs.push({ folder, name, csv });
  }
  async listFolders(parent: string) {
    return this.folders.filter((f) => f.parent === parent && !f.trashed).map(({ id, name }) => ({ id, name }));
  }
  async trash(id: string) {
    const f = this.folders.find((x) => x.id === id);
    if (f) f.trashed = true;
  }
}
