import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { getDb } from "@/lib/sheets";
import { getCurrentUser, teamWith } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { reportTimeZone } from "@/lib/reports";
import { cardChips } from "@/lib/content";
import { cardComments, readCards } from "@/lib/marketing-content";
import { isMe, shortName } from "@/lib/people";
import { CONTENT_TYPES } from "@/schema/db";
import { SheetError } from "@/components/SheetError";
import { NoteBody } from "@/components/NoteBody";
import { PendingButton } from "@/components/PendingButton";
import { addContentComment, askContentChanges, moveContentForm, saveContent } from "../actions";

export default function ContentCardPage({ params, searchParams }: PageProps<"/marketing/content/[id]">) {
  return (
    <section>
      <p><Link href="/marketing/content" className="back">← Content flow</Link></p>
      <Suspense fallback={<p className="muted">Loading card…</p>}>
        <Card params={params} searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

/** "2026-12-11 07:40" in Pacific time; plain dates stay as they are. */
function fmtWhen(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime()) || iso.length <= 10) return iso;
  return d.toLocaleString("sv-SE", { timeZone: "America/Los_Angeles", dateStyle: "short", timeStyle: "short" });
}

async function Card({ params, searchParams }: { params: PageProps<"/marketing/content/[id]">["params"]; searchParams: PageProps<"/marketing/content/[id]">["searchParams"] }) {
  const user = await getCurrentUser("marketing.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const id = decodeURIComponent((await params).id);
  const sp = await searchParams;
  let records, comments, team;
  try {
    const db = getDb();
    [records, comments, team] = await Promise.all([readCards(db), cardComments(db, id), teamWith("marketing.edit")]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  await connection();
  const card = records.find((r) => r.values.id === id)?.values;
  if (!card) return <p className="error">No content card {id}.</p>;
  const { names } = team;
  const today = todayIso(reportTimeZone());
  const canEdit = user.can("marketing.edit");
  const stage = String(card.stage);
  const sentByMe = !!card.submittedBy && isMe(card.submittedBy, user);
  const chips = cardChips(card, user, today, names);
  const who = (v: unknown) => shortName(v, names);
  const moveBtn = (to: string, label: string, secondary = false) => (
    <form action={moveContentForm}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="to" value={to} />
      <PendingButton pendingText="Saving…" className={secondary ? "secondary" : undefined}>{label}</PendingButton>
    </form>
  );

  return (
    <>
      {sp.error ? <p className="error" role="alert">{String(sp.error)}</p> : null}
      <div className="page-head">
        <h1>{String(card.title)}</h1>
      </div>
      <p className="muted small">
        {id} · {String(card.type ?? "")} · <strong>{stage}</strong>
        {card.owner ? ` · ${who(card.owner)}` : ""}
        {card.postDate ? ` · posts ${card.postDate}` : ""}
        {card.submittedBy ? ` · sent for approval by ${who(card.submittedBy)}${card.submittedAt ? ` ${fmtWhen(String(card.submittedAt))}` : ""}` : ""}
        {card.approvedBy ? ` · approved by ${who(card.approvedBy)}${card.approvedAt ? ` ${fmtWhen(String(card.approvedAt))}` : ""}` : ""}
        {card.postedAt ? ` · posted ${card.postedAt}` : ""}
        {card.source ? <> · <a className="plain-link" href={String(card.source)} target="_blank" rel="noreferrer">Trello card</a></> : null}
      </p>
      {chips.length ? <p className="chips">{chips.map((x) => <span key={x.text} className={`chip chip-${x.tone}`} title={x.title}>{x.text}</span>)}</p> : null}

      {canEdit && (
        <div className="card stage-actions">
          {stage === "Idea" && moveBtn("In progress", "Start working on it")}
          {stage === "In progress" && <>{moveBtn("Needs approval", "Send for approval")}{card.changesNote ? <p className="small"><strong>Changes asked{card.changesBy ? ` by ${who(card.changesBy)}` : ""}:</strong> {String(card.changesNote)}</p> : null}</>}
          {stage === "Needs approval" && (sentByMe ? (
            <>
              <p className="small muted">You sent this for approval. The other collaborator approves it; it&apos;s in their notifications.</p>
              {moveBtn("In progress", "Take it back to edit", true)}
            </>
          ) : (
            <>
              {moveBtn("Approved", `Approve${card.submittedBy ? ` (sent by ${who(card.submittedBy)})` : ""}`)}
              <form action={askContentChanges} className="inline-form">
                <input type="hidden" name="id" value={id} />
                <input name="note" required placeholder="What should change?" aria-label="What should change" className="grow" />
                <PendingButton pendingText="Sending…" className="secondary">Ask for changes</PendingButton>
              </form>
            </>
          ))}
          {stage === "Approved" && <>{moveBtn("Scheduled", "Mark scheduled")}{moveBtn("Posted", "Mark posted", true)}</>}
          {stage === "Scheduled" && moveBtn("Posted", "Mark posted")}
          {stage === "Posted" && moveBtn("Scheduled", "Not posted yet (back to Scheduled)", true)}
        </div>
      )}

      {card.mediaLink ? <p><a className="button secondary" href={String(card.mediaLink)} target="_blank" rel="noreferrer">Open media ↗</a></p> : null}
      {card.details ? <article className="card"><NoteBody text={String(card.details)} /></article> : null}

      <article className="card">
        <h3>Comments {comments.length ? <span className="muted">{comments.length}</span> : null}</h3>
        {comments.length ? (
          <ul className="comments">
            {comments.map((c, i) => (
              <li key={i}>
                <div className="who">{String(c.by ?? "Someone")} · {fmtWhen(String(c.at))}</div>
                <NoteBody text={String(c.text)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">No comments yet.</p>
        )}
        {canEdit && (
          <form action={addContentComment} className="comment-form">
            <input type="hidden" name="id" value={id} />
            <textarea data-draft name="text" required placeholder="Add a comment (feedback, links, caption notes…)" aria-label="New comment" />
            <PendingButton pendingText="Adding…">Add comment</PendingButton>
          </form>
        )}
      </article>

      {canEdit && (
        <details className="edit-note" open={!card.details}>
          <summary className="button secondary">Edit card</summary>
          <form action={saveContent} className="card stack-form">
            <input type="hidden" name="id" value={id} />
            <label>Title<input name="title" defaultValue={String(card.title)} required /></label>
            <div className="form-row">
              <label>Type
                <select name="type" defaultValue={String(card.type ?? "")}>
                  <option value="">—</option>
                  {CONTENT_TYPES.map((t) => <option key={t}>{t}</option>)}
                </select>
              </label>
              <label>Post date<input type="date" name="postDate" defaultValue={String(card.postDate ?? "")} /></label>
              <label>Owner
                <select name="owner" defaultValue={String(card.owner ?? "")}>
                  <option value="">—</option>
                  {team.people.map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}
                  {card.owner && !team.people.some((p) => p.email === card.owner) ? <option value={String(card.owner)}>{String(card.owner)}</option> : null}
                </select>
              </label>
              <label>Theme<input name="theme" defaultValue={String(card.theme ?? "")} placeholder="e.g. System tips" /></label>
            </div>
            <label>Media link (Air, Drive, Omnisend…)<input name="mediaLink" type="url" defaultValue={String(card.mediaLink ?? "")} /></label>
            <label>Details (script, caption, subject line…)<textarea name="details" rows={10} defaultValue={String(card.details ?? "")} /></label>
            <PendingButton pendingText="Saving…">Save</PendingButton>
          </form>
        </details>
      )}
    </>
  );
}
