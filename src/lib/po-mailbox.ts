/**
 * The mailbox POs go out from (Brent, 2026-12-11): a dedicated po@ Workspace user, never support@.
 * Set PO_MAIL_FROM on the service (docs/SETUP.md §13). Until it is set, Email PO to vendor stays off.
 */
export interface PoMailbox {
  ok: boolean;
  address: string;
  /** Why PO email is off, in plain words (empty when ok). */
  reason: string;
}

export function poMailbox(env: Record<string, string | undefined> = process.env): PoMailbox {
  const address = String(env.PO_MAIL_FROM ?? "").trim().toLowerCase();
  if (!address) return { ok: false, address: "", reason: "PO emails are off until the po@ mailbox is set up (docs/SETUP.md §13)." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) return { ok: false, address, reason: `PO_MAIL_FROM (${address}) isn't an email address.` };
  const csAddresses = [env.CS_SEND_AS, env.CS_MAILBOX].map((a) => String(a ?? "").trim().toLowerCase()).filter(Boolean);
  if (address.startsWith("support@") || csAddresses.includes(address)) {
    return { ok: false, address, reason: `POs must not go out from the customer service address (${address}). Set PO_MAIL_FROM to the po@ mailbox.` };
  }
  return { ok: true, address, reason: "" };
}
