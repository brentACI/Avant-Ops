import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { SheetsDb } from "@/lib/sheets";
import { FakeSheet } from "./fake-sheet";
import { changeLog, qbHistory, qbTransactions, SETTING_DEFS, settings as settingsTable } from "@/schema/db";
import { demoQbApi, resetDemoQb } from "@/lib/qb-api";
import { QB_WRITABLE, qbUpdateCategory, type QbDeps } from "@/lib/quickbooks";
import {
  approveTxns,
  fromHistory,
  hqHints,
  keyOf,
  learn,
  parseSuggestions,
  plainTxn,
  readQbTxns,
  reviewAccountIds,
  setTxnStatus,
  similar,
  suggestPrompt,
  syncQbTransactions,
  toExample,
  type QbAccount,
} from "@/lib/qb-transactions";
import type { AskJson } from "@/lib/cs/claude";

const SETTINGS = Object.fromEntries(SETTING_DEFS.map((d) => [d.key, d.default])) as Record<string, string>;
const ACCOUNTS: QbAccount[] = [
  { Id: "10", Name: "Uncategorized Expense", AccountType: "Expense" },
  { Id: "40", Name: "Advertising", AccountType: "Expense" },
  { Id: "43", Name: "Meals", AccountType: "Expense" },
  { Id: "99", Name: "Old account", AccountType: "Expense", Active: false },
];

describe("matching payees", () => {
  it("keys a payee by its first real words", () => {
    expect(keyOf("SQ *BLUE BOTTLE #123 OAKLAND CA")).toBe("blue bottle oakland");
    expect(keyOf("PAYPAL *ADOBE INC")).toBe("adobe");
    expect(keyOf("12345")).toBe("");
  });

  it("finds the uncategorized accounts by name, any case", () => {
    expect([...reviewAccountIds(ACCOUNTS, "uncategorized expense, Ask My Accountant")]).toEqual(["10"]);
  });

  it("suggests from history only when one account clearly wins", () => {
    const ex = (payee: string, accountId: string, account: string) => toExample({ payee, text: "", direction: "Out", accountId, account, date: "2025-01-01", amount: 10 });
    const learned = learn([ex("Facebook Ads", "40", "Advertising"), ex("Facebook Ads", "40", "Advertising"), ex("Facebook Ads", "40", "Advertising"), ex("Lunch Co", "43", "Meals"), ex("Lunch Co", "40", "Advertising")]);
    const allowed = new Map(ACCOUNTS.filter((a) => a.Id !== "10").map((a) => [a.Id, a]));
    expect(fromHistory({ payee: "FACEBOOK ADS", text: "", direction: "Out" }, learned, allowed)).toMatchObject({ accountId: "40", confidence: "High", source: "History" });
    expect(fromHistory({ payee: "Lunch Co", text: "", direction: "Out" }, learned, allowed)).toBeNull(); // split 50/50
    expect(fromHistory({ payee: "Facebook Ads", text: "", direction: "In" }, learned, allowed)).toBeNull(); // a refund isn't an expense match
  });

  it("finds similar past transactions, at most 3 per account", () => {
    const rows = Array.from({ length: 6 }, (_, i) => toExample({ payee: "Blue Bottle", text: "SQ *BLUE BOTTLE", direction: "Out", accountId: "43", account: "Meals", date: `2025-0${i + 1}-01`, amount: 5 }));
    const out = similar({ payee: "", text: "SQ *BLUE BOTTLE OAKLAND", direction: "Out" }, rows);
    expect(out).toHaveLength(3);
    expect(out[0].date).toBe("2025-06-01");
  });

  it("hints from HQ: vendor names and matching Wise bills", () => {
    const hints = hqHints(
      { payee: "", text: "WISE US INC NINGBO OUTDOOR", amount: 7350, date: "2026-11-18" },
      { vendors: ["Ningbo Outdoor Co."], bills: [{ kind: "PO deposit", payee: "Ningbo Outdoor Co.", poNumber: "1042", amount: 7350, currency: "USD", usd: null, date: "2026-11-17" }], poPayments: [] },
    );
    expect(hints.join(" ")).toContain('HQ vendor "Ningbo Outdoor Co."');
    expect(hints.join(" ")).toContain("PO 1042");
  });
});

describe("Claude's answer", () => {
  it("keeps only known transactions and active, non-uncategorized accounts", () => {
    const allowed = new Map(ACCOUNTS.filter((a) => a.Id !== "10" && a.Active !== false).map((a) => [a.Id, a]));
    const out = parseSuggestions(
      { suggestions: [{ id: "Purchase-1", accountId: "40", confidence: "High", reason: "Ads — as before" }, { id: "Purchase-2", accountId: "10" }, { id: "Purchase-3", accountId: "99" }, { id: "Nope", accountId: "40" }] },
      new Set(["Purchase-1", "Purchase-2", "Purchase-3"]),
      allowed,
    );
    expect([...out.keys()]).toEqual(["Purchase-1"]);
    expect(out.get("Purchase-1")!.reason).toBe("Ads, as before");
  });

  it("puts the rules, chart and examples in the prompt", () => {
    const p = suggestPrompt([{ id: "Purchase-1", t: { date: "2026-11-01", direction: "Out", amount: 12, bankAccount: "Amex", payee: "", text: "FIGMA" }, examples: [], hints: ["hint"] }], ACCOUNTS, "Figma = Software");
    expect(p).toContain("Figma = Software");
    expect(p).toContain("40 | Advertising | Expense");
    expect(p).toContain("### id: Purchase-1");
    expect(p).toContain("HQ hints: hint");
  });
});

describe("plain transactions", () => {
  it("reads a card refund as money in, and the payee from a deposit line", () => {
    expect(plainTxn("Purchase", { Id: "5", TotalAmt: 20, Credit: true, AccountRef: { name: "Amex" }, Line: [] }).direction).toBe("In");
    const d = plainTxn("Deposit", { Id: "6", TotalAmt: 50, DepositToAccountRef: { name: "Checking" }, Line: [{ Id: "1", Amount: 50, DetailType: "DepositLineDetail", DepositLineDetail: { AccountRef: { value: "11", name: "Uncategorized Income" }, Entity: { name: "Vertical World" } } }] });
    expect(d).toMatchObject({ id: "Deposit-6", payee: "Vertical World", bankAccount: "Checking", direction: "In" });
    expect(d.lines[0].accountId).toBe("11");
  });
});

describe("sync and approve (demo company)", () => {
  let db: SheetsDb;
  beforeEach(async () => {
    process.env.AVANT_OPS_DB_SHEET_ID = "db";
    resetDemoQb();
    db = new SheetsDb(new FakeSheet());
    await db.ensureTables([settingsTable, changeLog]);
  });

  const ask: AskJson = async (_s, prompt) => {
    const ids = prompt.split("### id: ").slice(1).map((b) => b.split("\n")[0].trim());
    return { suggestions: ids.map((id) => ({ id, accountId: "46", confidence: "Low", reason: "Guess." })) };
  };

  it("learns from history, queues uncategorized ones, suggests from history first, then Claude", async () => {
    const saved: Record<string, string> = {};
    const msg = await syncQbTransactions({ db, qb: demoQbApi(), ask, settings: SETTINGS, today: "2026-12-12", now: new Date("2026-12-12T12:00:00Z"), saveSetting: async (k, v) => void (saved[k] = v) });
    expect(msg).toMatch(/Learned from \d+ categorized lines/);
    expect(saved["qb.historySyncedAt"]).toBe("2026-12-12T12:00:00.000Z");
    const rows = await readQbTxns(db);
    expect(rows.length).toBe(12);
    expect(rows.every((r) => r.status === "To review" && r.suggestedAccountId)).toBe(true);
    const fb = rows.find((r) => r.payee === "Facebook Ads")!;
    expect(fb).toMatchObject({ suggestedAccount: "Advertising", source: "History", confidence: "High" });
    const coffee = rows.find((r) => r.text.includes("BLUE BOTTLE"))!;
    expect(coffee.source).toBe("History"); // same bank text as two past coffee charges
    expect(rows.find((r) => r.text.includes("FIGMA"))!.source).toBe("Claude");
  });

  it("writes only the uncategorized line's account to QuickBooks, after approval, and learns from it", async () => {
    const qb = demoQbApi();
    await syncQbTransactions({ db, qb, ask, settings: SETTINGS, today: "2026-12-12", saveSetting: async () => undefined });
    const row = (await readQbTxns(db)).find((r) => r.text.includes("FIGMA"))!;
    const before = (await db.readTable(qbHistory)).length;
    const r = await approveTxns({ db, qb, decisions: [{ id: row.id, accountId: "41" }], settings: SETTINGS, email: "brent@avantclimbing.com", by: "Brent" });
    expect(r).toMatchObject({ ok: true, written: 1 });
    const inQb = await qb.read("Purchase", row.qbId);
    expect(inQb.Line?.[0].AccountBasedExpenseLineDetail?.AccountRef).toEqual({ value: "41", name: "Software & Subscriptions" });
    expect(inQb.SyncToken).toBe("1");
    const after = (await readQbTxns(db)).find((x) => x.id === row.id)!;
    expect(after).toMatchObject({ status: "Approved", finalAccount: "Software & Subscriptions", decidedBy: "Brent" });
    expect((await db.readTable(qbHistory)).length).toBe(before + 1);
    expect((await db.readTable(changeLog)).some((c) => c.values.table === "QB Transactions" || String(Object.values(c.values)).includes("Approved"))).toBe(true);
  });

  it("leaves a transaction someone already categorized in QuickBooks alone", async () => {
    const qb = demoQbApi();
    await syncQbTransactions({ db, qb, ask, settings: SETTINGS, today: "2026-12-12", saveSetting: async () => undefined });
    const row = (await readQbTxns(db)).find((r) => r.text.includes("PRINTFUL"))!;
    const t = await qb.read("Purchase", row.qbId);
    t.Line![0].AccountBasedExpenseLineDetail!.AccountRef = { value: "47", name: "Samples & prototypes" };
    await qb.update("Purchase", t);
    const r = await approveTxns({ db, qb, decisions: [{ id: row.id, accountId: "46" }], settings: SETTINGS, email: "b@x", by: "Brent" });
    expect(r.written).toBe(0);
    expect(r.message).toContain("already categorized");
    expect((await qb.read("Purchase", row.qbId)).Line![0].AccountBasedExpenseLineDetail!.AccountRef!.value).toBe("47");
    expect((await readQbTxns(db)).find((x) => x.id === row.id)!.status).toBe("Done in QuickBooks");
  });

  it("refuses an uncategorized or unknown category, and skips without touching QuickBooks", async () => {
    const qb = demoQbApi();
    await syncQbTransactions({ db, qb, ask, settings: SETTINGS, today: "2026-12-12", saveSetting: async () => undefined });
    const [a, b] = await readQbTxns(db);
    const r = await approveTxns({ db, qb, decisions: [{ id: a.id, accountId: "10" }], settings: SETTINGS, email: "b@x", by: "Brent" });
    expect(r.ok).toBe(false);
    expect(r.written).toBe(0);
    expect(await setTxnStatus(db, "b@x", [b.id], "Skipped", "Brent")).toBe(1);
    expect((await readQbTxns(db)).find((x) => x.id === b.id)!.status).toBe("Skipped");
    expect((await qb.read(b.qbType, b.qbId)).SyncToken).toBe("0");
  });

  it("marks rows categorized in QuickBooks on the next check", async () => {
    const qb = demoQbApi();
    await syncQbTransactions({ db, qb, ask, settings: SETTINGS, today: "2026-12-12", saveSetting: async () => undefined });
    const row = (await readQbTxns(db)).find((r) => r.text.includes("UNITED"))!;
    const t = await qb.read("Purchase", row.qbId);
    t.Line![0].AccountBasedExpenseLineDetail!.AccountRef = { value: "44", name: "Travel" };
    await qb.update("Purchase", t);
    const msg = await syncQbTransactions({ db, qb, ask, settings: { ...SETTINGS, "qb.historySyncedAt": "2026-12-12T00:00:00Z" }, today: "2026-12-12", now: new Date("2026-12-12T13:00:00Z") });
    expect(msg).toContain("1 categorized in QuickBooks directly");
    expect(msg).toContain("1 new categorized line added to history");
    expect((await readQbTxns(db)).find((x) => x.id === row.id)!.status).toBe("Done in QuickBooks");
  });

  it("works without Claude: only known payees get a suggestion", async () => {
    const msg = await syncQbTransactions({ db, qb: demoQbApi(), ask: null, settings: SETTINGS, today: "2026-12-12", saveSetting: async () => undefined });
    expect(msg).toContain("Claude isn't connected");
    const rows = await readQbTxns(db);
    expect(rows.find((r) => r.text.includes("FIGMA"))!.suggestedAccountId).toBe("");
    expect(rows.find((r) => r.payee === "Shopify")!.suggestedAccount).toBe("Software & Subscriptions");
  });
});

describe("QuickBooks write guard", () => {
  it("can only update Purchase and Deposit", async () => {
    expect([...QB_WRITABLE]).toEqual(["Purchase", "Deposit"]);
    const deps: QbDeps = { get: async () => "x", save: async () => undefined, fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }) };
    // @ts-expect-error: anything else is refused even if a caller forces it
    await expect(qbUpdateCategory("Invoice", { Id: "1", SyncToken: "0" }, deps)).rejects.toThrow(/never writes Invoice/);
  });

  it("the source writes to QuickBooks in exactly one place", () => {
    const src = readFileSync("src/lib/quickbooks.ts", "utf8");
    expect(src.match(/method: "POST"/g)).toHaveLength(2); // the token request and qbUpdateCategory
    expect(src).toContain("operation=update");
    expect(qbTransactions.columns.some((c) => c.key === "finalAccountId")).toBe(true);
  });
});
