"use server";
/**
 * Server actions behind the Customer Service Desk screen. Each one checks the person's role,
 * works on the ticket as it is in the sheet now, and returns the saved ticket for the screen.
 */
import { refresh } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { connections, deskDeps, getAsk, getFiles, getTrack17 } from "@/lib/services";
import { BRAND_KINDS, listBrandAssets, MAX_ATTACH_TOTAL, MAX_FILE_BYTES, safeName, validPath, type StoredFile } from "@/lib/files";
import { approveAll, getTicket, runAction, settleStale, skipAction, undoEdit, unskipAction, type RunMode } from "@/lib/cs/run";
import { replanTicket, saveAnswers, saveDraft, setStatus } from "@/lib/cs/desk-ops";
import { readCsSettings, readTickets, saveCsSettings, saveTicket } from "@/lib/cs/store";
import { isHidden } from "@/lib/cs/triage";
import { renderSignature, signerFor } from "@/lib/cs/signature";
import type { CsSettings, Ticket, TicketDraft } from "@/lib/cs/types";
import { follow, ticketTrackingNumbers, trackingViews, type TrackView } from "@/lib/tracking";

export interface DeskData {
  tickets: Ticket[];
  settings: Omit<CsSettings, "signature">;
  conn: { gmail: boolean; shopify: boolean; claude: boolean; demo: boolean };
  canEdit: boolean;
  canSettings: boolean;
  email: string;
  /** The signature the signed-in person's replies go out with. */
  signedAs: string;
  /** Logos and other brand files that can go on a reply; null when file storage isn't set up. */
  brandAssets: StoredFile[] | null;
  /** Live carrier status (17TRACK) of the tracking numbers on the tickets, by number. */
  tracking: Record<string, TrackView>;
  /** Whether a 17TRACK key is pasted (so "Get live tracking" can work). */
  track17: boolean;
}

export interface DeskResult {
  ticket?: Ticket;
  error?: string;
  message?: string;
  warn?: boolean;
}

const NO_ACCESS = "Your role doesn't allow this. Ask an Avant HQ admin.";
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function loadDesk(): Promise<DeskData | { error: string }> {
  const user = await getCurrentUser("cs.view");
  if (!user) return { error: "You don't have access to the customer service desk. Ask an Avant HQ admin." };
  try {
    const { db } = deskDeps();
    const [tickets, s] = await Promise.all([readTickets(db), readCsSettings(db)]);
    const visible = tickets.filter((t) => !isHidden(t));
    const numbers = visible.flatMap(ticketTrackingNumbers);
    const [c, tracking, track17] = await Promise.all([connections(), trackingViews(db, numbers).catch(() => ({})), getTrack17().then(Boolean).catch(() => false)]);
    const { signature: _sig, ...settings } = s;
    void _sig;
    return {
      tickets: visible.map((t) => settleStale(t)),
      settings,
      conn: { gmail: c.deskMail, shopify: c.shopify, claude: c.claude, demo: c.demo },
      canEdit: user.can("cs.edit"),
      canSettings: user.can("settings.edit"),
      email: user.email,
      signedAs: renderSignature(s.signature, await signerFor(db, user.email)),
      brandAssets: await brandAssetList(),
      tracking,
      track17,
    };
  } catch (e) {
    return { error: `Couldn't load tickets: ${msg(e)}` };
  }
}

/** "Check inbox now" on the desk: runs triage now (same as the 5-minute job) and logs it in Job Runs. */
export async function syncDesk(): Promise<{ ok: boolean; message: string }> {
  const user = await editor();
  if (!user) return { ok: false, message: NO_ACCESS };
  const { runJob } = await import("@/lib/jobs");
  const { jobDeps } = await import("@/lib/services");
  const { ok, summary } = await runJob("cs-triage", jobDeps(false), `desk (${user.email})`);
  refresh(); // new tickets change the menu count
  return { ok, message: summary };
}

/** One sentence on what scheduled triage did since `since` (an ISO time), or null if nothing. */
export async function deskActivitySince(since: string): Promise<string | null> {
  const user = await getCurrentUser("cs.view");
  if (!user || isNaN(Date.parse(since))) return null;
  const { jobRuns } = await import("@/schema/db");
  const { deskActivity } = await import("@/lib/cs/activity");
  const runs = await deskDeps().db.readTableIfExists(jobRuns);
  return deskActivity(runs.map((r) => r.values), new Date(since).toISOString());
}

async function editor() {
  return getCurrentUser("cs.edit");
}

async function wrap(fn: (email: string) => Promise<DeskResult>): Promise<DeskResult> {
  const user = await editor();
  if (!user) return { error: NO_ACCESS };
  try {
    return await fn(user.email);
  } catch (e) {
    return { error: msg(e) };
  }
}

export async function runDeskAction(id: string, i: number, mode: RunMode, noSignature = false): Promise<DeskResult> {
  return wrap(async (email) => {
    const ticket = await runAction(deskDeps(), id, i, mode, email, { noSignature });
    refresh(); // a ticket can close when its last action runs
    return { ticket };
  });
}

export async function skipDeskAction(id: string, i: number): Promise<DeskResult> {
  return wrap(async (email) => ({ ticket: await skipAction(deskDeps(), id, i, email) }));
}

export async function unskipDeskAction(id: string, i: number): Promise<DeskResult> {
  return wrap(async (email) => ({ ticket: await unskipAction(deskDeps(), id, i, email) }));
}

export async function undoDeskEdit(id: string, i: number): Promise<DeskResult> {
  return wrap(async (email) => ({ ticket: await undoEdit(deskDeps(), id, i, email) }));
}

export async function approveAllDesk(id: string, noSignature = false): Promise<DeskResult> {
  return wrap(async (email) => {
    const r = await approveAll(deskDeps(), id, email, { noSignature });
    refresh(); // the ticket may have closed
    return { ticket: r.ticket, message: r.message, warn: r.warn };
  });
}

export interface ThreadText {
  messages?: { from: string; date: string; text: string }[];
  error?: string;
}

/**
 * The email thread's full text, read from Gmail by the app, so someone on the desk without access to
 * the mailbox can still read the whole conversation. Read only.
 */
export async function loadThreadText(id: string): Promise<ThreadText> {
  const user = await getCurrentUser("cs.view");
  if (!user) return { error: NO_ACCESS };
  try {
    const deps = deskDeps();
    const t = await getTicket(deps.db, id);
    if (!t.threadId) return { error: "This ticket has no email thread." };
    const msgs = await deps.mail().thread(t.threadId);
    if (!msgs.length) return { error: "The thread is gone from Gmail (deleted?)." };
    return { messages: msgs.map((m) => ({ from: m.from, date: m.date, text: m.text.slice(0, 20_000) })) };
  } catch (e) {
    return { error: msg(e) };
  }
}

/** Draft edits (To, Cc, Subject, body), saved when a field loses focus. */
export async function saveDeskDraft(id: string, draft: TicketDraft): Promise<DeskResult> {
  return wrap(async (email) => ({ ticket: await saveDraft(deskDeps().db, id, draft, email) }));
}

/** Answers to Claude's questions and the free note, saved when a box loses focus. */
export async function saveDeskAnswers(id: string, answers: string[], note: string): Promise<DeskResult> {
  return wrap(async (email) => ({ ticket: await saveAnswers(deskDeps().db, id, answers, note, email) }));
}

export async function setDeskStatus(id: string, status: "open" | "done"): Promise<DeskResult> {
  return wrap(async (email) => {
    const ticket = await setStatus(deskDeps(), id, status, email);
    refresh(); // the open-ticket count on the top menu
    return { ticket };
  });
}

/** "Update the plan": Claude rewrites the reply and the open actions from the answers and note. */
export async function replanDesk(id: string, answers: string[], note: string): Promise<DeskResult> {
  return wrap(async (email) => replanTicket(deskDeps(), getAsk(), id, answers, note, email));
}

/**
 * "Get live tracking" on a ticket: starts following the order's tracking numbers with 17TRACK (one quota
 * unit per new number) and returns their status.
 */
export async function trackDeskTicket(id: string): Promise<{ tracking?: Record<string, TrackView>; error?: string }> {
  const user = await editor();
  if (!user) return { error: NO_ACCESS };
  try {
    const client = await getTrack17();
    if (!client) return { error: "17TRACK isn't connected yet. An admin pastes its API key in Settings → Connections." };
    const { db } = deskDeps();
    const t = await getTicket(db, id);
    const numbers = ticketTrackingNumbers(t).slice(0, 6);
    if (!numbers.length) return { error: "This ticket's order has no tracking number." };
    return { tracking: await follow(db, client, numbers.map((number) => ({ number, kind: "Customer order", ref: t.order?.name ?? "" }))) };
  } catch (e) {
    return { error: `Couldn't get tracking: ${msg(e).slice(0, 200)}` };
  }
}

/** The guardrails panel. Admins only (Settings access), since it controls automatic order changes. */
export async function saveDeskSettings(s: Omit<CsSettings, "signature">): Promise<DeskResult> {
  const user = await getCurrentUser("settings.edit");
  if (!user) return { error: "Only Avant HQ admins can change the order-change guardrails." };
  const n = (v: number | null, fallback: number | null) => (v === null ? null : Number.isFinite(v) && v >= 0 ? v : fallback);
  try {
    await saveCsSettings(deskDeps().db, user.email, {
      autoApprove: !!s.autoApprove,
      editWindowHours: n(s.editWindowHours, 3),
      cancelWindowHours: n(s.cancelWindowHours, 3),
      editCap: n(s.editCap, null),
      cancelCap: n(s.cancelCap, null),
    });
    return { message: "Saved." };
  } catch (e) {
    return { error: "Couldn't save the settings. Try again. " + msg(e) };
  }
}

async function brandAssetList(): Promise<StoredFile[] | null> {
  const store = getFiles();
  if (!store) return null;
  try {
    const a = await listBrandAssets(store);
    // Every kind (web, print, black & white), so a new kind shows up here without another edit.
    return BRAND_KINDS.flatMap((k) => a[k]);
  } catch {
    return [];
  }
}

const NO_STORAGE = "File storage isn't set up yet (docs/SETUP.md §11).";

/** Uploads files from the computer onto a ticket's draft reply. */
export async function uploadDeskAttachments(id: string, form: FormData): Promise<DeskResult> {
  return wrap(async (email) => {
    const store = getFiles();
    if (!store) return { error: NO_STORAGE };
    const { db } = deskDeps();
    const t = await getTicket(db, id);
    const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (!files.length) return { error: "Choose a file first." };
    const big = files.find((f) => f.size > MAX_FILE_BYTES);
    if (big) return { error: `${big.name} is over ${MAX_FILE_BYTES / 1024 / 1024} MB.` };
    const have = t.draft?.attachments ?? [];
    if ([...have, ...files].reduce((n, f) => n + f.size, 0) > MAX_ATTACH_TOTAL) return { error: `Attachments on one reply can add up to ${MAX_ATTACH_TOTAL / 1024 / 1024} MB.` };
    const folder = id.replace(/[^\w-]/g, "").slice(0, 60) || "ticket";
    const added = [];
    for (const f of files) {
      const s = await store.put(`cs/${folder}/${Date.now().toString(36)}-${safeName(f.name)}`, Buffer.from(await f.arrayBuffer()), f.type || "application/octet-stream");
      added.push({ path: s.path, name: safeName(f.name), type: s.type, size: s.size });
    }
    return { ticket: await saveTicket(db, id, { draft: { ...(t.draft ?? {}), attachments: [...have, ...added] } }, email) };
  });
}

/** Puts a brand asset (logo) on the draft reply. */
export async function attachBrandAsset(id: string, path: string): Promise<DeskResult> {
  return wrap(async (email) => {
    const store = getFiles();
    if (!store) return { error: NO_STORAGE };
    if (!validPath(path) || !path.startsWith("brand/")) return { error: "That isn't a brand asset." };
    const { db } = deskDeps();
    const t = await getTicket(db, id);
    const have = t.draft?.attachments ?? [];
    if (have.some((a) => a.path === path)) return { ticket: t };
    const f = (await brandAssetList())?.find((x) => x.path === path);
    if (!f) return { error: "That file isn't in Brand assets any more." };
    return { ticket: await saveTicket(db, id, { draft: { ...(t.draft ?? {}), attachments: [...have, { path: f.path, name: f.name, type: f.type, size: f.size }] } }, email) };
  });
}

/** Takes a file off the draft reply (an uploaded file is deleted; a brand asset stays in Brand assets). */
export async function removeDeskAttachment(id: string, path: string): Promise<DeskResult> {
  return wrap(async (email) => {
    const { db } = deskDeps();
    const t = await getTicket(db, id);
    const have = t.draft?.attachments ?? [];
    if (!have.some((a) => a.path === path)) return { ticket: t };
    const saved = await saveTicket(db, id, { draft: { ...(t.draft ?? {}), attachments: have.filter((a) => a.path !== path) } }, email);
    // Only a file uploaded onto this ticket's reply is deleted; never another ticket's.
    if (path.startsWith("cs/") && validPath(path)) await getFiles()?.remove(path).catch(() => undefined);
    return { ticket: saved };
  });
}
