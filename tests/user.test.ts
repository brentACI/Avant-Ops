import { expect, it } from "vitest";
import { isAllowed, parseIapEmail } from "@/lib/user";

it("parses the IAP email header", () => {
  expect(parseIapEmail("accounts.google.com:Brent@AvantClimbing.com")).toBe("brent@avantclimbing.com");
  expect(parseIapEmail(null)).toBeNull();
  expect(parseIapEmail("garbage")).toBeNull();
});

it("only allows the company domain", () => {
  expect(isAllowed("a@avantclimbing.com", "avantclimbing.com")).toBe(true);
  expect(isAllowed("a@gmail.com", "avantclimbing.com")).toBe(false);
  expect(isAllowed("a@notavantclimbing.com", "avantclimbing.com")).toBe(false);
});
