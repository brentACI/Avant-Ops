"use client";

/**
 * The Customer Service Desk screen, ported from the desk artifact: same layout, words and
 * behaviour. The queue is on the left, the open ticket on the right. Work happens in server
 * actions (src/app/customerservice/actions.ts); the screen re-reads the tickets every 20 seconds so several
 * people can work the queue at once.
 */
import { stripSignature } from "@/lib/cs/signature";
import { BRAND_LABELS } from "@/lib/brand";
import type { StoredFile } from "@/lib/files";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  approveAllDesk,
  loadDesk,
  syncDesk,
  deskActivitySince,
  replanDesk,
  runDeskAction,
  loadThreadText,
  type ThreadText,
  saveDeskAnswers,
  saveDeskDraft,
  uploadDeskAttachments,
  attachBrandAsset,
  removeDeskAttachment,
  saveDeskSettings,
  setDeskStatus,
  skipDeskAction,
  undoDeskEdit,
  unskipDeskAction,
  trackDeskTicket,
  type DeskData,
  type DeskResult,
} from "@/app/customerservice/actions";
import { ticketTrackingNumbers, type TrackView } from "@/lib/tracking-view";
import type { CsSettings, Ticket, TicketAction } from "@/lib/cs/types";

type Settings = Omit<CsSettings, "signature">;
type Hint = { text: string; warn: boolean } | null;

const PRI: Record<string, number> = { high: 0, normal: 1, low: 2 };
const NEEDS_OWNER = "needs Brent";
const isPlaceholder = (b: string | undefined) => /\[[^\]]*(your|Brent)[^\]]*\]/i.test(b ?? "");
const safeUrl = (u: unknown) => (typeof u === "string" && u.startsWith("https://") ? u : null);
const isMail = (a: TicketAction) => a.type === "gmail_reply" || a.type === "gmail_draft";
const POLL_MS = 20_000;

interface Form {
  id: string;
  to: string;
  cc: string;
  subject: string;
  body: string;
  answers: string[];
  note: string;
}
const formOf = (t: Ticket): Form => ({
  id: t.id,
  to: t.draft?.to ?? "",
  cc: t.draft?.cc ?? "",
  subject: t.draft?.subject ?? "",
  body: stripSignature(t.draft?.body ?? ""),
  answers: [...(t.answers ?? [])],
  note: t.brentNote ?? "",
});

export function CsDesk({ initial }: { initial: DeskData }) {
  const [data, setData] = useState<DeskData>(initial);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<"open" | "done">("open");
  const [sel, setSelState] = useState<string | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [allHint, setAllHint] = useState<Hint>(null);
  const [planHint, setPlanHint] = useState<Hint>(null);
  const [saveHint, setSaveHint] = useState<Hint>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  // Phones show the queue or one ticket, not both: "ticket" after a tap, back to "list" with the back button.
  const [phoneView, setPhoneView] = useState<"list" | "ticket">("list");
  const dirty = useRef(false);
  const detailRef = useRef<HTMLElement>(null);
  const lastStatus = useRef<Record<string, string>>({});
  const firstLoad = useRef(true);
  const tickets = data.tickets;
  const ro = !data.canEdit;

  const setSel = useCallback((id: string | null) => {
    setSelState(id);
    try {
      if (id) localStorage.setItem("cs.sel", id);
      else localStorage.removeItem("cs.sel");
    } catch {}
  }, []);

  const sortedFor = useCallback(
    (list: Ticket[], which: "open" | "done") =>
      list
        .filter((t) => (which === "open" ? t.status !== "done" : t.status === "done"))
        .sort((a, b) => (PRI[a.priority ?? "normal"] ?? 1) - (PRI[b.priority ?? "normal"] ?? 1) || String(b.receivedAt ?? "").localeCompare(String(a.receivedAt ?? ""))),
    [],
  );
  const rows = useMemo(() => sortedFor(tickets, tab), [tickets, tab, sortedFor]);
  const t = tickets.find((x) => x.id === sel) ?? null;

  // First load: the remembered ticket if it's still open, else the top of the queue.
  useEffect(() => {
    if (!firstLoad.current) return;
    firstLoad.current = false;
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("cs.sel");
    } catch {}
    const open = sortedFor(initial.tickets, "open");
    setSelState(open.some((x) => x.id === saved) ? saved : (open[0]?.id ?? null));
  }, [initial.tickets, sortedFor]);

  // Keep the edit form in step with the selected ticket, unless someone is typing in it.
  useEffect(() => {
    if (!t) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setForm(null);
      return;
    }
    if (form?.id !== t.id || !dirty.current) {
      if (form?.id !== t.id) {
        setSaveHint(null);
        setAllHint(null);
        setPlanHint(null);
        setConfirmCancel(null);
      }
      dirty.current = false;
      setForm(formOf(t));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);

  // Scroll to the top when a ticket closes, so the green banner shows.
  useEffect(() => {
    if (!t) return;
    const prev = lastStatus.current[t.id];
    lastStatus.current[t.id] = t.status;
    if (t.status === "done" && prev && prev !== "done") {
      const el = detailRef.current;
      requestAnimationFrame(() => {
        if (!el) return;
        if (matchMedia("(max-width:760px)").matches) window.scrollTo({ top: 0 });
        else el.scrollTo({ top: 0, behavior: "smooth" });
      });
    }
  }, [t]);

  const putTicket = useCallback((nt: Ticket) => {
    setData((d) => ({ ...d, tickets: d.tickets.some((x) => x.id === nt.id) ? d.tickets.map((x) => (x.id === nt.id ? nt : x)) : [...d.tickets, nt] }));
  }, []);

  const reload = useCallback(async () => {
    const r = await loadDesk().catch(() => null);
    if (!r) return;
    if ("error" in r) {
      setLoadError(r.error);
      return;
    }
    setLoadError(null);
    setData(r);
  }, []);

  // "While you were away": what scheduled triage did since this browser last opened the desk.
  const awayRef = useRef<HTMLDialogElement>(null);
  const [away, setAway] = useState<string | null>(null);
  useEffect(() => {
    const KEY = "avant_desk_seen";
    const since = localStorage.getItem(KEY);
    localStorage.setItem(KEY, new Date().toISOString());
    if (!since) return;
    deskActivitySince(since)
      .then((text) => {
        if (!text) return;
        setAway(text);
        awayRef.current?.showModal();
      })
      .catch(() => {});
  }, []);

  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const sync = useCallback(async () => {
    setSyncing(true);
    setSyncMsg(null);
    const r = await syncDesk().catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }));
    if (!r.ok && /Server Action .* was not found/i.test(r.message)) {
      // The app was updated since this page loaded: reload to pick up the new version.
      setSyncMsg({ ok: true, message: "The app was just updated. Reloading…" });
      window.location.reload();
      return;
    }
    setSyncMsg(r);
    setSyncing(false);
    await reload();
  }, [reload]);

  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible" && busy.size === 0) reload();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [reload, busy]);

  // Esc closes the ticket view (not while typing).
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && sel && !/INPUT|TEXTAREA/.test((document.activeElement as HTMLElement | null)?.tagName ?? "")) setSel(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sel, setSel]);

  const apply = (r: DeskResult, onErr?: (msg: string) => void) => {
    if (r.ticket) putTicket(r.ticket);
    if (r.error) (onErr ?? ((m: string) => setAllHint({ text: m, warn: true })))(r.error);
  };

  const [trackErr, setTrackErr] = useState<{ id: string; text: string } | null>(null);
  const withBusy = async (key: string, fn: () => Promise<void>) => {
    setBusy((b) => new Set(b).add(key));
    try {
      await fn();
    } finally {
      setBusy((b) => {
        const n = new Set(b);
        n.delete(key);
        return n;
      });
    }
  };

  /** Saves any unsaved draft edits before an action that sends the draft. */
  const flushDraft = async (tk: Ticket) => {
    if (!form || form.id !== tk.id) return;
    const d = tk.draft ?? {};
    if (form.to !== (d.to ?? "") || form.cc !== (d.cc ?? "") || form.subject !== (d.subject ?? "") || form.body !== (d.body ?? "")) {
      const r = await saveDeskDraft(tk.id, { to: form.to, cc: form.cc, subject: form.subject, body: form.body });
      apply(r);
      dirty.current = false;
    }
  };

  // "Send without my signature": one send of one ticket only, never saved.
  const [noSig, setNoSig] = useState<string | null>(null);
  const run = async (tk: Ticket, i: number, mode?: "draft") => {
    const a = tk.actions?.[i];
    if (!a) return;
    const key = `${tk.id}:${i}`;
    if (a.type === "shopify_cancel" && confirmCancel !== key) {
      setConfirmCancel(key);
      return;
    }
    setConfirmCancel(null);
    await withBusy(key, async () => {
      if (isMail(a)) await flushDraft(tk);
      apply(await runDeskAction(tk.id, i, mode === "draft" ? "draft" : "send", isMail(a) && noSig === tk.id));
      if (isMail(a)) setNoSig(null);
    });
  };

  const approveAll = async (tk: Ticket) => {
    await withBusy(`${tk.id}:all`, async () => {
      await flushDraft(tk);
      setAllHint({ text: "Working…", warn: false });
      const r = await approveAllDesk(tk.id, noSig === tk.id);
      setNoSig(null);
      if (r.ticket) putTicket(r.ticket);
      setAllHint(r.error ? { text: r.error, warn: true } : { text: r.message ?? "", warn: !!r.warn });
    });
  };

  const saveDraftField = async (k: "to" | "cc" | "subject" | "body") => {
    if (!t || !form || form.id !== t.id || ro) return;
    if ((t.draft?.[k] ?? "") === form[k]) {
      dirty.current = false;
      return;
    }
    const r = await saveDeskDraft(t.id, { to: form.to, cc: form.cc, subject: form.subject, body: form.body });
    if (r.error) setSaveHint({ text: "Couldn't save. Copy your edits before leaving.", warn: true });
    else {
      dirty.current = false;
      if (r.ticket) putTicket(r.ticket);
      setSaveHint((h) => (h?.warn ? h : { text: "Saved.", warn: false }));
    }
  };

  const saveAnswers = async () => {
    if (!t || !form || form.id !== t.id || ro) return;
    const same = JSON.stringify(form.answers.map((x) => x ?? "")) === JSON.stringify((t.answers ?? []).map((x) => x ?? "")) && form.note === (t.brentNote ?? "");
    if (same) {
      dirty.current = false;
      return;
    }
    const r = await saveDeskAnswers(t.id, form.answers, form.note);
    if (!r.error) {
      dirty.current = false;
      if (r.ticket) putTicket(r.ticket);
    }
  };

  const doReplan = async () => {
    if (!t || !form) return;
    const answers = (t.questions ?? []).map((_, qi) => (form.answers[qi] ?? "").trim());
    if (!answers.some(Boolean) && !form.note.trim()) {
      setPlanHint({ text: "Write an answer or a note first.", warn: true });
      return;
    }
    setPlanBusy(true);
    setPlanHint({ text: "Claude is updating the plan…", warn: false });
    try {
      const r = await replanDesk(t.id, form.answers, form.note);
      if (r.error) setPlanHint({ text: r.error, warn: true });
      else {
        dirty.current = false;
        if (r.ticket) {
          putTicket(r.ticket);
          setForm(formOf(r.ticket));
        }
        setPlanHint(null);
      }
    } finally {
      setPlanBusy(false);
    }
  };

  const pickTab = (which: "open" | "done") => {
    setTab(which);
    const list = sortedFor(tickets, which);
    if (!list.some((x) => x.id === sel)) setSel(list[0]?.id ?? null);
  };

  const pick = (id: string) => {
    setSel(id);
    setPhoneView("ticket");
    const el = detailRef.current;
    if (!el) return;
    if (matchMedia("(max-width:760px)").matches) window.scrollTo({ top: 0 });
    else el.scrollTop = 0;
  };

  const open = tickets.filter((x) => x.status !== "done");
  const hi = open.filter((x) => x.priority === "high").length;
  const nb = open.filter((x) => (x.flags ?? []).includes(NEEDS_OWNER)).length;

  return (
    <div className="csdesk">
      <dialog ref={awayRef} className="confirm-dialog" aria-labelledby="away-title">
        <h3 id="away-title">While you were away</h3>
        <p>{away}</p>
        <div className="dialog-actions">
          <button type="button" onClick={() => awayRef.current?.close()}>
            OK
          </button>
        </div>
      </dialog>
      <header className="top">
        <div className="brand">
          <div>
            <div className="eyebrow">Avant Climbing Innovations</div>
            <h1>Customer Service Desk</h1>
            <div className="sum">
              {loadError ? (
                loadError
              ) : (
                <>
                  <b>{open.length}</b> open · <b>{hi}</b> high priority · <b>{nb}</b> need your own answer
                </>
              )}
            </div>
            {data.canEdit && (
              <div className="sync-row">
                <button type="button" className="sync-btn" onClick={sync} disabled={syncing} title="Look for new customer email now (it also runs every 5 minutes)">
                  {syncing ? "Checking inbox…" : "Check inbox now"}
                </button>
                {syncMsg && <span className={`sync-msg ${syncMsg.ok ? "good" : "bad"}`}>{syncMsg.message}</span>}
              </div>
            )}
          </div>
        </div>
        <div className="conn">
          <span className="conn">
            {(
              [
                ["Gmail", data.conn.gmail],
                ["Shopify", data.conn.shopify],
                ["Claude", data.conn.claude],
              ] as const
            ).map(([n, ok]) => (
              <span key={n} className={`pill ${ok ? "good" : "bad"}`}>
                {n}
                {ok ? "" : " not connected"}
              </span>
            ))}
            {data.conn.demo && <span className="pill">Demo data</span>}
          </span>
          <span className={`pill${data.settings.autoApprove ? " good" : ""}`}>Auto Order Change - {data.settings.autoApprove ? "On" : "Off"}</span>
          {data.canSettings && (
            <button className="pill setbtn" aria-expanded={settingsOpen} aria-controls="cs-settings" onClick={() => setSettingsOpen((o) => !o)}>
              Desk settings
            </button>
          )}
        </div>
      </header>

      {settingsOpen && (
        <SettingsPanel
          settings={data.settings}
          onSaved={(s) => {
            setData((d) => ({ ...d, settings: s }));
            setSettingsOpen(false);
          }}
        />
      )}

      <div className={phoneView === "ticket" ? "wrap show-ticket" : "wrap"}>
        <nav className="queue" aria-label="Tickets">
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === "open"} onClick={() => pickTab("open")}>
              Open
              {open.length ? <span className="nav-badge">{open.length}</span> : null}
            </button>
            <button role="tab" aria-selected={tab === "done"} onClick={() => pickTab("done")}>
              Done
            </button>
          </div>
          <ul className="list">
            {rows.length ? (
              rows.map((x) => (
                <li key={x.id}>
                  <button className="item" aria-current={x.id === sel} onClick={() => pick(x.id)}>
                    <span className="who">
                      <span>{x.customer?.name}</span>
                      {x.order?.name && <span className="tag">{x.order.name}</span>}
                    </span>
                    <span className="what">{x.title}</span>
                    <span className="chips">
                      {x.priority === "high" && <span className="tag high">High</span>}
                      <span className="tag">{x.category}</span>
                      {(x.flags ?? []).map((f) => (
                        <span key={f} className="tag brent">
                          {f}
                        </span>
                      ))}
                    </span>
                  </button>
                </li>
              ))
            ) : (
              <li className="empty">{tab === "open" ? "Nothing waiting. Inbox zero." : "No finished tickets yet."}</li>
            )}
          </ul>
        </nav>

        <section className="detail" ref={detailRef} aria-live="polite">
          <button className="phone-back" onClick={() => setPhoneView("list")}>
            ← All tickets ({sortedFor(tickets, "open").length} open)
          </button>
          {!t || !form || form.id !== t.id ? (
            <p className="empty">{tab === "open" && !rows.length ? "Nothing waiting. Inbox zero." : "Pick a ticket from the queue."}</p>
          ) : (
            <TicketView
              t={t}
              form={form}
              ro={ro}
              busy={busy}
              confirmCancel={confirmCancel}
              allHint={allHint}
              planHint={planHint}
              saveHint={saveHint}
              signedAs={data.signedAs}
              noSig={noSig === t.id}
              onNoSig={(on) => setNoSig(on ? t.id : null)}
              brandAssets={data.brandAssets}
              onUpload={(fd) => withBusy(`${t.id}:attach`, async () => apply(await uploadDeskAttachments(t.id, fd)))}
              onAttachBrand={(path) => withBusy(`${t.id}:attach`, async () => apply(await attachBrandAsset(t.id, path)))}
              onRemoveAttachment={(path) => withBusy(`${t.id}:attach`, async () => apply(await removeDeskAttachment(t.id, path)))}
              planBusy={planBusy}
              onForm={(f) => {
                dirty.current = true;
                setForm(f);
              }}
              onBlurDraft={saveDraftField}
              onBlurAnswers={saveAnswers}
              onClose={() => {
                setSel(null);
                setPhoneView("list");
              }}
              onRun={run}
              onSkip={(i) => withBusy(`${t.id}:${i}`, async () => apply(await skipDeskAction(t.id, i)))}
              onUnskip={(i) => withBusy(`${t.id}:${i}`, async () => apply(await unskipDeskAction(t.id, i)))}
              onUndoEdit={(i) => withBusy(`${t.id}:${i}`, async () => apply(await undoDeskEdit(t.id, i)))}
              onApproveAll={() => approveAll(t)}
              onReplan={doReplan}
              onStatus={(s) => withBusy(`${t.id}:status`, async () => apply(await setDeskStatus(t.id, s)))}
              tracking={data.tracking ?? {}}
              canTrack={!ro && !!data.track17}
              trackError={trackErr?.id === t.id ? trackErr.text : ""}
              onTrack={() =>
                withBusy(`${t.id}:track`, async () => {
                  setTrackErr(null);
                  const r = await trackDeskTicket(t.id);
                  if (r.tracking) setData((d) => ({ ...d, tracking: { ...d.tracking, ...r.tracking } }));
                  else setTrackErr({ id: t.id, text: r.error ?? "Couldn't get tracking." });
                })
              }
            />
          )}
        </section>
      </div>
    </div>
  );
}

/** "See full text": the whole email thread, read by the app (for desk helpers without Gmail access). */
function FullText({ id }: { id: string }) {
  const [state, setState] = useState<ThreadText | "loading" | null>(null);
  if (!state)
    return (
      <button
        type="button"
        className="linkish"
        onClick={async () => {
          setState("loading");
          setState(await loadThreadText(id));
        }}
      >
        See full text
      </button>
    );
  if (state === "loading") return <div className="hint">Reading the email thread…</div>;
  if (state.error) return <div className="hint warn">{state.error}</div>;
  return (
    <div className="fulltext">
      <button type="button" className="linkish" onClick={() => setState(null)}>
        Hide full text
      </button>
      {/* Newest first (Brent, 2026-12-11). */}
      {[...state.messages!].reverse().map((m, i) => (
        <div key={i} className="fulltext-msg">
          <div className="hint">
            <b>{m.from}</b> · {m.date}
          </div>
          <pre>{m.text}</pre>
        </div>
      ))}
    </div>
  );
}

function TicketView(p: {
  t: Ticket;
  form: Form;
  ro: boolean;
  busy: Set<string>;
  confirmCancel: string | null;
  allHint: Hint;
  planHint: Hint;
  saveHint: Hint;
  signedAs: string;
  noSig: boolean;
  onNoSig: (on: boolean) => void;
  brandAssets: StoredFile[] | null;
  onUpload: (fd: FormData) => void;
  onAttachBrand: (path: string) => void;
  onRemoveAttachment: (path: string) => void;
  planBusy: boolean;
  onForm: (f: Form) => void;
  onBlurDraft: (k: "to" | "cc" | "subject" | "body") => void;
  onBlurAnswers: () => void;
  onClose: () => void;
  onRun: (t: Ticket, i: number, mode?: "draft") => void;
  onSkip: (i: number) => void;
  onUnskip: (i: number) => void;
  onUndoEdit: (i: number) => void;
  onApproveAll: () => void;
  onReplan: () => void;
  onStatus: (s: "open" | "done") => void;
  tracking: Record<string, TrackView>;
  canTrack: boolean;
  trackError: string;
  onTrack: () => void;
}) {
  const { t, form, ro } = p;
  const o = t.order ?? {};
  const d = t.draft;
  const gm = safeUrl(t.gmailUrl);
  const ou = safeUrl(o.url);
  const closed = t.status === "done";
  const acts = t.actions ?? [];
  const pend = acts.filter((a) => a.state !== "done" && a.state !== "skipped").length;
  // Replies already sent, and whether a newer one is still waiting (a reopened ticket has both).
  const sentMail = acts.filter((a) => isMail(a) && a.state === "done");
  const replyPending = acts.some((a) => isMail(a) && a.state !== "done" && a.state !== "skipped");
  const qs = t.questions ?? [];
  const fmtClosed = t.closedAt ? new Date(t.closedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";

  return (
    <>
      <div className="viewbar">
        <button className="btn ghost" aria-label="Close this ticket view" onClick={p.onClose}>
          ✕ Close view
        </button>
      </div>
      {closed && (
        <div className="closed">
          <span className="check" aria-hidden="true">
            ✓
          </span>
          <div>
            <b>Closed</b>
            <span>
              {fmtClosed ? ` ${fmtClosed}` : ""} · everything on this ticket is done. It&apos;s in the Done tab.
            </span>
          </div>
          <button className="btn" disabled={ro} onClick={() => p.onStatus("open")}>
            Reopen
          </button>
        </div>
      )}
      <div className={closed ? "dim" : ""}>
        <div className="chips">
          {t.priority === "high" && <span className="tag high">High priority</span>}
          <span className="tag">{t.category}</span>
          {(t.flags ?? []).map((f) => (
            <span key={f} className="tag brent">
              {f}
            </span>
          ))}
        </div>
        <h2>{t.title}</h2>
        <div className="meta">
          <span>
            {t.customer?.name} · {t.customer?.email}
          </span>
          {t.receivedAt && <span>Last message {new Date(t.receivedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>}
          {gm && (
            <a href={gm} target="_blank" rel="noopener noreferrer">
              Open in Gmail
            </a>
          )}
        </div>

        <div className="card">
          <h3>What&apos;s going on</h3>
          <p style={{ margin: "0 0 8px" }}>{t.summary}</p>
          {(t.facts ?? []).length > 0 && (
            <ul className="facts">
              {t.facts!.map((f, i) => (
                <li key={i}>{f}</li>
              ))}
            </ul>
          )}
          {t.threadId && <FullText key={t.id} id={t.id} />}
        </div>

        {o.name && (
          <div className="card">
            <h3>Order</h3>
            <dl className="order">
              <dt>Order</dt>
              <dd>
                {ou ? (
                  <a href={ou} target="_blank" rel="noopener noreferrer">
                    {o.name}
                  </a>
                ) : (
                  o.name
                )}
                {o.date ? ` · ${o.date}` : ""}
              </dd>
              {o.items && (
                <>
                  <dt>Items</dt>
                  <dd>{o.items}</dd>
                </>
              )}
              {o.shipTo && (
                <>
                  <dt>Ship to</dt>
                  <dd>{o.shipTo}</dd>
                </>
              )}
              {o.status && (
                <>
                  <dt>Status</dt>
                  <dd>{o.status}</dd>
                </>
              )}
              <TrackingRows numbers={ticketTrackingNumbers(t)} tracking={p.tracking} canTrack={p.canTrack} busy={p.busy.has(`${t.id}:track`)} error={p.trackError} onTrack={p.onTrack} />
            </dl>
          </div>
        )}

        {sentMail.map((sent, k) => (
          <div className="card" key={k}>
            <h3>
              {/draft/i.test(sent.result?.text ?? "") ? "Reply saved as a draft" : replyPending ? "Earlier reply sent" : "Reply sent"}
              {sent.at ? <span className="hint"> · {new Date(sent.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span> : null}
            </h3>
            {sent.result?.body ? (
              <details>
                <summary>Show what was sent</summary>
                <pre style={{ whiteSpace: "pre-wrap", font: "inherit", margin: "10px 0 0" }}>{sent.result.body}</pre>
              </details>
            ) : !replyPending && d?.body != null ? (
              <details>
                <summary>Show what was sent</summary>
                <pre style={{ whiteSpace: "pre-wrap", font: "inherit", margin: "10px 0 0" }}>{d.body}</pre>
              </details>
            ) : (
              <div className="hint">The text of this reply is in Gmail.</div>
            )}
            {safeUrl(sent.result?.url) && (
              <div className="hint">
                <a href={safeUrl(sent.result?.url)!} target="_blank" rel="noopener noreferrer">
                  Open in Gmail
                </a>
              </div>
            )}
          </div>
        ))}

        {d?.body != null && (replyPending || !sentMail.length) && (
          <div className="card">
            <h3>Draft reply</h3>
            {(["to", "cc", "subject"] as const).map((k) => (
              <div className="field" key={k}>
                <label htmlFor={`f-${k}`}>{k === "to" ? "To" : k === "cc" ? "Cc" : "Subject"}</label>
                <input id={`f-${k}`} value={form[k]} readOnly={ro} onChange={(e) => p.onForm({ ...form, [k]: e.target.value })} onBlur={() => p.onBlurDraft(k)} />
              </div>
            ))}
            <textarea aria-label="Reply text" value={form.body} readOnly={ro} onChange={(e) => p.onForm({ ...form, body: e.target.value })} onBlur={() => p.onBlurDraft("body")} />
            <div className={`hint${p.saveHint?.warn ? " warn" : ""}`}>{p.saveHint?.text ?? "Edits save when you click away."}</div>
            <Attachments
              files={d?.attachments ?? []}
              brand={p.brandAssets}
              ro={ro}
              busy={p.busy.has(`${t.id}:attach`)}
              onUpload={p.onUpload}
              onAttachBrand={p.onAttachBrand}
              onRemove={p.onRemoveAttachment}
            />
            <div className="signed-as">
              <div className="hint">{p.noSig ? "Sent without your signature (this email only)." : "Your signature is added when you send:"}</div>
              {!p.noSig && <pre>{p.signedAs}</pre>}
              <label className="hint nosig">
                <input type="checkbox" checked={p.noSig} disabled={ro} onChange={(e) => p.onNoSig(e.target.checked)} /> Leave the signature off this email
              </label>
            </div>
          </div>
        )}

        <div className="card">
          <div className="cardhead">
            <h3>{closed ? "Actions" : "Proposed actions"}</h3>
            {!closed && pend > 1 && (
              <button className="btn go" disabled={ro || p.busy.has(`${t.id}:all`)} onClick={p.onApproveAll}>
                Approve all ({pend})
              </button>
            )}
          </div>
          <div>
            {acts.length ? (
              acts.map((a, i) => <ActionRow key={i} {...p} t={t} a={a} i={i} body={form.body} />)
            ) : (
              <p className="empty" style={{ padding: 0 }}>
                No actions. Just reply or close.
              </p>
            )}
          </div>
          <div className={`hint${p.allHint?.warn ? " warn" : ""}`}>{p.allHint?.text}</div>
        </div>

        {!closed && (
          <div className="card">
            <h3>{qs.length ? "Questions for you" : "Change the plan"}</h3>
            {qs.map((q, qi) => (
              <div className="q" key={qi}>
                <label htmlFor={`ans${qi}`}>{q}</label>
                <textarea
                  className="ans"
                  id={`ans${qi}`}
                  rows={2}
                  placeholder="Your answer"
                  readOnly={ro}
                  value={form.answers[qi] ?? ""}
                  onChange={(e) => {
                    const answers = [...form.answers];
                    while (answers.length <= qi) answers.push("");
                    answers[qi] = e.target.value;
                    p.onForm({ ...form, answers });
                  }}
                  onBlur={p.onBlurAnswers}
                />
              </div>
            ))}
            <div className="q">
              <label htmlFor="ansNote">{qs.length ? "Anything else?" : "Tell Claude what to change (items, wording, shipping…)"}</label>
              <textarea
                className="ans"
                id="ansNote"
                rows={2}
                placeholder="e.g. send just one hat and one Snack-Pack"
                readOnly={ro}
                value={form.note}
                onChange={(e) => p.onForm({ ...form, note: e.target.value })}
                onBlur={p.onBlurAnswers}
              />
            </div>
            <div className="planrow">
              <button className="btn" disabled={ro || p.planBusy} onClick={p.onReplan}>
                Update the plan
              </button>
              <span className={`hint${p.planHint?.warn ? " warn" : ""}`}>
                {p.planHint?.text ?? t.lastChange ?? "Claude rewrites the reply and actions from your answers. Nothing runs until you approve."}
              </span>
            </div>
          </div>
        )}

        {!closed && (
          <div className="foot">
            <span className="hint">The ticket closes by itself once every action is done or skipped.</span>
            <button className="btn" disabled={ro} onClick={() => p.onStatus("done")}>
              Close ticket
            </button>
          </div>
        )}
      </div>
    </>
  );
}

const LABELS: Partial<Record<TicketAction["type"], string>> = {
  shopify_replacement: "Create order",
  shopify_order: "Create order",
  shopify_edit: "Edit order",
  archive: "Archive",
  manual: "Mark done",
};

function ActionRow(p: {
  t: Ticket;
  a: TicketAction;
  i: number;
  body: string;
  ro: boolean;
  busy: Set<string>;
  confirmCancel: string | null;
  onRun: (t: Ticket, i: number, mode?: "draft") => void;
  onSkip: (i: number) => void;
  onUnskip: (i: number) => void;
  onUndoEdit: (i: number) => void;
}) {
  const { t, a, i, ro } = p;
  const key = `${t.id}:${i}`;
  const st = a.state ?? "pending";
  const b = p.busy.has(key) || st === "running";
  const mail = isMail(a);
  const blocked = mail && isPlaceholder(p.body);
  const lbl = a.type === "shopify_cancel" ? (p.confirmCancel === key ? "Confirm: cancel order" : "Cancel order") : (LABELS[a.type] ?? "Approve");
  const link = safeUrl(a.link);
  const resUrl = safeUrl(a.result?.url);
  const by = a.by && a.at && (st === "done" || st === "skipped") ? `${a.auto ? "Automatic" : a.by.split("@")[0]}, ${new Date(a.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "";

  let btns: React.ReactNode;
  if (st === "done") {
    btns = (
      <>
        {a.auto && <span className="tag auto">Auto-completed</span>} <span className="state done">{a.undone ? "Undone" : "Done"}</span>
        {a.type === "shopify_edit" && !a.undone && (
          <button className="btn" disabled={ro || b} onClick={() => p.onUndoEdit(i)}>
            {b ? "Working…" : "Undo edit"}
          </button>
        )}
      </>
    );
  } else if (st === "skipped") {
    btns = (
      <>
        <span className="state skipped">Skipped</span>{" "}
        <button className="btn" disabled={ro || b} onClick={() => p.onUnskip(i)}>
          Undo
        </button>
      </>
    );
  } else {
    btns = (
      <>
        {st === "unknown" && <span className="state unknown">Check first</span>}
        {mail ? (
          <>
            <button className="btn go" disabled={ro || b || blocked} onClick={() => p.onRun(t, i)}>
              {b ? "Working…" : "Send reply"}
            </button>
            <button className="btn" disabled={ro || b || blocked} onClick={() => p.onRun(t, i, "draft")}>
              Save as draft
            </button>
          </>
        ) : (
          <button className="btn go" disabled={ro || b} onClick={() => p.onRun(t, i)}>
            {b ? "Working…" : lbl}
          </button>
        )}
        <button className="btn" disabled={ro || b} onClick={() => p.onSkip(i)}>
          Skip
        </button>
      </>
    );
  }

  return (
    <div className="act">
      <div>
        <div className="t">{a.label}</div>
        <div className="d">
          {a.detail}
          {link && (
            <>
              {"\n"}
              <a href={link} target="_blank" rel="noopener noreferrer">
                {a.linkText || "Open"}
              </a>
            </>
          )}
        </div>
        {(a.guardrails ?? []).length > 0 && (
          <ul className="gr">
            {a.guardrails!.map((g, gi) => (
              <li key={gi} className={g.ok ? "y" : "n"}>
                {g.ok ? "✓" : "✗"} {g.label}
              </li>
            ))}
          </ul>
        )}
        {blocked && st !== "done" && st !== "skipped" && <div className="hint warn">Fill in the bracketed parts of the reply first.</div>}
        {a.type === "shopify_cancel" && st !== "done" && <div className="hint">Cancelling can&apos;t be undone.</div>}
        {a.result?.text && st !== "running" && (
          <div className={`res ${st === "failed" || st === "unknown" ? "err" : "ok"}`}>
            {a.result.text}
            {resUrl && (
              <>
                {" "}
                <a href={resUrl} target="_blank" rel="noopener noreferrer">
                  Open
                </a>
              </>
            )}
          </div>
        )}
        {by && <div className="hint">{by}</div>}
      </div>
      <div className="btns">{btns}</div>
    </div>
  );
}

function SettingsPanel({ settings, onSaved }: { settings: Settings; onSaved: (s: Settings) => void }) {
  const [auto, setAuto] = useState(settings.autoApprove);
  const field = (v: number | null, last: string) => ({ none: v === null, value: v === null ? last : String(v) });
  const [ew, setEw] = useState(field(settings.editWindowHours, "3"));
  const [cw, setCw] = useState(field(settings.cancelWindowHours, "3"));
  const [ec, setEc] = useState(field(settings.editCap, "75"));
  const [cc, setCc] = useState(field(settings.cancelCap, ""));
  const [hint, setHint] = useState<Hint>(null);
  const [saving, setSaving] = useState(false);

  const num = (f: { none: boolean; value: string }, fallback: number | null) => {
    if (f.none) return null;
    const n = parseFloat(f.value.trim());
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  const save = async () => {
    const next: Settings = { autoApprove: auto, editWindowHours: num(ew, 3), cancelWindowHours: num(cw, 3), editCap: num(ec, null), cancelCap: num(cc, null) };
    setSaving(true);
    const r = await saveDeskSettings(next);
    setSaving(false);
    if (r.error) setHint({ text: r.error, warn: true });
    else onSaved(next);
  };
  const row = (id: string, label: string, f: { none: boolean; value: string }, set: (f: { none: boolean; value: string }) => void, step: string, noLabel: string) => (
    <div>
      <label htmlFor={id}>{label}</label>
      <div className="caprow">
        <input type="number" id={id} min="0" step={step} disabled={f.none} value={f.value} onChange={(e) => set({ ...f, value: e.target.value })} />
        <label className="nocap">
          <input type="checkbox" checked={f.none} onChange={(e) => set({ ...f, none: e.target.checked })} /> {noLabel}
        </label>
      </div>
    </div>
  );

  return (
    <section className="settings open" id="cs-settings" aria-label="Order-change settings">
      <h3>Order-change guardrails</h3>
      <div className="hint">
        Edits (add, remove or swap items) and cancellations complete on their own only when every guardrail passes. Address and shipping changes are never automatic. &quot;No limit&quot; on a window means any unfulfilled order qualifies, however old. &quot;No cap&quot; drops the price limit.
      </div>
      <div className="sgrid">
        <div>
          <label className="tog">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Auto-approve
          </label>
          <div className="hint">Off: every order change waits for your Approve.</div>
        </div>
        {row("sEditWin", "Edit window (hours since order)", ew, setEw, "0.5", "No limit")}
        {row("sCancelWin", "Cancel window (hours since order)", cw, setCw, "0.5", "No limit")}
        {row("sEditCap", "Edit price-change cap ($)", ec, setEc, "1", "No cap")}
        {row("sCancelCap", "Cancel refund cap ($)", cc, setCc, "1", "No cap")}
      </div>
      <div className="planrow">
        <button className="btn go" disabled={saving} onClick={save}>
          Save settings
        </button>
        <span className={`hint${hint?.warn ? " warn" : ""}`}>
          {hint?.text ?? "Also required for auto-approve: order paid, unfulfilled, items in stock, request from the order's email, and no earlier automatic change on that order."}
        </span>
      </div>
    </section>
  );
}

const fileHref = (path: string) => `/files/${path.split("/").map(encodeURIComponent).join("/")}`;
const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Files on the draft reply: upload from the computer, or pick a logo from Brand assets. */
function Attachments(p: {
  files: { path: string; name: string; size: number }[];
  brand: StoredFile[] | null;
  ro: boolean;
  busy: boolean;
  onUpload: (fd: FormData) => void;
  onAttachBrand: (path: string) => void;
  onRemove: (path: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const unused = (p.brand ?? []).filter((b) => !p.files.some((f) => f.path === b.path));
  return (
    <div className="attachments">
      {p.files.length > 0 && (
        <ul className="attach-list">
          {p.files.map((f) => (
            <li key={f.path} className="attach-chip">
              <a href={fileHref(f.path)} target="_blank" rel="noopener noreferrer">📎 {f.name}</a>
              <span className="hint">{kb(f.size)}</span>
              {!p.ro && (
                <button type="button" className="btn ghost" aria-label={`Remove ${f.name}`} disabled={p.busy} onClick={() => p.onRemove(f.path)}>
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!p.ro &&
        (p.brand === null ? (
          <div className="hint">Attachments need file storage, which isn&apos;t set up yet (docs/SETUP.md §11).</div>
        ) : (
          <div className="attach-add">
            <input
              ref={input}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                if (!files.length) return;
                const fd = new FormData();
                files.forEach((f) => fd.append("files", f));
                p.onUpload(fd);
                e.target.value = "";
              }}
            />
            <button type="button" className="btn ghost" disabled={p.busy} onClick={() => input.current?.click()}>
              {p.busy ? "Attaching…" : "Attach file"}
            </button>
            {unused.length > 0 && (
              <select
                aria-label="Attach a brand asset"
                value=""
                disabled={p.busy}
                onChange={(e) => e.target.value && p.onAttachBrand(e.target.value)}
              >
                <option value="">Attach a logo…</option>
                {unused.map((b) => (
                  <option key={b.path} value={b.path}>
                    {BRAND_LABELS[b.path.split("/")[1] as keyof typeof BRAND_LABELS] ?? "Brand"}: {b.name}
                  </option>
                ))}
              </select>
            )}
            <a className="hint" href="/notes/brand" target="_blank" rel="noopener noreferrer">Brand assets</a>
          </div>
        ))}
    </div>
  );
}

/** The order's tracking numbers with what the carrier says now (17TRACK), on the ticket's Order card. */
function TrackingRows(p: { numbers: string[]; tracking: Record<string, TrackView>; canTrack: boolean; busy: boolean; error: string; onTrack: () => void }) {
  if (!p.numbers.length) return null;
  const untracked = p.numbers.filter((n) => !p.tracking[n]);
  return (
    <>
      <dt>Tracking</dt>
      <dd>
        {p.numbers.map((n) => {
          const v = p.tracking[n];
          return (
            <div key={n} className="trk">
              <a href={v?.url ?? `https://t.17track.net/en#nums=${encodeURIComponent(n)}`} target="_blank" rel="noopener noreferrer">
                {n}
              </a>
              {v ? (
                <>
                  {" "}
                  <span className={`tag${v.isProblem ? " high" : ""}`}>{v.words}</span>
                  <div className="hint">{v.line}</div>
                  {v.events.length > 1 && (
                    <details>
                      <summary className="hint">All scans</summary>
                      <ul className="trk-events">
                        {v.events.map((e, i) => (
                          <li key={i}>
                            {e.at ? new Date(e.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""} · {e.description}
                            {e.location ? ` (${e.location})` : ""}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              ) : null}
            </div>
          );
        })}
        {untracked.length > 0 && p.canTrack && (
          <button className="btn ghost" disabled={p.busy} aria-busy={p.busy} onClick={p.onTrack}>
            {p.busy ? "Getting live tracking…" : "Get live tracking"}
          </button>
        )}
        {p.error && <div className="hint warn">{p.error}</div>}
      </dd>
    </>
  );
}
