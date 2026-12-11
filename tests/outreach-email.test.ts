import { describe, expect, it } from "vitest";
import { fillTemplate, firstName, shopEmail } from "@/lib/outreach-email";

describe("outreach emails", () => {
  it("greets by first name, falls back to 'there'", () => {
    expect(firstName("Jamie Lee")).toBe("Jamie");
    expect(firstName("")).toBe("there");
    expect(fillTemplate("Hi {first_name}, gear for {shop}?", { buyer: "Sam O'Neil", name: "Crag Shop" })).toBe("Hi Sam, gear for Crag Shop?");
  });
  it("takes the first email in the cell", () => {
    expect(shopEmail({ email: "Buyer <a@shop.com>, b@shop.com" })).toBe("a@shop.com");
    expect(shopEmail({ email: "call them" })).toBe("");
  });
});
