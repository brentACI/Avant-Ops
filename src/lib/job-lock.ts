/**
 * One run at a time per scheduled job, across the web app and the Cloud Run job: a Postgres session
 * advisory lock per job name. Held on one pooled connection for the run; if that connection dies,
 * Postgres drops the lock with it, so a crashed run can never block the next one.
 */
import type { Pool } from "pg";

export function pgJobLock(getPool: () => Promise<Pool>) {
  return async (job: string): Promise<(() => Promise<void>) | null> => {
    const key = `avant-hq-job:${job}`;
    const c = await (await getPool()).connect();
    try {
      const r = await c.query<{ ok: boolean }>("select pg_try_advisory_lock(hashtext($1)) as ok", [key]);
      if (!r.rows[0]?.ok) {
        c.release();
        return null;
      }
    } catch (e) {
      c.release(true);
      throw e;
    }
    return async () => {
      try {
        await c.query("select pg_advisory_unlock(hashtext($1))", [key]);
        c.release();
      } catch {
        c.release(true); // drop the connection, which drops the lock
      }
    };
  };
}
