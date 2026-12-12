/**
 * Question bar (Brent, 2026-12-11): anyone signed in can ask Claude about the business. Claude reads
 * the app's tables through one read-only tool, and only the tables this person's role can open on its
 * own pages (same permission as the page). Admin-only tabs (Users, Role Access, Settings, Change Log,
 * Feedback, User Prefs) are never offered. Nothing here writes.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { maskProductCosts, seesProductCosts, type Permission } from "@/lib/access";
import { canSeeNote } from "@/lib/note-access";
import type { Role } from "@/schema/db";
import type { SheetsDb } from "@/lib/sheets";
import type { CellValue, SheetRecord, TableSchema } from "@/schema/types";
import {
  cogsHistory,
  csTickets,
  inventoryInputs,
  issueComments,
  jobRuns,
  marketingWeekly,
  notes,
  poLines,
  productIssues,
  productNotes,
  products,
  reports,
  shopifyInventory,
  shops,
  vendors,
} from "@/schema/db";

export interface AskSource {
  id: string;
  table: TableSchema;
  perm: Permission;
  about: string;
  /** Rows this person may see (e.g. Team Notes assigned to another role are left out). */
  rows?: (user: Asker, values: Record<string, CellValue>) => boolean;
  /** Values this person may not see, emptied (e.g. product costs and vendors for Sales). */
  mask?: (user: Asker, values: Record<string, CellValue>) => Record<string, CellValue>;
}

const productMask = (user: Asker, v: Record<string, CellValue>) => (seesProductCosts(user) ? v : maskProductCosts(v));

/** The rows of a source this person may see, with hidden values emptied. */
export function visibleTo(src: Pick<AskSource, "rows" | "mask">, user: Asker, rows: SheetRecord[]): SheetRecord[] {
  const kept = src.rows ? rows.filter((r) => src.rows!(user, r.values)) : rows;
  return src.mask ? kept.map((r) => ({ ...r, values: src.mask!(user, r.values) })) : kept;
}

export const ASK_SOURCES: AskSource[] = [
  { id: "products", table: products, perm: "products.view", about: "Product master: SKU, name, status, vendor, costs/COGS, retail price, lead time, case pack, barcode, HS code, origin, weight, dimensions, launch group", mask: productMask },
  { id: "product_issues", table: productIssues, perm: "products.view", about: "Product issues board (problems to fix per SKU)" },
  { id: "issue_comments", table: issueComments, perm: "products.view", about: "Comments on product issues" },
  { id: "product_notes", table: productNotes, perm: "products.view", about: "Developer Zone (product developer notes), a feed per SKU family" },
  { id: "cogs_history", table: cogsHistory, perm: "vendors.view", about: "Every change to a product's COGS over time" },
  { id: "vendors", table: vendors, perm: "vendors.view", about: "Vendors: contacts, terms, website" },
  { id: "po_lines", table: poLines, perm: "po.view", about: "Purchase orders, one row per PO line: PO number, SKU, vendor, status, quantities, costs, dates, received counts" },
  { id: "inventory", table: shopifyInventory, perm: "inventory.view", about: "Nightly Shopify inventory snapshot per SKU (US and NL warehouses, sales)" },
  { id: "inventory_inputs", table: inventoryInputs, perm: "inventory.view", about: "Pre-books and order multiples per SKU" },
  { id: "sales_reports", table: reports, perm: "sales.view", about: "Daily and weekly sales reports (JSON data per report)" },
  { id: "wholesale_shops", table: shops, perm: "outreach.view", about: "Wholesale shops and leads: status, tier, region, buyer, follow-ups, sample boxes, Shopify order totals" },
  { id: "marketing_weeks", table: marketingWeekly, perm: "marketing.view", about: "Marketing weekly metrics: sales, reach, ad spend, ROAS, costs" },
  { id: "cs_tickets", table: csTickets, perm: "cs.view", about: "Customer service tickets (status, customer, order, title, full ticket JSON)" },
  { id: "team_notes", table: notes, perm: "notes.view", about: "Team Notes: brand standards, how-tos, checklists", rows: canSeeNote },
  { id: "job_runs", table: jobRuns, perm: "jobs.view", about: "History of scheduled job runs" },
];

export interface Asker {
  email: string;
  roles: readonly Role[];
  setupMode?: boolean;
  can(p: Permission): boolean;
}

export const sourcesFor = (user: Asker) => ASK_SOURCES.filter((s) => user.can(s.perm));

const MAX_CELL = 1500;
const MAX_TEXT = 60_000;

const cell = (v: CellValue | undefined) => {
  if (v === null || v === undefined) return "";
  const s = String(v).replace(/\s+/g, " ").trim();
  return s.length > MAX_CELL ? `${s.slice(0, MAX_CELL)}…` : s;
};

/** A table as tab-separated text for Claude: header row, then rows matching `contains` (any cell). */
export function tableText(table: TableSchema, rows: SheetRecord[], contains?: string, limit = 400): string {
  const want = contains?.trim().toLowerCase();
  const cols = table.columns;
  const hit = rows.filter((r) => !want || cols.some((c) => cell(r.values[c.key]).toLowerCase().includes(want)));
  const out = [cols.map((c) => c.header).join("\t")];
  let n = 0;
  let size = out[0].length;
  for (const r of hit) {
    if (n >= limit) break;
    const line = cols.map((c) => cell(r.values[c.key]).replace(/\t/g, " ")).join("\t");
    if (size + line.length > MAX_TEXT) break;
    out.push(line);
    size += line.length + 1;
    n++;
  }
  const more = hit.length - n;
  return `${hit.length} matching row${hit.length === 1 ? "" : "s"} of ${rows.length}${more > 0 ? ` (showing ${n}; narrow with "contains" to see the rest)` : ""}\n${out.join("\n")}`;
}

export const ASK_MODEL = "claude-opus-5-5";

function systemPrompt(user: Asker, sources: AskSource[], today: string) {
  return `You answer questions from Avant Climbing's team inside Avant HQ, their internal app. Avant Climbing is a small climbing-gear brand selling on Shopify, with warehouses in the US and the Netherlands.
Today is ${today}. The person asking is ${user.email}.

Use the read_table tool to look things up. You can only read these tables (the ones this person's role can open in the app):
${sources.map((s) => `- ${s.id}: ${s.about}`).join("\n")}

If the question needs data that isn't in those tables, say plainly that their access doesn't include it (or that the app doesn't hold it) and don't guess. Never invent numbers: every figure must come from the tables. Answer in a few short sentences or a short list, plain text (no markdown headings, no tables wider than a few columns). Mention SKUs, PO numbers or shop names so they can find the record. Don't use em dashes.`;
}

export interface AskResult {
  ok: boolean;
  answer: string;
  /** Tables Claude read, for the "Looked at" line. */
  read: string[];
}

/** Runs one question: a short tool loop over the person's readable tables. */
export async function answerQuestion(client: Anthropic, db: SheetsDb, user: Asker, question: string, today: string): Promise<AskResult> {
  const sources = sourcesFor(user);
  if (!sources.length) return { ok: false, answer: "Your role can't open any data yet, so there's nothing I can look up for you. Ask an Avant HQ admin.", read: [] };
  const tool = {
    name: "read_table",
    description: "Reads one of the app's tables as tab-separated text (header row first). Use `contains` to keep only rows where any cell contains that text (case-insensitive), e.g. a SKU, PO number or shop name.",
    input_schema: {
      type: "object" as const,
      properties: {
        table: { type: "string", enum: sources.map((s) => s.id) },
        contains: { type: "string", description: "Optional filter text." },
      },
      required: ["table"],
      additionalProperties: false,
    },
    strict: true,
  };
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: question }];
  const read = new Set<string>();
  const cache = new Map<string, SheetRecord[]>();
  for (let turn = 0; turn < 8; turn++) {
    const msg = await client.beta.messages
      .stream({
        model: ASK_MODEL,
        max_tokens: 8000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "low" },
        system: systemPrompt(user, sources, today),
        tools: [tool],
        messages,
      })
      .finalMessage();
    if (msg.stop_reason === "refusal") return { ok: false, answer: "Claude declined to answer that one.", read: [...read] };
    messages.push({ role: "assistant", content: msg.content as Anthropic.Beta.BetaContentBlockParam[] });
    const calls = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (msg.stop_reason !== "tool_use" || !calls.length) {
      const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
      return { ok: !!text, answer: text || "No answer came back. Try asking another way.", read: [...read] };
    }
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const c of calls) {
      const input = (c.input ?? {}) as { table?: string; contains?: string };
      // Re-check on every call: the tool's enum already limits it, but the role is the real gate.
      const src = sources.find((s) => s.id === input.table);
      if (!src || !user.can(src.perm)) {
        results.push({ type: "tool_result", tool_use_id: c.id, is_error: true, content: "That table isn't available to this person." });
        continue;
      }
      try {
        let rows = cache.get(src.id);
        if (!rows) {
          rows = visibleTo(src, user, await db.readTableIfExists(src.table));
          cache.set(src.id, rows);
        }
        read.add(src.table.tab);
        results.push({ type: "tool_result", tool_use_id: c.id, content: tableText(src.table, rows, input.contains) });
      } catch (e) {
        results.push({ type: "tool_result", tool_use_id: c.id, is_error: true, content: e instanceof Error ? e.message : String(e) });
      }
    }
    messages.push({ role: "user", content: results });
  }
  return { ok: false, answer: "That took too many lookups. Try a narrower question.", read: [...read] };
}
