/**
 * Marketing content flow (Marketing → Content flow and Content ideas). Pure rules, no I/O, so they can be
 * unit tested: card ids, the type from a Trello-style title prefix, what a move between stages does, and
 * who has to act (the bell and the menu badges).
 *
 * The approval rule (Brent, 2026-12-12): "Needs approval" means approval from the OTHER collaborator. On
 * Trello, Mantas sends most cards and Brent approves, but Brent sends some (EMAIL | Point and Call Checks)
 * and Mantas approves those. So whoever sent a card for approval can't approve it; anyone else with
 * Marketing edit access can. A card that was never sent by someone known (imported) can be approved by anyone.
 */
import { CONTENT_STAGES, CONTENT_TYPES } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import { isMe, shortName } from "./people";

type Values = Record<string, CellValue>;
export type Stage = (typeof CONTENT_STAGES)[number];
export type ContentType = (typeof CONTENT_TYPES)[number];
export interface Actor {
  email: string;
  name?: string;
}

/** The board's columns (Idea lives on the Content ideas tab; Posted is the drop zone that closes a card). */
export const BOARD_STAGES = ["In progress", "Needs approval", "Approved", "Scheduled"] as const satisfies readonly Stage[];

/** Trello's 2-week lead time for approvals ("Content to APPROVE (2wk leadtime)"). */
export const APPROVAL_LEAD_DAYS = 14;

/** "C-1", "C-2", …: one more than the highest number in use. Same for any prefix ("S-", "T-"). */
export function nextId(prefix: string, ids: string[]): string {
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  const max = ids.reduce((m, id) => Math.max(m, Number(re.exec(id)?.[1] ?? 0)), 0);
  return `${prefix}-${max + 1}`;
}

const PREFIXES: [RegExp, ContentType][] = [
  [/^(recut\s+)?reels?$/i, "Reel"],
  [/^e-?mails?$/i, "Email"],
  [/^(long|youtube|yt)$/i, "Long video"],
  [/^stor(y|ies)$/i, "Story"],
  [/^photos?$/i, "Photo"],
  [/^ads?$/i, "Ad"],
  [/^blog$/i, "Blog"],
];

/**
 * The type from a title's first "|" part, as written on the Trello board: "REEL | Flipstop install steps",
 * "EMAIL | DEEP DIVE | …", "LONG | TRS Setups deep dive", "RECUT REEL | …". "LONG/REEL" counts as Long video.
 */
export function typeFromTitle(title: string): ContentType | null {
  const parts = title.split("|").map((p) => p.trim());
  if (parts.length < 2) return null;
  const head = parts[0].split("/")[0].trim();
  return PREFIXES.find(([re]) => re.test(head))?.[1] ?? null;
}

/** The title without its type prefix, for compact cards ("REEL | Cache Loops 101" → "Cache Loops 101"). */
export function shortTitle(title: string): string {
  return typeFromTitle(title) ? title.replace(/^[^|]*\|\s*/, "") : title;
}

export interface MoveResult {
  ok: boolean;
  message?: string;
  changes?: Values;
}

/**
 * What moving a card to `to` changes, or why it can't. `now` is an ISO time, `today` a date.
 * - Into Needs approval: records who sent it (they can't approve it) and clears any earlier verdict.
 * - Into Approved from Needs approval: only someone other than the sender; records the approver.
 *   A card that was approved before (moved back from Scheduled) may return without a new approval.
 * - Scheduled and Posted need an approval first. Posted stamps the date; leaving Posted clears it.
 * - Back to In progress from Needs approval by the other person counts as "changes asked"; by the sender
 *   it's a withdrawal.
 */
export function moveCard(card: Values, to: string, actor: Actor, now: string, today: string, names: Record<string, string> = {}): MoveResult {
  if (!(CONTENT_STAGES as readonly string[]).includes(to)) return { ok: false, message: `"${to}" isn't a stage.` };
  const from = String(card.stage ?? "");
  if (from === to) return { ok: true, changes: {} };
  const sender = card.submittedBy ? String(card.submittedBy) : "";
  const approved = !!card.approvedBy;
  const changes: Values = { stage: to };
  if (from === "Posted") changes.postedAt = null;
  switch (to) {
    case "Needs approval":
      Object.assign(changes, { submittedBy: actor.email, submittedAt: now, approvedBy: null, approvedAt: null, changesBy: null, changesNote: null });
      break;
    case "Approved":
      if (from === "Needs approval") {
        if (sender && isMe(sender, actor)) return { ok: false, message: "You sent this card for approval, so the other collaborator approves it. It shows in their notifications." };
        Object.assign(changes, { approvedBy: actor.email, approvedAt: now, changesBy: null, changesNote: null });
      } else if (!approved) {
        return { ok: false, message: "Send it to Needs approval first: the other collaborator approves it there." };
      }
      break;
    case "Scheduled":
    case "Posted":
      if (!approved && !(from === "Needs approval" && sender && !isMe(sender, actor))) {
        return { ok: false, message: `This card hasn't been approved yet. Move it to Needs approval first${sender ? "" : ", or to Approved if it already was"}.` };
      }
      if (!approved) Object.assign(changes, { approvedBy: actor.email, approvedAt: now });
      if (to === "Posted") changes.postedAt = today;
      break;
    case "In progress":
      if (from === "Needs approval") {
        if (sender && !isMe(sender, actor)) Object.assign(changes, { changesBy: actor.email, changesNote: `Moved back by ${shortName(actor.name || actor.email, names)}` });
        else Object.assign(changes, { submittedBy: null, submittedAt: null });
      }
      break;
  }
  return { ok: true, changes };
}

/** "Ask for changes" on a card waiting for approval: back to In progress with the reason, for the sender to fix. */
export function askChanges(card: Values, actor: Actor, note: string): MoveResult {
  if (card.stage !== "Needs approval") return { ok: false, message: "Only a card waiting for approval can get change requests." };
  if (card.submittedBy && isMe(card.submittedBy, actor)) return { ok: false, message: "You sent this card; move it back yourself if you want to change it." };
  const text = note.trim();
  if (!text) return { ok: false, message: "Say what to change." };
  return { ok: true, changes: { stage: "In progress", changesBy: actor.email, changesNote: text.slice(0, 2000) } };
}

/** Cards this person can approve now: waiting for approval and not sent by them. */
export function cardsToApprove(cards: Values[], me: Actor): Values[] {
  return cards.filter((c) => c.stage === "Needs approval" && !(c.submittedBy && isMe(c.submittedBy, me)));
}

/** Cards sent back to this person with changes asked. */
export function cardsWithChanges(cards: Values[], me: Actor): Values[] {
  return cards.filter((c) => c.stage === "In progress" && c.changesNote && (isMe(c.submittedBy, me) || (!c.submittedBy && isMe(c.owner, me))));
}

/** Days from `today` to the card's post date (negative = past), or null without one. */
export function daysToPost(card: Values, today: string): number | null {
  const d = String(card.postDate ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  return Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

export type Tone = "red" | "amber" | "green" | "gray";
export interface Chip {
  text: string;
  tone: Tone;
  title?: string;
}

/** Small status chips for a card on the board: who must act, and post-date warnings. */
export function cardChips(card: Values, me: Actor, today: string, names: Record<string, string> = {}): Chip[] {
  const out: Chip[] = [];
  const stage = String(card.stage);
  if (stage === "Needs approval") {
    const sender = card.submittedBy ? shortName(card.submittedBy, names) : "";
    if (card.submittedBy && isMe(card.submittedBy, me)) out.push({ text: "Waiting on the other approver", tone: "gray" });
    else out.push({ text: sender ? `Approve (from ${sender})` : "Approve", tone: "red", title: "Needs your approval" });
  }
  if (stage === "In progress" && card.changesNote) {
    out.push({ text: `Changes asked${card.changesBy ? ` by ${shortName(card.changesBy, names)}` : ""}`, tone: isMe(card.submittedBy || card.owner, me) ? "red" : "amber", title: String(card.changesNote) });
  }
  if (stage === "Approved" && card.approvedBy) out.push({ text: `Approved by ${shortName(card.approvedBy, names)}`, tone: "green" });
  const days = daysToPost(card, today);
  if (days !== null && stage !== "Posted") {
    const date = String(card.postDate).slice(5, 10).replace("-", "/");
    if (days < 0 && stage !== "Scheduled") out.push({ text: `Post date ${date} passed`, tone: "red" });
    else if (days <= 3 && (stage === "In progress" || stage === "Needs approval")) out.push({ text: `Posts ${date}`, tone: "amber", title: `Under ${APPROVAL_LEAD_DAYS} days of lead time for approval` });
    else if (days < APPROVAL_LEAD_DAYS && stage === "In progress") out.push({ text: `Posts ${date}`, tone: "amber", title: `Under the ${APPROVAL_LEAD_DAYS}-day approval lead time` });
    else out.push({ text: `Posts ${date}`, tone: "gray" });
  }
  return out;
}
