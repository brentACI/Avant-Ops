import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { getDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { getDeskMail } from "@/lib/services";
import { threadUrl } from "@/lib/cs/gmail";
import { BUCKETS, readMyGmail, type MyGmailItem } from "@/lib/my-gmail";
import { SheetError } from "@/components/SheetError";
import { CheckMyGmailButton, MyGmailActions } from "@/components/MyGmailForms";
import { myGmailOwner } from "@/lib/my-gmail-owner";

export const metadata: Metadata = { title: "My Gmail" };

export default function MyGmailPage() {
  return (
    <section>
      <h1>My Gmail</h1>
      <Suspense fallback={<p className="muted">Loading your inbox…</p>}>
        <Inbox />
      </Suspense>
    </section>
  );
}

const NOTE: Record<string, string> = {
  "Needs you": "A person is waiting on you, or something needs a decision.",
  FYI: "Worth knowing. Nothing to do.",
  Filtered: "Confirmations, receipts, shipping notices, newsletters.",
};

async function Inbox() {
  await connection();
  const user = await myGmailOwner();
  if (!user) return <p className="error">My Gmail is only for the owner of this mailbox.</p>;
  const db = getDb();
  let items: MyGmailItem[], settings: Record<string, string>;
  try {
    [items, { values: settings }] = await Promise.all([readMyGmail(db), readSettings(db)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const open = items.filter((i) => i.status === "open");
  const auto = /^y/i.test(settings["myGmail.autoArchive"] ?? "");
  const mailbox = getDeskMail().mailbox;
  const recent = items.filter((i) => i.status === "done").slice(0, 15);
  return (
    <>
      <p className="muted">
        Every email in your inbox, sorted by Claude with a suggested next step. Gmail always wins: anything you archive, answer or delete there drops off here on the next check (every 15 minutes, or Check inbox now). {auto ? "Filtered mail is archived in Gmail automatically (labeled \"HQ filtered\")." : "Filtered mail stays in your Gmail inbox until you archive it (auto-archive is off in Settings → My Gmail)."}
      </p>
      <CheckMyGmailButton />
      {!open.length && <p className="ok card">Inbox zero. Nothing waiting.</p>}
      {BUCKETS.map((b) => {
        const list = open.filter((i) => i.bucket === b);
        if (!list.length) return null;
        const body = (
          <ul className="mg-list">
            {list.map((i) => (
              <li key={i.threadId} className={`card mg-item mg-${b === "Needs you" ? "needs" : b === "FYI" ? "fyi" : "filtered"}`}>
                <div className="mg-head">
                  <strong>{i.subject || "(no subject)"}</strong>
                  <span className="muted small">{i.from.replace(/<.*>/, "").trim() || i.from} · {i.receivedAt.slice(0, 10)}</span>
                  <a className="small" href={threadUrl(mailbox, i.threadId)} target="_blank" rel="noreferrer">Open in Gmail</a>
                </div>
                {i.summary && <p className="mg-summary">{i.summary}</p>}
                {i.suggestion && <p className="small"><strong>Next step:</strong> {i.suggestion}</p>}
                <MyGmailActions threadId={i.threadId} draft={i.draft} bucket={i.bucket} />
              </li>
            ))}
          </ul>
        );
        return (
          <div key={b}>
            {b === "Filtered" ? (
              <details>
                <summary><h2 className="mg-bucket">{b} <span className="pill">{list.length}</span></h2></summary>
                <p className="muted small">{NOTE[b]}</p>
                {body}
              </details>
            ) : (
              <>
                <h2 className="mg-bucket">{b} <span className="pill">{list.length}</span></h2>
                <p className="muted small">{NOTE[b]}</p>
                {body}
              </>
            )}
          </div>
        );
      })}
      {recent.length > 0 && (
        <details>
          <summary className="muted">Recently done ({recent.length})</summary>
          <ul className="small">
            {recent.map((i) => <li key={i.threadId}>{i.subject}: {i.doneNote}</li>)}
          </ul>
        </details>
      )}
    </>
  );
}
