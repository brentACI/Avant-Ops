/**
 * Desk reply signatures. Drafts are stored without one; the sender's signature is added when the
 * reply is sent (or saved as a Gmail draft), so whoever is signed in signs the reply.
 */
import { users } from "@/schema/db";
import type { SheetsDb } from "@/lib/sheets";

export const DEFAULT_SIGNATURE = "----\n{name}\n{title}\nAvant Climbing Innovations\nwww.avantclimbing.com";
/** The fixed signature the desk used before signatures followed the sender. */
const LEGACY_SIGNATURE = "----\nBrent Barghahn\nProduct Designer & Founder\nAvant Climbing Innovations\nwww.avantclimbing.com";

export interface Signer {
  name?: string | null;
  title?: string | null;
  email?: string | null;
}

/** Fills {name} and {title}; a line left empty by a missing title is dropped. */
export function renderSignature(template: string, who: Signer): string {
  const t = (template.trim() || DEFAULT_SIGNATURE).replace(/\r\n/g, "\n");
  const tpl = t === LEGACY_SIGNATURE ? DEFAULT_SIGNATURE : t;
  const name = who.name?.trim() || nameFromEmail(who.email);
  return tpl
    .split("\n")
    .map((line) => {
      if (!/\{(name|title)\}/.test(line)) return line;
      const out = line.replace(/\{name\}/g, name).replace(/\{title\}/g, who.title?.trim() ?? "").trim();
      return out || null;
    })
    .filter((l): l is string => l !== null)
    .join("\n");
}

function nameFromEmail(email?: string | null): string {
  const local = String(email ?? "").split("@")[0];
  return local ? local.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "Avant Climbing";
}

/**
 * Removes a sign-off block from the end of a draft: from the last "--" / "----" line on, when what
 * follows looks like a signature (a few short lines). Drafts made before this change end with one.
 */
export function stripSignature(body: string): string {
  const lines = body.replace(/\r\n/g, "\n").replace(/\s+$/, "").split("\n");
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 8); i--) {
    if (/^\s*-{2,}\s*$/.test(lines[i])) {
      const tail = lines.slice(i + 1);
      if (tail.length <= 6 && tail.every((l) => l.length <= 80)) return lines.slice(0, i).join("\n").replace(/\s+$/, "");
      break;
    }
  }
  return lines.join("\n");
}

/** The reply as it goes out: the draft without any old sign-off, then the sender's signature. */
export function signReply(body: string, template: string, who: Signer): string {
  return `${stripSignature(body)}\n\n${renderSignature(template, who)}`;
}

/**
 * Who signs: the person running the action, from the Users tab. Automatic runs (no person) sign as
 * the first active admin.
 */
export async function signerFor(db: SheetsDb, email: string): Promise<Signer> {
  const rows = (await db.readTableIfExists(users).catch(() => [])).map((r) => r.values);
  const me = rows.find((v) => String(v.email ?? "").toLowerCase() === email.toLowerCase());
  const pick = me ?? (email.includes("@") ? undefined : rows.find((v) => v.active !== "No" && String(v.roles ?? "").includes("Admin")));
  if (!pick) return { email };
  return { name: pick.name ? String(pick.name) : null, title: pick.title ? String(pick.title) : null, email: String(pick.email ?? email) };
}
