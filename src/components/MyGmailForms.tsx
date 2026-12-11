"use client";

import { useActionState, useState } from "react";
import {
  archiveMyGmailAction,
  checkMyGmailAction,
  hideMyGmailAction,
  moveMyGmailAction,
  replyMyGmailAction,
  type ActionResult,
} from "@/app/my-gmail/actions";

const Status = ({ state }: { state: ActionResult | null }) =>
  state ? <span className={`small ${state.ok ? "ok" : "fail"}`} role="status">{state.message}</span> : null;

export function CheckMyGmailButton() {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(() => checkMyGmailAction(), null);
  return (
    <form action={action} className="row-actions">
      <button type="submit" disabled={pending}>{pending ? "Reading your inbox…" : "Check inbox now"}</button>
      <Status state={state} />
    </form>
  );
}

/** The buttons under one email: reply (when there's a draft or you want one), archive, clear, move. */
export function MyGmailActions({ threadId, draft, bucket }: { threadId: string; draft: string; bucket: string }) {
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState(draft);
  const [confirmSend, setConfirmSend] = useState(false);
  const [archiveState, archive, archiving] = useActionState<ActionResult | null, FormData>(archiveMyGmailAction, null);
  const [hideState, hide, hiding] = useActionState<ActionResult | null, FormData>(hideMyGmailAction, null);
  const [moveState, move, moving] = useActionState<ActionResult | null, FormData>(moveMyGmailAction, null);
  const [replyState, reply, sending] = useActionState<ActionResult | null, FormData>(replyMyGmailAction, null);
  const done = archiveState?.ok || hideState?.ok || (replyState?.ok && confirmSend);
  if (done) return <Status state={archiveState?.ok ? archiveState : hideState?.ok ? hideState : replyState} />;
  return (
    <div className="mg-actions">
      <div className="row-actions">
        {bucket === "Needs you" && !replying && <button type="button" onClick={() => setReplying(true)}>{draft ? "Review reply" : "Reply"}</button>}
        <form action={archive}><input type="hidden" name="threadId" value={threadId} /><button type="submit" className="secondary" disabled={archiving}>{archiving ? "Archiving…" : "Archive"}</button></form>
        <form action={hide}><input type="hidden" name="threadId" value={threadId} /><button type="submit" className="secondary" disabled={hiding} title="Clears it here only. Gmail is unchanged.">Clear</button></form>
        <form action={move} className="mg-move">
          <input type="hidden" name="threadId" value={threadId} />
          <select name="bucket" defaultValue="" aria-label="Move to" onChange={(e) => e.currentTarget.form?.requestSubmit()} disabled={moving}>
            <option value="" disabled>Move to…</option>
            {["Needs you", "FYI", "Filtered"].filter((b) => b !== bucket).map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </form>
        <Status state={archiveState ?? hideState ?? moveState} />
      </div>
      {replying && (
        <form action={reply} className="mg-reply">
          <input type="hidden" name="threadId" value={threadId} />
          <textarea name="body" rows={8} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row-actions">
            {!confirmSend ? (
              <button type="button" onClick={() => setConfirmSend(true)} disabled={!text.trim()}>Send…</button>
            ) : (
              <button type="submit" name="mode" value="send" disabled={sending}>{sending ? "Sending…" : "Yes, send and archive"}</button>
            )}
            <button type="submit" name="mode" value="draft" className="secondary" disabled={sending}>Save as Gmail draft</button>
            <button type="button" className="secondary" onClick={() => { setReplying(false); setConfirmSend(false); }}>Cancel</button>
            <Status state={replyState} />
          </div>
        </form>
      )}
    </div>
  );
}
