import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { isSparePart, packageName, productionPackage } from "@/lib/production-package";

describe("production package", () => {
  it("spots spare parts by SKU", () => {
    expect(isSparePart("1026-SP1")).toBe(true);
    expect(isSparePart("1004-SP")).toBe(true);
    expect(isSparePart("1026-RED")).toBe(false);
    expect(isSparePart("SPARE-1")).toBe(false);
  });

  it("zips the production specifications, unit barcodes (origin only for spare parts) and case labels", async () => {
    const pkg = await productionPackage(
      "1026",
      { filename: "Clip Brush Production Specifications V3.pdf", content: new Uint8Array([37, 80, 68, 70]) },
      [
        { sku: "1026-RED", name: "Clip Brush Red", unitBarcode: "884400073501", caseQty: 25, caseIdBarcode: "C-1026-RED-25", countryOfOrigin: "CN" },
        { sku: "1026-SP1", name: "Spare Brush Head", unitBarcode: "RBXDBNR9", countryOfOrigin: "CN" },
      ],
    );
    expect(pkg.filename).toBe("Clip Brush Production Specifications V3 - Production Package.zip");
    const names = Object.keys(unzipSync(new Uint8Array(pkg.content))).sort();
    expect(names).toContain("Clip Brush Production Specifications V3.pdf");
    expect(names.some((n) => n.startsWith("Barcodes/1026-RED_No Origin_") && n.endsWith(".pdf"))).toBe(true);
    expect(names.some((n) => n.startsWith("Barcodes/1026-RED_No Origin_") && n.endsWith(".png"))).toBe(true);
    expect(names.some((n) => n.startsWith("Barcodes/1026-SP1_With Origin_"))).toBe(true);
    expect(names.some((n) => n.startsWith("Case Labels/1026-RED_Case Label_"))).toBe(true);
    expect(names.some((n) => n.startsWith("Case Labels/1026-SP1"))).toBe(false);
    expect(pkg.skipped).toEqual(["1026-SP1: no Case ID Barcode"]);
  });

  it("names a package without production specifications by family", () => {
    expect(packageName(null, "1031")).toBe("1031 Production - Production Package.zip");
  });
});
