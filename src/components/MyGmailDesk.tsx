"use client";

/**
 * My Gmail laid out like the Customer Service Desk: a queue on the left (Needs you, FYI, Filtered, Done),
 * the email on the right with what's going on, the draft reply, and the proposed actions as rows with
 * their own buttons. Every action re-checks the thread in Gmail first (Gmail always wins).
 */
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { archiveMyGmailAction, checkMyGmailAction, hideMyGmailAction, moveMyGmailAction, replyMyGmailAction, snoozeMyGmailAction, unsnoozeMyGmailAction, type ActionResult } from "@/app/my-gmail/actions";

export interface MyGmailRow {
  threadId: string;
  status: string;
  bucket: string;
  from: string;
  subject: string;
  summary: string;
  suggestion: string;
  draft: string;
  receivedAt: string;
  doneNote: string;
  url: string;
  remindAt: string;
}

type Tab = "Needs you" | "FYI" | "Filtered" | "Later" | "Done";
const TABS: Tab[] = ["Needs you", "FYI", "Filtered", "Later", "Done"];
const TAB_BADGE: Partial<Record<Tab, "red" | "gray">> = { "Needs you": "red", FYI: "gray", Later: "gray" };
const SNOOZES = [
  { days: "1", label: "1 day" },
  { days: "7", label: "1 week" },
  { days: "30", label: "1 month" },
];
const BUCKETS = ["Needs you", "FYI", "Filtered"];

const who = (from: string) => from.replace(/<.*>/, "").replace(/"/g, "").trim() || from;
const email = (from: string) => from.match(/<([^>]+)>/)?.[1] ?? from;
const when = (iso: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "");
const remindDay = (iso: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : "");

export function MyGmailDesk({ items, signedAs, autoArchive }: { items: MyGmailRow[]; signedAs: string; autoArchive: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("Needs you");
  const [sel, setSel] = useState<string | null>(null);
  const [phoneView, setPhoneView] = useState<"list" | "mail">("list");
  const [syncing, startSync] = useTransition();
  const [syncMsg, setSyncMsg] = useState<ActionResult | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const open = items.filter((i) => i.status === "open");
  const later = items.filter((i) => i.status === "snoozed").sort((a, b) => a.remindAt.localeCompare(b.remindAt));
  const rows = useMemo(
    () => (tab === "Done" ? items.filter((i) => i.status === "done") : tab === "Later" ? later : open.filter((i) => i.bucket === tab)),
    [items, tab, open, later],
  );
  const count = (b: string) => (b === "Later" ? later.length : open.filter((i) => i.bucket === b).length);
  // The picked email, or the first of the tab when nothing (or something gone) is picked.
  // Only an email in this tab stays picked, so a finished one never sticks (feedback FEAT-202612120034).
  const m = rows.find((r) => r.threadId === sel) ?? rows[0] ?? null;
  const left = (["Needs you", "FYI", "Filtered"] as const).filter((b) => b !== tab && count(b) > 0).map((b) => `${count(b)} in ${b}`);
  const emptyText =
    tab === "Done" ? "Nothing done yet." : tab === "Later" ? "Nothing snoozed." : open.length === 0 ? "Inbox zero. Nothing waiting." : `Nothing left in ${tab}. Still ${left.join(", ")}.`;
  // After an email leaves this tab (archived, sent, snoozed, moved), jump to the next one and say what happened.
  const finished = (subject: string, message: string, leaves: boolean) => {
    if (leaves && m) {
      const i = rows.findIndex((r) => r.threadId === m.threadId);
      const next = rows[i + 1] ?? rows[i - 1] ?? null;
      setSel(next?.threadId ?? null);
      setFlash(`✓ Done: ${subject || "(no subject)"}. ${message}`);
    }
    router.refresh();
  };

  const sync = () =>
    startSync(async () => {
      const r = await checkMyGmailAction();
      setSyncMsg(r);
      router.refresh();
    });

  return (
    <div className="csdesk">
      <header className="top">
        <div className="brand">
          <div>
            <div className="eyebrow">Brent&apos;s inbox</div>
            <h1>My Gmail</h1>
            <div className="sum">
              <b>{count("Needs you")}</b> need you · <b>{count("FYI")}</b> FYI · <b>{count("Filtered")}</b> filtered{later.length ? ` · ${later.length} later` : ""}
            </div>
            <div className="sync-row">
              <button type="button" className="sync-btn" onClick={sync} disabled={syncing} title="Read the inbox now (it also runs every 15 minutes)">
                {syncing ? "Reading your inbox…" : "Check inbox now"}
              </button>
              {syncMsg && <span className={`sync-msg ${syncMsg.ok ? "good" : "bad"}`}>{syncMsg.message}</span>}
            </div>
          </div>
        </div>
        <div className="conn">
          <span className="pill">Gmail always wins</span>
          <span className={`pill${autoArchive ? " good" : ""}`}>Auto-archive filtered - {autoArchive ? "On" : "Off"}</span>
        </div>
      </header>

      <div className={phoneView === "mail" ? "wrap show-ticket" : "wrap"}>
        <nav className="queue" aria-label="Emails">
          <div className="tabs" role="tablist">
            {TABS.map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setFlash(null); }}>
                {t}
                {/* Red = needs you today, gray = FYI; Filtered and Done carry no count (Brent, 2026-12-11). */}
                {TAB_BADGE[t] && count(t) > 0 ? <span className={`nav-badge${TAB_BADGE[t] === "gray" ? " gray" : ""}`}>{count(t)}</span> : null}
              </button>
            ))}
          </div>
          <ul className="list">
            {rows.length ? (
              rows.map((x) => (
                <li key={x.threadId}>
                  <button
                    className="item"
                    aria-current={x.threadId === m?.threadId}
                    onClick={() => {
                      setSel(x.threadId);
                      setFlash(null);
                      setPhoneView("mail");
                    }}
                  >
                    <span className="who">
                      <span>{who(x.from)}</span>
                      <span className="tag">{when(x.receivedAt)}</span>
                    </span>
                    <span className="what">{x.subject || "(no subject)"}</span>
                    <span className="chips">
                      {tab === "Done" ? <span className="tag">{x.doneNote || "Done"}</span> : tab === "Later" ? <span className="tag">Back {remindDay(x.remindAt)}</span> : x.draft ? <span className="tag brent">Draft ready</span> : null}
                    </span>
                  </button>
                </li>
              ))
            ) : (
              <li className="empty">{emptyText}</li>
            )}
          </ul>
        </nav>

        <section className="detail" aria-live="polite">
          <button className="phone-back" onClick={() => setPhoneView("list")}>
            ← All emails ({open.length} open)
          </button>
          {flash && <div className="res ok done-flash" role="status">{flash}</div>}
          {!m ? <p className="empty">{emptyText}</p> : <MailView key={m.threadId} m={m} signedAs={signedAs} onDone={(msg, leaves) => finished(m.subject, msg, leaves)} />}
        </section>
      </div>
    </div>
  );
}

function MailView({ m, signedAs, onDone }: { m: MyGmailRow; signedAs: string; onDone: (message: string, leaves: boolean) => void }) {
  const [body, setBody] = useState(m.draft);
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState<Record<string, ActionResult>>({});
  const [confirmSend, setConfirmSend] = useState(false);
  const closed = m.status === "done";
  const snoozed = m.status === "snoozed";
  const needs = m.bucket === "Needs you";

  const run = async (key: string, fn: (fd: FormData) => Promise<ActionResult>, extra: Record<string, string> = {}) => {
    setBusy(key);
    const fd = new FormData();
    fd.set("threadId", m.threadId);
    for (const [k, v] of Object.entries(extra)) fd.set(k, v);
    try {
      const r = await fn(fd);
      setRes((x) => ({ ...x, [key]: r }));
      if (r.ok) onDone(r.message, key !== "draft");
    } finally {
      setBusy(null);
      setConfirmSend(false);
    }
  };

  const result = (k: string) => (res[k] ? <div className={`res ${res[k].ok ? "ok" : "err"}`}>{res[k].message}</div> : null);

  return (
    <>
      {closed && (
        <div className="closed">
          <span className="check" aria-hidden="true">
            ✓
          </span>
          <div>
            <b>Done</b>
            <span> · {m.doneNote || "Handled"}. It&apos;s in the Done tab.</span>
          </div>
        </div>
      )}
      {snoozed && (
        <div className="closed snoozed">
          <span className="check" aria-hidden="true">
            ⏰
          </span>
          <div>
            <b>Snoozed</b>
            <span>Back in your inbox {remindDay(m.remindAt)}, 7 AM. Archived in Gmail until then (label &quot;HQ snoozed&quot;).</span>
          </div>
          <button className="btn" disabled={!!busy} onClick={() => run("unsnooze", (fd) => unsnoozeMyGmailAction(null, fd))}>
            {busy === "unsnooze" ? "Working…" : "Bring back now"}
          </button>
        </div>
      )}
      {result("unsnooze")}
      <div className={closed || snoozed ? "dim" : ""}>
        <div className="chips">
          <span className={`tag${needs ? " high" : ""}`}>{m.bucket}</span>
          {m.draft && needs && <span className="tag brent">Draft ready</span>}
        </div>
        <h2>{m.subject || "(no subject)"}</h2>
        <div className="meta">
          <span>
            {who(m.from)} · {email(m.from)}
          </span>
          {m.receivedAt && <span>Last message {when(m.receivedAt)}</span>}
          <a href={m.url} target="_blank" rel="noopener noreferrer">
            Open in Gmail
          </a>
        </div>

        <div className="card">
          <h3>What&apos;s going on</h3>
          <p style={{ margin: "0 0 8px" }}>{m.summary || "No summary."}</p>
          {m.suggestion && (
            <ul className="facts">
              <li>
                <b>Suggested:</b> {m.suggestion}
              </li>
            </ul>
          )}
        </div>

        {!closed && !snoozed && (needs || m.draft) && (
          <div className="card">
            <h3>Draft reply</h3>
            <div className="field">
              <label htmlFor="mg-to">To</label>
              <input id="mg-to" value={email(m.from)} readOnly />
            </div>
            <textarea aria-label="Reply text" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a reply…" />
            <div className="hint">Replies go in the same thread, from your own address. Sending also archives the email.</div>
            <div className="signed-as">
              <div className="hint">Your signature is added when you send:</div>
              <pre>{signedAs}</pre>
            </div>
          </div>
        )}

        {!closed && !snoozed && (
          <div className="card">
            <div className="cardhead">
              <h3>Proposed actions</h3>
            </div>
            {(needs || m.draft) && (
              <div className="act">
                <div>
                  <div className="t">Reply to {who(m.from)}</div>
                  <div className="d">Sends the draft above and archives the thread. Or save it to your Gmail drafts to finish there.</div>
                  {confirmSend && <div className="hint warn">Click again to send. This can&apos;t be unsent.</div>}
                  {result("reply")}
                </div>
                <div className="btns">
                  <button
                    className="btn go"
                    disabled={!!busy || !body.trim()}
                    onClick={() => (confirmSend ? run("reply", (fd) => replyMyGmailAction(null, fd), { body, mode: "send" }) : setConfirmSend(true))}
                  >
                    {busy === "reply" ? "Working…" : confirmSend ? "Yes, send" : "Send reply"}
                  </button>
                  <button className="btn" disabled={!!busy || !body.trim()} onClick={() => run("draft", (fd) => replyMyGmailAction(null, fd), { body, mode: "draft" })}>
                    Save as draft
                  </button>
                </div>
              </div>
            )}
            <div className="act">
              <div>
                <div className="t">Archive in Gmail</div>
                <div className="d">{needs ? "Done with it without replying." : m.bucket === "FYI" ? "Read it, nothing to do." : "A confirmation or notice: nothing to do."}</div>
                {result("archive")}
              </div>
              <div className="btns">
                <button className={`btn${needs ? "" : " go"}`} disabled={!!busy} onClick={() => run("archive", (fd) => archiveMyGmailAction(null, fd))}>
                  {busy === "archive" ? "Working…" : "Archive"}
                </button>
              </div>
            </div>
            <div className="act">
              <div>
                <div className="t">Remind me later</div>
                <div className="d">Archives it now and puts it back in your inbox at 7 AM on that day.</div>
                {result("snooze")}
              </div>
              <div className="btns">
                {SNOOZES.map((o) => (
                  <button key={o.days} className="btn" disabled={!!busy} onClick={() => run("snooze", (fd) => snoozeMyGmailAction(null, fd), { days: o.days })}>
                    {busy === "snooze" ? "…" : o.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="act">
              <div>
                <div className="t">Sorted wrong?</div>
                <div className="d">Move it to another list. Gmail is unchanged.</div>
                {result("move")}
              </div>
              <div className="btns">
                {BUCKETS.filter((b) => b !== m.bucket).map((b) => (
                  <button key={b} className="btn" disabled={!!busy} onClick={() => run("move", (fd) => moveMyGmailAction(null, fd), { bucket: b })}>
                    {b}
                  </button>
                ))}
              </div>
            </div>
            <div className="foot">
              <span className="hint">Handled it in Gmail already? It drops off here on the next check.</span>
              <button className="btn" disabled={!!busy} onClick={() => run("hide", (fd) => hideMyGmailAction(null, fd))} title="Clears it here only. Gmail is unchanged.">
                Clear from here
              </button>
            </div>
            {result("hide")}
          </div>
        )}
      </div>
    </>
  );
}
