/**
 * Ctrl+Z undo (Brent, 2026-12-11): every save remembers its Change Log timestamp in a cookie, so
 * "undo" can put that save's old values back. Outside a request (scheduled jobs) nothing is kept.
 */
export const UNDO_COOKIE = "avant_last_save";

export async function rememberSave(timestamp: string): Promise<void> {
  try {
    const { cookies } = await import("next/headers");
    (await cookies()).set(UNDO_COOKIE, timestamp, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60, secure: process.env.NODE_ENV === "production" });
  } catch {
    // Not in a server action (a job, a page render): no undo for this save.
  }
}
