/**
 * Matching people across the marketing tools. Rows store whoever did something as an email when the app
 * did it ("brent@avantclimbing.com") and as a first name when it came from Trello or the meeting notes
 * ("Brent", "Mantas Motekaitis", "Brent (Avant)"). Two values are the same person when their first names
 * match, which is plenty for a team this size.
 */

/** "brent@avantclimbing.com" → "brent"; "Mantas Motekaitis" → "mantas"; "@mantasmotekaitis1" → "mantasmotekaitis1". */
export function personKey(who: unknown): string {
  const s = String(who ?? "").trim().toLowerCase().replace(/^@/, "");
  if (!s) return "";
  const base = s.includes("@") ? s.split("@")[0] : s;
  return base.split(/[\s._()-]+/).filter(Boolean)[0] ?? "";
}

export function samePerson(a: unknown, b: unknown): boolean {
  const x = personKey(a);
  return !!x && x === personKey(b);
}

/** Does this stored value mean the signed-in person (by email, or by their name in Users)? */
export function isMe(who: unknown, me: { email: string; name?: string }): boolean {
  return samePerson(who, me.email) || (!!me.name && samePerson(who, me.name));
}

/** A short name to show: the Users name for an email when known, else the first word, capitalised. */
export function shortName(who: unknown, names: Record<string, string> = {}): string {
  const s = String(who ?? "").trim();
  if (!s) return "";
  const known = names[s.toLowerCase()];
  if (known) return known.split(/\s+/)[0];
  const k = personKey(s);
  return k ? k[0].toUpperCase() + k.slice(1) : s;
}
