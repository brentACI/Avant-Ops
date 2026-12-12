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
    ],
    l: [{ id: "p", name: "Case.pdf", mimeType: "application/pdf", modifiedTime: "2026-03-01T00:00:00Z", webViewLink: "u/p" }],
  })[id] ?? [];

describe("production documents", () => {
  it("finds the family folder by its leading number and lists files in subfolders", async () => {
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
