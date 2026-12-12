import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { addFeedback, readFeedback } from "@/lib/feedback";
import { changeLog, DB_TABLES, inventoryInputs, notes, productIssues, shops, vendors } from "@/schema/db";
import { FakeSheet } from "./fake-sheet";
import { demoShopify } from "@/lib/demo-shopify";
import { demoAsk } from "@/lib/cs/demo";
import { MemoryDesk } from "@/lib/cs/gmail";
import type { DeskDeps } from "@/lib/cs/run";
import { handleMcp } from "@/lib/mcp/server";
import type { ToolContext } from "@/lib/mcp/tools";
import type { Permission } from "@/lib/access";
import type { Role } from "@/schema/db";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

async function ctx(perms: Permission[], roles: Role[] = ["Sales"]): Promise<ToolContext & { db: SheetsDb }> {
  const db = new SheetsDb(new FakeSheet({}));
  await db.ensureTables(DB_TABLES);
  const shop = demoShopify();
  const mail = new MemoryDesk();
  const deps: DeskDeps = { db, shopify: () => shop, mail: () => mail };
  return { db, deps, user: { email: "brent@avantclimbing.com", roles, can: (p) => perms.includes(p) }, ask: demoAsk, checkInbox: async () => ({ ok: true, summary: "0 new" }) };
}
const call = async (c: ToolContext, name: string, args: Record<string, unknown> = {}) => {
  const r = (await handleMcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, c)) as { result: { content: { text: string }[]; isError: boolean } };
  return { text: r.result.content[0].text, isError: r.result.isError };
};
const names = async (c: ToolContext) => ((await handleMcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }, c)) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);

describe("connector section tools", () => {
  it("lets admins set feedback status and note, and nobody else", async () => {
    const c = await ctx(["home", "users"], ["Admin"]);
    const id = await addFeedback(c.db, { kind: "Bug", text: "Ticks are tall on phones", page: "/notes", by: "Brent", byEmail: "brent@avantclimbing.com" });
    expect((await call(c, "list_sections")).text).toContain("feedback (read, change)");
    const up = await call(c, "update_record", { section: "feedback", id, changes: { status: "Done", note: "Fixed in PR 173." } });
    expect(up.text).toContain(`Saved ${id}: Done`);
    expect((await readFeedback(c.db))[0]).toMatchObject({ status: "Done", note: "Fixed in PR 173." });
    expect((await call(c, "add_records", { section: "feedback", records: [{ text: "x" }] })).text).toMatch(/\+ button/);
    const other = await ctx(["home", "products.view"]);
    expect((await call(other, "find_records", { section: "feedback" })).text).toMatch(/can't open feedback/);
  });

  it("offers the section tools to any signed-in role, and only the sections that role can open", async () => {
    const c = await ctx(["home", "outreach.view", "products.view"]);
    expect(await names(c)).toEqual(["list_sections", "describe_section", "find_records", "get_record", "update_record", "add_records"]);
    const list = (await call(c, "list_sections")).text;
    expect(list).toContain("wholesale_shops (read)");
    expect(list).toContain("products (read)");
    expect(list).not.toContain("bills");
    expect((await call(c, "find_records", { section: "bills" })).text).toMatch(/can't open bills/);
    expect((await call(c, "find_records", { section: "nope" })).isError).toBe(true);
  });

  it("adds shops (skipping names already listed), finds and changes them, logged under the person", async () => {
    const c = await ctx(["home", "outreach.view", "outreach.edit"]);
    const add = await call(c, "add_records", {
      section: "wholesale_shops",
      records: [
        { name: "Goma II", region: "EU", tier: "1", city: "Cornudella de Montsant", country: "Spain" },
        { name: "Bächli Bergsport AG", region: "Intl (Non-EU)", tier: "2" },
        { name: "Bad Shop", tier: "7" },
      ],
    });
    expect(add.text).toContain("Added 2");
    expect(add.text).toContain("goma-ii");
    expect(add.text).toMatch(/Bad Shop: .*Priority Tier/);
    const again = await call(c, "add_records", { section: "wholesale_shops", records: [{ name: "goma ii" }] });
    expect(again.text).toContain("Already in the list, skipped: goma ii");

    const rows = await c.db.readTable(shops);
    expect(rows).toHaveLength(2);
    expect(rows[0].values.status).toBe("Not Contacted");
    expect(rows[0].values.updatedBy).toBe("brent@avantclimbing.com");

    const found = await call(c, "find_records", { section: "wholesale_shops", where: { region: "EU" }, fields: ["name", "status"] });
    expect(found.text).toMatch(/^1 matching of 2/);
    expect(found.text).toContain("Goma II\tNot Contacted");

    const up = await call(c, "update_record", { section: "wholesale_shops", id: "goma-ii", changes: { status: "Cold Email Sent", followUp: "2026-12-18" }, add_note: "Sent the intro email" });
    expect(up.text).toMatch(/Saved 3 changes to goma-ii/);
    const goma = (await c.db.readTable(shops)).find((r) => r.values.id === "goma-ii")!;
    expect(goma.values.status).toBe("Cold Email Sent");
    expect(String(goma.values.notes)).toMatch(/^\d{4}-\d{2}-\d{2} brent: Sent the intro email/);
    expect((await c.db.readTable(changeLog)).some((r) => r.values.recordId === "goma-ii" && r.values.field && r.values.user === "brent@avantclimbing.com")).toBe(true);

    expect((await call(c, "update_record", { section: "wholesale_shops", id: "goma-ii", changes: { status: "Sleeping" } })).text).toMatch(/must be one of/);
    expect((await call(c, "update_record", { section: "wholesale_shops", id: "goma-ii", changes: { totalSpent: 5 } })).text).toMatch(/can't be changed here/);
    expect((await call(c, "get_record", { section: "wholesale_shops", id: "goma-ii" })).text).toContain("Outreach Status (status): Cold Email Sent");
  });

  it("refuses changes without Edit access, and keeps role-locked Team Notes out of reach", async () => {
    const viewer = await ctx(["home", "outreach.view"]);
    expect((await call(viewer, "add_records", { section: "wholesale_shops", records: [{ name: "X" }] })).text).toMatch(/can't add/);

    const c = await ctx(["home", "notes.view", "notes.edit"], ["Sales"]);
    await c.db.appendRows(notes, [
      { id: "finance-close", title: "Finance close", category: "Checklist", body: "secret", assignedRole: "Finance" },
      { id: "brand", title: "Brand", category: "Brand", body: "colors" },
    ]);
    const found = await call(c, "find_records", { section: "team_notes" });
    expect(found.text).toMatch(/^1 matching of 1/);
    expect((await call(c, "update_record", { section: "team_notes", id: "finance-close", changes: { body: "x" } })).text).toMatch(/No record/);
    expect((await call(c, "update_record", { section: "team_notes", id: "brand", changes: { body: "new colors" } })).text).toMatch(/Saved 1 change/);
  });

  it("adds product issues and comments, and closing an issue stamps the date", async () => {
    const c = await ctx(["home", "products.view", "products.edit"], ["Purchasing & product"]);
    await c.db.appendRows(DB_TABLES.find((t) => t.name === "Products")!, [{ sku: "1001-RS1", name: "Rip-Strip", status: "Active" }]);
    const add = await call(c, "add_records", { section: "product_issues", records: [{ sku: "1001-RS1", title: "Stitching frays", priority: "Monitor" }] });
    expect(add.text).toContain("(I-1)");
    expect((await call(c, "add_records", { section: "issue_comments", records: [{ issueId: "I-1", text: "Seen on 3 returns" }] })).text).toContain("Added 1 comment");
    await call(c, "update_record", { section: "product_issues", id: "I-1", changes: { status: "Done" } });
    const issue = (await c.db.readTable(productIssues))[0];
    expect(issue.values.status).toBe("Done");
    expect(issue.values.closedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("sets inventory inputs by SKU, making the row when it's missing", async () => {
    const c = await ctx(["home", "inventory.view", "inventory.edit"], ["Purchasing & product"]);
    expect((await call(c, "update_record", { section: "inventory_inputs", id: "1004-SP1", changes: { orderMultiple: 1 } })).text).toContain("new inventory inputs row");
    expect((await call(c, "update_record", { section: "inventory_inputs", id: "1004-SP1", changes: { usPreBooks: "12" } })).text).toContain("Saved usPreBooks");
    const row = (await c.db.readTable(inventoryInputs))[0];
    expect(row.values).toMatchObject({ sku: "1004-SP1", orderMultiple: 1, usPreBooks: 12 });
    expect((await call(c, "update_record", { section: "inventory_inputs", id: "1004-SP1", changes: { orderMultiple: -2 } })).text).toMatch(/whole number/);
  });

  it("adds a vendor with its name", async () => {
    const c = await ctx(["home", "vendors.view", "vendors.edit"], ["Purchasing & product"]);
    const r = await call(c, "add_records", { section: "vendors", records: [{ name: "Acme Webbing" }] });
    expect(r.text).toContain("Added 1 to vendors: Acme Webbing");
    expect((await c.db.readTable(vendors))[0].values.name).toBe("Acme Webbing");
  });
});
