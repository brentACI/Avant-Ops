import { describe, expect, it } from "vitest";
import { poMailbox } from "@/lib/po-mailbox";

describe("PO mailbox", () => {
  it("is off until PO_MAIL_FROM is set, and never support@", () => {
    expect(poMailbox({}).ok).toBe(false);
    expect(poMailbox({ PO_MAIL_FROM: "support@avantclimbing.com" }).ok).toBe(false);
    expect(poMailbox({ PO_MAIL_FROM: "help@x.com", CS_SEND_AS: "help@x.com" }).ok).toBe(false);
    expect(poMailbox({ PO_MAIL_FROM: "not an email" }).ok).toBe(false);
    expect(poMailbox({ PO_MAIL_FROM: " PO@avantclimbing.com " })).toEqual({ ok: true, address: "po@avantclimbing.com", reason: "" });
  });
});
