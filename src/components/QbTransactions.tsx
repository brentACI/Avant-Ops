"use client";

import { useActionState, useMemo, useState, useTransition } from "react";
import { approveAction, checkNowAction, savePlaybookAction, skipAction, suggestAgainAction, writePlaybookAction, type TxnResult } from "@/app/finance/transactions/actions";

export interface TxnView {
  id: string;
  date: string;
  bankAccount: string;
  payee: string;
  text: string;
  amount: number;
  direction: "Out" | "In";
  suggestedAccountId: string;
  suggestedAccount: string;
  confidence: string;
  source: string;
  reason: string;
  status: string;
  finalAccount: string;
  error: string;
  decidedBy: string;
  decidedAt: string;
}
export interface AccountView {
  id: string;
  name: string;
  type: string;
}

const Note = ({ r }: { r: TxnResult | null }) => (r ? <div className={`small ${r.ok ? "ok" : "fail"}`} role="status">{r.message}</div> : null);
const money = (n: number, dir: "Out" | "In") => `${dir === "Out" ? "−" : "+"}$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const OUT_ORDER = ["Expense", "Cost of Goods Sold", "Other Expense", "Other Current Asset", "Fixed Asset", "Other Asset", "Credit Card", "Bank", "Other Current Liability", "Long Term Liability", "Equity", "Income", "Other Income"];
const IN_ORDER = ["Income", "Other Income", "Other Current Asset", "Bank", "Credit Card", "Equity", "Other Current Liability", "Long Term Liability", "Expense", "Cost of Goods Sold", "Other Expense", "Fixed Asset", "Other Asset"];

function AccountSelect({ accounts, value, onChange, dir, label }: { accounts: AccountView[]; value: string; onChange: (v: string) => void; dir: "Out" | "In"; label: string }) {
  const groups = useMemo(() => {
    const order = dir === "Out" ? OUT_ORDER : IN_ORDER;
    const by = new Map<string, AccountView[]>();
    for (const a of accounts) by.set(a.type || "Other", [...(by.get(a.type || "Other") ?? []), a]);
    return [...by.entries()].sort((a, b) => (order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99));
  }, [accounts, dir]);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className="qb-cat">
      <option value="">Pick a category…</option>
      {groups.map(([type, list]) => (
        <optgroup key={type} label={type}>
          {list.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/** The To review list: a category per row (Claude's pick preselected), approve one, some or all. */
export function TxnReview({ rows, accounts, canEdit }: { rows: TxnView[]; accounts: AccountView[]; canEdit: boolean }) {
  // Only the categories someone changed; the rest follow the (possibly refreshed) suggestion.
  const [changes, setChanges] = useState<Record<string, string>>({});
  const pick: Record<string, string> = Object.fromEntries(rows.map((r) => [r.id, changes[r.id] ?? r.suggestedAccountId]));
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<TxnResult | null>(null);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState("");
  const high = rows.filter((r) => r.confidence === "High" && pick[r.id]);
  const run = (label: string, f: () => Promise<TxnResult>) =>
    start(async () => {
      setBusy(label);
      try {
        setResult(await f());
        setSel(new Set());
      } catch (e) {
        setResult({ ok: false, message: e instanceof Error ? e.message : String(e) });
      } finally {
        setBusy("");
      }
    });
  const approve = (ids: string[], label: string) => {
    const decisions = ids.map((id) => ({ id, accountId: pick[id] ?? "" }));
    if (ids.length > 1 && !window.confirm(`Write ${ids.length} categories to QuickBooks?`)) return;
    run(label, () => approveAction(decisions));
  };
  const allSel = rows.length > 0 && sel.size === rows.length;
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  if (!rows.length) return <p className="muted">Nothing waiting. Every transaction in QuickBooks has a category.</p>;
  return (
    <>
      {canEdit && (
        <div className="toolbar qb-toolbar">
          <button type="button" disabled={pending || !high.length} onClick={() => approve(high.map((r) => r.id), "high")}>
            {busy === "high" ? "Writing to QuickBooks…" : `Approve all High (${high.length})`}
          </button>
          <button type="button" className="secondary" disabled={pending || !sel.size} onClick={() => approve([...sel], "sel")}>
            {busy === "sel" ? "Writing…" : `Approve selected (${sel.size})`}
          </button>
          <button type="button" className="secondary" disabled={pending || !sel.size} onClick={() => run("again", () => suggestAgainAction([...sel]))}>
            {busy === "again" ? "Asking Claude…" : "Ask Claude again"}
          </button>
          <button type="button" className="secondary" disabled={pending || !sel.size} onClick={() => run("skip", () => skipAction([...sel]))}>
            Skip selected
          </button>
        </div>
      )}
      <Note r={result} />
      <div className="table-wrap">
        <table className="grid qb-txns">
          <thead>
            <tr>
              {canEdit && (
                <th>
                  <input type="checkbox" aria-label="Select all" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(rows.map((r) => r.id)))} />
                </th>
              )}
              <th>Date</th>
              <th>Payee and bank text</th>
              <th className="num">Amount</th>
              <th>Category</th>
              <th>Why</th>
              {canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const changed = pick[r.id] !== r.suggestedAccountId;
              return (
                <tr key={r.id} className={sel.has(r.id) ? "selected" : undefined}>
                  {canEdit && (
                    <td>
                      <input type="checkbox" aria-label={`Select ${r.payee || r.text}`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} />
                    </td>
                  )}
                  <td className="qb-nowrap">
                    {r.date}
                    <div className="small muted">{r.bankAccount}</div>
                  </td>
                  <td>
                    <strong>{r.payee || "(no payee)"}</strong>
                    {r.text && <div className="small muted">{r.text}</div>}
                    {r.error && <div className="small fail">Last try: {r.error}</div>}
                  </td>
                  <td className={`num ${r.direction === "In" ? "ok" : ""}`}>{money(r.amount, r.direction)}</td>
                  <td>
                    {canEdit ? <AccountSelect accounts={accounts} value={pick[r.id] ?? ""} onChange={(v) => setChanges((p) => ({ ...p, [r.id]: v }))} dir={r.direction} label={`Category for ${r.payee || r.text}`} /> : r.suggestedAccount || "–"}
                  </td>
                  <td className="small qb-why">
                    {r.suggestedAccountId ? (
                      <div>
                        <span className={`pill conf-${r.confidence.toLowerCase()}`}>{r.confidence}</span> <span className="muted">{r.source === "History" ? "History" : "Claude"}:</span> {changed ? <s>{r.reason}</s> : r.reason}
                      </div>
                    ) : (
                      <span className="muted">No suggestion yet</span>
                    )}
                  </td>
                  {canEdit && (
                    <td className="qb-nowrap">
                      <button type="button" className="small-btn" disabled={pending || !pick[r.id]} onClick={() => approve([r.id], r.id)}>
                        {busy === r.id ? "Writing…" : changed ? "Approve change" : "Approve"}
                      </button>{" "}
                      <button type="button" className="secondary small-btn" disabled={pending} onClick={() => run(`skip-${r.id}`, () => skipAction([r.id]))} title="Leave it as is in QuickBooks">
                        Skip
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Approved, skipped and done-in-QuickBooks lists. */
export function TxnDoneList({ rows, kind, canEdit }: { rows: TxnView[]; kind: string; canEdit: boolean }) {
  const [result, setResult] = useState<TxnResult | null>(null);
  const [pending, start] = useTransition();
  if (!rows.length) return <p className="muted">None yet.</p>;
  return (
    <>
      <Note r={result} />
      <div className="table-wrap">
        <table className="grid qb-txns">
          <thead>
            <tr>
              <th>Date</th>
              <th>Payee and bank text</th>
              <th className="num">Amount</th>
              <th>{kind === "Approved" ? "Category written" : "Claude suggested"}</th>
              <th>By</th>
              {kind === "Skipped" && canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="qb-nowrap">
                  {r.date}
                  <div className="small muted">{r.bankAccount}</div>
                </td>
                <td>
                  <strong>{r.payee || "(no payee)"}</strong>
                  {r.text && <div className="small muted">{r.text}</div>}
                </td>
                <td className={`num ${r.direction === "In" ? "ok" : ""}`}>{money(r.amount, r.direction)}</td>
                <td>
                  {kind === "Approved" ? r.finalAccount : r.suggestedAccount || "–"}
                  {kind === "Approved" && r.suggestedAccount && r.suggestedAccount !== r.finalAccount && <div className="small muted">Claude said {r.suggestedAccount}</div>}
                </td>
                <td className="small">
                  {r.decidedBy}
                  <div className="muted">{r.decidedAt.slice(0, 10)}</div>
                </td>
                {kind === "Skipped" && canEdit && (
                  <td>
                    <button type="button" className="secondary small-btn" disabled={pending} onClick={() => start(async () => setResult(await skipAction([r.id], true)))}>
                      Back to review
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function CheckQbButtons() {
  const [result, setResult] = useState<TxnResult | null>(null);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState("");
  const go = (full: boolean) =>
    start(async () => {
      if (full && !window.confirm("Read every year of QuickBooks again and rebuild what HQ learned from it? Takes a minute or two.")) return;
      setBusy(full ? "full" : "now");
      try {
        setResult(await checkNowAction(full));
      } catch (e) {
        setResult({ ok: false, message: e instanceof Error ? e.message : String(e) });
      } finally {
        setBusy("");
      }
    });
  return (
    <div className="inline-form">
      <button type="button" disabled={pending} onClick={() => go(false)}>
        {busy === "now" ? "Reading QuickBooks…" : "Check QuickBooks now"}
      </button>
      <button type="button" className="secondary" disabled={pending} onClick={() => go(true)}>
        {busy === "full" ? "Reading all history…" : "Relearn from all history"}
      </button>
      <Note r={result} />
    </div>
  );
}

export function PlaybookForm({ text, canEdit }: { text: string; canEdit: boolean }) {
  const [r, act, pending] = useActionState(savePlaybookAction, null);
  const [wr, setWr] = useState<TxnResult | null>(null);
  const [writing, start] = useTransition();
  return (
    <>
      {canEdit && (
        <div className="inline-form">
          <button
            type="button"
            className="secondary"
            disabled={writing}
            onClick={() =>
              start(async () => {
                if (text.trim() && !window.confirm("Replace these rules with new ones Claude writes from all your history?")) return;
                setWr(await writePlaybookAction());
              })
            }
          >
            {writing ? "Claude is reading your history…" : text.trim() ? "Rewrite from history" : "Write rules from history"}
          </button>
          <Note r={wr} />
        </div>
      )}
      <form action={act}>
        <textarea name="playbook" defaultValue={text} key={text} rows={16} className="qb-playbook" readOnly={!canEdit} placeholder="No rules yet. Click Write rules from history, or type your own: one line per payee or kind of expense and its category." />
        {canEdit && (
          <div className="inline-form">
            <button type="submit" disabled={pending}>{pending ? "Saving…" : "Save rules"}</button>
            <Note r={r} />
          </div>
        )}
      </form>
    </>
  );
}
