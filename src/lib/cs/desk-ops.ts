/**
 * Desk steps shared by the desk screen (src/app/customerservice/actions.ts) and the Claude connector
 * (src/lib/mcp/tools.ts), so both follow the same rules. The caller checks the person's role first.
 */
import { ticketTrackingNumbers, trackingViews } from "../tracking";
import { csTickets } from "@/schema/db";
import type { SheetsDb } from "@/lib/sheets";
import { logChanges } from "@/lib/changelog";
import type { AskJson } from "@/lib/cs/claude";
import { ClaudeNotConfiguredError } from "@/lib/cs/claude";
import { closeTicket, getTicket, type DeskDeps } from "@/lib/cs/run";
import { readCsSettings, saveTicket } from "@/lib/cs/store";
import { BadPlanError, replan } from "@/lib/cs/plan";
import { catalog } from "@/lib/cs/shopify-ops";
import type { Ticket, TicketDraft } from "@/lib/cs/types";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Draft edits (To, Cc, Subject, body); fields left out stay as they are. */
export async function saveDraft(db: SheetsDb, id: string, draft: TicketDraft, email: string): Promise<Ticket> {
  const t = await getTicket(db, id);
  const clean = (s: unknown, max: number) => (typeof s === "string" ? s.slice(0, max) : undefined);
  const d = t.draft ?? {};
  const next: TicketDraft = { ...d, to: clean(draft.to, 500) ?? d.to, cc: clean(draft.cc, 500) ?? d.cc, subject: clean(draft.subject, 300) ?? d.subject, body: clean(draft.body, 20000) ?? d.body };
  return saveTicket(db, id, { draft: next }, email);
}

/** Answers to Claude's questions and the free note. */
export async function saveAnswers(db: SheetsDb, id: string, answers: string[], note: string, email: string): Promise<Ticket> {
  return saveTicket(db, id, { answers: answers.slice(0, 10).map((a) => String(a).slice(0, 4000)), brentNote: String(note).slice(0, 4000) }, email);
}

/** Open or done. Done also archives the Gmail thread and marks it read. Logged in the Change Log. */
export async function setStatus(deps: DeskDeps, id: string, status: "open" | "done", email: string): Promise<Ticket> {
  const t = await getTicket(deps.db, id);
  if (t.status === status) return t;
  const saved = status === "done" ? await closeTicket(deps, id, email) : await saveTicket(deps.db, id, { status }, email);
  await logChanges(deps.db, email, csTickets, id, { status: t.status }, { status }).catch(() => undefined);
  return saved;
}

/** "Update the plan": Claude rewrites the reply and the open actions from the answers and note. */
export async function replanTicket(deps: DeskDeps, ask: AskJson, id: string, answers: string[], note: string, email: string): Promise<{ ticket?: Ticket; error?: string; warn?: boolean }> {
  const t = await getTicket(deps.db, id);
  const qa = (t.questions ?? []).map((q, qi) => ({ question: q, answer: String(answers[qi] ?? "").trim() })).filter((x) => x.answer);
  const settings = await readCsSettings(deps.db);
  try {
    // What the carrier says now (17TRACK), so a re-written reply quotes the latest scan. Not saved on the ticket.
    const live = Object.values(await trackingViews(deps.db, ticketTrackingNumbers(t)).catch(() => ({})));
    const withTracking = live.length ? { ...t, facts: [...(t.facts ?? []), ...live.map((v) => `Live tracking ${v.number}: ${v.line}`)] } : t;
    const patch = await replan(ask, { ticket: withTracking, answers: qa, note: note.trim(), catalog: await catalog(deps.shopify()), signature: settings.signature });
    return { ticket: await saveTicket(deps.db, id, patch, email) };
  } catch (e) {
    if (e instanceof BadPlanError) return { error: e.message === "Write an answer or a note first." ? e.message : `${e.message} Nothing was changed; try rewording.`, warn: true };
    if (e instanceof ClaudeNotConfiguredError) return { error: e.message, warn: true };
    return { error: `Couldn't update the plan (${msg(e).slice(0, 160)}). Nothing was changed. Try again.`, warn: true };
  }
}
