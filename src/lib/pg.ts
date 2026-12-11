/**
 * The Cloud SQL (PostgreSQL) connection. The app signs in as its own service account (IAM database
 * authentication), through the Cloud SQL Node connector: no passwords, no open network.
 * Defaults point at the live instance; override with CLOUD_SQL_INSTANCE / CLOUD_SQL_USER / CLOUD_SQL_DB.
 */
import type { Pool } from "pg";

export const PG_INSTANCE = process.env.CLOUD_SQL_INSTANCE || "avant-ops:us-west1:avant-hq-db";
export const PG_USER = process.env.CLOUD_SQL_USER || "avant-ops-app@avant-ops.iam";
export const PG_DB = process.env.CLOUD_SQL_DB || "avant_hq";

/** Off in the demo and in tests (they have no Google credentials). */
export function pgAvailable(): boolean {
  return !process.env.DEMO_DATA && process.env.CLOUD_SQL_DISABLED !== "1";
}

let pool: Promise<Pool> | null = null;

export function getPool(): Promise<Pool> {
  if (!pgAvailable()) return Promise.reject(new Error("The database isn't available here (demo or tests)."));
  pool ??= (async () => {
    const [{ default: pg }, { Connector }] = await Promise.all([import("pg"), import("@google-cloud/cloud-sql-connector")]);
    const connector = new Connector();
    const opts = await connector.getOptions({ instanceConnectionName: PG_INSTANCE, ipType: "PUBLIC" as never, authType: "IAM" as never });
    return new pg.Pool({ ...opts, user: PG_USER, database: PG_DB, max: 4, idleTimeoutMillis: 10 * 60_000 });
  })().catch((e) => {
    pool = null; // try again next time
    throw e;
  });
  return pool;
}
