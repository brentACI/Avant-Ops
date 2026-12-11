import { describe, expect, it } from "vitest";
import { buildMatrix, parseRoles, permissionsFor, resolveRoles, ROLE_DEFAULTS } from "@/lib/access";

const row = (email: string, roles: string, active = true) => ({ email, roles: parseRoles(roles), active });

describe("access", () => {
  it("is in setup mode (everyone admin) until an admin exists, so turning roles on can't lock anyone out", () => {
    expect(resolveRoles("a@avantclimbing.com", [], [])).toEqual({ roles: ["Admin"], setupMode: true });
    expect(resolveRoles("a@avantclimbing.com", [row("b@avantclimbing.com", "Purchasing")], []).setupMode).toBe(true);
  });

  it("uses the Users tab once there is an admin; unknown and deactivated people get nothing", () => {
    const rows = [row("brent@avantclimbing.com", "Admin"), row("p@avantclimbing.com", "Purchasing, Customer service"), row("x@avantclimbing.com", "Purchasing", false)];
    expect(resolveRoles("p@avantclimbing.com", rows, []).roles).toEqual(["Purchasing", "Customer service"]);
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
    expect(cs.has("products.view")).toBe(true);
    expect(cs.has("products.edit")).toBe(false);
    expect(cs.has("po.view")).toBe(false);
    expect(cs.has("users")).toBe(false);
    const both = permissionsFor(["Customer service", "Purchasing"]);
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
