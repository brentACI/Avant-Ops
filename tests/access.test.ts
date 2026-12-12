import { describe, expect, it } from "vitest";
import { buildMatrix, parseRoles, parseViewAs, permissionsFor, resolveRoles, ROLE_DEFAULTS, viewAsRoles } from "@/lib/access";

const row = (email: string, roles: string, active = true) => ({ email, roles: parseRoles(roles), active });

describe("access", () => {
  it("is in setup mode (everyone admin) only while the Users tab is empty", () => {
    expect(resolveRoles("a@avantclimbing.com", [], [])).toEqual({ roles: ["Admin"], setupMode: true });
    // Once anyone is in the Users tab it never falls open, even with no active admin.
    expect(resolveRoles("a@avantclimbing.com", [row("b@avantclimbing.com", "Purchasing")], [])).toEqual({ roles: [], setupMode: false });
  });

  it("uses the Users tab once there is an admin; unknown and deactivated people get nothing", () => {
    const rows = [row("brent@avantclimbing.com", "Admin"), row("p@avantclimbing.com", "Purchasing, Customer service"), row("x@avantclimbing.com", "Purchasing", false)];
    expect(resolveRoles("p@avantclimbing.com", rows, []).roles).toEqual(["Purchasing & product", "Customer service"]);
    expect(resolveRoles("new@avantclimbing.com", rows, []).roles).toEqual([]);
    expect(resolveRoles("x@avantclimbing.com", rows, []).roles).toEqual([]);
    expect(resolveRoles("BRENT@avantclimbing.com", rows, []).roles).toEqual(["Admin"]);
  });

  it("ADMIN_EMAILS are always admins and end setup mode", () => {
    const r = resolveRoles("boss@avantclimbing.com", [], ["boss@avantclimbing.com"]);
    expect(r).toEqual({ roles: ["Admin"], setupMode: false });
    expect(resolveRoles("other@avantclimbing.com", [], ["boss@avantclimbing.com"]).roles).toEqual([]);
  });

  it("turns the matrix into permissions; several roles get the best level; Edit implies View", () => {
    const cs = permissionsFor(["Customer service"]);
    expect(cs.has("products.view")).toBe(false); // no product data (suppliers, COGS) for CS by default
    expect(cs.has("inventory.view")).toBe(true);
    expect(cs.has("products.edit")).toBe(false);
    expect(cs.has("po.view")).toBe(false);
    expect(cs.has("users")).toBe(false);
    const both = permissionsFor(["Customer service", "Purchasing & product"]);
    expect(both.has("po.edit") && both.has("po.view")).toBe(true);
    expect(permissionsFor([]).size).toBe(0);
    const admin = permissionsFor(["Admin"]);
    expect(admin.has("users") && admin.has("import") && admin.has("settings.edit")).toBe(true);
  });

  it("applies admin overrides from the Role Access tab, ignoring invalid ones", () => {
    const m = buildMatrix([
      { role: "Customer service", area: "po", access: "View" },
      { role: "Customer service", area: "costs", access: "View" }, // not a level this area has
      { role: "Admin", area: "po", access: "None" }, // admins can't be limited
      { role: "Nobody", area: "po", access: "Edit" },
    ]);
    expect(m["Customer service"].po).toBe("View");
    expect(m["Customer service"].costs).toBe(ROLE_DEFAULTS["Customer service"].costs);
    expect(permissionsFor(["Customer service"], m).has("po.view")).toBe(true);
    expect(permissionsFor(["Admin"], m).has("po.edit")).toBe(true);
  });
});

describe("vendor websites from email", () => {
  it("uses company domains, skips free mail", async () => {
    const { websiteFromEmail } = await import("@/lib/vendor-sites");
    expect(websiteFromEmail("Lily <lily@northwind-webbing.com>")).toBe("https://northwind-webbing.com");
    expect(websiteFromEmail("kevin@qq.com, sales@harborbuckle.cn")).toBe("https://harborbuckle.cn");
    expect(websiteFromEmail("a@gmail.com")).toBeNull();
    expect(websiteFromEmail("")).toBeNull();
  });
});

describe("weekly email split bar", () => {
  it("draws US, EU and the rest as table cells that add up to 100%", async () => {
    const { splitBar } = await import("@/lib/reports");
    const html = splitBar(47, 10, 65);
    expect(html).toContain('width="72%"');
    expect(html).toContain('width="15%"');
    expect(html).toContain('width="13%"');
    expect(splitBar(0, 0, 0)).toBe("");
  });
});


describe("view as", () => {
  const rows = [
    { email: "pat@avantclimbing.com", roles: ["Purchasing & product" as const, "Customer service" as const], active: true },
    { email: "old@avantclimbing.com", roles: ["Purchasing & product" as const], active: false },
  ];
  it("reads a role or a person from the cookie, and ignores anything else", () => {
    expect(parseViewAs("role:Purchasing", rows)).toEqual({ kind: "role", value: "Purchasing & product", label: "the Purchasing & product role" });
    expect(parseViewAs("user:PAT@avantclimbing.com", rows, { "pat@avantclimbing.com": "Pat" })).toEqual({ kind: "user", value: "pat@avantclimbing.com", label: "Pat" });
    expect(parseViewAs("role:Owner", rows)).toBeNull();
    expect(parseViewAs("user:someone@else.com", rows)).toBeNull();
    expect(parseViewAs("garbage", rows)).toBeNull();
  });
  it("gives the person's active roles, or none if inactive", () => {
    expect(viewAsRoles({ kind: "user", value: "pat@avantclimbing.com", label: "" }, rows, [])).toEqual(["Purchasing & product", "Customer service"]);
    expect(viewAsRoles({ kind: "user", value: "old@avantclimbing.com", label: "" }, rows, [])).toEqual([]);
    expect(viewAsRoles({ kind: "role", value: "Customer service", label: "" }, rows, [])).toEqual(["Customer service"]);
  });
});

describe("merged Purchasing & product role (2026-12-11)", () => {
  it("reads old role names as the merged role", () => {
    expect(parseRoles("Product developer")).toEqual(["Purchasing & product"]);
    expect(parseRoles("purchasing; Product Developer, Sales")).toEqual(["Purchasing & product", "Sales"]);
  });

  it("keeps the better of the old roles' saved access, and new-name rows win", () => {
    const m = buildMatrix([
      { role: "Purchasing", area: "jobs", access: "None" },
      { role: "Product developer", area: "jobs", access: "Edit" },
      { role: "Purchasing", area: "cs", access: "View" },
      { role: "Purchasing & product", area: "cs", access: "None" },
    ]);
    expect(m["Purchasing & product"].jobs).toBe("Edit");
    expect(m["Purchasing & product"].cs).toBe("None");
    expect(m["Purchasing & product"].po).toBe("Edit"); // default
  });

  it("Sales gets the outreach tab and no sales report", () => {
    const p = permissionsFor(["Sales"]);
    expect(p.has("outreach.edit")).toBe(true);
    expect(p.has("sales.view")).toBe(false);
    expect(p.has("costs.view")).toBe(false);
  });
});

describe("product costs and vendors (Sales can't see them)", () => {
  it("shows them only to roles that can open Vendors", async () => {
    const { seesProductCosts, maskProductCosts } = await import("@/lib/access");
    const as = (roles: string) => { const p = permissionsFor(parseRoles(roles)); return { can: (x: never) => p.has(x) }; };
    expect(seesProductCosts(as("Sales"))).toBe(false);
    expect(seesProductCosts(as("Finance"))).toBe(true);
    expect(seesProductCosts(as("Purchasing & product"))).toBe(true);
    expect(seesProductCosts(as("Admin"))).toBe(true);
    expect(maskProductCosts({ sku: "1001", name: "Cam Release", cogs: 1.2, unitCost: 1, primaryVendor: "Northwind", retailPrice: 10 })).toEqual({ sku: "1001", name: "Cam Release", cogs: null, unitCost: null, primaryVendor: null, retailPrice: 10 });
  });
  it("empties them in what Claude reads for Sales, and keeps COGS History away", async () => {
    const { ASK_SOURCES, visibleTo } = await import("@/lib/ask");
    const p = permissionsFor(parseRoles("Sales"));
    const sales = { email: "s@avantclimbing.com", roles: parseRoles("Sales"), can: (x: never) => p.has(x) };
    const src = ASK_SOURCES.find((s) => s.id === "products")!;
    const [r] = visibleTo(src, sales, [{ rowNumber: 2, values: { sku: "1001", cogs: 1.2, primaryVendor: "Northwind" } }]);
    expect(r.values).toEqual({ sku: "1001", cogs: null, primaryVendor: null });
    expect(sales.can(ASK_SOURCES.find((s) => s.id === "cogs_history")!.perm as never)).toBe(false);
  });
});
