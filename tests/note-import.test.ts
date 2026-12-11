import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { DB_TABLES, notes } from "@/schema/db";
import { FakeSheet } from "./fake-sheet";
import { addNotes, parseNotes } from "@/lib/note-import";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

const file = JSON.stringify([
  { id: "monthly-finances", title: "Monthly finances", category: "Checklist", assignedRole: "Admin", repeats: "Monthly", body: "- [ ] Categorize expenses" },
  { title: "VAT rules", category: "Nope", assignedRole: "Boss", body: "text" },
  { title: "  " },
]);

describe("notes import", () => {
  it("parses notes, falling back for unknown values", () => {
    const [a, b, c] = parseNotes(file);
    expect(a).toMatchObject({ id: "monthly-finances", category: "Checklist", assignedRole: "Admin", repeats: "Monthly" });
    expect(b).toMatchObject({ title: "VAT rules", category: "Other", assignedRole: null, repeats: null });
    expect(c).toBeUndefined();
  });

  it("adds new notes once", async () => {
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables(DB_TABLES);
    expect(await addNotes(db, "a@x.com", file)).toEqual({ added: 2, skipped: 0 });
    expect(await addNotes(db, "a@x.com", file)).toEqual({ added: 0, skipped: 2 });
    const rows = await db.readTable(notes);
    expect(rows.map((r) => r.values.title)).toEqual(["Monthly finances", "VAT rules"]);
  });
});
