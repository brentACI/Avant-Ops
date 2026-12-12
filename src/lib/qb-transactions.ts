/**
 * Finance → Transactions (Brent, 2026-12-12): categorize bank and card transactions without opening QuickBooks.
 *
 * QuickBooks' API can't read the bank feed's "For Review" list, so HQ works on transactions already added to
 * the books that still sit in an "uncategorized" account (Settings → qb.reviewAccounts; a QuickBooks bank rule
 * can add every feed item there automatically). For each one HQ suggests a category:
 *  1. History: the same payee went to one account at least 80% of the time in all past years (no Claude call).
 *  2. Claude: everything else, with the chart of accounts, the categorizing rules (qb.playbook), the most
 *     similar past transactions, and what HQ knows (vendors, Wise bills, PO payments, royalties, 3PL invoices).
 * Nothing is written to QuickBooks until someone with Finance Edit approves (or changes) the suggestion. Then
 * HQ re-reads the transaction, changes only the uncategorized lines' account, and writes it back.
 */
import { bills, poEvents, qbHistory, qbTransactions, vendors, type QB_CONFIDENCE } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";
import type { SheetsDb } from "./sheets";
import type { AskJson } from "./cs/claude";
import { saveRecordEdits } from "./records";

type Values = Record<string, CellValue>;
export type Confidence = (typeof QB_CONFIDENCE)[number];

// ---------- QuickBooks shapes (only the fields HQ uses) ----------

export interface QbRef {
  value?: string;
  name?: string;
  type?: string;
}
export interface QbLine {
  Id?: string;
  Amount?: number;
  Description?: string;
  DetailType?: string;
  AccountBasedExpenseLineDetail?: { AccountRef?: QbRef; [k: string]: unknown };
  DepositLineDetail?: { AccountRef?: QbRef; Entity?: QbRef; [k: string]: unknown };
  LinkedTxn?: unknown[];
  [k: string]: unknown;
}
export interface QbTxnObj {
  Id?: string;
  SyncToken?: string;
  TxnDate?: string;
  TotalAmt?: number;
  PaymentType?: string;
  Credit?: boolean;
  AccountRef?: QbRef;
  DepositToAccountRef?: QbRef;
  EntityRef?: QbRef;
  VendorRef?: QbRef;
  PrivateNote?: string;
  DocNumber?: string;
  Line?: QbLine[];
  [k: string]: unknown;
}
export interface QbAccount {
  Id: string;
  Name: string;
  FullyQualifiedName?: string;
  AccountType?: string;
  AccountSubType?: string;
  Classification?: string;
  Active?: boolean;
}

/** What this file needs from QuickBooks (the real client in quickbooks.ts, a fake in tests and demo mode). */
export interface QbApi {
  query<T>(entity: string, where?: string): Promise<T[]>;
  read(entity: "Purchase" | "Deposit", id: string): Promise<QbTxnObj>;
  update(entity: "Purchase" | "Deposit", obj: QbTxnObj): Promise<QbTxnObj>;
}

export type QbKind = "Purchase" | "Deposit" | "Bill";

// ---------- Pure helpers ----------

const STOP = new Set(
  "sq tst sp py pp paypal pos ach dbt debit credit card purchase recurring checkcard ckcd www com net inc llc ltd co corp the payment pmt online bill pay autopay web transfer xfer to from of and for on in at visa mc mastercard amex usa us ca store".split(" "),
);

/** Words that identify a payee or a bank description ("SQ *BLUE BOTTLE #123 OAKLAND" → blue bottle oakland). */
export function tokens(s: string): string[] {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z\s]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
}

/** A short key for matching the same payee across years: its first three words. Empty when nothing's left. */
export const keyOf = (s: string) => tokens(s).slice(0, 3).join(" ");

/** The account a line is categorized in (expense or deposit line), if it has one. */
export function lineAccount(l: QbLine): QbRef | undefined {
  return l.AccountBasedExpenseLineDetail?.AccountRef ?? l.DepositLineDetail?.AccountRef;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** One transaction in plain terms. */
export interface PlainTxn {
  kind: QbKind;
  id: string;
  qbId: string;
  syncToken: string;
  date: string;
  bankAccount: string;
  payee: string;
  text: string;
  amount: number;
  direction: "Out" | "In";
  lines: { id: string; amount: number; accountId: string; account: string; text: string }[];
}

export function plainTxn(kind: QbKind, t: QbTxnObj): PlainTxn {
  const lines = (t.Line ?? [])
    .filter((l) => l.DetailType !== "SubTotalLineDetail")
    .map((l) => {
      const a = lineAccount(l);
      return { id: String(l.Id ?? ""), amount: Number(l.Amount) || 0, accountId: String(a?.value ?? ""), account: String(a?.name ?? ""), text: String(l.Description ?? "").trim() };
    });
  const entity = t.EntityRef ?? t.VendorRef ?? (t.Line ?? []).map((l) => l.DepositLineDetail?.Entity).find((e) => e?.name);
  const texts = [...new Set([t.PrivateNote, ...lines.map((l) => l.text)].map((x) => String(x ?? "").trim()).filter(Boolean))];
  return {
    kind,
    id: `${kind}-${t.Id}`,
    qbId: String(t.Id ?? ""),
    syncToken: String(t.SyncToken ?? ""),
    date: String(t.TxnDate ?? "").slice(0, 10),
    bankAccount: String((kind === "Deposit" ? t.DepositToAccountRef : kind === "Bill" ? { name: "Bill (accounts payable)" } : t.AccountRef)?.name ?? ""),
    payee: String(entity?.name ?? "").trim(),
    text: texts.join(" | ").slice(0, 500),
    amount: round2(Number(t.TotalAmt) || 0),
    direction: kind === "Deposit" || (kind === "Purchase" && t.Credit === true) ? "In" : "Out",
    lines,
  };
}

/** Account ids that mean "not categorized yet", from the setting's names (case and sub-account path ignored). */
export function reviewAccountIds(accounts: QbAccount[], setting: string): Set<string> {
  const names = new Set(
    setting
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  return new Set(accounts.filter((a) => names.has(a.Name.trim().toLowerCase()) || names.has(String(a.FullyQualifiedName ?? "").trim().toLowerCase())).map((a) => a.Id));
}

/** A categorized line as a history example. */
export function historyRows(t: PlainTxn, review: Set<string>, source = "QuickBooks"): Values[] {
  return t.lines
    .filter((l) => l.accountId && !review.has(l.accountId))
    .map((l) => ({
      id: `${t.id}-${l.id || "0"}`,
      qbType: t.kind,
      date: t.date || null,
      bankAccount: t.bankAccount,
      payee: t.payee,
      text: [t.text, l.text].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(" | ").slice(0, 500),
      amount: round2(l.amount),
      direction: t.direction,
      accountId: l.accountId,
      account: l.account,
      source,
    }));
}

/** The lines still waiting for a category. */
export const reviewLines = (t: PlainTxn, review: Set<string>) => t.lines.filter((l) => review.has(l.accountId));

export interface HistoryEx {
  date: string;
  payee: string;
  text: string;
  amount: number;
  direction: string;
  accountId: string;
  account: string;
  words: Set<string>;
}

export function toExample(v: Values): HistoryEx {
  const s = (k: string) => String(v[k] ?? "");
  return { date: s("date").slice(0, 10), payee: s("payee"), text: s("text"), amount: Number(v.amount) || 0, direction: s("direction") || "Out", accountId: s("accountId"), account: s("account"), words: new Set(tokens(`${s("payee")} ${s("text")}`)) };
}

type Tally = Map<string, { count: number; account: string }>;
/** Payee key (and description key) → how often each account was used, per direction. */
export interface Learned {
  byKey: Map<string, Tally>;
}

export function learn(examples: HistoryEx[]): Learned {
  const byKey = new Map<string, Tally>();
  const add = (key: string, e: HistoryEx) => {
    if (!key) return;
    const t = byKey.get(key) ?? new Map();
    const c = t.get(e.accountId) ?? { count: 0, account: e.account };
    c.count++;
    c.account = e.account || c.account;
    t.set(e.accountId, c);
    byKey.set(key, t);
  };
  for (const e of examples) {
    if (!e.accountId) continue;
    const p = keyOf(e.payee);
    if (p) add(`${e.direction}|p|${p}`, e);
    const d = keyOf(e.text);
    if (d) add(`${e.direction}|t|${d}`, e);
  }
  return { byKey };
}

export interface Suggestion {
  accountId: string;
  account: string;
  confidence: Confidence;
  source: "History" | "Claude";
  reason: string;
}

/** A suggestion from history alone: the payee (or bank description) went to one account nearly every time. */
export function fromHistory(t: Pick<PlainTxn, "payee" | "text" | "direction">, learned: Learned, allowed: Map<string, QbAccount>): Suggestion | null {
  const tries: [string, string][] = [
    [`${t.direction}|p|${keyOf(t.payee)}`, t.payee],
    [`${t.direction}|t|${keyOf(t.text)}`, t.text],
  ];
  for (const [key, label] of tries) {
    if (key.endsWith("|")) continue;
    const tally = learned.byKey.get(key);
    if (!tally) continue;
    const list = [...tally.entries()].filter(([id]) => allowed.has(id)).sort((a, b) => b[1].count - a[1].count);
    const total = list.reduce((n, [, c]) => n + c.count, 0);
    if (!list.length || !total) continue;
    const [id, top] = list[0];
    const share = top.count / total;
    if (share < 0.8) continue;
    const name = allowed.get(id)?.FullyQualifiedName || allowed.get(id)?.Name || top.account;
    const who = label.length > 40 ? `${label.slice(0, 40)}…` : label;
    return {
      accountId: id,
      account: name,
      confidence: total >= 3 && share >= 0.9 ? "High" : total >= 2 ? "Medium" : "Low",
      source: "History",
      reason: total === 1 ? `The one past "${who}" transaction went to ${name}.` : `${top.count} of ${total} past "${who}" transactions went to ${name}.`,
    };
  }
  return null;
}

/** The past transactions most like this one (shared payee/description words), newest first among equals. */
export function similar(t: Pick<PlainTxn, "payee" | "text" | "direction">, examples: HistoryEx[], n = 8): HistoryEx[] {
  const w = new Set(tokens(`${t.payee} ${t.text}`));
  if (!w.size) return [];
  const scored: { e: HistoryEx; s: number }[] = [];
  for (const e of examples) {
    let common = 0;
    for (const x of e.words) if (w.has(x)) common++;
    if (!common) continue;
    const s = common / (w.size + e.words.size - common) + (e.direction === t.direction ? 0.05 : 0);
    scored.push({ e, s });
  }
  scored.sort((a, b) => b.s - a.s || b.e.date.localeCompare(a.e.date));
  // Several accounts beat many copies of one: at most 3 examples per account.
  const per = new Map<string, number>();
  const out: HistoryEx[] = [];
  for (const { e } of scored) {
    const k = per.get(e.accountId) ?? 0;
    if (k >= 3) continue;
    per.set(e.accountId, k + 1);
    out.push(e);
    if (out.length >= n) break;
  }
  return out;
}

/** What HQ knows that QuickBooks doesn't: vendors, bills paid by Wise, PO payments. */
export interface HqContext {
  vendors: string[];
  bills: { kind: string; payee: string; poNumber: string; amount: number; currency: string; usd: number | null; date: string }[];
  poPayments: { poNumber: string; step: string; date: string; amount: number; currency: string }[];
}

const daysApart = (a: string, b: string) => Math.abs(Date.parse(`${a.slice(0, 10)}T12:00:00Z`) - Date.parse(`${b.slice(0, 10)}T12:00:00Z`)) / 86_400_000;
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, b * 0.02);

export function hqHints(t: Pick<PlainTxn, "payee" | "text" | "amount" | "date">, ctx: HqContext): string[] {
  const out: string[] = [];
  const words = new Set(tokens(`${t.payee} ${t.text}`));
  for (const v of ctx.vendors) {
    const vw = tokens(v).slice(0, 2);
    if (vw.length && vw.every((x) => words.has(x))) out.push(`Payee matches HQ vendor "${v}" (a product factory or supplier).`);
  }
  for (const b of ctx.bills) {
    const usd = b.usd ?? (b.currency === "USD" ? b.amount : null);
    if (usd != null && near(t.amount, usd) && b.date && daysApart(t.date, b.date) <= 10)
      out.push(`Same amount as HQ bill: ${b.kind} to ${b.payee}${b.poNumber ? ` (PO ${b.poNumber})` : ""}, ${b.amount} ${b.currency}, ${b.date}.`);
  }
  for (const p of ctx.poPayments) {
    if (p.currency === "USD" && near(t.amount, p.amount) && daysApart(t.date, p.date) <= 10) out.push(`Same amount as PO ${p.poNumber} ${p.step.toLowerCase()} on ${p.date}.`);
  }
  return [...new Set(out)].slice(0, 4);
}

export const QB_SYSTEM = `You categorize Avant Climbing's bank and credit card transactions in QuickBooks Online. Avant Climbing Innovations designs climbing gear (made by overseas factories), sells it on its Shopify store (retail) and to climbing shops (wholesale), and ships from 3PL warehouses in the US (OTW) and the Netherlands (3PL Service Netherlands).
For each transaction pick the ONE account from the chart of accounts given (use its id) that a careful bookkeeper would use, the way Avant has categorized similar transactions before. Past examples are the strongest evidence; then the rules; then HQ's hints; then common sense.
Answer ONLY with JSON: {"suggestions": [{"id": "the transaction id given", "accountId": "an id from the chart", "confidence": "High" | "Medium" | "Low", "reason": "one short plain sentence, no em dashes"}]}
Confidence: High = past examples or a rule clearly say so; Medium = a good guess; Low = unclear (say what you'd need to know). Never pick an uncategorized account or the transaction's own bank or card account unless it is clearly a transfer or a card payment.`;

export interface Prompted {
  id: string;
  t: Pick<PlainTxn, "date" | "direction" | "amount" | "bankAccount" | "payee" | "text">;
  examples: HistoryEx[];
  hints: string[];
}

export function accountsBlock(allowed: QbAccount[]): string {
  return allowed.map((a) => `${a.Id} | ${a.FullyQualifiedName || a.Name} | ${a.AccountType ?? ""}${a.AccountSubType ? ` (${a.AccountSubType})` : ""}`).join("\n");
}

export function suggestPrompt(items: Prompted[], allowed: QbAccount[], playbook: string): string {
  const fmt = (e: HistoryEx) => `${e.date} ${e.direction} $${e.amount} "${e.payee}" ${e.text ? `"${e.text.slice(0, 120)}"` : ""} → ${e.account}`;
  return [
    playbook.trim() ? `Avant's categorizing rules:\n${playbook.trim().slice(0, 12_000)}` : "",
    `Chart of accounts (id | name | type):\n${accountsBlock(allowed)}`,
    "Transactions to categorize:",
    ...items.map((p) =>
      [
        `### id: ${p.id}`,
        `${p.t.date} ${p.t.direction === "Out" ? "money out" : "money in"} $${p.t.amount} on ${p.t.bankAccount || "?"}; payee "${p.t.payee}"; bank text "${p.t.text}"`,
        p.hints.length ? `HQ hints: ${p.hints.join(" ")}` : "",
        p.examples.length ? `Similar past transactions:\n${p.examples.map(fmt).join("\n")}` : "Similar past transactions: none",
      ]
        .filter(Boolean)
        .join("\n"),
    ),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Claude's answer → checked suggestions (unknown ids and accounts dropped). */
export function parseSuggestions(json: unknown, ids: Set<string>, allowed: Map<string, QbAccount>): Map<string, Suggestion> {
  const out = new Map<string, Suggestion>();
  const list = (json as { suggestions?: unknown })?.suggestions;
  for (const raw of Array.isArray(list) ? list : []) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const id = String(o.id ?? "");
    const acc = allowed.get(String(o.accountId ?? ""));
    if (!ids.has(id) || !acc) continue;
    const c = String(o.confidence ?? "");
    out.set(id, {
      accountId: acc.Id,
      account: acc.FullyQualifiedName || acc.Name,
      confidence: c === "High" || c === "Medium" ? c : "Low",
      source: "Claude",
      reason: String(o.reason ?? "").replace(/\s*—\s*/g, ", ").trim().slice(0, 400),
    });
  }
  return out;
}

/** Accounts a transaction can go to: active ones that aren't "uncategorized". */
export function allowedAccounts(accounts: QbAccount[], review: Set<string>): QbAccount[] {
  return accounts.filter((a) => a.Active !== false && !review.has(a.Id)).sort((a, b) => (a.FullyQualifiedName || a.Name).localeCompare(b.FullyQualifiedName || b.Name));
}

// ---------- The playbook (categorizing rules) from history ----------

/** A compact picture of all past categorizing, for Claude to turn into rules. */
export function historySummary(examples: HistoryEx[], maxChars = 60_000): string {
  const byAcc = new Map<string, { account: string; n: number; total: number; payees: Map<string, number>; dirs: Set<string>; first: string; last: string }>();
  for (const e of examples) {
    const a = byAcc.get(e.accountId) ?? { account: e.account, n: 0, total: 0, payees: new Map(), dirs: new Set(), first: e.date, last: e.date };
    a.n++;
    a.total += e.amount;
    a.dirs.add(e.direction);
    const who = e.payee || keyOf(e.text) || "(no payee)";
    a.payees.set(who, (a.payees.get(who) ?? 0) + 1);
    if (e.date && e.date < a.first) a.first = e.date;
    if (e.date > a.last) a.last = e.date;
    byAcc.set(e.accountId, a);
  }
  const accs = [...byAcc.values()].sort((a, b) => b.n - a.n);
  const lines = accs.map((a) => {
    const top = [...a.payees.entries()].sort((x, y) => y[1] - x[1]).slice(0, 15).map(([p, n]) => `${p} (${n})`);
    return `- ${a.account} [${[...a.dirs].join("/")}]: ${a.n} lines, $${Math.round(a.total)}, ${a.first} to ${a.last}. Payees: ${top.join(", ")}`;
  });
  // Payees whose category changed or was split: these need a rule.
  const byPayee = new Map<string, Map<string, number>>();
  for (const e of examples) {
    const k = keyOf(e.payee) || keyOf(e.text);
    if (!k) continue;
    const m = byPayee.get(k) ?? new Map();
    m.set(e.account, (m.get(e.account) ?? 0) + 1);
    byPayee.set(k, m);
  }
  const mixed = [...byPayee.entries()]
    .filter(([, m]) => m.size > 1 && [...m.values()].reduce((a, b) => a + b, 0) >= 3)
    .sort((a, b) => [...b[1].values()].reduce((x, y) => x + y, 0) - [...a[1].values()].reduce((x, y) => x + y, 0))
    .slice(0, 60)
    .map(([k, m]) => `- "${k}": ${[...m.entries()].sort((a, b) => b[1] - a[1]).map(([acc, n]) => `${acc} ${n}`).join(", ")}`);
  const out = [`${examples.length} categorized lines.`, "By account:", ...lines, "", "Payees used with more than one account:", ...mixed].join("\n");
  return out.slice(0, maxChars);
}

export const PLAYBOOK_SYSTEM = `You write the categorizing rules for Avant Climbing's bookkeeping, from a summary of every categorized bank, card and bill transaction in its QuickBooks. Avant designs climbing gear made by overseas factories, sells retail on Shopify and wholesale to climbing shops, ships from 3PLs in the US (OTW) and the Netherlands, pays factories and the NL 3PL by Wise, and pays inventors royalties.
Write a short, practical playbook a bookkeeper (or Claude) follows to categorize new transactions the way Avant already does. Group by account: what goes there and the payees that signal it. Then a section "Tricky ones" for payees used with more than one account, saying how to tell which (amount, time of year, description), or that it changed and which one is current (prefer the most recent years). Then "When unsure". Plain words, bullet points, account names exactly as given, no em dashes, under 6000 characters.
Answer ONLY with JSON: {"playbook": "the text, with \\n for new lines"}`;

// ---------- Reading and writing the tables ----------

export interface QbTxnRow {
  id: string;
  qbType: "Purchase" | "Deposit";
  qbId: string;
  syncToken: string;
  date: string;
  bankAccount: string;
  payee: string;
  text: string;
  amount: number;
  direction: "Out" | "In";
  fromAccount: string;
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
  record: SheetRecord;
}

export function toRow(r: SheetRecord): QbTxnRow {
  const v = r.values;
  const s = (k: string) => String(v[k] ?? "");
  return {
    id: s("id"),
    qbType: s("qbType") === "Deposit" ? "Deposit" : "Purchase",
    qbId: s("qbId"),
    syncToken: s("syncToken"),
    date: s("date").slice(0, 10),
    bankAccount: s("bankAccount"),
    payee: s("payee"),
    text: s("text"),
    amount: Number(v.amount) || 0,
    direction: s("direction") === "In" ? "In" : "Out",
    fromAccount: s("fromAccount"),
    suggestedAccountId: s("suggestedAccountId"),
    suggestedAccount: s("suggestedAccount"),
    confidence: s("confidence"),
    source: s("source"),
    reason: s("reason"),
    status: s("status") || "To review",
    finalAccount: s("finalAccount"),
    error: s("error"),
    decidedBy: s("decidedBy"),
    decidedAt: s("decidedAt"),
    record: r,
  };
}

export async function readQbTxns(db: SheetsDb): Promise<QbTxnRow[]> {
  return (await db.readTableIfExists(qbTransactions)).map(toRow);
}

/** Waiting for a person: the Finance → Transactions badge. */
export const toReview = (rows: QbTxnRow[]) => rows.filter((r) => r.status === "To review");

export async function readHqContext(db: SheetsDb): Promise<HqContext> {
  const [v, b, ev] = await Promise.all([db.readTableIfExists(vendors), db.readTableIfExists(bills), db.readTableIfExists(poEvents)]);
  return {
    vendors: v.map((r) => String(r.values.name ?? "").trim()).filter(Boolean),
    bills: b
      .map((r) => r.values)
      .filter((x) => ["Paid", "Wise draft"].includes(String(x.status)))
      .map((x) => ({
        kind: String(x.kind ?? ""),
        payee: String(x.payee ?? ""),
        poNumber: String(x.poNumber ?? ""),
        amount: Number(x.amount) || 0,
        currency: String(x.currency ?? "USD").toUpperCase(),
        usd: String(x.sourceCurrency ?? "").toUpperCase() === "USD" && x.sourceAmount != null && x.sourceAmount !== "" ? Number(x.sourceAmount) : null,
        date: String(x.paidAt || x.draftedAt || x.invoiceDate || "").slice(0, 10),
      })),
    poPayments: ev
      .map((r) => r.values)
      .filter((x) => x.step === "Deposit paid" || x.step === "Balance paid")
      .map((x) => ({ poNumber: String(x.poNumber ?? ""), step: String(x.step), date: String(x.date ?? "").slice(0, 10), amount: Number(x.amount) || 0, currency: String(x.currency || "USD").toUpperCase() })),
  };
}

const isoDaysAgo = (today: string, days: number) => new Date(Date.parse(`${today}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
const qbDate = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d : "2015-01-01");

export interface SyncDeps {
  db: SheetsDb;
  qb: QbApi;
  ask?: AskJson | null;
  settings: Record<string, string>;
  today: string;
  now?: Date;
  /** Read every year of history again (weekly, or "Relearn from all history"). */
  full?: boolean;
  /** Most transactions Claude is asked about in one run (cost guard). */
  claudeCap?: number;
  saveSetting?: (key: string, value: string) => Promise<void>;
}

/**
 * Reads QuickBooks, refreshes the history examples, finds uncategorized transactions and suggests a category
 * for each new one. Writes nothing to QuickBooks.
 */
export async function syncQbTransactions(d: SyncDeps): Promise<string> {
  const now = d.now ?? new Date();
  const { db, qb } = d;
  await db.ensureTables([qbTransactions, qbHistory]);
  const accounts = await qb.query<QbAccount>("Account");
  const review = reviewAccountIds(accounts, d.settings["qb.reviewAccounts"] ?? "");
  const historyNow = await db.readTableIfExists(qbHistory);
  const lastFull = d.settings["qb.historySyncedAt"] ?? "";
  const full = d.full || !historyNow.length || !lastFull || now.getTime() - Date.parse(lastFull) > 7 * 86_400_000;
  const from = full ? qbDate(d.settings["qb.historyFrom"] || "2015-01-01") : isoDaysAgo(d.today, 120);
  const where = `TxnDate >= '${from}'`;
  const [purchases, deposits, billObjs] = await Promise.all([
    qb.query<QbTxnObj>("Purchase", where),
    qb.query<QbTxnObj>("Deposit", where),
    full ? qb.query<QbTxnObj>("Bill", where) : Promise.resolve([] as QbTxnObj[]),
  ]);
  const txns = [...purchases.map((t) => plainTxn("Purchase", t)), ...deposits.map((t) => plainTxn("Deposit", t))];
  const hist = [...txns, ...billObjs.map((t) => plainTxn("Bill", t))].flatMap((t) => historyRows(t, review));
  let histNote: string;
  if (full) {
    await db.replaceRows(qbHistory, hist);
    await d.saveSetting?.("qb.historySyncedAt", now.toISOString());
    histNote = `Learned from ${hist.length} categorized lines since ${from}.`;
  } else {
    const have = new Set(historyNow.map((r) => String(r.values.id)));
    const fresh = hist.filter((h) => !have.has(String(h.id)));
    if (fresh.length) await db.appendRows(qbHistory, fresh);
    histNote = `${fresh.length} new categorized line${fresh.length === 1 ? "" : "s"} added to history.`;
  }
  if (!review.size) return `${histNote} None of the "uncategorized" accounts in Settings (${d.settings["qb.reviewAccounts"]}) exist in QuickBooks, so nothing to review.`;

  // The queue: transactions with a line still in an uncategorized account.
  const existing = await readQbTxns(db);
  const byId = new Map(existing.map((r) => [r.id, r]));
  const name = (id: string) => accounts.find((a) => a.Id === id)?.Name ?? "";
  const toAdd: Values[] = [];
  const edits: { record: SheetRecord; changes: Values }[] = [];
  for (const t of txns) {
    if (t.kind === "Bill") continue;
    const open = reviewLines(t, review);
    const row = byId.get(t.id);
    if (!open.length) {
      if (row?.status === "To review") edits.push({ record: row.record, changes: { status: "Done in QuickBooks", syncToken: t.syncToken, decidedAt: now.toISOString(), decidedBy: "QuickBooks" } });
      continue;
    }
    if (!row) {
      toAdd.push({
        id: t.id,
        qbType: t.kind,
        qbId: t.qbId,
        syncToken: t.syncToken,
        date: t.date || null,
        bankAccount: t.bankAccount,
        payee: t.payee,
        text: t.text,
        amount: t.amount,
        direction: t.direction,
        fromAccount: [...new Set(open.map((l) => l.account || name(l.accountId)))].join(", "),
        status: "To review",
        createdAt: now.toISOString(),
      });
    } else if (row.status === "Approved" || row.status === "Done in QuickBooks") {
      // Someone moved it back to an uncategorized account in QuickBooks: review it again.
      edits.push({ record: row.record, changes: { status: "To review", syncToken: t.syncToken, error: "" } });
    } else if (row.syncToken !== t.syncToken) {
      edits.push({ record: row.record, changes: { syncToken: t.syncToken, payee: t.payee, text: t.text, amount: t.amount } });
    }
  }
  if (edits.length) await db.updateRows(qbTransactions, edits);
  if (toAdd.length) await db.appendRows(qbTransactions, toAdd);

  const suggested = await suggestAll({ db, ask: d.ask ?? null, accounts, review, settings: d.settings, now, cap: d.claudeCap ?? 150 });
  const doneInQb = edits.filter((e) => e.changes.status === "Done in QuickBooks").length;
  return [histNote, `${toAdd.length} new transaction${toAdd.length === 1 ? "" : "s"} to review.`, doneInQb ? `${doneInQb} categorized in QuickBooks directly.` : "", suggested].filter(Boolean).join(" ");
}

/** Suggests a category for every To review row that has none (or all of them when `again`). */
export async function suggestAll(o: { db: SheetsDb; ask: AskJson | null; accounts: QbAccount[]; review: Set<string>; settings: Record<string, string>; now: Date; cap: number; ids?: Set<string> }): Promise<string> {
  // With ids ("Ask Claude again" on picked rows): straight to Claude, even when history has an answer.
  const rows = toReview(await readQbTxns(o.db)).filter((r) => (o.ids ? o.ids.has(r.id) : !r.suggestedAccountId));
  if (!rows.length) return "";
  const allowedList = allowedAccounts(o.accounts, o.review);
  const allowed = new Map(allowedList.map((a) => [a.Id, a]));
  const examples = (await o.db.readTableIfExists(qbHistory)).map((r) => toExample(r.values));
  const learned = learn(examples);
  const sugg = new Map<string, Suggestion>();
  const forClaude: QbTxnRow[] = [];
  for (const r of rows) {
    const h = o.ids ? null : fromHistory(r, learned, allowed);
    if (h && h.confidence !== "Low") sugg.set(r.id, h);
    else forClaude.push(r);
  }
  let claudeNote = "";
  if (forClaude.length && o.ask) {
    const ctx = await readHqContext(o.db).catch((): HqContext => ({ vendors: [], bills: [], poPayments: [] }));
    const batch = forClaude.slice(0, o.cap);
    for (let i = 0; i < batch.length; i += 20) {
      const part = batch.slice(i, i + 20).map((r) => ({ id: r.id, t: r, examples: similar(r, examples), hints: hqHints(r, ctx) }));
      try {
        const json = await o.ask(QB_SYSTEM, suggestPrompt(part, allowedList, o.settings["qb.playbook"] ?? ""));
        for (const [id, s] of parseSuggestions(json, new Set(part.map((p) => p.id)), allowed)) sugg.set(id, s);
      } catch (e) {
        claudeNote = ` Claude failed on some: ${e instanceof Error ? e.message : String(e)}`;
        break;
      }
    }
    if (forClaude.length > o.cap) claudeNote += ` ${forClaude.length - o.cap} more wait for the next run.`;
  } else if (forClaude.length) {
    // No Claude: a weak history match is still better than nothing.
    for (const r of forClaude) {
      const h = fromHistory(r, learned, allowed);
      if (h) sugg.set(r.id, h);
    }
    claudeNote = " Claude isn't connected, so only payees seen before got a suggestion.";
  }
  const at = o.now.toISOString();
  const edits = rows
    .filter((r) => sugg.has(r.id))
    .map((r) => {
      const s = sugg.get(r.id)!;
      return { record: r.record, changes: { suggestedAccountId: s.accountId, suggestedAccount: s.account, confidence: s.confidence, source: s.source, reason: s.reason, suggestedAt: at } as Values };
    });
  if (edits.length) await o.db.updateRows(qbTransactions, edits);
  const fromHist = [...sugg.values()].filter((s) => s.source === "History").length;
  return `Suggested ${edits.length} (${fromHist} from history, ${edits.length - fromHist} by Claude).${claudeNote}`;
}

export interface Decision {
  id: string;
  accountId: string;
}

export interface ApproveResult {
  ok: boolean;
  message: string;
  written: number;
}

/**
 * Writes approved categories to QuickBooks, one transaction at a time: re-read it, change only the lines
 * still in an uncategorized account, write it back. A transaction someone already categorized in
 * QuickBooks is left alone (marked Done in QuickBooks).
 */
export async function approveTxns(o: { db: SheetsDb; qb: QbApi; decisions: Decision[]; settings: Record<string, string>; email: string; by: string; now?: Date }): Promise<ApproveResult> {
  const now = (o.now ?? new Date()).toISOString();
  const rows = new Map((await readQbTxns(o.db)).map((r) => [r.id, r]));
  const accounts = await o.qb.query<QbAccount>("Account");
  const review = reviewAccountIds(accounts, o.settings["qb.reviewAccounts"] ?? "");
  const allowed = new Map(allowedAccounts(accounts, review).map((a) => [a.Id, a]));
  const edits: { record: SheetRecord; changes: Values }[] = [];
  const hist: Values[] = [];
  const failed: string[] = [];
  let already = 0;
  let written = 0;
  for (const d of o.decisions) {
    const row = rows.get(d.id);
    if (!row || row.status !== "To review") continue;
    const acc = allowed.get(d.accountId);
    const label = `${row.payee || row.text.slice(0, 30) || row.id} $${row.amount}`;
    if (!acc) {
      failed.push(`${label}: pick a category first`);
      continue;
    }
    try {
      const fresh = await o.qb.read(row.qbType, row.qbId);
      const lines = fresh.Line ?? [];
      const open = lines.filter((l) => review.has(String(lineAccount(l)?.value ?? "")));
      if (!open.length) {
        already++;
        edits.push({ record: row.record, changes: { status: "Done in QuickBooks", syncToken: String(fresh.SyncToken ?? ""), decidedBy: "QuickBooks", decidedAt: now, error: "" } });
        continue;
      }
      const ref = { value: acc.Id, name: acc.Name };
      for (const l of open) {
        if (l.AccountBasedExpenseLineDetail) l.AccountBasedExpenseLineDetail.AccountRef = ref;
        else if (l.DepositLineDetail) l.DepositLineDetail.AccountRef = ref;
      }
      const saved = await o.qb.update(row.qbType, fresh);
      written++;
      const name = acc.FullyQualifiedName || acc.Name;
      edits.push({ record: row.record, changes: { status: "Approved", finalAccountId: acc.Id, finalAccount: name, syncToken: String(saved.SyncToken ?? ""), decidedBy: o.by, decidedAt: now, error: "" } });
      hist.push(...historyRows(plainTxn(row.qbType, saved), review, `HQ, ${o.by}`));
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      failed.push(`${label}: ${m}`);
      edits.push({ record: row.record, changes: { error: m.slice(0, 500) } });
    }
  }
  let warning: string | null = null;
  if (edits.length) warning = (await saveRecordEdits(o.db, o.email, qbTransactions, edits, "QuickBooks category")).warning;
  if (hist.length) await o.db.appendRows(qbHistory, hist).catch(() => undefined);
  const parts = [
    written ? `Wrote ${written} categor${written === 1 ? "y" : "ies"} to QuickBooks.` : "",
    already ? `${already} already categorized in QuickBooks (left as is).` : "",
    failed.length ? `Not written: ${failed.join("; ")}.` : "",
    warning ?? "",
  ].filter(Boolean);
  return { ok: !failed.length, message: parts.join(" ") || "Nothing to approve.", written };
}

/** Skip (leave as is in QuickBooks) or put back for review. */
export async function setTxnStatus(db: SheetsDb, email: string, ids: string[], status: "Skipped" | "To review", by: string): Promise<number> {
  const want = new Set(ids);
  const rows = (await readQbTxns(db)).filter((r) => want.has(r.id) && r.status !== status && (status === "Skipped" ? r.status === "To review" : r.status === "Skipped"));
  const edits = rows.map((r) => ({ record: r.record, changes: { status, decidedBy: status === "Skipped" ? by : "", decidedAt: status === "Skipped" ? new Date().toISOString() : "" } as Values }));
  if (edits.length) await saveRecordEdits(db, email, qbTransactions, edits, "QuickBooks category");
  return edits.length;
}

/** Writes the categorizing rules from all history with Claude. Returns the new playbook text. */
export async function writePlaybook(db: SheetsDb, ask: AskJson): Promise<string> {
  const examples = (await db.readTableIfExists(qbHistory)).map((r) => toExample(r.values));
  if (!examples.length) throw new Error("No QuickBooks history yet: click Check QuickBooks now first.");
  const json = (await ask(PLAYBOOK_SYSTEM, historySummary(examples))) as { playbook?: unknown };
  const text = String(json?.playbook ?? "").replace(/\s*—\s*/g, ", ").trim();
  if (text.length < 50) throw new Error("Claude's rules came back empty. Try again.");
  return text.slice(0, 12_000);
}
