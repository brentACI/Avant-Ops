"use client";

import { useActionState, useState } from "react";
import { createOutreachDrafts, sendSampleBoxes, type BulkResult } from "@/app/wholesale/bulk/actions";

export interface BulkShop {
  id: string;
  name: string;
  buyer: string;
  firstName: string;
  email: string;
  sample: string;
}

const fill = (t: string, s: BulkShop) =>
  t.replace(/\{\s*first_name\s*\}/gi, s.firstName).replace(/\{\s*name\s*\}/gi, s.buyer || "there").replace(/\{\s*shop\s*\}/gi, s.name);

function Result({ state }: { state: BulkResult | null }) {
  if (!state) return null;
  return (
    <div className={state.ok ? "ok" : "fail"} role="status">
      <p>{state.message}</p>
      {!!state.details?.length && <ul className="small">{state.details.map((d) => <li key={d}>{d}</li>)}</ul>}
    </div>
  );
}

export function BulkEmailForm({ shops, subject, body }: { shops: BulkShop[]; subject: string; body: string }) {
  const [state, action, pending] = useActionState<BulkResult | null, FormData>(createOutreachDrafts, null);
  const [subj, setSubj] = useState(subject);
  const [text, setText] = useState(body);
  const [asking, setAsking] = useState(false);
  const withEmail = shops.filter((s) => s.email);
  const preview = withEmail[0];
  return (
    <form action={action} className="card bulk-email">
      {shops.map((s) => <input key={s.id} type="hidden" name="id" value={s.id} />)}
      <label>Subject<input name="subject" value={subj} onChange={(e) => setSubj(e.target.value)} /></label>
      <label>Message<textarea name="body" rows={12} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <table className="grid compact">
        <thead><tr><th>Shop</th><th>Buyer name</th><th>Greets as</th><th>Email</th></tr></thead>
        <tbody>
          {shops.map((s) => (
            <tr key={s.id}>
              <td>{s.name}</td>
              <td className={s.buyer ? "" : "cell-warn"}>{s.buyer || "blank"}</td>
              <td>{s.firstName}</td>
              <td className={s.email ? "" : "cell-warn"}>{s.email || "no email: skipped"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {preview && (
        <details className="small">
          <summary>Preview for {preview.name}</summary>
          <p><strong>{fill(subj, preview)}</strong></p>
          <pre className="ask-text">{fill(text, preview)}</pre>
        </details>
      )}
      {!asking ? (
        <div className="line-actions">
          <button type="button" disabled={pending || !withEmail.length} onClick={() => setAsking(true)}>Create {withEmail.length} Gmail draft{withEmail.length === 1 ? "" : "s"}…</button>
        </div>
      ) : (
        <div className="delete-note confirm" role="alertdialog" aria-label="Are you sure?">
          <input type="hidden" name="confirm" value="yes" />
          <p><strong>Are you sure?</strong> This creates {withEmail.length} draft{withEmail.length === 1 ? "" : "s"} in Gmail. Nothing is sent until you send them.</p>
          <div className="row-actions">
            <button type="submit" disabled={pending} onClick={() => setTimeout(() => setAsking(false))}>{pending ? "Creating…" : "Yes, create drafts"}</button>
            <button type="button" className="secondary" onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      )}
      <Result state={state} />
    </form>
  );
}

export function BulkSampleForm({ shops, kit }: { shops: BulkShop[]; kit: string }) {
  const [state, action, pending] = useActionState<BulkResult | null, FormData>(sendSampleBoxes, null);
  const [asking, setAsking] = useState(false);
  const fresh = shops.filter((s) => !s.sample);
  return (
    <form action={action} className="card">
      {fresh.map((s) => <input key={s.id} type="hidden" name="id" value={s.id} />)}
      <p className="small muted">Kit: {kit.split("\n").filter(Boolean).join(", ")}</p>
      <table className="grid compact">
        <thead><tr><th>Shop</th><th>Buyer name</th><th>Sample</th></tr></thead>
        <tbody>
          {shops.map((s) => (
            <tr key={s.id}>
              <td>{s.name}</td>
              <td>{s.buyer}</td>
              <td className={s.sample ? "cell-warn" : ""}>{s.sample ? `Already sent (${s.sample}): skipped. Use the shop page to send another.` : "Will send"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!asking ? (
        <div className="line-actions">
          <button type="button" disabled={pending || !fresh.length} onClick={() => setAsking(true)}>Send {fresh.length} sample box{fresh.length === 1 ? "" : "es"}…</button>
        </div>
      ) : (
        <div className="delete-note confirm" role="alertdialog" aria-label="Are you sure?">
          <input type="hidden" name="confirm" value="yes" />
          <p><strong>Are you sure?</strong> This creates {fresh.length} $0 order{fresh.length === 1 ? "" : "s"} in Shopify that ship from the warehouse. It can&apos;t be undone from here.</p>
          <div className="row-actions">
            <button type="submit" disabled={pending} onClick={() => setTimeout(() => setAsking(false))}>{pending ? "Sending…" : "Yes, send sample boxes"}</button>
            <button type="button" className="secondary" onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      )}
      <Result state={state} />
    </form>
  );
}
