import { describe, expect, it } from "vitest";
import { familyDocs, familyOfFolder, folderIdOf, type ListChildren } from "@/lib/production-docs";

const F = "application/vnd.google-apps.folder";
const list: ListChildren = async (id) =>
  ({
    root: [
      { id: "a", name: "1016 Rip Strip Rope Protector", mimeType: F, modifiedTime: "2026-01-01T00:00:00Z", webViewLink: "u/a" },
      { id: "b", name: "02 Vendor Tracking", mimeType: F, modifiedTime: "2026-01-01T00:00:00Z", webViewLink: "u/b" },
    ],
    a: [
      { id: "s", name: "Spec", mimeType: "application/vnd.google-apps.presentation", modifiedTime: "2026-02-01T00:00:00Z", webViewLink: "u/s" },
      { id: "l", name: "Labels", mimeType: F, modifiedTime: "2026-01-01T00:00:00Z", webViewLink: "u/l" },
      { id: "z", name: "00 Archive", mimeType: F, modifiedTime: "2026-01-01T00:00:00Z", webViewLink: "u/z" },
    ],
    z: [{ id: "old", name: "Old Spec V1", mimeType: "application/pdf", modifiedTime: "2025-03-01T00:00:00Z", webViewLink: "u/old" }],
    l: [{ id: "p", name: "Case.pdf", mimeType: "application/pdf", modifiedTime: "2026-03-01T00:00:00Z", webViewLink: "u/p" }],
  })[id] ?? [];

describe("production documents", () => {
  it("finds the family folder by its leading number and lists files in subfolders, never archive files", async () => {
    const d = await familyDocs("root", "1016", list);
    expect(d.folder?.name).toBe("1016 Rip Strip Rope Protector");
    expect(d.files.map((f) => [f.name, f.path])).toEqual([["Spec", ""], ["Case.pdf", "Labels"]]);
    expect((await familyDocs("root", "1001", list)).folder).toBeNull();
  });
  it("reads folder ids and family numbers", () => {
    expect(folderIdOf("https://drive.google.com/drive/folders/1SMR_jktd1YCENHrWLhLblOWKv9qRqkzN?usp=x")).toBe("1SMR_jktd1YCENHrWLhLblOWKv9qRqkzN");
    expect(folderIdOf("nope")).toBeNull();
    expect(familyOfFolder("02 Vendor Tracking")).toBeNull();
    expect(familyOfFolder("1002 Soft Cinch")).toBe("1002");
  });
});

describe("spec attachments", () => {
  it("attaches the newest spec per family and lists families without one", async () => {
    const { specAttachments, pickSpec } = await import("@/lib/production-docs");
    expect(pickSpec([
      { id: "1", name: "Old Spec", mimeType: "application/pdf", modified: "2025-01-01", url: "", path: "Archive" },
      { id: "2", name: "1016 Production Specifications", mimeType: "application/vnd.google-apps.presentation", modified: "2026-01-01", url: "", path: "" },
      { id: "3", name: "Photo", mimeType: "image/png", modified: "2026-05-01", url: "", path: "" },
    ])?.id).toBe("2");
    const r = await specAttachments("root", ["1016", "1016", "1001"], list, async () => Buffer.from("%PDF"));
    expect(r.attachments.map((a) => a.filename)).toEqual(["Spec - Rev 2026-02-01.pdf"]);
    expect(r.missing).toEqual(["1001"]);
  });
});

describe("family folder template", () => {
  it("creates the family folder and template once, then only what's missing", async () => {
    const { ensureFamilyFolder, familyDocs, DOC_TEMPLATE } = await import("@/lib/production-docs");
    const tree = new Map<string, { id: string; name: string; mimeType: string; modifiedTime: string; webViewLink: string }[]>([["root", []]]);
    let n = 0;
    const lister: ListChildren = async (id) => tree.get(id) ?? [];
    const writer = {
      async createFolder(parent: string, name: string) {
        const id = `id${++n}`;
        tree.set(parent, [...(tree.get(parent) ?? []), { id, name, mimeType: F, modifiedTime: "2026-12-11T00:00:00Z", webViewLink: `u/${id}` }]);
        tree.set(id, []);
        return { id, url: `u/${id}` };
      },
      async upload() {},
    };
    const first = await ensureFamilyFolder("root", "1031", "Nano Knife", lister, writer);
    expect(first.created).toEqual(["1031 Nano Knife", ...DOC_TEMPLATE]);
    expect((await familyDocs("root", "1031", lister)).missing).toEqual([]);
    expect((await ensureFamilyFolder("root", "1031", "Nano Knife", lister, writer)).created).toEqual([]);
  });

  it("flags a spec older than a change to a spec field", async () => {
    const { staleSpec } = await import("@/lib/production-docs");
    const spec = { id: "s", name: "Spec", mimeType: "application/pdf", modified: "2026-03-01", url: "", path: "01 Specs" };
    const log = [
      { timestamp: "2026-04-02T10:00:00Z", table: "Products", recordId: "1016-BLK", field: "Case Qty" },
      { timestamp: "2026-05-02T10:00:00Z", table: "Products", recordId: "1016-BLK", field: "Retail Price (USD)" },
      { timestamp: "2026-06-02T10:00:00Z", table: "Products", recordId: "1001", field: "Case Qty" },
    ];
    expect(staleSpec(spec, "1016", log)).toEqual({ date: "2026-04-02", field: "Case Qty", sku: "1016-BLK" });
    expect(staleSpec({ ...spec, modified: "2026-04-03" }, "1016", log)).toBeNull();
  });
});

describe("create production specifications", () => {
  const S = "application/vnd.google-apps.presentation";
  const setup = () => {
    const tree = new Map<string, { id: string; name: string; mimeType: string; modifiedTime: string; webViewLink: string }[]>([
      ["root", [{ id: "tpl", name: "Master Production Specifications", mimeType: S, modifiedTime: "2026-12-12T00:00:00Z", webViewLink: "u/tpl" }]],
    ]);
    let n = 0;
    const filled: Record<string, Record<string, string>> = {};
    const add = (parent: string, name: string, mimeType: string) => {
      const id = `id${++n}`;
      tree.set(parent, [...(tree.get(parent) ?? []), { id, name, mimeType, modifiedTime: "2026-12-12T00:00:00Z", webViewLink: `u/${id}` }]);
      tree.set(id, []);
      return { id, url: `u/${id}` };
    };
    const writer = {
      async createFolder(parent: string, name: string) { return add(parent, name, F); },
      async upload() {},
      async copy(_file: string, parent: string, name: string) { return add(parent, name, S); },
      async fillFields(id: string, fields: Record<string, string>) { filled[id] = fields; },
    };
    const lister: ListChildren = async (id) => tree.get(id) ?? [];
    return { tree, writer, lister, filled };
  };

  it("fills fields from the product, its variants and its vendor", async () => {
    const { specFields } = await import("@/lib/production-docs");
    const f = specFields(
      { sku: "1026-RED", name: "Clip Brush", unitBarcode: "884400073501", caseQty: 25, caseIdBarcode: "C-1026-RED-25", primaryVendor: "Xinwang" },
      [{ sku: "1026-BLK", unitBarcode: "199874706047" }, { sku: "1026-RED", unitBarcode: "884400073501" }, { sku: "1026-OLD", status: "Discontinued" }],
      { contactName: "Yuting", email: "y@x.com", phone: "", addressEnglish: "Dongguan", addressChinese: "东莞" },
      "brent@avantclimbing.com",
      "2026-12-11",
    );
    expect(f.skuList).toBe("1026-BLK, 1026-RED");
    expect(f.upcList).toBe("1026-BLK: 199874706047\n1026-RED: 884400073501");
    expect(f.vendorPhone).toBe("[not set in HQ]");
    expect(f.date).toBe("12/11/2026");
    expect(f.caseQty).toBe("25");
  });

  it("copies the master into 01 Specs, and refuses once the family has one", async () => {
    const { createProductionSpecs, familyDocs, pickSpec } = await import("@/lib/production-docs");
    const { writer, lister, filled } = setup();
    const r = await createProductionSpecs("root", "1032", "Nano Knife", { sku: "1032" }, lister, writer);
    expect(r.name).toBe("Nano Knife Production Specifications");
    const docs = await familyDocs("root", "1032", lister);
    const spec = pickSpec(docs.files);
    expect(spec?.path).toBe("01 Specs");
    expect(filled[spec!.id]).toEqual({ sku: "1032" });
    await expect(createProductionSpecs("root", "1032", "Nano Knife", {}, lister, writer)).rejects.toThrow(/already has production specifications/);
  });

  it("needs the master deck", async () => {
    const { createProductionSpecs } = await import("@/lib/production-docs");
    const { tree, writer, lister } = setup();
    tree.set("root", []);
    await expect(createProductionSpecs("root", "1032", "Nano Knife", {}, lister, writer)).rejects.toThrow(/Master Production Specifications/);
  });
});
