import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { DB_TABLES, productNotes } from "@/schema/db";
import { FakeSheet } from "./fake-sheet";
import { addImportedNotes, groupChecklist, addProductNote, canChangeNote, editProductNote, parseProductNotes, readProductNotes, skuFamily, summarize } from "@/lib/product-notes";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

describe("product developer notes", () => {
  it("groups colors and spare parts into one family", () => {
    expect(skuFamily("1026-BLK")).toBe("1026");
    expect(skuFamily("1010-G2-SP1")).toBe("1010");
    expect(skuFamily("1029")).toBe("1029");
    expect(skuFamily("SHRT-CRW-01-L")).toBe("SHRT-CRW-01-L");
  });

  it("adds signed notes and lists them newest first", async () => {
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables(DB_TABLES);
    await addImportedNotes(db, parseProductNotes(JSON.stringify([{ sku: "1026-RED", topic: "Quote", at: "2026-07-27", by: "Brent", text: "Screws $0.035" }])));
    await addProductNote(db, { family: "1026", topic: "Bogus", by: "Mantas", byEmail: "mantas@avantclimbing.com", text: "Samples arrived" });
    const rows = await readProductNotes(db, "1026");
    expect(rows.map((r) => [r.values.by, r.values.topic, r.values.text])).toEqual([
      ["Mantas", "Note", "Samples arrived"],
      ["Brent", "Quote", "Screws $0.035"],
    ]);
    expect(summarize(rows).get("1026")).toMatchObject({ count: 2, lastBy: "Mantas" });
  });

  it("lets only the author (or an admin) edit a note", async () => {
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables(DB_TABLES);
    await addProductNote(db, { family: "1029", topic: "Testing", by: "Mantas", byEmail: "mantas@avantclimbing.com", text: "1.3 kg" });
    const [note] = await readProductNotes(db, "1029");
    const id = String(note.values.id);
    expect(canChangeNote(note.values, "brent@avantclimbing.com", false)).toBe(false);
    expect(await editProductNote(db, { email: "other@avantclimbing.com", isAdmin: false }, id, { text: "x", topic: "Note" })).toMatch(/author/);
    expect(await editProductNote(db, { email: "MANTAS@avantclimbing.com", isAdmin: false }, id, { text: "1.4 kg", topic: "Testing" })).toBeNull();
    const [after] = await readProductNotes(db, "1029");
    expect(after.values.text).toBe("1.4 kg");
    expect(after.values.editedAt).toBeTruthy();
  });

  it("imports a notes file once", async () => {
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables(DB_TABLES);
    const file = JSON.stringify([
      { sku: "1026", topic: "Timeline", at: "2026-12-11", by: "Brent", text: "Ship in January" },
      { family: "1031", topic: "Quote", at: "2026-11-30", text: "500 sets at $1.10" },
      { sku: "1027", text: "" },
    ]);
    const rows = parseProductNotes(file);
    expect(rows.map((r) => r.family)).toEqual(["1026", "1031"]);
    expect(await addImportedNotes(db, rows)).toEqual({ added: rows.length, skipped: 0 });
    expect(await addImportedNotes(db, rows)).toEqual({ added: 0, skipped: rows.length });
    expect((await db.readTable(productNotes)).length).toBe(rows.length);
  });
});

describe("launch groups", () => {
  const rows = [
    { sku: "1026-BLK", launchGroup: "1026 launch", launchChecklist: "" },
    { sku: "1026-RED", launchGroup: "1026 Launch ", launchChecklist: "- [x] Photos" },
    { sku: "1012-G2-TEAL", launchGroup: "", launchChecklist: "" },
    { sku: "1012-G2-GREY", launchGroup: null, launchChecklist: "" },
  ];
  it("shares one checklist within a launch group", () => {
    expect(groupChecklist(rows, "1026-BLK", "- [ ] Photos")).toEqual({ body: "- [x] Photos", siblings: ["1026-RED"] });
  });
  it("a blank group means the product has its own", () => {
    expect(groupChecklist(rows, "1012-G2-TEAL", "- [ ] Photos")).toEqual({ body: "- [ ] Photos", siblings: [] });
  });
});

describe("product note photos, long notes and export", async () => {
  const { notePreview, notesMarkdown, notePhotos, photoFileName, addProductNote, editProductNote } = await import("@/lib/product-notes");
  const { validPath } = await import("@/lib/files");
  const { SheetsDb } = await import("@/lib/sheets");
  const { MemorySheet } = await import("@/lib/memory-sheet");

  it("folds long notes and keeps short ones whole", () => {
    expect(notePreview("short")).toBeNull();
    const long = Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n");
    expect(notePreview(long)).toBe(Array.from({ length: 8 }, (_, i) => `line ${i}`).join("\n") + "…");
    expect(notePreview("word ".repeat(200))!.length).toBeLessThanOrEqual(601);
  });

  it("stores photo paths on the note, removes them on edit, and exports Markdown with photo links", async () => {
    process.env.AVANT_OPS_DB_SHEET_ID = "db";
    const db = new SheetsDb(new MemorySheet({}));
    const id = await addProductNote(db, { id: "PN-1", family: "1026", topic: "Prototyping", by: "Brent", byEmail: "b@x.com", text: "Proto v2", photos: ["notes/PN-1/a-1-IMG.jpg", "notes/PN-1/a-2-IMG.jpg"] });
    expect(validPath("notes/PN-1/a-1-IMG.jpg")).toBe(true);
    const { productNotes } = await import("@/schema/db");
    let [row] = await db.readTable(productNotes);
    expect(notePhotos(row.values)).toHaveLength(2);
    expect(await editProductNote(db, { email: "b@x.com", isAdmin: false }, id, { text: "Proto v2", topic: "Prototyping", removePhotos: ["notes/PN-1/a-1-IMG.jpg"] })).toBeNull();
    [row] = await db.readTable(productNotes);
    expect(notePhotos(row.values)).toEqual(["notes/PN-1/a-2-IMG.jpg"]);
    const md = notesMarkdown("1026", ["LRS"], [row.values], new Date("2026-12-12T00:00:00Z"));
    expect(md).toContain("# Product notes: 1026 (LRS)");
    expect(md).toContain("Prototyping · Brent");
    expect(md).toContain(`](photos/${photoFileName("notes/PN-1/a-2-IMG.jpg")})`);
  });
});
