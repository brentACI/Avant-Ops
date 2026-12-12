/**
 * Customer Service Desk ticket shape. It matches the tickets of the original desk artifact, so the
 * screens, the triage job and imported tickets all speak the same format.
 */
export type ActionType =
  | "gmail_reply"
  | "gmail_draft"
  | "archive"
  | "shopify_replacement"
  | "shopify_order"
  | "shopify_edit"
  | "shopify_cancel"
  | "manual";

export type ActionState = "pending" | "running" | "done" | "skipped" | "failed" | "unknown";

export interface LineItem {
  variantId: string;
  quantity: number;
}

export interface ShippingAddress {
  firstName?: string;
  lastName?: string;
  company?: string;
  address1?: string;
  address2?: string;
  city?: string;
  provinceCode?: string;
  zip?: string;
  countryCode?: string;
  phone?: string;
}

export interface ActionParams {
  // shopify_replacement / shopify_order ($0 draft order, completed)
  lineItems?: LineItem[];
  discountTitle?: string;
  tags?: string[];
  note?: string;
  shippingAddress?: ShippingAddress;
  shippingTitle?: string;
  email?: string;
  customerId?: string;
  // shopify_edit / shopify_cancel
  orderId?: string;
  add?: LineItem[];
  remove?: LineItem[];
  // archive
  threadId?: string;
}

export interface Guardrail {
  ok: boolean;
  label: string;
}

export interface TicketAction {
  type: ActionType;
  label: string;
  detail?: string;
  params?: ActionParams;
  link?: string;
  linkText?: string;
  state?: ActionState;
  auto?: boolean;
  undone?: boolean;
  guardrails?: Guardrail[];
  /** body: the reply text exactly as it went out (mail actions), so a later draft on a reopened ticket can't be mistaken for it. */
  result?: { text?: string; url?: string | null; draftId?: string; body?: string; attached?: string[] };
  /** Who approved it and when (the desk is shared, so this is shown on the ticket). */
  by?: string;
  at?: string;
}

/** A file on a draft reply, kept in file storage (src/lib/files.ts) until the reply is sent. */
export interface DraftAttachment {
  path: string;
  name: string;
  type: string;
  size: number;
}

export interface TicketDraft {
  to?: string;
  cc?: string;
  subject?: string;
  body?: string;
  replyToMessageId?: string;
  attachments?: DraftAttachment[];
}

export interface Ticket {
  id: string;
  status: "open" | "done";
  priority?: "high" | "normal" | "low";
  category?: string;
  flags?: string[];
  title?: string;
  summary?: string;
  facts?: string[];
  customer?: { name?: string; email?: string };
  order?: { name?: string; date?: string; items?: string; shipTo?: string; status?: string; url?: string; id?: string; tracking?: { number: string; company?: string; url?: string }[] };
  gmailUrl?: string;
  threadId?: string;
  receivedAt?: string;
  updatedAt?: string;
  updatedBy?: string;
  closedAt?: string;
  draft?: TicketDraft;
  actions?: TicketAction[];
  questions?: string[];
  answers?: string[];
  brentNote?: string;
  lastChange?: string;
  /** Gmail message ids triage has already handled on this ticket's thread (replies after the first). */
  seenMessageIds?: string[];
  /** RFC Message-ID of the email the ticket came from, to spot copies of it in other threads. */
  mailId?: string;
  /** On a hidden "not CS" record: looked at again after replies started being archived. */
  rechecked?: boolean;
}

export interface CsSettings {
  autoApprove: boolean;
  editWindowHours: number | null;
  cancelWindowHours: number | null;
  editCap: number | null;
  cancelCap: number | null;
  signature: string;
  /** Label unsolicited sales pitches "Cold pitch" and archive them (never Spam). */
  archivePitches?: boolean;
  /** Shopify customer tags that mark a wholesale account (setting shopify.wholesaleTag). Their mail stays in the inbox. */
  wholesaleTags?: string[];
}

export const SHOP_ADMIN = "https://admin.shopify.com/store/c75c99-4/orders/";
export const NEEDS_OWNER_FLAG = "needs Brent";

/** "[your answer on X]" style placeholders must be filled before a reply can go out. */
export const isPlaceholder = (body: string | undefined) => /\[[^\]]*(your|Brent)[^\]]*\]/i.test(body ?? "");

export const safeUrl = (u: unknown): string | null => (typeof u === "string" && u.startsWith("https://") ? u : null);
