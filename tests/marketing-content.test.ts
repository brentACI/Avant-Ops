import { describe, expect, it } from "vitest";
import { askChanges, cardChips, cardsToApprove, cardsWithChanges, moveCard, nextId, shortTitle, typeFromTitle } from "@/lib/content";
import { isMe, personKey, samePerson, shortName } from "@/lib/people";
import { groupItems, nextItemId, parseShot, progress, splitLines, PACK_TEMPLATES } from "@/lib/shoots";
import { docIdOf, dueTone, meetingSource, nextDue, parseActionItems, todosDue } from "@/lib/todos";
import { seedRows } from "@/lib/marketing-content";
import { CONTENT_STAGES, CONTENT_TYPES, SHOOT_ITEM_LISTS, SHOOT_STATUSES, TODO_REPEATS, TODO_STATUSES, contentCards, shootItems, shoots, todos } from "@/schema/db";

type V = Record<string, string | number | null>;
const brent = { email: "brent@avantclimbing.com", name: "Brent Apgar" };
const mantas = { email: "mantas@avantclimbing.com", name: "Mantas Motekaitis" };
const NOW = "2026-12-12T08:00:00Z";
const TODAY = "2026-12-12";

describe("people", () => {
  it("matches emails, Trello names and first names", () => {
    expect(personKey("brent@avantclimbing.com")).toBe("brent");
    expect(personKey("Mantas Motekaitis")).toBe("mantas");
    expect(personKey("Brent (Avant)")).toBe("brent");
    expect(samePerson("Mantas", "mantas@avantclimbing.com")).toBe(true);
    expect(samePerson("", "")).toBe(false);
    expect(isMe("Brent", brent)).toBe(true);
    expect(isMe("Mantas", brent)).toBe(false);
    expect(shortName("mantas@avantclimbing.com")).toBe("Mantas");
    expect(shortName("brent@avantclimbing.com", { "brent@avantclimbing.com": "Brent Apgar" })).toBe("Brent");
  });
});

describe("content cards", () => {
  it("reads the type from Trello-style titles", () => {
    expect(typeFromTitle("REEL | Flipstop install steps")).toBe("Reel");
    expect(typeFromTitle("RECUT REEL | Old thing")).toBe("Reel");
    expect(typeFromTitle("EMAIL | DEEP DIVE | Gear")).toBe("Email");
    expect(typeFromTitle("LONG/REEL | TRS setups")).toBe("Long video");
    expect(typeFromTitle("Just an idea")).toBeNull();
    expect(shortTitle("REEL | Cache Loops 101")).toBe("Cache Loops 101");
    expect(shortTitle("Plain")).toBe("Plain");
    expect(nextId("C", ["C-2", "C-10", "X-99"])).toBe("C-11");
    expect(nextId("S", [])).toBe("S-1");
  });

  it("sending for approval records the sender, who then can't approve", () => {
    const card = { id: "C-1", stage: "In progress", approvedBy: "x", changesNote: "old" };
    const sent = moveCard(card, "Needs approval", mantas, NOW, TODAY);
    expect(sent.ok).toBe(true);
    expect(sent.changes).toMatchObject({ stage: "Needs approval", submittedBy: mantas.email, approvedBy: null, changesNote: null });
    const waiting = { ...card, ...sent.changes };
    expect(moveCard(waiting, "Approved", mantas, NOW, TODAY).ok).toBe(false);
    const ok = moveCard(waiting, "Approved", brent, NOW, TODAY);
    expect(ok.ok).toBe(true);
    expect(ok.changes).toMatchObject({ approvedBy: brent.email, approvedAt: NOW });
  });

  it("works the other way round too (Brent sends, Mantas approves) and matches names", () => {
    const waiting = { stage: "Needs approval", submittedBy: "Brent" };
    expect(moveCard(waiting, "Approved", brent, NOW, TODAY).ok).toBe(false);
    expect(moveCard(waiting, "Approved", mantas, NOW, TODAY).ok).toBe(true);
  });

  it("needs an approval before Approved, Scheduled or Posted", () => {
    expect(moveCard({ stage: "In progress" }, "Approved", brent, NOW, TODAY).ok).toBe(false);
    expect(moveCard({ stage: "In progress" }, "Scheduled", brent, NOW, TODAY).ok).toBe(false);
    expect(moveCard({ stage: "Needs approval", submittedBy: brent.email }, "Scheduled", brent, NOW, TODAY).ok).toBe(false);
    const implicit = moveCard({ stage: "Needs approval", submittedBy: mantas.email }, "Scheduled", brent, NOW, TODAY);
    expect(implicit.ok).toBe(true);
    expect(implicit.changes).toMatchObject({ approvedBy: brent.email });
    const back = moveCard({ stage: "Scheduled", approvedBy: brent.email }, "Approved", mantas, NOW, TODAY);
    expect(back.ok).toBe(true);
    const posted = moveCard({ stage: "Scheduled", approvedBy: brent.email }, "Posted", mantas, NOW, TODAY);
    expect(posted.changes).toMatchObject({ stage: "Posted", postedAt: TODAY });
    expect(moveCard({ stage: "Posted", approvedBy: "x", postedAt: TODAY }, "Scheduled", brent, NOW, TODAY).changes).toMatchObject({ postedAt: null });
    expect(moveCard({ stage: "In progress" }, "Nope", brent, NOW, TODAY).ok).toBe(false);
  });

  it("moving back from Needs approval is changes asked (other person) or a withdrawal (sender)", () => {
    const waiting = { stage: "Needs approval", submittedBy: mantas.email };
    expect(moveCard(waiting, "In progress", brent, NOW, TODAY).changes).toMatchObject({ changesBy: brent.email, changesNote: "Moved back by Brent" });
    expect(moveCard(waiting, "In progress", mantas, NOW, TODAY).changes).toMatchObject({ submittedBy: null });
  });

  it("ask for changes", () => {
    const waiting = { stage: "Needs approval", submittedBy: mantas.email };
    expect(askChanges(waiting, mantas, "x").ok).toBe(false);
    expect(askChanges(waiting, brent, "  ").ok).toBe(false);
    expect(askChanges({ stage: "Approved" }, brent, "x").ok).toBe(false);
    expect(askChanges(waiting, brent, "Shorter hook").changes).toMatchObject({ stage: "In progress", changesNote: "Shorter hook" });
  });

  it("knows who has to act, for the bell and badges", () => {
    const cards: V[] = [
      { id: "1", stage: "Needs approval", submittedBy: mantas.email },
      { id: "2", stage: "Needs approval", submittedBy: "Brent" },
      { id: "3", stage: "In progress", submittedBy: mantas.email, changesNote: "fix" },
      { id: "4", stage: "In progress", owner: "Mantas", changesNote: "fix" },
    ];
    expect(cardsToApprove(cards, brent).map((c) => c.id)).toEqual(["1"]);
    expect(cardsToApprove(cards, mantas).map((c) => c.id)).toEqual(["2"]);
    expect(cardsWithChanges(cards, mantas).map((c) => c.id)).toEqual(["3", "4"]);
    expect(cardsWithChanges(cards, brent)).toEqual([]);
  });

  it("chips show who must act and post-date warnings", () => {
    const c = { stage: "Needs approval", submittedBy: mantas.email, postDate: "2026-12-14" };
    const forBrent = cardChips(c, brent, TODAY);
    expect(forBrent[0]).toMatchObject({ text: "Approve (from Mantas)", tone: "red" });
    expect(forBrent[1]).toMatchObject({ text: "Posts 12/14", tone: "amber" });
    expect(cardChips(c, mantas, TODAY)[0]).toMatchObject({ tone: "gray" });
    expect(cardChips({ stage: "Approved", approvedBy: "Brent", postDate: "2026-12-01" }, brent, TODAY).map((x) => x.tone)).toEqual(["green", "red"]);
    expect(cardChips({ stage: "Scheduled", postDate: "2026-12-01" }, brent, TODAY)).toEqual([{ text: "Posts 12/01", tone: "gray" }]);
  });
});

describe("shot lists", () => {
  it("parses Trello shot lines", () => {
    expect(parseShot("REEL | At the Crag | Tensioned line TRS")).toEqual({ kind: "Reel", place: "At the Crag", title: "Tensioned line TRS" });
    expect(parseShot("PHOTOS | Hydro hauler on the wall")).toEqual({ kind: "Photos", place: null, title: "Hydro hauler on the wall" });
    expect(parseShot("Wear different shirts")).toEqual({ kind: null, place: null, title: "Wear different shirts" });
  });
  it("groups by scene in order, counts progress, numbers ids, splits pasted lines", () => {
    const items: V[] = [
      { id: "S-1-2", list: "Shot", group: "B", position: 2, doneAt: "x" },
      { id: "S-1-1", list: "Shot", group: "A", position: 1, doneAt: null },
      { id: "S-1-3", list: "Shot", group: "A", position: 3, doneAt: "x" },
      { id: "S-1-4", list: "Pack", group: "", position: 4, doneAt: null },
    ];
    const g = groupItems(items, "Shot");
    expect(g.map((x) => [x.name, x.items.length, x.done])).toEqual([["A", 2, 1], ["B", 1, 1]]);
    expect(groupItems(items, "Pack")[0].name).toBe("Pack list");
    expect(progress(items)).toEqual({ done: 2, total: 4 });
    expect(progress(items, "Pack")).toEqual({ done: 0, total: 1 });
    expect(nextItemId("S-1", ["S-1-3", "S-10-9", "S-1-x"])).toBe("S-1-4");
    expect(splitLines("- Rope\n\n[ ] Camera\n1. Lav set\n  Snacks  ")).toEqual(["Rope", "Camera", "Lav set", "Snacks"]);
    expect(Object.values(PACK_TEMPLATES).every((t) => t.items.length > 0)).toBe(true);
  });
});

describe("to-dos", () => {
  it("rolls repeating due dates forward past today", () => {
    expect(nextDue("2026-12-10", "Weekly", TODAY)).toBe("2026-12-17");
    expect(nextDue("2026-11-01", "Every 2 weeks", TODAY)).toBe("2026-12-13");
    expect(nextDue("2026-01-31", "Monthly", "2026-02-01")).toBe("2026-02-28");
    expect(nextDue(null, "Weekly", TODAY)).toBe("2026-12-19");
    expect(nextDue("2026-12-10", "", TODAY)).toBeNull();
  });
  it("tones and the due badge", () => {
    expect(dueTone("2026-12-11", TODAY)).toBe("overdue");
    expect(dueTone(TODAY, TODAY)).toBe("today");
    expect(dueTone("2026-12-18", TODAY)).toBe("soon");
    expect(dueTone("2027-01-18", TODAY)).toBe("later");
    expect(dueTone("", TODAY)).toBe("none");
    const rows: V[] = [
      { owner: "Brent", due: "2026-12-01", status: "Open" },
      { owner: "Brent", due: "2026-12-01", status: "Done" },
      { owner: "Mantas", due: TODAY, status: "Open" },
      { owner: "brent@avantclimbing.com", due: "2026-12-20", status: "Open" },
    ];
    expect(todosDue(rows, brent, TODAY)).toHaveLength(1);
    expect(todosDue(rows, mantas, TODAY)).toHaveLength(1);
  });
  it("reads the meeting notes Action Items (Drive markdown export)", () => {
    const doc = [
      "# Dec 7, 2026",
      "Agenda stuff",
      "- not an action",
      "### Action Items (Move to Trello after meeting)",
      "Mantas",
      "- YouTube Shorts Google Campaign",
      "    - Test best performers from Meta",
      "    - Neck Lanyard DIY",
      "- ~~Already done thing~~",
      "Brent:",
      "* **Order** new [samples](https://x.com/a)",
      "# Nov 30, 2026",
      "### Action Items",
      "Brent",
      "1. Old item",
    ].join("\n");
    const res = parseActionItems(doc);
    expect(res).toHaveLength(2);
    expect(res[0].meeting).toBe("Dec 7, 2026");
    expect(res[0].items).toEqual([
      { owner: "Mantas", text: "YouTube Shorts Google Campaign", notes: "- Test best performers from Meta\n- Neck Lanyard DIY" },
      { owner: "Brent", text: "Order new samples (https://x.com/a)", notes: "" },
    ]);
    expect(res[1]).toEqual({ meeting: "Nov 30, 2026", items: [{ owner: "Brent", text: "Old item", notes: "" }] });
    expect(meetingSource("Dec 7, 2026", res[0].items[0])).toBe("Meeting notes Dec 7, 2026: Mantas | YouTube Shorts Google Campaign");
  });
  it("reads pasted plain text too (escaped markdown, tabs)", () => {
    const res = parseActionItems("Action Items (Move to Trello after meeting)\nMantas\n\t•\tPost \\- reel\n\t\t•\tsub note\n");
    expect(res[0].items).toEqual([{ owner: "Mantas", text: "Post - reel", notes: "- sub note" }]);
  });
  it("finds the doc id", () => {
    expect(docIdOf("https://docs.google.com/document/d/1A5da94LMFGmb2QBv4NsWFn0mJ3UH4ISuTHVeGAWSgN8/edit?tab=t.0")).toBe("1A5da94LMFGmb2QBv4NsWFn0mJ3UH4ISuTHVeGAWSgN8");
    expect(docIdOf("nope")).toBeNull();
  });
});

describe("seed from Trello", () => {
  const s = seedRows(undefined, TODAY);
  const keys = (t: { columns: readonly { key: string }[] }) => new Set(t.columns.map((c) => c.key));
  const onlyKnown = (rows: Record<string, unknown>[], t: { columns: readonly { key: string }[] }) => {
    const k = keys(t);
    for (const r of rows) for (const f of Object.keys(r)) expect(k.has(f), `${f} on ${t === contentCards ? "card" : "row"}`).toBe(true);
  };
  it("has real data with unique ids and valid values", () => {
    expect(s.cards.length).toBeGreaterThan(20);
    expect(s.shoots.length).toBeGreaterThan(5);
    expect(s.items.length).toBeGreaterThan(100);
    expect(s.todos.length).toBeGreaterThan(5);
    for (const rows of [s.cards, s.shoots, s.items, s.todos]) expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    for (const c of s.cards) {
      expect(CONTENT_STAGES).toContain(c.stage);
      expect(CONTENT_TYPES).toContain(c.type);
    }
    for (const x of s.shoots) expect(SHOOT_STATUSES).toContain(x.status);
    const shootIds = new Set(s.shoots.map((x) => x.id));
    for (const i of s.items) {
      expect(SHOOT_ITEM_LISTS).toContain(i.list);
      expect(shootIds.has(i.shootId)).toBe(true);
    }
    for (const t of s.todos) {
      expect(TODO_STATUSES).toContain(t.status);
      if (t.repeats) expect(TODO_REPEATS).toContain(t.repeats);
    }
    onlyKnown(s.cards, contentCards);
    onlyKnown(s.shoots, shoots);
    onlyKnown(s.items, shootItems);
    onlyKnown(s.todos, todos);
  });
});

describe("ensureContentTables", () => {
  it("seeds each table once, and never again after it's emptied", async () => {
    const { SheetsDb } = await import("@/lib/sheets");
    const { FakeSheet } = await import("./fake-sheet");
    const { ensureContentTables, resetContentTables, readTodos, SEEDED_KEY } = await import("@/lib/marketing-content");
    const { readSettings } = await import("@/lib/records");
    const { settings, changeLog, todos } = await import("@/schema/db");
    process.env.AVANT_OPS_DB_SHEET_ID = "db";
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables([settings, changeLog]);
    resetContentTables();
    await ensureContentTables(db);
    const seeded = await readTodos(db);
    expect(seeded.length).toBeGreaterThan(0);
    expect((await readSettings(db)).values[SEEDED_KEY]).toBe("cards,shoots,todos");
    // Someone deletes every to-do, then the server restarts.
    for (const r of [...seeded].reverse()) await db.deleteRecord(todos, r);
    resetContentTables();
    await ensureContentTables(db);
    expect(await readTodos(db)).toEqual([]);
  });
});
