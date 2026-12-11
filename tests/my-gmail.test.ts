import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { MemorySheet } from "@/lib/memory-sheet";
import { MemoryDesk, type ThreadMessage } from "@/lib/cs/gmail";
import { changedInGmail, parseVerdict, readMyGmail, syncMyGmail, FILTERED_LABEL } from "@/lib/my-gmail";
import type { AskJson } from "@/lib/cs/claude";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

const OWNER = "brent@avantclimbing.com";
const msg = (id: string, from: string, subject: string, text = "Hi"): ThreadMessage => ({ id, from, to: OWNER, cc: "", replyTo: "", subject, date: "Fri, 11 Dec 2026 10:00:00 -0800", labels: ["INBOX"], text });

function setup() {
  const db = new SheetsDb(new MemorySheet({}));
  const mail = new MemoryDesk();
  mail.mailbox = OWNER;
  mail.threads.quote = [msg("q1", "Lily <lily@factory.example>", "Quote")];
  mail.threads.payout = [msg("p1", "Shopify <no-reply@shopify.com>", "Payout sent")];
  mail.threads.cs = [msg("c1", "Alex <alex@example.com>", "Broken clip")];
  let calls = 0;
  const ask: AskJson = async (_s, prompt) => {
    calls++;
    if (prompt.includes("Payout")) return { bucket: "Filtered", summary: "Payout", suggestion: "Nothing", draft: "ignored" };
    return { bucket: "Needs you", summary: "Lily needs a color — by Friday", suggestion: "Confirm black", draft: "Hi Lily, black please. Brent" };
  };
  return { db, mail, ask, calls: () => calls };
}

describe("My Gmail", () => {
  it("sorts new inbox threads, skips the CS desk's, and doesn't ask Claude twice", async () => {
    const { db, mail, ask, calls } = setup();
    const summary = await syncMyGmail({ db, mail, ask, csThreads: new Set(["cs"]), autoArchive: false });
    expect(summary).toContain("2 new");
    const items = await readMyGmail(db);
    expect(items.map((i) => [i.threadId, i.bucket, i.status]).sort()).toEqual([["payout", "Filtered", "open"], ["quote", "Needs you", "open"]]);
    expect(items.find((i) => i.threadId === "quote")!.summary).toBe("Lily needs a color, by Friday"); // no em dashes
    expect(items.find((i) => i.threadId === "payout")!.draft).toBe("");
    expect(mail.archived).toEqual([]); // auto-archive off: Gmail untouched
    await syncMyGmail({ db, mail, ask, csThreads: new Set(["cs"]), autoArchive: false });
    expect(calls()).toBe(2);
  });

  it("follows Gmail: archived or deleted there means done here; a reply kept in the inbox stays a to-do; new mail sorts again", async () => {
    const { db, mail, ask } = setup();
    mail.threads.gone = [msg("g1", "Bob <bob@example.com>", "Hello")];
    await syncMyGmail({ db, mail, ask, csThreads: new Set(), autoArchive: false });
    // Brent works in Gmail: archives the payout, replies to the quote, deletes "gone".
    await mail.archive("payout");
    mail.threads.quote.push({ ...msg("q2", `Brent <${OWNER}>`, "Re: Quote"), labels: ["SENT", "INBOX"] });
    delete mail.threads.gone;
    const s = await syncMyGmail({ db, mail, ask, csThreads: new Set(), autoArchive: false });
    expect(s).toContain("2 handled in Gmail");
    const notes = Object.fromEntries((await readMyGmail(db)).map((i) => [i.threadId, `${i.status}: ${i.doneNote}`]));
    expect(notes).toMatchObject({ payout: "done: Archived in Gmail", quote: "open: ", gone: "done: Deleted in Gmail" });
    // Lily writes back: open again.
    mail.threads.quote.push(msg("q3", "Lily <lily@factory.example>", "Re: Quote", "Black it is"));
    await syncMyGmail({ db, mail, ask, csThreads: new Set(), autoArchive: false });
    expect((await readMyGmail(db)).find((i) => i.threadId === "quote")).toMatchObject({ status: "open", lastMessageId: "q3" });
  });

  it("refuses app actions when the thread changed in Gmail", async () => {
    const { db, mail, ask } = setup();
    await syncMyGmail({ db, mail, ask, csThreads: new Set(), autoArchive: false });
    const quote = (await readMyGmail(db)).find((i) => i.threadId === "quote")!;
    expect(await changedInGmail(mail, quote)).toBeNull();
    mail.threads.quote.push(msg("q2", "Lily <lily@factory.example>", "Re: Quote", "One more thing"));
    expect(await changedInGmail(mail, quote)).toMatch(/new message/);
    await mail.archive("quote");
    expect(await changedInGmail(mail, quote)).toMatch(/no longer in your inbox/);
  });

  it("auto-archives Filtered mail only when it's on, with a label", async () => {
    const { db, mail, ask } = setup();
    await syncMyGmail({ db, mail, ask, csThreads: new Set(["cs"]), autoArchive: true });
    expect(mail.archived).toEqual(["payout"]);
    expect(mail.labels.payout).toEqual([FILTERED_LABEL]);
    expect((await readMyGmail(db)).find((i) => i.threadId === "payout")).toMatchObject({ status: "done", doneNote: "Filtered and archived by HQ" });
  });

  it("reads Claude's answer defensively", () => {
    expect(parseVerdict({ bucket: "Spam?" }).bucket).toBe("Needs you");
    expect(parseVerdict({ bucket: "FYI", draft: "x" }).draft).toBe("");
  });
});
