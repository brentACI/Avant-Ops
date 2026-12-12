import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { addFeedback, checkFeedback, cleanPage, guessKind, readFeedback, updateFeedback } from "@/lib/feedback";
import { FakeSheet } from "./fake-sheet";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

describe("feedback", () => {
  it("checks the type and text", () => {
    expect(checkFeedback("Bug", "Save button spins forever")).toBeNull();
    expect(checkFeedback("Other", "x y z")).toMatch(/Pick/);
    expect(checkFeedback("Feature", " ")).toMatch(/few words/);
  });

  it("reads the type from the words (one button for ideas and bugs)", () => {
    expect(guessKind("Form fails on submit.")).toBe("Bug");
    expect(guessKind("Checkboxes are a strange shape on mobile.")).toBe("Bug");
    expect(guessKind("If I click a submenu for the page I'm on, it doesn't close the menu.")).toBe("Bug");
    expect(guessKind("Add a CSV export to the Vendors page")).toBe("Feature");
    expect(guessKind("Show the PO total on the list")).toBe("Feature");
  });

  it("keeps only the app's own path", () => {
    expect(cleanPage("/po/PO-12?tab=lines#x")).toBe("/po/PO-12");
    expect(cleanPage("https://evil.example/x")).toBe("");
    expect(cleanPage("//evil.example")).toBe("");
  });

  it("logs items as New, newest first, and admins can set a status", async () => {
    const db = new SheetsDb(new FakeSheet({}));
    const a = await addFeedback(db, { kind: "Feature", text: "Phone layout", page: "/", by: "Brent", byEmail: "b@avantclimbing.com" }, new Date("2026-12-11T10:00:00Z"));
    const b = await addFeedback(db, { kind: "Bug", text: "PO print cut off", page: "/po/PO-1", by: "Brent", byEmail: "b@avantclimbing.com" }, new Date("2026-12-11T11:00:00Z"));
    expect(a).toMatch(/^FEAT-/);
    expect(b).toMatch(/^BUG-/);
    let items = await readFeedback(db);
    expect(items.map((i) => [i.kind, i.status])).toEqual([["Bug", "New"], ["Feature", "New"]]);
    expect(await updateFeedback(db, a, "Done", "Shipped in #55")).toBe(true);
    items = await readFeedback(db);
    expect(items.find((i) => i.id === a)).toMatchObject({ status: "Done", note: "Shipped in #55" });
    expect(await updateFeedback(db, "nope", "Done", "")).toBe(false);
  });
});
