/**
 * The desk's mailbox, through the Gmail API with domain-wide delegation (see src/lib/mail.ts).
 *
 * Replies go out From CS_SEND_AS when set (a "Send mail as" alias in that mailbox, e.g. support@), so the
 * reply stays in the same thread that was read and archived.
 * Which mailbox: CS_MAILBOX (e.g. support@avantclimbing.com once it is a real Workspace user), else
 * MAIL_FROM. Scope: gmail.modify (read, send, drafts, labels, archive); add it to the service
 * account's delegation entry next to gmail.send (docs/SETUP.md §9).
 */
import { delegatedGmailToken } from "../mail";

const GMAIL_MODIFY = "https://www.googleapis.com/auth/gmail.modify";

export interface OutgoingMail {
  to: string[];
  cc?: string[];
  subject: string;
  body: string;
  /** Gmail message ID (hex) of the message this answers: the reply joins its thread. */
  replyToMessageId?: string;
  attachments?: { name: string; type: string; data: Buffer }[];
}

export interface ThreadMessage {
  id: string;
  from: string;
  to: string;
  cc: string;
  replyTo: string;
  subject: string;
  date: string;
  labels: string[];
  text: string;
  /** The RFC Message-ID header: the same on every copy of one email (e.g. sent to support@ and cc brent@). */
  messageId?: string;
}

export interface CsMail {
  mailbox: string;
  send(mail: OutgoingMail): Promise<{ id: string; threadId: string; url: string }>;
  draft(mail: OutgoingMail): Promise<{ id: string; url: string }>;
  /** Archives the thread and marks it read. Safe to call twice. */
  archive(threadId: string): Promise<void>;
  /** "Not spam": moves the thread from Spam to the inbox (Gmail learns from it). Safe to call twice. */
  unspam(threadId: string): Promise<void>;
  /** Puts an archived thread back in the inbox (a "Remind me later" coming due). */
  unarchive(threadId: string): Promise<void>;
  label(threadId: string, labelName: string): Promise<void>;
  search(query: string, max: number): Promise<string[]>;
  thread(threadId: string): Promise<ThreadMessage[]>;
  /** A message's attached files (read only). */
  attachmentsOf?(messageId: string): Promise<{ name: string; type: string; data: Buffer }[]>;
}

export const threadUrl = (mailbox: string, threadId: string) =>
  `https://mail.google.com/mail/?authuser=${encodeURIComponent(mailbox)}#all/${threadId}`;

function encodeHeader(s: string): string {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

const b64lines = (b: Buffer) => b.toString("base64").replace(/.{76}/g, "$&\r\n");

/** RFC 822 message as text: a plain-text body, and multipart/mixed with the files when there are attachments. */
export function mimeMessage(from: string, fromName: string, mail: OutgoingMail, inReplyTo?: string): string {
  const head = [
    `From: ${encodeHeader(fromName)} <${from}>`,
    `To: ${mail.to.join(", ")}`,
    ...(mail.cc?.length ? [`Cc: ${mail.cc.join(", ")}`] : []),
    `Subject: ${encodeHeader(mail.subject)}`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${inReplyTo}`] : []),
    "MIME-Version: 1.0",
  ];
  const text = ['Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", b64lines(Buffer.from(mail.body, "utf8"))];
  if (!mail.attachments?.length) return [...head, ...text].join("\r\n");
  const boundary = `avant-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const parts = mail.attachments.flatMap((a) => {
    const name = encodeHeader(a.name.replace(/["\r\n]/g, ""));
    return [
      `--${boundary}`,
      `Content-Type: ${a.type || "application/octet-stream"}; name="${name}"`,
      `Content-Disposition: attachment; filename="${name}"`,
      "Content-Transfer-Encoding: base64",
      "",
      b64lines(a.data),
    ];
  });
  return [...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, "", `--${boundary}`, ...text, ...parts, `--${boundary}--`, ""].join("\r\n");
}

/** The message as base64url, for the Gmail API's "raw" field. */
export function rawReply(from: string, fromName: string, mail: OutgoingMail, inReplyTo?: string): string {
  return Buffer.from(mimeMessage(from, fromName, mail, inReplyTo), "utf8").toString("base64url");
}

interface GmailPart {
  mimeType?: string;
  filename?: string;
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: GmailPart[];
  headers?: { name: string; value: string }[];
}

/** The readable text of a message: text/plain if there is one, else text/html with tags removed. */
export function messageText(payload: GmailPart): string {
  const find = (p: GmailPart, type: string): string | null => {
    if (p.mimeType === type && p.body?.data) return Buffer.from(p.body.data, "base64url").toString("utf8");
    for (const c of p.parts ?? []) {
      const t = find(c, type);
      if (t) return t;
    }
    return null;
  };
  const plain = find(payload, "text/plain");
  if (plain) return plain;
  const html = find(payload, "text/html") ?? "";
  return html.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\n{3,}/g, "\n\n").trim();
}

export class GmailDesk implements CsMail {
  constructor(
    public mailbox = process.env.CS_MAILBOX || process.env.MAIL_FROM || "",
    private fromName = process.env.CS_FROM_NAME || "Avant Climbing",
    /** The From address on replies. A Gmail "Send mail as" alias of `mailbox` (e.g. support@), else the mailbox. */
    public sendAs = process.env.CS_SEND_AS || "",
  ) {}

  private get from() {
    return this.sendAs || this.mailbox;
  }

  private async call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    if (!this.mailbox) throw new Error("No desk mailbox: set CS_MAILBOX (or MAIL_FROM). See docs/SETUP.md §9.");
    const token = await delegatedGmailToken(this.mailbox, [GMAIL_MODIFY]);
    const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(this.mailbox)}/${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    if (!res.ok) throw new Error(`Gmail said HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as T;
  }

  private async replyHeaders(messageId?: string): Promise<{ threadId?: string; inReplyTo?: string }> {
    if (!messageId) return {};
    const m = await this.call<{ threadId: string; payload: GmailPart }>(`messages/${messageId}?format=metadata&metadataHeaders=Message-ID`);
    const header = m.payload.headers?.find((h) => h.name.toLowerCase() === "message-id")?.value;
    return { threadId: m.threadId, inReplyTo: header };
  }

  /**
   * A message with files goes through Gmail's upload endpoint (multipart: JSON metadata + the
   * message itself), which takes up to 35 MB; the plain JSON endpoint is meant for small messages.
   */
  private async upload<T>(path: string, metadata: object, message: string): Promise<T> {
    if (!this.mailbox) throw new Error("No desk mailbox: set CS_MAILBOX (or MAIL_FROM). See docs/SETUP.md §9.");
    const token = await delegatedGmailToken(this.mailbox, [GMAIL_MODIFY]);
    const boundary = `avant-upload-${Math.random().toString(36).slice(2)}`;
    const body = [`--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify(metadata), `--${boundary}`, "Content-Type: message/rfc822", "", message, `--${boundary}--`, ""].join("\r\n");
    const res = await fetch(`https://gmail.googleapis.com/upload/gmail/v1/users/${encodeURIComponent(this.mailbox)}/${path}?uploadType=multipart`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    });
    if (!res.ok) throw new Error(`Gmail said HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as T;
  }

  async send(mail: OutgoingMail) {
    const { threadId, inReplyTo } = await this.replyHeaders(mail.replyToMessageId);
    const thread = threadId ? { threadId } : {};
    const r = mail.attachments?.length
      ? await this.upload<{ id: string; threadId: string }>("messages/send", thread, mimeMessage(this.from, this.fromName, mail, inReplyTo))
      : await this.call<{ id: string; threadId: string }>("messages/send", {
          method: "POST",
          body: { raw: rawReply(this.from, this.fromName, mail, inReplyTo), ...thread },
        });
    return { id: r.id, threadId: r.threadId, url: threadUrl(this.mailbox, r.threadId) };
  }

  async draft(mail: OutgoingMail) {
    const { threadId, inReplyTo } = await this.replyHeaders(mail.replyToMessageId);
    const thread = threadId ? { threadId } : {};
    const r = mail.attachments?.length
      ? await this.upload<{ id: string }>("drafts", { message: thread }, mimeMessage(this.from, this.fromName, mail, inReplyTo))
      : await this.call<{ id: string }>("drafts", {
          method: "POST",
          body: { message: { raw: rawReply(this.from, this.fromName, mail, inReplyTo), ...thread } },
        });
    return { id: r.id, url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(this.mailbox)}#drafts` };
  }

  async archive(threadId: string) {
    await this.call(`threads/${threadId}/modify`, { method: "POST", body: { removeLabelIds: ["INBOX", "UNREAD"] } });
  }

  async unarchive(threadId: string) {
    await this.call(`threads/${threadId}/modify`, { method: "POST", body: { addLabelIds: ["INBOX"] } });
  }

  async unspam(threadId: string) {
    await this.call(`threads/${threadId}/modify`, { method: "POST", body: { removeLabelIds: ["SPAM"], addLabelIds: ["INBOX"] } });
  }

  async label(threadId: string, labelName: string) {
    const { labels = [] } = await this.call<{ labels?: { id: string; name: string }[] }>("labels");
    let id = labels.find((l) => l.name === labelName)?.id;
    if (!id) id = (await this.call<{ id: string }>("labels", { method: "POST", body: { name: labelName, labelListVisibility: "labelShow", messageListVisibility: "show" } })).id;
    await this.call(`threads/${threadId}/modify`, { method: "POST", body: { addLabelIds: [id] } });
  }

  async search(query: string, max: number) {
    const r = await this.call<{ threads?: { id: string }[] }>(`threads?maxResults=${max}&includeSpamTrash=true&q=${encodeURIComponent(query)}`);
    return (r.threads ?? []).map((t) => t.id);
  }

  /** The files attached to a message (forwarded emails' attachments included), up to 12 MB each. Read only. */
  async attachmentsOf(messageId: string): Promise<{ name: string; type: string; data: Buffer }[]> {
    const m = await this.call<{ payload: GmailPart }>(`messages/${messageId}?format=full`);
    const found: GmailPart[] = [];
    const walk = (p: GmailPart) => {
      if (p.filename && (p.body?.attachmentId || p.body?.data) && (p.body?.size ?? 0) <= 12 * 1024 * 1024) found.push(p);
      p.parts?.forEach(walk);
    };
    walk(m.payload);
    const out: { name: string; type: string; data: Buffer }[] = [];
    for (const p of found) {
      const data = p.body?.data ?? (await this.call<{ data: string }>(`messages/${messageId}/attachments/${p.body!.attachmentId}`)).data;
      out.push({ name: p.filename!, type: p.mimeType ?? "application/octet-stream", data: Buffer.from(data, "base64url") });
    }
    return out;
  }

  async thread(threadId: string) {
    const r = await this.call<{ messages: { id: string; labelIds?: string[]; payload: GmailPart }[] }>(`threads/${threadId}?format=full`);
    return r.messages.map((m) => {
      const h = (n: string) => m.payload.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? "";
      return { id: m.id, from: h("from"), to: h("to"), cc: h("cc"), replyTo: h("reply-to"), subject: h("subject"), date: h("date"), labels: m.labelIds ?? [], text: messageText(m.payload), messageId: h("message-id") };
    });
  }
}

/** Demo mode and tests: an inbox in memory. */
export class MemoryDesk implements CsMail {
  mailbox = "support@avantclimbing.com";
  sent: OutgoingMail[] = [];
  drafts: OutgoingMail[] = [];
  archived: string[] = [];
  labels: Record<string, string[]> = {};
  threads: Record<string, ThreadMessage[]> = {};
  async send(mail: OutgoingMail) {
    this.sent.push(mail);
    return { id: `m${this.sent.length}`, threadId: "demo-thread", url: threadUrl(this.mailbox, "demo-thread") };
  }
  async draft(mail: OutgoingMail) {
    this.drafts.push(mail);
    return { id: `d${this.drafts.length}`, url: `https://mail.google.com/mail/#drafts` };
  }
  async archive(threadId: string) {
    if (!this.archived.includes(threadId)) this.archived.push(threadId);
  }
  async unarchive(threadId: string) {
    this.archived = this.archived.filter((t) => t !== threadId);
    // An archived thread from a search may carry no INBOX label at all: give the last message one.
    const msgs = this.threads[threadId];
    const last = msgs?.at(-1);
    if (last && !msgs.some((m) => m.labels.includes("INBOX"))) last.labels = [...last.labels, "INBOX"];
  }
  unspammed: string[] = [];
  async unspam(threadId: string) {
    if (!this.unspammed.includes(threadId)) this.unspammed.push(threadId);
  }
  async label(threadId: string, labelName: string) {
    (this.labels[threadId] ??= []).push(labelName);
  }
  async search() {
    return Object.keys(this.threads).filter((id) => !(this.labels[id] ?? []).includes("Claude-triaged"));
  }
  async thread(threadId: string) {
    const msgs = this.threads[threadId] ?? [];
    // Archiving takes the thread out of the inbox, as in Gmail.
    return this.archived.includes(threadId) ? msgs.map((m) => ({ ...m, labels: m.labels.filter((l) => l !== "INBOX") })) : msgs;
  }
  attachments: Record<string, { name: string; type: string; data: Buffer }[]> = {};
  async attachmentsOf(messageId: string) {
    return this.attachments[messageId] ?? [];
  }
}
