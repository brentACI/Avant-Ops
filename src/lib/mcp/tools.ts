/**
 * What Claude can do in Avant HQ through the connector: the customer service desk (below) and every
 * other section's records (data-tools.ts). Each tool checks the person's role (View to read, Edit to
 * change), runs the same code as the app's screens (same guardrails, same Change Log, signed as that
 * person) and answers in plain text for Claude to read.
 */
import type { Permission } from "@/lib/access";
import type { AskJson } from "@/lib/cs/claude";
import { approveAll, getTicket, runAction, settleStale, skipAction, unskipAction, type DeskDeps } from "@/lib/cs/run";
import { replanTicket, saveAnswers, saveDraft, setStatus } from "@/lib/cs/desk-ops";
import { readTickets } from "@/lib/cs/store";
import { isHidden } from "@/lib/cs/triage";
import type { Ticket } from "@/lib/cs/types";
import { getDb, type SheetsDb } from "@/lib/sheets";
import type { Role } from "@/schema/db";
import { addRecords, DataInputError, describeSection, findRecords, getRecord, listSections, updateRecord } from "./data-tools";

export interface ToolContext {
  user: { email: string; roles?: readonly Role[]; setupMode?: boolean; can(p: Permission): boolean };
  /** The database for the section tools (defaults to the app's shared one). */
  db?: SheetsDb;
  deps: DeskDeps;
  ask: AskJson;
  /** "Check inbox now": runs triage and returns its summary. */
  checkInbox: () => Promise<{ ok: boolean; summary: string }>;
}

type Args = Record<string, unknown>;
interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
  annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  perm: Permission;
  run(a: Args, c: ToolContext): Promise<string>;
}

export class ToolInputError extends Error {}

const str = (a: Args, k: string, required = true): string | undefined => {
  const v = a[k];
  if (v === undefined || v === null || v === "") {
    if (required) throw new ToolInputError(`"${k}" is required.`);
    return undefined;
  }
  if (typeof v !== "string") throw new ToolInputError(`"${k}" must be text.`);
  return v;
};
const int = (a: Args, k: string): number => {
  const v = a[k];
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) throw new ToolInputError(`"${k}" must be a whole number (0 or more).`);
  return v;
};
const id = { type: "string", description: "Ticket id, as list_tickets shows it." };
const actionIndex = { type: "integer", minimum: 0, description: "The action's number in get_ticket's Actions list (starts at 0)." };

const sorter = { high: 0, normal: 1, low: 2 } as const;
const line = (t: Ticket) =>
  `- ${t.id} · ${t.priority ?? "normal"} · ${t.category ?? "?"}${t.flags?.length ? ` · ${t.flags.join(", ")}` : ""} · ${t.customer?.name ?? t.customer?.email ?? "?"}${t.order?.name ? ` · ${t.order.name}` : ""}\n  ${t.title ?? ""}`;

/** The whole ticket as readable text. */
export function ticketText(raw: Ticket): string {
  const t = settleStale(raw);
  const out: string[] = [];
  out.push(`Ticket ${t.id} · ${t.status} · ${t.priority ?? "normal"} priority · ${t.category ?? "uncategorized"}${t.flags?.length ? ` · flags: ${t.flags.join(", ")}` : ""}`);
  if (t.title) out.push(`Title: ${t.title}`);
  out.push(`Customer: ${t.customer?.name ?? "?"} <${t.customer?.email ?? "?"}>`);
  if (t.order?.name) out.push(`Order: ${[t.order.name, t.order.date, t.order.items, t.order.shipTo && `ship to ${t.order.shipTo}`, t.order.status].filter(Boolean).join(" · ")}`);
  if (t.receivedAt) out.push(`Received: ${t.receivedAt}`);
  if (t.summary) out.push(`\nSummary: ${t.summary}`);
  if (t.facts?.length) out.push(`\nFacts:\n${t.facts.map((f) => `- ${f}`).join("\n")}`);
  if (t.questions?.length) out.push(`\nQuestions for Brent:\n${t.questions.map((q, i) => `${i + 1}. ${q}${t.answers?.[i] ? `\n   Answer: ${t.answers[i]}` : ""}`).join("\n")}`);
  if (t.brentNote) out.push(`Note: ${t.brentNote}`);
  const d = t.draft;
  if (d?.body) out.push(`\nDraft reply:\nTo: ${d.to ?? ""}${d.cc ? `\nCc: ${d.cc}` : ""}\nSubject: ${d.subject ?? ""}${d.attachments?.length ? `\nAttachments: ${d.attachments.map((x) => x.name).join(", ")}` : ""}\n\n${d.body}`);
  if (t.actions?.length) {
    out.push(`\nActions (run by number):`);
    t.actions.forEach((a, i) => {
      const g = a.guardrails?.length ? `\n   Guardrails: ${a.guardrails.map((x) => `${x.ok ? "✓" : "✗"} ${x.label}`).join("; ")}` : "";
      const r = a.result?.text ? `\n   Result: ${a.result.text}` : "";
      out.push(`${i}. [${a.state ?? "pending"}] ${a.label}${a.detail ? ` — ${a.detail}` : ""}${g}${r}`);
    });
  }
  if (t.lastChange) out.push(`\nLast change: ${t.lastChange}`);
  return out.join("\n");
}

const TOOLS: Tool[] = [
  {
    name: "list_tickets",
    title: "List desk tickets",
    description: "Lists customer service desk tickets, open ones by default, high priority first. Use get_ticket to read one.",
    inputSchema: { type: "object", properties: { status: { type: "string", enum: ["open", "done"], default: "open" }, limit: { type: "integer", minimum: 1, maximum: 100, default: 25 } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
    perm: "cs.view",
    async run(a, c) {
      const status = a.status === "done" ? "done" : "open";
      const limit = typeof a.limit === "number" ? Math.min(100, Math.max(1, Math.floor(a.limit))) : 25;
      const all = (await readTickets(c.deps.db)).filter((t) => !isHidden(t) && t.status === status);
      all.sort((x, y) => (status === "open" ? sorter[x.priority ?? "normal"] - sorter[y.priority ?? "normal"] : 0) || String(y.receivedAt ?? "").localeCompare(String(x.receivedAt ?? "")));
      if (!all.length) return status === "open" ? "No open tickets. Inbox zero." : "No finished tickets.";
      return `${all.length} ${status} ticket(s)${all.length > limit ? `, showing ${limit}` : ""}:\n${all.slice(0, limit).map(line).join("\n")}`;
    },
  },
  {
    name: "get_ticket",
    title: "Read a ticket",
    description: "Reads one ticket in full: customer, order, summary, facts, Claude's questions, the draft reply and the numbered actions with their guardrails.",
    inputSchema: { type: "object", properties: { id }, required: ["id"], additionalProperties: false },
    annotations: { readOnlyHint: true },
    perm: "cs.view",
    async run(a, c) {
      return ticketText(await getTicket(c.deps.db, str(a, "id")!));
    },
  },
  {
    name: "edit_draft",
    title: "Edit the draft reply",
    description: "Changes the draft reply's body, subject, To or Cc. Fields left out stay as they are. Nothing is sent.",
    inputSchema: {
      type: "object",
      properties: { id, body: { type: "string", description: "The whole new reply text, signature included." }, subject: { type: "string" }, to: { type: "string" }, cc: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { idempotentHint: true },
    perm: "cs.edit",
    async run(a, c) {
      const t = await saveDraft(c.deps.db, str(a, "id")!, { body: str(a, "body", false), subject: str(a, "subject", false), to: str(a, "to", false), cc: str(a, "cc", false) }, c.user.email);
      return `Draft saved.\n\n${ticketText(t)}`;
    },
  },
  {
    name: "answer_questions",
    title: "Answer questions / update the plan",
    description:
      "Saves answers to the ticket's questions (in order) and a free note. With update_plan true, the desk's Claude then rewrites the reply and the open actions from them (like the desk's \"Update the plan\" button).",
    inputSchema: {
      type: "object",
      properties: { id, answers: { type: "array", items: { type: "string" }, maxItems: 10 }, note: { type: "string" }, update_plan: { type: "boolean", default: false } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: {},
    perm: "cs.edit",
    async run(a, c) {
      const tid = str(a, "id")!;
      const before = await getTicket(c.deps.db, tid);
      const answers = Array.isArray(a.answers) ? a.answers.map((x) => String(x ?? "")) : (before.answers ?? []);
      const note = typeof a.note === "string" ? a.note : (before.brentNote ?? "");
      let t = await saveAnswers(c.deps.db, tid, answers, note, c.user.email);
      if (a.update_plan === true) {
        const r = await replanTicket(c.deps, c.ask, tid, answers, note, c.user.email);
        if (r.error) return `Answers saved, but the plan wasn't updated: ${r.error}`;
        t = r.ticket ?? t;
        return `Plan updated.\n\n${ticketText(t)}`;
      }
      return `Answers saved.\n\n${ticketText(t)}`;
    },
  },
  {
    name: "run_action",
    title: "Approve and run one action",
    description:
      "Runs one action on the ticket, the same as its Approve button: sends the reply, creates the $0 replacement order, edits or cancels the order, and so on, within the desk's guardrails. mode \"draft\" saves a reply as a Gmail draft instead of sending. Confirm with the person before running anything that sends mail or changes an order.",
    inputSchema: { type: "object", properties: { id, index: actionIndex, mode: { type: "string", enum: ["send", "draft"], default: "send" } }, required: ["id", "index"], additionalProperties: false },
    annotations: { destructiveHint: true, openWorldHint: true },
    perm: "cs.edit",
    async run(a, c) {
      const tid = str(a, "id")!;
      const i = int(a, "index");
      const t = await runAction(c.deps, tid, i, a.mode === "draft" ? "draft" : "send", c.user.email);
      const act = t.actions?.[i];
      if (!act) throw new ToolInputError(`Ticket ${tid} has no action ${i}.`);
      return `${act.label}: ${act.state ?? "pending"}${act.result?.text ? ` — ${act.result.text}` : ""}\n\n${ticketText(t)}`;
    },
  },
  {
    name: "skip_action",
    title: "Skip or un-skip an action",
    description: "Marks one action as skipped (it won't run), or with undo true puts it back to pending.",
    inputSchema: { type: "object", properties: { id, index: actionIndex, undo: { type: "boolean", default: false } }, required: ["id", "index"], additionalProperties: false },
    annotations: { idempotentHint: true },
    perm: "cs.edit",
    async run(a, c) {
      const tid = str(a, "id")!;
      const i = int(a, "index");
      const t = a.undo === true ? await unskipAction(c.deps, tid, i, c.user.email) : await skipAction(c.deps, tid, i, c.user.email);
      return `Action ${i} is now ${t.actions?.[i]?.state ?? "?"}.`;
    },
  },
  {
    name: "approve_all",
    title: "Approve all actions",
    description:
      "Runs every open action in order, like the desk's Approve all. Stops at a reply that still has [bracketed] parts, at a cancellation (run that one by itself), at a step whose outcome is unclear, or at the first failure. Confirm with the person first.",
    inputSchema: { type: "object", properties: { id }, required: ["id"], additionalProperties: false },
    annotations: { destructiveHint: true, openWorldHint: true },
    perm: "cs.edit",
    async run(a, c) {
      const r = await approveAll(c.deps, str(a, "id")!, c.user.email);
      return `${r.message}\n\n${ticketText(r.ticket)}`;
    },
  },
  {
    name: "set_ticket_status",
    title: "Close or reopen a ticket",
    description: "Closes a ticket (done: also archives the Gmail thread and marks it read) or reopens it.",
    inputSchema: { type: "object", properties: { id, status: { type: "string", enum: ["open", "done"] } }, required: ["id", "status"], additionalProperties: false },
    annotations: { idempotentHint: true, openWorldHint: true },
    perm: "cs.edit",
    async run(a, c) {
      const status = a.status === "done" ? "done" : a.status === "open" ? "open" : null;
      if (!status) throw new ToolInputError('"status" must be "open" or "done".');
      const t = await setStatus(c.deps, str(a, "id")!, status, c.user.email);
      return `Ticket ${t.id} is ${t.status}.`;
    },
  },
  {
    name: "check_inbox_now",
    title: "Check the inbox now",
    description: "Runs triage now (the same as the 5-minute job): new customer emails become tickets.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { openWorldHint: true },
    perm: "cs.edit",
    async run(_a, c) {
      const r = await c.checkInbox();
      return `${r.ok ? "Done" : "Problem"}: ${r.summary}`;
    },
  },
];


const section = { type: "string", description: "Section id, as list_sections shows it (e.g. wholesale_shops, products, vendors)." };
const recordIdArg = { type: "string", description: "The record's id (Shop ID, SKU, vendor name, Note ID, Issue ID...), as find_records shows it." };
const asker = (c: ToolContext) => ({ ...c.user, roles: c.user.roles ?? [] });
const dbOf = (c: ToolContext) => c.db ?? getDb();

const DATA_TOOLS: Tool[] = [
  {
    name: "list_sections",
    title: "List Avant HQ sections",
    description: "Lists the app's sections (tables) this person can open, and which of them Claude can change or add to. Start here for anything outside the customer service desk.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
    perm: "home",
    async run(_a, c) {
      return listSections(asker(c));
    },
  },
  {
    name: "describe_section",
    title: "Describe a section's fields",
    description: "Shows a section's fields: key, name, type, allowed values, and which ones can be changed.",
    inputSchema: { type: "object", properties: { section }, required: ["section"], additionalProperties: false },
    annotations: { readOnlyHint: true },
    perm: "home",
    async run(a, c) {
      return describeSection(a, asker(c));
    },
  },
  {
    name: "find_records",
    title: "Search a section",
    description: "Finds records in a section, as a tab-separated table. Filter with \"contains\" (any field) and \"where\" (exact field values), pick \"fields\" to keep it short, and page with \"limit\" and \"offset\".",
    inputSchema: {
      type: "object",
      properties: {
        section,
        contains: { type: "string", description: "Text to look for in any field (case doesn't matter)." },
        where: { type: "object", description: 'Exact matches by field key, e.g. {"status": "Not Contacted", "region": "EU"}.', additionalProperties: true },
        fields: { type: "array", items: { type: "string" }, description: "Field keys to show (the id is always shown). Default: all." },
        limit: { type: "integer", minimum: 0, maximum: 200, description: "Rows to show (default 50, at most 200)." },
        offset: { type: "integer", minimum: 0, description: "Rows to skip, for the next page." },
      },
      required: ["section"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    perm: "home",
    async run(a, c) {
      return findRecords(dbOf(c), a, asker(c));
    },
  },
  {
    name: "get_record",
    title: "Read one record",
    description: "Reads every field of one record.",
    inputSchema: { type: "object", properties: { section, id: recordIdArg }, required: ["section", "id"], additionalProperties: false },
    annotations: { readOnlyHint: true },
    perm: "home",
    async run(a, c) {
      return getRecord(dbOf(c), a, asker(c));
    },
  },
  {
    name: "update_record",
    title: "Change a record",
    description:
      "Changes fields of one record, with the same checks and Change Log as the app's edit form. Only fields describe_section marks editable. \"add_note\" puts a dated line on top of the record's notes (better than rewriting them). For inventory_inputs the id is the SKU; the row is made if it's missing. Tell the person what you're about to change first.",
    inputSchema: {
      type: "object",
      properties: {
        section,
        id: recordIdArg,
        changes: { type: "object", description: 'New values by field key, e.g. {"status": "Cold Email Sent", "followUp": "2026-12-18"}. null clears a field.', additionalProperties: true },
        add_note: { type: "string", description: "A note to add on top of the notes field, dated and signed." },
      },
      required: ["section", "id"],
      additionalProperties: false,
    },
    annotations: { idempotentHint: true },
    perm: "home",
    async run(a, c) {
      return updateRecord(dbOf(c), a, asker(c));
    },
  },
  {
    name: "add_records",
    title: "Add records",
    description:
      "Adds up to 50 records to a section (wholesale_shops, products, vendors, team_notes, product_issues, issue_comments), each an object of field values. Ids, default statuses and stamps are filled in like the app's New forms; shops whose name is already listed are skipped. Tell the person what you're about to add first.",
    inputSchema: {
      type: "object",
      properties: { section, records: { type: "array", items: { type: "object", additionalProperties: true }, minItems: 1, maxItems: 50 } },
      required: ["section", "records"],
      additionalProperties: false,
    },
    annotations: {},
    perm: "home",
    async run(a, c) {
      return addRecords(dbOf(c), a, asker(c));
    },
  },
];

const ALL_TOOLS = [...TOOLS, ...DATA_TOOLS];

/** The tools this person may use (a View-only role sees only the reading tools). */
export function toolList(can: (p: Permission) => boolean) {
  return ALL_TOOLS.filter((t) => can(t.perm)).map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations: { title, ...annotations } }));
}

export async function callTool(name: string, args: Args, c: ToolContext): Promise<{ text: string; isError: boolean }> {
  const tool = ALL_TOOLS.find((t) => t.name === name);
  if (!tool) throw new ToolInputError(`Unknown tool: ${name}`);
  if (!c.user.can(tool.perm)) return { text: "Your Avant HQ role doesn't allow this. Ask an admin.", isError: true };
  try {
    return { text: await tool.run(args ?? {}, c), isError: false };
  } catch (e) {
    if (e instanceof DataInputError) return { text: e.message, isError: true };
    return { text: e instanceof Error ? e.message : String(e), isError: true };
  }
}
