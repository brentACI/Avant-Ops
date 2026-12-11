import { describe, expect, it } from "vitest";
import { DEFAULT_SIGNATURE, renderSignature, signReply, stripSignature } from "@/lib/cs/signature";

const OLD = "----\nBrent Barghahn\nProduct Designer & Founder\nAvant Climbing Innovations\nwww.avantclimbing.com";

describe("reply signatures", () => {
  it("signs with the sender's name and title", () => {
    expect(renderSignature(DEFAULT_SIGNATURE, { name: "Mantas", title: "Operations" })).toBe("----\nMantas\nOperations\nAvant Climbing Innovations\nwww.avantclimbing.com");
  });

  it("drops the title line when there is none, and falls back to the email for a name", () => {
    expect(renderSignature(DEFAULT_SIGNATURE, { email: "jane.doe@avantclimbing.com" })).toBe("----\nJane Doe\nAvant Climbing Innovations\nwww.avantclimbing.com");
  });

  it("treats the old fixed signature setting as the template", () => {
    expect(renderSignature(OLD, { name: "Mantas" })).toBe("----\nMantas\nAvant Climbing Innovations\nwww.avantclimbing.com");
  });

  it("swaps an old sign-off in a draft for the sender's", () => {
    const draft = `Hi Alex,\n\nI'll reship it today.\n\nThanks for your order!\n${OLD}\n`;
    expect(stripSignature(draft)).toBe("Hi Alex,\n\nI'll reship it today.\n\nThanks for your order!");
    expect(signReply(draft, DEFAULT_SIGNATURE, { name: "Mantas", title: "Customer service" })).toBe(
      "Hi Alex,\n\nI'll reship it today.\n\nThanks for your order!\n\n----\nMantas\nCustomer service\nAvant Climbing Innovations\nwww.avantclimbing.com",
    );
  });

  it("leaves a body without a sign-off alone", () => {
    expect(stripSignature("Hi,\n\n-- see below --\nThanks!")).toBe("Hi,\n\n-- see below --\nThanks!");
  });
});
