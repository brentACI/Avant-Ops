import { beforeEach, describe, expect, it } from "vitest";
import { addDays, canonicalShopStatus, countryCode, isEuShop, isFollowUpDue, parseSampleKit, parseShopImport, sampleAddress } from "@/lib/sales";
import { defaultShopOrder as order } from "@/lib/sales";
import { sendSampleBox, customerByEmail } from "@/lib/sales-shopify";
import { demoShopify } from "@/lib/demo-shopify";
import { slugify } from "@/lib/migrate";
import { SHOP_STATUSES } from "@/schema/db";

describe("sales helpers", () => {
  it("parses the sample kit", () => {
    expect(parseSampleKit("1013 × 2\n1028-RED x 2\nINSERT-WHSL-INVT-1\n\n1016 3")).toEqual({
      items: [{ sku: "1013", qty: 2 }, { sku: "1028-RED", qty: 2 }, { sku: "INSERT-WHSL-INVT-1", qty: 1 }, { sku: "1016", qty: 3 }],
      problems: [],
    });
    expect(parseSampleKit("two of 1013").problems).toHaveLength(1);
  });

  it("finds follow-ups due, except for settled shops", () => {
    expect(isFollowUpDue({ followUp: "2026-12-10", status: "Cold Email Sent" }, "2026-12-11")).toBe(true);
    expect(isFollowUpDue({ followUp: "2026-12-11", status: "Cold Email Sent" }, "2026-12-11")).toBe(true);
    expect(isFollowUpDue({ followUp: "2026-12-12", status: "Cold Email Sent" }, "2026-12-11")).toBe(false);
    expect(isFollowUpDue({ followUp: "2026-12-01", status: "Active Account" }, "2026-12-11")).toBe(false);
    expect(addDays("2026-12-25", 14)).toBe("2027-01-08");
  });

  it("knows countries and the EU", () => {
    expect(countryCode("Germany")).toBe("DE");
    expect(countryCode("United States")).toBe("US");
    expect(countryCode("UK")).toBe("GB");
    expect(countryCode("Narnia")).toBeNull();
    expect(isEuShop({ country: "Netherlands" })).toBe(true);
    expect(isEuShop({ country: "United Kingdom", region: "EU" })).toBe(false);
  });

  it("builds the ship-to address and says what's missing", () => {
    const ok = sampleAddress({ name: "Crag Supply", buyer: "Jamie Lee", street: "1 Main", city: "Slade", state: "Kentucky", postalCode: "40376", country: "United States" });
    expect(ok.address).toMatchObject({ company: "Crag Supply", firstName: "Jamie", lastName: "Lee", provinceCode: "KY", countryCode: "US" });
    expect(sampleAddress({ name: "X", street: "1 Main", city: "Berlin", postalCode: "10115", country: "Germany" }).address).toMatchObject({ firstName: "Attn:", lastName: "Climbing Buyer", countryCode: "DE" });
    expect(sampleAddress({ name: "X", city: "Boulder", country: "United States" }).missing).toEqual(["street address", "state / province", "postal code"]);
  });

  it("maps the old sheet's statuses", () => {
    expect(canonicalShopStatus("Active – Onboarding (0 Orders)")).toBe("Onboarding");
    expect(canonicalShopStatus("Closed - Brick & Mortar")).toBe("Closed");
    expect(canonicalShopStatus("Active Account")).toBe("Active Account");
    expect(canonicalShopStatus("")).toBe("Not Contacted");
  });

  it("imports the outreach JSON", () => {
    const rows = parseShopImport(
      [
        { region: "US", name: "Miguel's Rock Climbing Shop", tier: "1", status: "Sample Box Sent", lastTouch: "2026-10-01", sampleYes: "Yes", totalOrders: 0, postalCode: "40376" },
        { region: "EU", name: "Miguel's Rock Climbing Shop", tier: "Tier 2", status: "Active – Onboarding (0 Orders)" },
        { name: "" },
      ],
      slugify,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: "miguel-s-rock-climbing-shop", status: "Sample Box Sent", sampleSent: "2026-10-01", tier: "1" });
    expect(rows[1]).toMatchObject({ id: "miguel-s-rock-climbing-shop-2", status: "Onboarding", tier: "2", region: "EU" });
    for (const r of rows) expect(SHOP_STATUSES).toContain(r.status);
  });
});

describe("sample box", () => {
  const shop = { id: "bergsport", name: "Bergsport Hall", street: "Hauptstraße 5", city: "Pottenstein", postalCode: "91278", country: "Germany" };
  const settings = { "sales.sampleKit": "1013 × 2\nINSERT-WHSL-INVT-1 × 1", "sales.sampleCustomer": "owner@example.com" };

  it("creates a $0 order for the kit, tagged NL for EU shops, under the sample customer", async () => {
    const store = demoShopify();
    const drafts: string[] = [];
    const r = await sendSampleBox(store, shop, settings, async (id) => void drafts.push(id));
    expect(r.orderName).toBeTruthy();
    expect(drafts).toHaveLength(1);
    const input = store.desk.created.at(-1)!.input as Record<string, unknown>;
    expect(input.appliedDiscount).toMatchObject({ title: "Wholesale Sample - Bergsport Hall", value: 100 });
    expect(input.tags).toEqual(["Wholesale Sample", "NL Fulfillment"]);
    expect(input.lineItems).toEqual([{ variantId: "gid://shopify/ProductVariant/demo-1013", quantity: 2 }, { variantId: "gid://shopify/ProductVariant/demo-INSERT-WHSL-INVT-1", quantity: 1 }]);
    expect(input.purchasingEntity).toEqual({ customerId: "gid://shopify/Customer/demo-owner" });
    expect(input.email).toBe("owner@example.com");
  });

  it("never sends a sample box without the one sample customer, so shops get no Shopify emails", async () => {
    const store = demoShopify();
    await expect(sendSampleBox(store, shop, { ...settings, "sales.sampleCustomer": "" }, async () => {})).rejects.toThrow(/sample customer email/);
    await expect(sendSampleBox(store, shop, { ...settings, "sales.sampleCustomer": "nobody@example.org" }, async () => {})).rejects.toThrow(/No Shopify customer/);
    expect(store.desk.created).toHaveLength(0);
  });

  it("refuses without an address, and finishes a saved draft without making a new one", async () => {
    const store = demoShopify();
    await expect(sendSampleBox(store, { name: "X" }, settings, async () => {})).rejects.toThrow(/street address/);
    const before = store.desk.created.length;
    await sendSampleBox(store, { ...shop, sampleDraftId: "gid://shopify/DraftOrder/1" }, settings, async () => {});
    expect(store.desk.created.length).toBe(before);
  });

  it("reads a customer's orders and spend", async () => {
    expect(await customerByEmail(demoShopify(), "Orders@SummitGear.example")).toMatchObject({ orders: 12, spent: 8450 });
    expect(await customerByEmail(demoShopify(), "nobody@example.org")).toBeNull();
  });
});

describe("VAT export", () => {
  it("builds the old sheet's rows, totals and edge cases", async () => {
    const { buildVatExport, vatCsv, invoiceFromEvents, monthRange, previousMonth } = await import("@/lib/vat");
    expect(monthRange("2026-11").start.toISOString()).toBe("2026-10-31T23:00:00.000Z");
    expect(monthRange("2026-11").end.toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(monthRange("2026-03").end.toISOString()).toBe("2026-03-31T22:00:00.000Z");
    expect(previousMonth(new Date("2026-12-11T12:00:00Z"))).toBe("2026-11");
    expect(previousMonth(new Date("2027-01-01T00:30:00Z"))).toBe("2026-12"); // Jan 1 in Amsterdam already
    expect(invoiceFromEvents([{ message: 'VAT invoice <a href="x/vat_invoice_INV-DE-497.pdf">INV-DE-497</a> was generated for this order.', createdAt: "2026-11-03T00:33:38Z" }])).toEqual({ number: "INV-DE-497", at: "2026-11-03T00:33:38Z" });
    const base = { createdAt: "2026-11-03T00:33:34Z", displayFinancialStatus: "PAID", cancelledAt: null, presentmentCurrencyCode: "EUR", taxLines: [{ rate: 0.2 }], billingAddress: { countryCodeV2: "AT" }, shippingAddress: { countryCodeV2: "AT" }, purchasingEntity: { __typename: "Customer" }, localizedFields: { nodes: [] } };
    const ev = (n: string) => ({ nodes: [{ message: `VAT invoice <a>${n}</a> was generated for this order.`, createdAt: "2026-11-03T00:33:38Z" }] });
    const x = buildVatExport(
      [
        { ...base, id: "1", name: "#19448", totalPriceSet: { presentmentMoney: { amount: "142.8" } }, totalTaxSet: { presentmentMoney: { amount: "23.8" } }, events: ev("INV-AT-242") },
        { ...base, id: "2", name: "#19449", totalPriceSet: { presentmentMoney: { amount: "50" } }, totalTaxSet: null, shippingAddress: { countryCodeV2: "NO" }, events: { nodes: [] } },
        { ...base, id: "3", name: "#19450", displayFinancialStatus: "PENDING", totalPriceSet: { presentmentMoney: { amount: "10" } }, totalTaxSet: null, events: ev("INV-AT-243") },
      ],
      "2026-11",
    );
    expect(x.rows).toEqual([["INV-AT-242", "2026-11-03", "#19448", "EUR", 142.8, 23.8, "20.00%", 119, "AT", "AT", "No", ""]]);
    expect(x.noInvoice).toEqual(["#19449 (NO)"]);
    expect(x.skipped).toEqual(["#19450 (pending)"]);
    const csv = vatCsv(x, new Date("2026-12-01T11:40:00Z"));
    expect(csv.split("\r\n")[0]).toBe("Avant Order Export - NL Fulfilled,,,,,,,,,,,");
    expect(csv).toContain("Report Period: November 2026");
    expect(csv).toContain("TOTALS,,1 orders,,142.8,23.8,,119,,,,");
  });
});

describe("jobs", () => {
  beforeEach(() => {
    process.env.AVANT_OPS_DB_SHEET_ID = "db";
  });
  it("marks a delivered sample box and makes the follow-up due", async () => {
    const { SheetsDb } = await import("@/lib/sheets");
    const { FakeSheet } = await import("./fake-sheet");
    const { DB_TABLES, shops } = await import("@/schema/db");
    const { createRecords } = await import("@/lib/records");
    const { trackSamples, DELIVERED_ACTION } = await import("@/lib/jobs/sales-samples");
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables(DB_TABLES);
    await createRecords(db, "a@x.com", shops, [
      { id: "a", name: "A", status: "Sample Box Sent", sampleOrder: "#1", sampleOrderId: "gid://shopify/Order/1" },
      { id: "b", name: "B", status: "Cold Email Sent" },
    ]);
    expect(await trackSamples(db, demoShopify())).toMatch(/1 newly delivered/);
    const a = (await db.readTable(shops)).find((r) => r.values.id === "a")!.values;
    expect(a.sampleStatus).toBe("Delivered");
    expect(a.nextAction).toBe(DELIVERED_ACTION);
    expect(a.sampleDelivered).toBeTruthy();
    expect(a.followUp).toBeTruthy();
    expect(await trackSamples(db, demoShopify())).toBe("No sample boxes on the way.");
  });

  it("syncs the Wholesale tab with Shopify customers", async () => {
    const { SheetsDb } = await import("@/lib/sheets");
    const { FakeSheet } = await import("./fake-sheet");
    const { DB_TABLES, shops } = await import("@/schema/db");
    const { createRecords } = await import("@/lib/records");
    const { syncWholesale } = await import("@/lib/jobs/wholesale-sync");
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables(DB_TABLES);
    await createRecords(db, "a@x.com", shops, [
      { id: "summit", name: "Summit Gear Co.", status: "Interested - Warm", email: "Orders@SummitGear.example" },
      { id: "granite", name: "Granite Sports", status: "Sample Box Sent", email: "granite@example.org" },
      { id: "crag", name: "Crag Supply", status: "Cold Email Sent" },
    ]);
    const summary = await syncWholesale(db, demoShopify());
    expect(summary).toMatch(/2 wholesale customers in Shopify, 2 of 3 shops linked, .*1 marked Active Account, 1 added from Shopify \(Alpinhaus Innsbruck\)/);
    const rows = new Map((await db.readTable(shops)).map((r) => [r.values.id, r.values]));
    expect(rows.get("summit")).toMatchObject({ status: "Active Account", shopifyCustomerId: "gid://shopify/Customer/demo-summit", totalOrders: 13, totalSpent: 9120 });
    // Found by email but not tagged wholesale: totals only, status unchanged.
    expect(rows.get("granite")).toMatchObject({ status: "Sample Box Sent", shopifyCustomerId: "gid://shopify/Customer/demo-granite", totalOrders: 0 });
    expect(rows.get("alpinhaus-innsbruck")).toMatchObject({ name: "Alpinhaus Innsbruck", region: "EU", status: "Active Account", buyer: "Mia Berger", email: "einkauf@alpinhaus.example", country: "Austria" });
    // Running again adds nothing new.
    expect(await syncWholesale(db, demoShopify())).not.toMatch(/added/);
    expect((await db.readTable(shops)).length).toBe(4);
  });

  it("emails the VAT CSV once, with CC", async () => {
    const { SheetsDb } = await import("@/lib/sheets");
    const { FakeSheet } = await import("./fake-sheet");
    const { DB_TABLES } = await import("@/schema/db");
    const { setSetting, readSettings } = await import("@/lib/records");
    const { MemoryMailer } = await import("@/lib/mail");
    const { vatExportJob, vatDone } = await import("@/lib/jobs/vat-export");
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables(DB_TABLES);
    const now = new Date("2026-12-02T08:00:00Z");
    const mailer = new MemoryMailer();
    expect(await vatExportJob(db, demoShopify(), mailer, now)).toMatch(/not emailed/);
    expect(await vatDone(db, now)).toBe(false);
    await setSetting(db, "a@x.com", "vat.to", "owner@example.com", "", (await readSettings(db)).records);
    await setSetting(db, "a@x.com", "vat.cc", "broker@example.org", "", (await readSettings(db)).records);
    expect(await vatExportJob(db, demoShopify(), mailer, now)).toMatch(/2 orders, 1 without a VAT invoice.*emailed to owner@example.com, broker@example.org/);
    expect(mailer.sent[0].attachments?.[0].filename).toBe("Avant VAT export 2026-11 (NL fulfilled).csv");
    expect(String(mailer.sent[0].attachments?.[0].content)).toContain("INV-DE-456");
    expect(await vatDone(db, now)).toBe(true);
  });
});

describe("wholesale default order", () => {
  it("puts active accounts first by spend, then leads by tier and name", () => {
    const rows = [
      { name: "Zed", status: "Cold Email Sent", tier: "1" },
      { name: "Big", status: "Active Account", totalSpent: 900 },
      { name: "alpha", status: "Not Contacted", tier: "2" },
      { name: "Abe", status: "Follow-Up Sent", tier: "1" },
      { name: "Small", status: "Active Account", totalSpent: 100 },
      { name: "NoTier", status: "Not Contacted", tier: "" },
    ];
    expect([...rows].sort(order).map((r) => r.name)).toEqual(["Big", "Small", "Abe", "Zed", "alpha", "NoTier"]);
  });
});
