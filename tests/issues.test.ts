import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { DB_TABLES, productIssues } from "@/schema/db";
import { FakeSheet } from "./fake-sheet";
import { addIssues, nextIssueId, parseTrello, parseTrelloBoard, readComments } from "@/lib/issues";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

const board = JSON.stringify({
  lists: [{ id: "L1", name: "1016 - Rip Strip Rope Protect" }, { id: "L2", name: "1024 - Hyrdo-Hauler Waterbottle Sleeve" }],
  cards: [
    { id: "68c443ca70efe7944f119158", idShort: 5, name: "Loose threads ", desc: "Edges fray", closed: false, idList: "L1", shortUrl: "https://trello.com/c/a", labels: [{ name: "Fix ASAP" }, { name: "" }], attachments: [{ name: "photo.jpg", url: "https://trello.com/x.jpg" }] },
    { id: "68c443ca70efe7944f119159", idShort: 9, name: "Add hang hole", closed: true, idList: "L2", shortUrl: "https://trello.com/c/b", labels: [], dateLastActivity: "2026-08-10T10:00:00Z" },
  ],
  actions: [
    { type: "createCard", date: "2025-09-12T10:00:00Z", data: { card: { id: "68c443ca70efe7944f119158" } }, memberCreator: { fullName: "Brent (Avant)" } },
    { type: "commentCard", date: "2025-09-13T10:00:00Z", data: { card: { id: "68c443ca70efe7944f119158" }, text: "Seen again" }, memberCreator: { fullName: "Mantas" } },
    { type: "updateCard", date: "2026-08-01T10:00:00Z", data: { card: { id: "68c443ca70efe7944f119159", closed: true }, old: { closed: false } } },
  ],
});

describe("product issues", () => {
  it("turns Trello cards into issues", () => {
    const [a, b] = parseTrelloBoard(board);
    expect(a).toMatchObject({ id: "I-5", sku: "1016", title: "Loose threads", priority: "Fix ASAP", status: "Open", createdAt: "2025-09-12", createdBy: "Brent (Avant)", source: "https://trello.com/c/a" });
    expect(a.details).toBe("Edges fray\n\nAttachments:\nphoto.jpg: https://trello.com/x.jpg");
    expect(parseTrello(board).comments).toEqual([{ issueId: "I-5", at: "2025-09-13T10:00:00Z", by: "Mantas", text: "Seen again" }]);
    expect(b).toMatchObject({ id: "I-9", sku: "1024", status: "Done", priority: null, closedAt: "2026-08-01" });
  });

  it("numbers new issues after the highest id", () => {
    expect(nextIssueId([])).toBe("I-1");
    expect(nextIssueId(["I-3", "I-12", "x"])).toBe("I-13");
  });

  it("imports once, and moves a clashing id", async () => {
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables(DB_TABLES);
    await db.appendRows(productIssues, [{ id: "I-5", sku: "1001", title: "Made in the app", status: "Open" }]);
    expect(await addIssues(db, parseTrelloBoard(board))).toEqual({ added: 2, skipped: 0, comments: 0 });
    const ids = (await db.readTable(productIssues)).map((r) => r.values.id);
    expect(ids).toEqual(["I-5", "I-6", "I-9"]);
    // Re-importing brings in the comments of issues imported before comments existed (card I-5 became I-6).
    const { issues, comments } = parseTrello(board);
    expect(await addIssues(db, issues, comments)).toEqual({ added: 0, skipped: 2, comments: 1 });
    expect(await addIssues(db, issues, comments)).toEqual({ added: 0, skipped: 2, comments: 0 });
    expect((await readComments(db, "I-6")).map((c) => c.text)).toEqual(["Seen again"]);
  });
});
