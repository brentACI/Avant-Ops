/**
 * "Update the plan" (the artifact's replan()): Claude rewrites the reply and the open actions from
 * the answers and note on the ticket. Its output is checked before it is saved: products must be
 * in the catalog, shipping must be one of the Free Offer rates, and order changes keep their order.
 */
import type { AskJson } from "./claude";
import { SHIPPING } from "./shopify-ops";
import { stripSignature } from "./signature";
import { safeUrl, type ActionType, type LineItem, type ShippingAddress, type Ticket, type TicketAction } from "./types";

export function rulesPrompt() {
  return `You are revising a customer service ticket for Avant Climbing (small climbing-gear brand run by Brent). Brent answered questions or left a note; apply them.
Rules: default to generosity. Replies are from Brent: short (2-5 sentences), warm, plain, first person, English, never an em dash. Don't sign it: no name or signature block (the app adds the sender's signature).
Never invent climbing-safety advice: if Brent hasn't given the answer, keep a placeholder like [your answer on X].
Free replacement and donation orders are $0 orders: keep the same action shape. lineItems use only variantIds from CATALOG. shippingTitle must be one of SHIPPING (US: Free Offer Shipping; Canada: Free Offer Shipping (with Customs Handling); EU from NL: Free Offer EU Shipping; UK/CH/NO from NL: Free Offer Shipping from NL; elsewhere: Free Offer Worldwide Shipping). Replacement orders keep tag "Replacement Unit" and a discountTitle like "Warranty Unit - #1234", "Missing Item Reship - #1234" or "Lost Package Reship - #1234"; update "detail" (a short plain-text summary: items, discount, shipping, tag, ship-to) and "note" to match.
Action types allowed: shopify_replacement, shopify_order, shopify_edit, shopify_cancel, gmail_reply, manual. Drop an action if Brent's answer makes it unnecessary; add a manual action for anything he must do himself (e.g. a refund) with a short label and detail. Keep the reply consistent with the actions.
Reply with only JSON: {"draftBody": string, "actions": [ {type,label,detail,params?,link?,linkText?} ], "questions": [ any questions still open ], "changeSummary": "one short sentence on what you changed"}`;
}

export class BadPlanError extends Error {}

const ALLOWED: ActionType[] = ["shopify_replacement", "shopify_order", "shopify_edit", "shopify_cancel", "gmail_reply", "manual"];

interface RawAction {
  type?: string;
  label?: unknown;
  detail?: unknown;
  link?: unknown;
  linkText?: unknown;
  params?: Record<string, unknown>;
}

const cleanLines = (arr: unknown, ok: Set<string>): LineItem[] =>
  (Array.isArray(arr) ? arr : [])
    .filter((l) => l && ok.has(l.variantId))
    .map((l) => ({ variantId: String(l.variantId), quantity: Math.max(1, Math.min(20, parseInt(l.quantity, 10) || 1)) }));

/** Checks and normalises Claude's proposed actions. `pending` are the ticket's current open actions. */
export function sanitizeActions(raw: unknown, pending: TicketAction[], catalogIds: Set<string>): TicketAction[] {
  return (Array.isArray(raw) ? (raw as RawAction[]) : [])
    .filter((a) => a && ALLOWED.includes(a.type as ActionType))
    .map((a) => {
      const type = a.type as ActionType;
      const out: TicketAction = { type, label: String(a.label || "Action").slice(0, 120), detail: String(a.detail || "").slice(0, 800), state: "pending" };
      const link = safeUrl(a.link);
      if (link) {
        out.link = link;
        out.linkText = String(a.linkText || "Open").slice(0, 60);
      }
      const p = a.params ?? {};
      const old = pending.find((x) => x.type === type)?.params ?? {};
      if (type === "shopify_edit" || type === "shopify_cancel") {
        out.params = {
          orderId: old.orderId || (typeof p.orderId === "string" ? p.orderId : undefined),
          add: type === "shopify_edit" ? cleanLines(p.add, catalogIds) : [],
          remove: type === "shopify_edit" ? cleanLines(p.remove, catalogIds) : [],
        };
        if (!out.params.orderId) throw new BadPlanError("The order change had no order.");
        return out;
      }
      if (type === "shopify_replacement" || type === "shopify_order") {
        const li = cleanLines(p.lineItems, catalogIds);
        if (!li.length) throw new BadPlanError("The new order had no valid products.");
        if (!SHIPPING.includes(String(p.shippingTitle))) throw new BadPlanError("The new order's shipping method isn't one of your Free Offer options.");
        out.params = {
          ...old,
          ...(p as object),
          lineItems: li,
          shippingAddress: (p.shippingAddress as ShippingAddress | undefined) || old.shippingAddress,
          customerId: old.customerId || (typeof p.customerId === "string" ? p.customerId : undefined),
          email: (typeof p.email === "string" && p.email) || old.email,
        };
      }
      return out;
    });
}

export interface ReplanInput {
  ticket: Ticket;
  answers: { question: string; answer: string }[];
  note: string;
  catalog: [string, string][];
  signature: string;
}

export async function replan(ask: AskJson, input: ReplanInput): Promise<Partial<Ticket>> {
  const { ticket: t, answers, note, catalog } = input;
  if (!answers.length && !note) throw new BadPlanError("Write an answer or a note first.");
  const pending = (t.actions ?? []).filter((a) => a.state !== "done");
  const brief = {
    title: t.title,
    summary: t.summary,
    facts: t.facts,
    order: t.order,
    customer: t.customer,
    draftBody: t.draft?.body,
    actions: pending.map((a) => ({ type: a.type, label: a.label, detail: a.detail, params: a.params, link: a.link, linkText: a.linkText })),
    questions: t.questions,
  };
  const prompt =
    "CATALOG (title, variantId):\n" + JSON.stringify(catalog) +
    "\n\nSHIPPING:\n" + JSON.stringify(SHIPPING) +
    "\n\nTICKET:\n" + JSON.stringify(brief) +
    "\n\nBRENT'S ANSWERS:\n" + JSON.stringify(answers) +
    (note ? "\n\nBRENT'S NOTE:\n" + note : "");
  const r = (await ask(rulesPrompt(), prompt)) as { draftBody?: unknown; actions?: unknown; questions?: unknown; changeSummary?: unknown };
  const acts = sanitizeActions(r.actions, pending, new Set(catalog.map((c) => c[1])));
  const done = (t.actions ?? []).filter((a) => a.state === "done");
  const body = typeof r.draftBody === "string" && r.draftBody.trim() ? stripSignature(r.draftBody) : t.draft?.body;
  const questions = Array.isArray(r.questions) ? r.questions.map(String).slice(0, 6) : [];
  const summary = String(r.changeSummary || "Plan updated.").slice(0, 300);
  return { actions: [...done, ...acts], draft: { ...(t.draft ?? {}), body }, questions, answers: [], brentNote: "", lastChange: "Updated: " + summary };
}
