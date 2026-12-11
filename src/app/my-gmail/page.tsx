import { Suspense } from "react";
import type { Metadata } from "next";
import "../customerservice/desk.css";
import { connection } from "next/server";
import { getDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { getDeskMail } from "@/lib/services";
import { threadUrl } from "@/lib/cs/gmail";
import { readMyGmail, type MyGmailItem } from "@/lib/my-gmail";
import { readCsSettings } from "@/lib/cs/store";
import { renderSignature, signerFor } from "@/lib/cs/signature";
import { SheetError } from "@/components/SheetError";
import { MyGmailDesk, type MyGmailRow } from "@/components/MyGmailDesk";
import { myGmailOwner } from "@/lib/my-gmail-owner";

export const metadata: Metadata = { title: "My Gmail" };

export default function MyGmailPage() {
  return (
    <section>
      <Suspense fallback={<p className="muted">Loading your inbox…</p>}>
        <Inbox />
      </Suspense>
    </section>
  );
}

async function Inbox() {
  await connection();
  const user = await myGmailOwner();
  if (!user) return <p className="error">My Gmail is only for the owner of this mailbox.</p>;
  const db = getDb();
  let items: MyGmailItem[], settings: Record<string, string>, signedAs: string;
  try {
    const [list, { values }, cs, signer] = await Promise.all([readMyGmail(db), readSettings(db), readCsSettings(db), signerFor(db, user.email)]);
    items = list;
    settings = values;
    signedAs = renderSignature(cs.signature, signer);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const mailbox = getDeskMail().mailbox;
  const rows: MyGmailRow[] = items.map((i) => ({
    threadId: i.threadId,
    status: i.status,
    bucket: i.bucket,
    from: i.from,
    subject: i.subject,
    summary: i.summary,
    suggestion: i.suggestion,
    draft: i.draft,
    receivedAt: i.receivedAt,
    doneNote: i.doneNote,
    url: threadUrl(mailbox, i.threadId),
    remindAt: i.remindAt,
  }));
  return <MyGmailDesk items={rows} signedAs={signedAs} autoArchive={/^y/i.test(settings["myGmail.autoArchive"] ?? "")} />;
}
