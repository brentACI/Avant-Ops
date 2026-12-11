import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { DB_TABLES, changeLog, csTickets, shops, users, vendors } from "@/schema/db";
import { createRecords } from "@/lib/records";
import { FakeSheet } from "./fake-sheet";
import { demoShopify } from "@/lib/demo-shopify";
import { demoAsk, demoInbox, demoTickets } from "@/lib/cs/demo";
import { MemoryDesk, rawReply, messageText } from "@/lib/cs/gmail";
import { MemoryFiles } from "@/lib/files";
import { addTickets, csSettingsFrom, parseTicketImport, readTickets, rowFromTicket, saveTicket, ticketFromRow } from "@/lib/cs/store";
import { approveAll, closeTicket, runAction, settleStale, skipAction, undoEdit, type DeskDeps } from "@/lib/cs/run";
import { BadPlanError, replan, sanitizeActions } from "@/lib/cs/plan";
import { evaluateGuardrails, allPass, type OrderFacts } from "@/lib/cs/guardrails";
import { buildTicket, customerAddress, isWholesaleMail, knownSenders, orderNumbers, pitchArchivable, sameEmail, shopAddresses, triage, TRIAGED_LABEL, TRIAGE_QUERY, WHOLESALE_FLAG, type FoundOrder } from "@/lib/cs/triage";
import { FALLBACK_CATALOG } from "@/lib/cs/shopify-ops";
import { extractJson } from "@/lib/cs/claude";
import { isPlaceholder, type Ticket } from "@/lib/cs/types";
import type { SheetRecord } from "@/schema/types";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

const ME = "agent@avantclimbing.com";

async function desk() {
  const db = new SheetsDb(new FakeSheet({}));
  await db.ensureTables(DB_TABLES);
  await addTickets(db, demoTickets());
  const shop = demoShopify();
  const mail = new MemoryDesk();
  const deps: DeskDeps = { db, shopify: () => shop, mail: () => mail };
  return { db, shop, mail, deps };
}
const get = async (db: SheetsDb, id: string) => (await readTickets(db)).find((t) => t.id === id)!;

describe("ticket storage", () => {
  it("imports the old desk artifact's tickets once", async () => {
    const { db } = await desk();
    const file = JSON.stringify([
      { id: "1a1e2f976e6cfb45", data: { status: "done", category: "Not customer service", title: "Idea", customer: { email: "z@example.com" } } },
      { id: "1a2558f6c3603470", data: { status: "done", category: "Product question", title: "Fuse stock" } },
    ]);
    const tickets = parseTicketImport(file);
    expect(tickets[0]).toMatchObject({ id: "1a1e2f976e6cfb45", threadId: "1a1e2f976e6cfb45", status: "done", category: "not CS", title: "Idea" });
    expect(await addTickets(db, tickets)).toBe(2);
    expect(await addTickets(db, parseTicketImport(file))).toBe(0);
    expect((await get(db, "1a2558f6c3603470")).title).toBe("Fuse stock");
  });

  it("round-trips a ticket through a sheet row", () => {
    const t = demoTickets()[0];
    const row = rowFromTicket(t);
    expect(row.customerEmail).toBe("maya@example.com");
    const back = ticketFromRow({ values: row } as unknown as SheetRecord)!;
    expect(back).toMatchObject({ id: t.id, title: t.title, draft: t.draft, actions: t.actions });
  });

  it("merges a save into the ticket as it is in the sheet", async () => {
    const { db } = await desk();
    await saveTicket(db, "demo-maya", { brentNote: "note" }, ME);
    await saveTicket(db, "demo-maya", { answers: ["a"] }, "other@avantclimbing.com");
    const t = await get(db, "demo-maya");
    expect(t.brentNote).toBe("note");
    expect(t.answers).toEqual(["a"]);
    expect(t.updatedBy).toBe("other@avantclimbing.com");
  });

  it("reads guardrail settings, with none meaning no limit", () => {
    const s = csSettingsFrom({ "cs.autoApprove": "Yes", "cs.editWindowHours": "3", "cs.cancelWindowHours": "none", "cs.editCap": "$75", "cs.cancelCap": "", "cs.signature": "a\\nb" });
    expect(s).toEqual({ autoApprove: true, editWindowHours: 3, cancelWindowHours: null, editCap: 75, cancelCap: null, signature: "a\nb", archivePitches: true, wholesaleTags: ["wholesale"] });
  });
});

describe("running actions", () => {
  it("closing a ticket by hand archives its thread and marks it read", async () => {
    const { db, mail, deps } = await desk();
    const before = await get(db, "demo-maya");
    const t = await closeTicket(deps, "demo-maya", ME);
    expect(t.status).toBe("done");
    expect(mail.archived).toEqual([before.threadId]);
  });

  it("sends the reply, archives the thread and logs it", async () => {
    const { db, mail, deps } = await desk();
    await db.appendRows(users, [{ email: ME, name: "Mantas", title: "Operations", roles: "Customer service", active: "Yes" }]);
    const t = await runAction(deps, "demo-maya", 0, "send", ME);
    expect(t.actions![0]).toMatchObject({ state: "done", by: ME, result: { text: "Sent, archived and marked read." } });
    expect(mail.sent[0]).toMatchObject({ to: ["maya@example.com"], cc: ["support@avantclimbing.com"], subject: "Re: Snack pack drawstring" });
    expect(mail.archived).toEqual(["demo-thread"]);
    // Signed by the sender, not by the signature the draft was written with.
    expect(mail.sent[0].body).toMatch(/\n\n----\nMantas\nOperations\nAvant Climbing Innovations\nwww\.avantclimbing\.com$/);
    expect(mail.sent[0].body.match(/^----$/gm)).toHaveLength(1);
    // The text that went out is kept on the action, so a later draft on a reopened ticket isn't shown as sent.
    expect(t.actions![0].result?.body).toBe(mail.sent[0].body);
    const log = await db.readTable(changeLog);
    expect(log.at(-1)!.values).toMatchObject({ table: csTickets.name, recordId: "demo-maya", field: "Send reply", oldValue: "pending" });
  });

  it("can send one reply without the signature (not saved)", async () => {
    const { db, mail, deps } = await desk();
    await db.appendRows(users, [{ email: ME, name: "Mantas", title: "Operations", roles: "Customer service", active: "Yes" }]);
    await runAction(deps, "demo-maya", 0, "send", ME, { noSignature: true });
    expect(mail.sent[0].body).not.toMatch(/^----$/m);
    expect(mail.sent[0].body).not.toContain("Mantas");
  });

  it("sends the draft's attachments with the reply", async () => {
    const { db, mail, deps } = await desk();
    const files = new MemoryFiles();
    await files.put("brand/web/Avant-logo.png", Buffer.from("PNG"), "image/png");
    const t0 = await get(db, "demo-maya");
    await saveTicket(db, "demo-maya", { draft: { ...t0.draft, attachments: [{ path: "brand/web/Avant-logo.png", name: "Avant-logo.png", type: "image/png", size: 3 }] } }, ME);
    expect((await runAction(deps, "demo-maya", 0, "send", ME)).actions![0]).toMatchObject({ state: "failed", result: { text: expect.stringMatching(/file storage isn't set up/) } });
    const t = await runAction({ ...deps, files: () => files }, "demo-maya", 0, "send", ME);
    expect(t.actions![0]).toMatchObject({ state: "done", result: { attached: ["Avant-logo.png"] } });
    expect(mail.sent.at(-1)!.attachments).toEqual([{ name: "Avant-logo.png", type: "image/png", data: Buffer.from("PNG") }]);
  });

  it("won't send a reply with a placeholder", async () => {
    const { deps, mail } = await desk();
    expect(isPlaceholder("Hi [your answer on X]")).toBe(true);
    await expect(runAction(deps, "demo-sam", 0, "send", ME)).rejects.toThrow(/bracketed/);
    expect(mail.sent).toHaveLength(0);
  });

  it("creates a $0 order with the Free Offer rate and closes the ticket when all is done", async () => {
    const { db, shop, deps } = await desk();
    await runAction(deps, "demo-maya", 1, "send", ME);
    expect(shop.desk.created).toHaveLength(1);
    expect(shop.desk.created[0].input).toMatchObject({ appliedDiscount: { title: "Warranty Unit - #9493", value: 100, valueType: "PERCENTAGE" }, shippingLine: { shippingRateHandle: "free-offer" } });
    expect((await get(db, "demo-maya")).status).toBe("open");
    const t = await runAction(deps, "demo-maya", 0, "draft", ME);
    expect(t.actions![0].result!.text).toMatch(/draft/);
    expect(t.status).toBe("done");
    expect(t.closedAt).toBeTruthy();
  });

  it("doesn't run a done action twice", async () => {
    const { shop, deps } = await desk();
    await runAction(deps, "demo-maya", 1, "send", ME);
    await runAction(deps, "demo-maya", 1, "send", ME);
    expect(shop.desk.created).toHaveLength(1);
  });

  it("refuses an action someone else is running, and lets a stale one be checked", async () => {
    const { db, deps } = await desk();
    const t = await get(db, "demo-maya");
    const at = new Date().toISOString();
    await saveTicket(db, "demo-maya", { actions: t.actions!.map((a, i) => (i === 1 ? { ...a, state: "running" as const, at } : a)) }, ME);
    await expect(runAction(deps, "demo-maya", 1, "send", ME)).rejects.toThrow(/already running/);
    const later = settleStale(await get(db, "demo-maya"), Date.now() + 10 * 60_000);
    expect(later.actions![1].state).toBe("unknown");
  });

  it("edits an unfulfilled order, reports what's owed, and can undo it", async () => {
    const { shop, deps } = await desk();
    let t = await runAction(deps, "demo-jonas", 0, "send", ME);
    expect(t.actions![0].result!.text).toMatch(/#20412 updated.*owe \$5\.00/);
    expect(shop.desk.orders.find((o) => o.name === "#20412")!.lines.map((l) => l.variantId)).toEqual(["gid://shopify/ProductVariant/54192094314780"]);
    t = await undoEdit(deps, "demo-jonas", 0, ME);
    expect(t.actions![0].undone).toBe(true);
    expect(shop.desk.orders.find((o) => o.name === "#20412")!.lines.map((l) => l.variantId)).toEqual(["gid://shopify/ProductVariant/51509638005020"]);
  });

  it("won't change an order that already shipped", async () => {
    const { db, shop, deps } = await desk();
    shop.desk.orders.find((o) => o.name === "#20412")!.fulfillment = "FULFILLED";
    const t = await runAction(deps, "demo-jonas", 0, "send", ME);
    expect(t.actions![0].state).toBe("failed");
    expect(t.actions![0].result!.text).toMatch(/fulfilled now/);
    expect((await get(db, "demo-jonas")).status).toBe("open");
  });

  it("approve all runs in order and stops at a cancellation", async () => {
    const { db, deps } = await desk();
    const t = await get(db, "demo-jonas");
    await saveTicket(db, "demo-jonas", { actions: [...t.actions!, { type: "shopify_cancel", label: "Cancel #20412", params: { orderId: "gid://shopify/Order/20412" }, state: "pending" }] }, ME);
    const r = await approveAll(deps, "demo-jonas", ME);
    expect(r.message).toMatch(/cancellation/);
    expect(r.ticket.actions!.map((a) => a.state)).toEqual(["done", "done", "pending"]);
  });

  it("skipping the last open action closes the ticket", async () => {
    const { deps } = await desk();
    const t = await skipAction(deps, "demo-sam", 0, ME);
    expect(t.status).toBe("done");
  });
});

describe("guardrails", () => {
  const order: OrderFacts = { name: "#1", createdAt: "2026-12-11T10:00:00Z", email: "a@example.com", financialStatus: "PAID", fulfillmentStatus: "UNFULFILLED", cancelled: false, total: 120, linePrices: { r: 24.95 } };
  const settings = { autoApprove: true, editWindowHours: 3, cancelWindowHours: 2, editCap: 75, cancelCap: 75, signature: "" };
  const now = new Date("2026-12-11T11:00:00Z");

  it("passes a small in-window edit from the order's email", () => {
    const g = evaluateGuardrails({ action: { type: "shopify_edit", label: "", params: { add: [{ variantId: "h", quantity: 1 }], remove: [{ variantId: "r", quantity: 1 }] } }, order, variants: { h: { price: 29.95, available: 4 } }, settings, requesterEmail: "A@example.com", earlierAutoChange: false, now });
    expect(allPass(g)).toBe(true);
    expect(g.map((x) => x.label)).toContain("Price change +$5.00 (cap $75.00)");
  });

  it("fails a cancel over the refund cap, out of the window or from another address", () => {
    const late = new Date("2026-12-11T13:00:00Z");
    const g = evaluateGuardrails({ action: { type: "shopify_cancel", label: "" }, order, variants: {}, settings, requesterEmail: "b@example.com", earlierAutoChange: true, now: late });
    expect(g.filter((x) => !x.ok).map((x) => x.label)).toEqual(["Ordered 3 hours ago (window 2 hours)", "Refund $120.00 (cap $75.00)", "Request didn't come from the order's email", "Order already had an automatic change"]);
  });

  it("treats a missing window or cap as no limit", () => {
    const g = evaluateGuardrails({ action: { type: "shopify_cancel", label: "" }, order, variants: {}, settings: { ...settings, cancelWindowHours: null, cancelCap: null }, requesterEmail: "a@example.com", earlierAutoChange: false, now: new Date("2027-01-01") });
    expect(allPass(g)).toBe(true);
  });
});

describe("Update the plan", () => {
  const ids = new Set(FALLBACK_CATALOG.map((c) => c[1]));
  it("keeps only catalog products and Free Offer shipping", () => {
    expect(() => sanitizeActions([{ type: "shopify_replacement", label: "x", params: { lineItems: [{ variantId: "gid://nope", quantity: 1 }], shippingTitle: "Free Offer Shipping" } }], [], ids)).toThrow(BadPlanError);
    expect(() => sanitizeActions([{ type: "shopify_order", label: "x", params: { lineItems: [{ variantId: FALLBACK_CATALOG[0][1], quantity: 1 }], shippingTitle: "Express" } }], [], ids)).toThrow(/Free Offer/);
    const [a] = sanitizeActions([{ type: "shopify_order", label: "x", params: { lineItems: [{ variantId: FALLBACK_CATALOG[0][1], quantity: 99 }], shippingTitle: "Free Offer Shipping" } }, { type: "refund_everything", label: "no" }], [], ids);
    expect(a.params!.lineItems).toEqual([{ variantId: FALLBACK_CATALOG[0][1], quantity: 20 }]);
  });

  it("keeps the original order on an order change", () => {
    const [a] = sanitizeActions([{ type: "shopify_cancel", label: "x", params: { orderId: "gid://shopify/Order/999" } }], [{ type: "shopify_cancel", label: "", params: { orderId: "gid://shopify/Order/1" } }], ids);
    expect(a.params!.orderId).toBe("gid://shopify/Order/1");
  });

  it("rewrites the reply and keeps done actions", async () => {
    const t = demoTickets().find((x) => x.id === "demo-sam")!;
    const patch = await replan(demoAsk, { ticket: t, answers: [{ question: t.questions![0], answer: "Plush" }], note: "", catalog: FALLBACK_CATALOG, signature: "--" });
    expect(patch.draft!.body).toMatch(/Plush/);
    expect(patch.lastChange).toBe("Updated: Filled in your answer.");
    await expect(replan(demoAsk, { ticket: t, answers: [], note: "", catalog: FALLBACK_CATALOG, signature: "--" })).rejects.toThrow(/answer or a note/);
  });

  it("finds the JSON in Claude's answer", () => {
    expect(extractJson('Here: ```json\n{"a": "}", "b": {"c": 1}}\n```')).toEqual({ a: "}", b: { c: 1 } });
  });
});

describe("triage", () => {
  it("reads the inbox without category:primary, which matches nothing when Gmail's tabs are off", () => {
    expect(TRIAGE_QUERY).not.toMatch(/category:primary/);
    expect(TRIAGE_QUERY).toMatch(/in:inbox -category:promotions -category:social -category:updates -category:forums/);
  });

  it("makes a ticket from a new customer email and labels the thread", async () => {
    const { db, shop } = await desk();
    const mail = demoInbox();
    const summary = await triage({ db, shopify: () => shop, mail: () => mail, ask: demoAsk });
    expect(summary).toMatch(/^1 new ticket/);
    const t = await get(db, "demo-msg-alex");
    expect(t).toMatchObject({ status: "open", category: "Warranty", customer: { email: "alex@example.com" }, threadId: "demo-thread-alex" });
    expect(t.draft).toMatchObject({ to: "alex@example.com", replyToMessageId: "demo-msg-alex" });
    expect(t.actions!.map((a) => a.type)).toEqual(["gmail_reply", "manual"]);
    expect(mail.labels["demo-thread-alex"]).toEqual([TRIAGED_LABEL]);
    expect(await triage({ db, shopify: () => shop, mail: () => mail, ask: demoAsk })).toMatch(/^0 new tickets/);
  });

  it("moves a real ticket's thread out of Spam on its own", async () => {
    const { db, shop } = await desk();
    const mail = demoInbox();
    mail.threads["demo-thread-alex"][0].labels = ["SPAM"];
    const ask: typeof demoAsk = async (sys, prompt) => {
      const r = (await demoAsk(sys, prompt)) as { actions?: { type: string; label: string }[] };
      return { ...r, actions: [...(r.actions ?? []), { type: "manual", label: "Move thread out of Spam and label Claude-triaged", detail: "Mark it Not spam in Gmail" }] };
    };
    expect(await triage({ db, shopify: () => shop, mail: () => mail, ask })).toMatch(/1 moved out of Spam/);
    expect(mail.unspammed).toEqual(["demo-thread-alex"]);
    const t = await get(db, "demo-msg-alex");
    expect(t.actions!.some((a) => /spam/i.test(a.label))).toBe(false);
    expect(t.facts!.at(-1)).toMatch(/moved it to the inbox/);
  });

  it("attaches the brand logos when Claude says the customer asked for them", async () => {
    const { db, shop } = await desk();
    const mail = demoInbox();
    const files = new MemoryFiles();
    await files.put("brand/web/Avant-logo.png", Buffer.from("w"), "image/png");
    await files.put("brand/print/Avant-logo.pdf", Buffer.from("p"), "application/pdf");
    await files.put("brand/bw/Avant-logo-bw.svg", Buffer.from("k"), "image/svg+xml");
    const ask: typeof demoAsk = async (sys, prompt) => ({ ...((await demoAsk(sys, prompt)) as object), attachLogos: true });
    await triage({ db, shopify: () => shop, mail: () => mail, ask, files: () => files });
    const t = await get(db, "demo-msg-alex");
    expect(t.draft!.attachments!.map((a) => a.path)).toEqual(["brand/web/Avant-logo.png", "brand/print/Avant-logo.pdf", "brand/bw/Avant-logo-bw.svg"]);
  });

  it("makes one ticket from an email that landed in two threads (cc'd to two addresses)", async () => {
    const { db, shop } = await desk();
    const mail = demoInbox();
    const [msg] = mail.threads["demo-thread-alex"];
    msg.messageId = "<abc@mail.example.com>";
    mail.threads["demo-thread-alex-cc"] = [{ ...msg, id: "demo-msg-alex-cc", date: new Date(Date.parse(msg.date) + 20_000).toUTCString() }];
    const summary = await triage({ db, shopify: () => shop, mail: () => mail, ask: demoAsk });
    expect(summary).toMatch(/^1 new ticket.*1 copy of an email already ticketed archived/);
    expect((await readTickets(db)).filter((t) => t.customer?.email === "alex@example.com")).toHaveLength(1);
    expect(mail.archived).toContain("demo-thread-alex-cc");
    expect(await triage({ db, shopify: () => shop, mail: () => mail, ask: demoAsk })).toMatch(/^0 new tickets/);
  });

  it("matches a forwarded copy without a Message-ID by sender and time", () => {
    const t = { id: "a", status: "open", threadId: "t1", receivedAt: "2026-12-11T15:00:00.000Z", customer: { email: "pat@example.com" } } as const;
    const msg = { id: "b", from: "Pat <pat@example.com>", to: "", cc: "", replyTo: "", subject: "Help", labels: [], text: "" };
    expect(sameEmail([t], { ...msg, date: "Fri, 11 Dec 2026 15:02:00 +0000" }, "pat@example.com", "t2")?.id).toBe("a");
    expect(sameEmail([t], { ...msg, date: "Fri, 11 Dec 2026 15:10:00 +0000" }, "pat@example.com", "t2")).toBeUndefined();
    expect(sameEmail([t], { ...msg, date: "Fri, 11 Dec 2026 15:01:00 +0000" }, "pat@example.com", "t1")).toBeUndefined();
  });

  it("leaves wholesale mail in the inbox: no ticket, no Claude call, no label or archive", async () => {
    const { db, shop } = await desk();
    await createRecords(db, "a@x.com", shops, [{ id: "s1", name: "Summit Shop", status: "Active Account", email: "buyer@summitshop.example" }]);
    const mail = demoInbox();
    mail.threads["w1"] = [{ id: "w1m", from: "Jo <buyer@summitshop.example>", to: "brent@avantclimbing.com", cc: "", replyTo: "", subject: "PO 1182 reorder", labels: ["INBOX"], text: "Please send 24 more.", date: "Fri, 11 Dec 2026 15:00:00 +0000" }];
    const asked: string[] = [];
    const ask: typeof demoAsk = async (sys, prompt) => {
      asked.push(prompt);
      return demoAsk(sys, prompt);
    };
    const summary = await triage({ db, shopify: () => shop, mail: () => mail, ask });
    expect(summary, summary).toMatch(/1 wholesale email left in the inbox/);
    expect(asked.some((p) => p.includes("buyer@summitshop.example"))).toBe(false);
    expect(mail.archived).not.toContain("w1");
    expect(mail.labels["w1"]).toBeUndefined();
    expect((await get(db, "w1m")).flags).toEqual([WHOLESALE_FLAG]);
  });

  it("never archives mail Claude calls wholesale, even a \"thanks\" on orders@", async () => {
    const { db, shop } = await desk();
    const mail = demoInbox();
    mail.threads["w2"] = [{ id: "w2m", from: "Lee <lee@gearhut.example>", to: "orders@avantclimbing.com", cc: "", replyTo: "", subject: "Re: wholesale order", labels: ["INBOX", "Orders@"], text: "Got it, thanks!", date: "Fri, 11 Dec 2026 15:00:00 +0000" }];
    const ask: typeof demoAsk = async (sys, prompt) => (prompt.includes("lee@gearhut.example") ? { notCs: true, noReplyNeeded: true, wholesale: true, reason: "retailer" } : demoAsk(sys, prompt));
    const summary = await triage({ db, shopify: () => shop, mail: () => mail, ask });
    expect(summary, summary).toMatch(/1 wholesale email left in the inbox/);
    expect(mail.archived).not.toContain("w2");
    expect((await get(db, "w2m")).flags).toEqual([WHOLESALE_FLAG]);
  });

  it("spots a wholesale account by its Shopify customer tag on its own order", () => {
    const order = (email: string, tags: string[], name = "#20001") => ({ id: "o", name, email, tags: [], customer: { id: "c", displayName: "X", tags } }) as unknown as FoundOrder;
    const p = { sender: "buyer@shop.example", numbers: [], tags: ["wholesale", "wholesale-DDP"], shopEmails: new Set<string>() };
    expect(isWholesaleMail({ ...p, orders: [order("buyer@shop.example", ["Wholesale-DDP"])] })).toBe(true);
    expect(isWholesaleMail({ ...p, orders: [order("buyer@shop.example", ["vip"])] })).toBe(false);
    // Someone else's wholesale order found by a name search doesn't count...
    expect(isWholesaleMail({ ...p, orders: [order("other@x.example", ["wholesale"])] })).toBe(false);
    // ...unless the email names that order.
    expect(isWholesaleMail({ ...p, numbers: ["20001"], orders: [order("other@x.example", ["wholesale"])] })).toBe(true);
    expect(shopAddresses(["A@Shop.example, b@shop.example", "", "n/a"])).toEqual(new Set(["a@shop.example", "b@shop.example"]));
  });

  it("labels and archives a cold pitch, but never a known vendor or a thread Avant wrote in", async () => {
    const { db, shop } = await desk();
    await createRecords(db, "a@x.com", vendors, [{ name: "Harbor Buckle Ltd.", email: "kevin@example.com" }]);
    const mail = demoInbox();
    const base = { from: "Sam <sam@growthco.example>", to: "brent@avantclimbing.com", cc: "", replyTo: "", subject: "Avant on Amazon", labels: ["INBOX"], text: "Let's talk Amazon.", date: "Fri, 11 Dec 2026 15:00:00 +0000" };
    mail.threads = {
      "t-pitch": [{ ...base, id: "p1" }],
      "t-vendor": [{ ...base, id: "p2", from: "Kevin <kevin@example.com>" }],
      "t-ours": [{ ...base, id: "p3a", from: "Brent <brent@avantclimbing.com>" }, { ...base, id: "p3" }],
    };
    const pitch: typeof demoAsk = async () => ({ notCs: true, coldPitch: true, reason: "Amazon agency pitch" });
    const summary = await triage({ db, shopify: () => shop, mail: () => mail, ask: pitch });
    expect(summary, summary).toMatch(/1 cold pitch archived/);
    expect(summary).toMatch(/2 not customer service/);
    expect(mail.archived).toEqual(["t-pitch"]);
    expect(mail.labels["t-pitch"]).toContain("Cold pitch");
    expect((await get(db, "p1")).flags).toEqual(["cold pitch"]);
  });

  it("archives a pitch only when every guard passes", () => {
    const known = knownSenders(["kevin@acme.example", "x@gmail.com"]);
    const msgs = [{ id: "1", from: "a@b.example", to: "", cc: "", replyTo: "", subject: "", labels: ["INBOX"], text: "", date: "" }];
    const p = { coldPitch: true, enabled: true, sender: "a@b.example", msgs, ordersFound: 0, known, hasTicket: false };
    expect(pitchArchivable(p)).toBe(true);
    expect(pitchArchivable({ ...p, enabled: false })).toBe(false);
    expect(pitchArchivable({ ...p, ordersFound: 1 })).toBe(false);
    expect(pitchArchivable({ ...p, sender: "sales@acme.example" })).toBe(false); // vendor's company domain
    expect(pitchArchivable({ ...p, sender: "y@gmail.com", known })).toBe(true); // free mail domains don't count
    expect(pitchArchivable({ ...p, coldPitch: "yes" })).toBe(false);
    expect(csSettingsFrom({}).archivePitches).toBe(true);
    expect(csSettingsFrom({ "cs.archivePitches": "No" }).archivePitches).toBe(false);
  });

  it("archives a thanks on a closed ticket and reopens one on a real follow-up", async () => {
    const { db, shop } = await desk();
    const mail = demoInbox();
    await triage({ db, shopify: () => shop, mail: () => mail, ask: demoAsk });
    await saveTicket(db, "demo-msg-alex", { status: "done", closedAt: "2026-12-10" }, "a@x.com");
    const thread = mail.threads["demo-thread-alex"];
    const reply = (id: string, text: string) => thread.push({ ...thread[0], id, subject: "Re: Rip strip velcro fraying", text });
    mail.labels = {}; // Gmail's search finds the thread again once a new message arrives.

    reply("m-thanks", "Thanks!");
    const thanks: typeof demoAsk = async (s, p) => (p.includes("Thanks!") && p.includes("ALREADY HAS A DESK TICKET (closed)") ? { noReplyNeeded: true, reason: "just thanks" } : demoAsk(s, p));
    expect(await triage({ db, shopify: () => shop, mail: () => mail, ask: thanks })).toMatch(/1 "thanks" reply archived/);
    let t = await get(db, "demo-msg-alex");
    expect(t.status).toBe("done");
    expect(mail.archived).toEqual(["demo-thread-alex"]);
    expect(t.facts!.at(-1)).toMatch(/no reply needed.*archived/);
    expect(await triage({ db, shopify: () => shop, mail: () => mail, ask: thanks })).toBe("0 new tickets, 0 not customer service.");

    reply("m-again", "Actually the new one is fraying too.");
    expect(await triage({ db, shopify: () => shop, mail: () => mail, ask: demoAsk })).toMatch(/1 updated by a new reply/);
    t = await get(db, "demo-msg-alex");
    expect(t.status).toBe("open");
    expect(t.draft?.replyToMessageId).toBe("m-again");
    expect(t.seenMessageIds).toEqual(["m-thanks", "m-again"]);
    expect((await readTickets(db)).filter((x) => x.threadId === "demo-thread-alex").length).toBe(1);
  });

  it("re-checks a thanks that was filed as not CS before replies updated tickets", async () => {
    const { db, shop } = await desk();
    const mail = demoInbox();
    await triage({ db, shopify: () => shop, mail: () => mail, ask: demoAsk });
    await saveTicket(db, "demo-msg-alex", { status: "done", closedAt: "2026-12-10" }, "a@x.com");
    const thread = mail.threads["demo-thread-alex"];
    thread.push({ ...thread[0], id: "m-thanks", subject: "Re: Rip strip velcro fraying", text: "Thanks!" });
    await addTickets(db, [{ id: "m-thanks", status: "done", category: "not CS", title: "Re: Rip strip", threadId: "demo-thread-alex", receivedAt: "2026-12-10T00:00:00Z" }]);
    mail.labels = {};
    const thanks: typeof demoAsk = async (s, p) => (p.includes("ALREADY HAS A DESK TICKET (closed)") ? { noReplyNeeded: true, reason: "thanks" } : demoAsk(s, p));
    expect(await triage({ db, shopify: () => shop, mail: () => mail, ask: thanks })).toMatch(/1 "thanks" reply archived/);
    expect(mail.archived).toEqual(["demo-thread-alex"]);
    expect(await triage({ db, shopify: () => shop, mail: () => mail, ask: thanks })).toBe("0 new tickets, 0 not customer service.");
  });

  it("archives a support@ thanks with no ticket, once", async () => {
    const { db, shop } = await desk();
    const mail = demoInbox();
    const thanks: typeof demoAsk = async () => ({ noReplyNeeded: true, reason: "thanks" });
    expect(await triage({ db, shopify: () => shop, mail: () => mail, ask: thanks })).toMatch(/1 "thanks" reply archived/);
    expect(mail.archived).toEqual(["demo-thread-alex"]);
    mail.labels = {};
    expect(await triage({ db, shopify: () => shop, mail: () => mail, ask: thanks })).toBe("0 new tickets, 0 not customer service.");
  });

  it("drops order changes for orders that aren't the customer's", () => {
    const last = { id: "m1", from: "A <a@example.com>", to: "", cc: "", replyTo: "", subject: "Hi", date: "Thu, 10 Dec 2026 10:00:00 +0000", labels: [], text: "" };
    const t = buildTicket(
      { category: "Order change", title: "x", actions: [{ type: "shopify_cancel", label: "Cancel someone else's order", params: { orderId: "gid://shopify/Order/777" } }] },
      { id: "m1", threadId: "t1", mailbox: "support@avantclimbing.com", last, customerEmail: "a@example.com", orders: [], catalogIds: new Set() },
    ) as Ticket;
    expect(t.actions).toEqual([]);
    expect(t.facts!.join(" ")).toMatch(/isn't this customer's/);
  });

  it("reads the customer's address from a contact form and finds order numbers", () => {
    expect(customerAddress({ id: "1", from: "Shopify <mailer@shopify.com>", to: "", cc: "", replyTo: "", subject: "New customer message on December 10", date: "", labels: [], text: "Name: Pat\nEmail: pat@example.com\nBody: hi" })).toBe("pat@example.com");
    expect(orderNumbers("Re: Order #20412 and order number 9493, call 5551234567")).toEqual(["20412", "9493"]);
  });
});

describe("gmail", () => {
  it("builds a threaded plain-text reply", () => {
    const raw = Buffer.from(rawReply("support@avantclimbing.com", "Avant Climbing", { to: ["a@example.com"], cc: ["orders@avantclimbing.com"], subject: "Re: Hallo é", body: "Hi\n" }, "<abc@mail>"), "base64url").toString();
    expect(raw).toMatch(/^From: Avant Climbing <support@avantclimbing.com>\r\nTo: a@example.com\r\nCc: orders@avantclimbing.com\r\nSubject: =\?UTF-8\?B\?/);
    expect(raw).toContain("In-Reply-To: <abc@mail>\r\nReferences: <abc@mail>");
  });

  it("reads html-only messages as text", () => {
    const data = Buffer.from("<p>Hello&nbsp;there</p><style>x{}</style><br>Bye").toString("base64url");
    expect(messageText({ mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data } }] })).toBe("Hello there\n\nBye");
  });
});
