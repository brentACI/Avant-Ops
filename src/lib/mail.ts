/**
 * Sends email through the Gmail API as a real avantclimbing.com mailbox
 * (MAIL_FROM, set on Cloud Run; the old MailApp scripts sent as the script
 * owner), using Google Workspace domain-wide delegation.
 *
 * No key file: the app's service account signs the delegation JWT with the
 * IAM Credentials signJwt API, then trades it for a Gmail token limited to
 * gmail.send. Setup (one time, docs/SETUP.md §7):
 * - Workspace admin: Security → API controls → Domain-wide delegation →
 *   add the service account's client ID with scope https://www.googleapis.com/auth/gmail.send
 * - Cloud: enable iamcredentials.googleapis.com and gmail.googleapis.com, and
 *   give the service account "Service Account Token Creator" on itself.
 */
import { GoogleAuth } from "google-auth-library";

const GMAIL_SEND = "https://www.googleapis.com/auth/gmail.send";

export interface Mail {
  to: string[];
  cc?: string[];
  subject: string;
  html: string;
  /** Files sent with the email (e.g. the monthly VAT CSV). */
  attachments?: { filename: string; mimeType: string; content: string | Buffer }[];
  /** Sender name shown to the recipient (default "Avant Automations"), e.g. the person sending a PO. */
  fromName?: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** Encodes a header value that may contain non-ASCII (RFC 2047). */
function encodeHeader(s: string): string {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

/** Builds the raw RFC 822 message Gmail expects, base64url encoded. */
export function rawMessage(from: string, fromName: string, mail: Mail): string {
  const b64 = (b: Buffer) => b.toString("base64").replace(/.{76}/g, "$&\r\n");
  const head = [
    `From: ${encodeHeader(fromName)} <${from}>`,
    `To: ${mail.to.join(", ")}`,
    ...(mail.cc?.length ? [`Cc: ${mail.cc.join(", ")}`] : []),
    `Subject: ${encodeHeader(mail.subject)}`,
    "MIME-Version: 1.0",
  ];
  const html = ['Content-Type: text/html; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", b64(Buffer.from(mail.html, "utf8"))];
  let lines: string[];
  if (!mail.attachments?.length) lines = [...head, ...html];
  else {
    const boundary = `avant-${Math.random().toString(36).slice(2)}`;
    lines = [
      ...head,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      ...html,
      ...mail.attachments.flatMap((a) => [
        `--${boundary}`,
        `Content-Type: ${a.mimeType}; name="${a.filename.replace(/"/g, "")}"`,
        `Content-Disposition: attachment; filename="${a.filename.replace(/"/g, "")}"`,
        "Content-Transfer-Encoding: base64",
        "",
        b64(typeof a.content === "string" ? Buffer.from(a.content, "utf8") : a.content),
      ]),
      `--${boundary}--`,
    ];
  }
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });

/**
 * A Gmail access token for `user` (an avantclimbing.com mailbox) with the given scopes, through
 * domain-wide delegation. Every scope must be on the delegation entry in the Workspace admin console.
 */
export async function delegatedGmailToken(user: string, scopes: string[]): Promise<string> {
  const client = await auth.getClient();
  const credentials = await auth.getCredentials();
  const sa = process.env.SERVICE_ACCOUNT_EMAIL ?? credentials.client_email;
  if (!sa) throw new Error("Can't tell which service account the app runs as (set SERVICE_ACCOUNT_EMAIL).");
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: sa, sub: user, scope: scopes.join(" "), aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 };
  const signed = await client.request<{ signedJwt: string }>({
    url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(sa)}:signJwt`,
    method: "POST",
    data: { payload: JSON.stringify(claims) },
  });
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signed.data.signedJwt }),
  });
  const body = (await res.json()) as { access_token?: string; error?: string; error_description?: string };
  if (!body.access_token) {
    throw new Error(
      `Gmail sign-in for ${user} failed (${body.error ?? res.status}: ${body.error_description ?? ""}). ` +
        `Check domain-wide delegation for the app's service account and that it lists ${scopes.join(", ")} (docs/SETUP.md).`,
    );
  }
  return body.access_token;
}

export class GmailMailer implements Mailer {
  constructor(
    private from = process.env.MAIL_FROM ?? "",
    private fromName = "Avant Automations",
  ) {}

  private gmailToken(): Promise<string> {
    return delegatedGmailToken(this.from, [GMAIL_SEND]);
  }

  async send(mail: Mail): Promise<void> {
    if (!mail.to.length) throw new Error("No recipients.");
    if (!this.from) throw new Error("MAIL_FROM isn't set, so the app doesn't know which mailbox to send from (docs/SETUP.md §7).");
    const token = await this.gmailToken();
    const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(this.from)}/messages/send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: rawMessage(this.from, mail.fromName || this.fromName, mail) }),
    });
    if (!res.ok) throw new Error(`Gmail send failed: HTTP ${res.status} ${await res.text()}`);
  }
}

/** For demo mode and tests: keeps sent mail in memory. */
export class MemoryMailer implements Mailer {
  sent: Mail[] = [];
  async send(mail: Mail) {
    this.sent.push(mail);
  }
}
