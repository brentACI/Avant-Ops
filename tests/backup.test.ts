import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { DB_TABLES, notes } from "@/schema/db";
import { FakeSheet } from "./fake-sheet";
import { backupDue, csvOf, foldersToPrune, MemoryBackupStore, runBackup } from "@/lib/backup";
import { bulkQuery, flatten, shape } from "@/lib/shopify-export";
import type { ShopifyClient } from "@/lib/shopify";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

describe("backup schedule and retention", () => {
  it("is due with no backup yet or after 14 days", () => {
    const now = new Date("2026-12-28T13:00:00Z");
    expect(backupDue(null, now)).toBe(true);
    expect(backupDue("2026-12-14T13:05:00Z", now)).toBe(true); // a few minutes short of 14 days still counts
    expect(backupDue("2026-12-21T13:00:00Z", now)).toBe(false);
  });

  it("keeps the newest copies and never touches other folders", () => {
    const f = (d: string, id = d) => ({ id, name: `Avant HQ backup ${d}` });
    const prune = foldersToPrune([f("2026-01-05"), f("2026-02-02"), { id: "x", name: "Brent's notes" }, f("2026-01-19"), f("2026-03-02")], 2);
    expect(prune.map((p) => p.id).sort()).toEqual(["2026-01-05", "2026-01-19"]);
  });

  it("quotes CSV cells", () => {
    expect(csvOf([["a", 'b "c"', "d,e"], [1, true, ""]])).toBe('a,"b ""c""","d,e"\r\n1,true,\r\n');
  });
});

describe("runBackup", () => {
  it("saves every app table, the Shopify CSVs, and prunes old copies", async () => {
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables(DB_TABLES);
    await db.appendRows(notes, [{ id: "n1", title: "Monthly finances", body: "- [ ] Pay rent", category: "Monthly" }]);
    const store = new MemoryBackupStore();
    for (const d of ["2026-10-05", "2026-10-19", "2026-11-02"]) await store.createFolder("drive", `Avant HQ backup ${d}`);
    const shopify: ShopifyClient = {
      graphql: async <T,>(q: string) =>
        (q.includes("BackupBulkStart") ? { bulkOperationRunQuery: { bulkOperation: { id: "op" }, userErrors: [] } } : { node: { id: "op", status: "COMPLETED", errorCode: null, url: null } }) as T,
    };
    const summary = await runBackup({ db, shopify, store, date: "2026-12-14", keep: 3 });
    expect(summary).toContain('Saved "Avant HQ backup 2026-12-14"');
    expect(summary).toContain(`${DB_TABLES.length} tables`);
    const sheet = store.sheets[0];
    expect(sheet.name).toBe("Avant HQ data 2026-12-14");
    const notesTab = sheet.tabs.find((t) => t.title === notes.tab)!;
    expect(notesTab.rows[0]).toEqual(notes.columns.map((c) => c.header));
    expect(notesTab.rows[1]).toContain("Monthly finances");
    expect(store.csvs.map((c) => c.name)).toEqual(["products", "customers", "orders", "order lines", "inventory"].map((n) => `Shopify ${n} 2026-12-14.csv`));
    expect(store.folders.filter((f) => f.trashed).map((f) => f.name)).toEqual(["Avant HQ backup 2026-10-05"]);
  });

  it("says how to set up the Shared drive when it's missing", async () => {
    const db = new SheetsDb(new FakeSheet({}));
    await expect(runBackup({ db, shopify: null, store: new MemoryBackupStore(false), date: "2026-12-14" })).rejects.toThrow(/Shared drive/);
  });
});

describe("Shopify export", () => {
  it("joins bulk child lines to their parents", () => {
    const products = shape("products", [
      { id: "gid://shopify/Product/1", title: "Rip-Strip", tags: ["rope", "protect"] },
      { id: "gid://shopify/ProductVariant/11", sku: "1016", price: "24.00", inventoryItem: { unitCost: { amount: "6.10" } }, __parentId: "gid://shopify/Product/1" },
      { id: "gid://shopify/Product/2", title: "No variants" },
    ])[0].rows;
    expect(products[0]).toEqual(expect.arrayContaining(["product.title", "product.tags", "variant.sku", "variant.inventoryItem.unitCost.amount"]));
    const col = (h: string) => products[0].indexOf(h);
    expect(products[1][col("variant.sku")]).toBe("1016");
    expect(products[1][col("product.tags")]).toBe("rope; protect");
    expect(products[2][col("product.title")]).toBe("No variants");
    const [orders, lines] = shape("orders", [
      { id: "gid://shopify/Order/5", name: "#20001", totalPriceSet: { shopMoney: { amount: "50.00", currencyCode: "USD" } } },
      { id: "gid://shopify/LineItem/9", sku: "1013", quantity: 2, __parentId: "gid://shopify/Order/5" },
    ]);
    expect(orders.rows[1]).toContain("50.00");
    expect(lines.rows[1].slice(0, 2)).toEqual(["gid://shopify/Order/5", "#20001"]);
    expect(flatten({ quantities: [{ name: "available", quantity: 3 }] })).toEqual({ "quantities.available": 3 });
  });

  it("waits for the bulk operation and reads its JSONL", async () => {
    let polls = 0;
    const client: ShopifyClient = {
      graphql: async <T,>(q: string) =>
        (q.includes("BackupBulkStart")
          ? { bulkOperationRunQuery: { bulkOperation: { id: "op" }, userErrors: [] } }
          : { node: { id: "op", status: ++polls < 3 ? "RUNNING" : "COMPLETED", errorCode: null, url: "https://example/x.jsonl" } }) as T,
    };
    const lines = await bulkQuery(client, "{ x }", { sleep: async () => undefined, fetchText: async () => '{"id":"a"}\n{"id":"b"}\n' });
    expect(lines).toEqual([{ id: "a" }, { id: "b" }]);
    expect(polls).toBe(3);
  });
});
