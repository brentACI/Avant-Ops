import type { SpreadsheetKey } from "@/schema/types";

const ENV_BY_SPREADSHEET: Record<SpreadsheetKey, string> = {
  db: "AVANT_OPS_DB_SHEET_ID",
  productMaster: "PRODUCT_MASTER_SHEET_ID",
  poTracker: "PO_TRACKER_SHEET_ID",
  inventorySnapshot: "INVENTORY_SNAPSHOT_SHEET_ID",
};

/** Looks up a spreadsheet ID from the environment (see .env.example). */
export function spreadsheetId(key: SpreadsheetKey): string {
  const envName = ENV_BY_SPREADSHEET[key];
  const id = process.env[envName] ?? (process.env.DEMO_DATA === "1" && process.env.NODE_ENV !== "production" ? "demo" : undefined);
  if (!id) {
    throw new Error(`Missing environment variable ${envName}. See .env.example and docs/SETUP.md.`);
  }
  return id;
}

/** Google Workspace domain whose users may use the app. */
export function allowedDomain(): string {
  return (process.env.ALLOWED_EMAIL_DOMAIN ?? "avantclimbing.com").toLowerCase();
}
