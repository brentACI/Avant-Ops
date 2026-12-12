import { describe, expect, it } from "vitest";
import { applyTidy, type TidyStep } from "@/lib/docs-tidy";
import type { ListChildren } from "@/lib/production-docs";
import plan from "@/data/docs-tidy-plan.json";

const F = "application/vnd.google-apps.folder";
type Item = { id: string; name: string; mimeType: string; modifiedTime: string; webViewLink: string };

describe("production documents tidy", () => {
  it("renames old folders, adds the template and moves files, skipping what moved since", async () => {
    const it_ = (id: string, name: string, mimeType = "application/pdf"): Item => ({ id, name, mimeType, modifiedTime: "2026-12-01T00:00:00Z", webViewLink: "u" });
    const tree = new Map<string, Item[]>([
      ["root", [it_("fam", "1001 Quick Fire", F)]],
      ["fam", [it_("arch", "ARCHIVE", F), it_("deck", "Quick-Fire Production Specifications V2", "application/vnd.google-apps.presentation"), it_("pdf", "Quick-Fire Production Specifications V2.pdf")]],
      ["arch", []],
    ]);
    let n = 0;
    const writer = {
      async createFolder(parent: string, name: string) {
        const id = `n${++n}`;
        tree.get(parent)!.push(it_(id, name, F));
        tree.set(id, []);
        return { id, url: "u" };
      },
      async upload() {},
      async move(id: string, from: string, to: string | null, name?: string) {
        const list = tree.get(from)!;
        const item = list.find((x) => x.id === id)!;
        if (name) item.name = name;
        if (to) {
          tree.set(from, list.filter((x) => x.id !== id));
          tree.get(to)!.push(item);
        }
      },
    };
    const steps: TidyStep[] = [
      { family: "1001", id: "arch", name: "ARCHIVE", parentId: "fam", folder: true, newName: "00 Archive" },
      { family: "1001", id: "deck", name: "Quick-Fire Production Specifications V2", parentId: "fam", folder: false, to: "01 Specs", newName: "Quick-Fire Production Specifications" },
      { family: "1001", id: "pdf", name: "Quick-Fire Production Specifications V2.pdf", parentId: "fam", folder: false, to: "01 Specs/Published" },
      { family: "1001", id: "gone", name: "Old.step", parentId: "fam", folder: false, to: "02 Design Files" },
    ];
    const lister: ListChildren = async (id) => tree.get(id) ?? [];
    const r = await applyTidy("root", steps, lister, writer);
    expect(r.done).toHaveLength(3);
    expect(r.skipped).toEqual(["1001: Old.step (not where it was)"]);
    const names = (id: string) => (tree.get(id) ?? []).map((x) => x.name).sort();
    expect(names("fam")).toEqual(["00 Archive", "01 Specs", "02 Design Files", "03 Vendor Communications & Samples"]);
    const specs = tree.get("fam")!.find((x) => x.name === "01 Specs")!.id;
    expect(names(specs)).toEqual(["Published", "Quick-Fire Production Specifications"]);
    // Running again changes nothing.
    expect((await applyTidy("root", steps.slice(0, 3), lister, writer)).done).toEqual([]);
  });

  it("the saved plan never deletes and only uses template folders", () => {
    const ok = ["00 Archive", "01 Specs", "01 Specs/Published", "02 Design Files", "03 Vendor Communications & Samples"];
    for (const s of plan as TidyStep[]) {
      expect(s.id).toBeTruthy();
      if (s.to) expect(ok).toContain(s.to);
      expect(s.to || s.newName).toBeTruthy();
    }
  });
});
