/**
 * Production package (Brent, 2026-12-12): one zip per SKU family for the vendor, holding the production
 * specifications PDF and printable barcodes. Unit barcodes are 60×25 mm label PDFs (vector, the file to
 * print) plus a 600 dpi PNG of each barcode for printers that want an image. Standalone products (polybag
 * with insert cards) get the barcode without origin; spare parts (SKU ending -SP or -SP1…) have no packaging,
 * so they get the one with the logo and origin. Case labels are 4×6 in PDFs.
 *   "<Product> Production Specifications V3 - Production Package.zip"
 *     <Product> Production Specifications V3.pdf
 *     Barcodes/<SKU>_No Origin_<name> <code>.pdf + .png
 *     Case Labels/<SKU>_Case Label_<name> <code>.pdf
 */
import bwipjs from "bwip-js/node";
import { zipSync } from "fflate";
import { buildLabels, type Label, type LabelType } from "./labels";
import { labelFileName, labelPdf } from "./label-pdf";
import type { CellValue } from "@/schema/types";

type Values = Record<string, CellValue>;

export const isSparePart = (sku: string) => /-SP\d*$/i.test(sku.trim());

/** A 600 dpi PNG of the barcode with its digits, about 50 mm wide. */
export async function barcodePng(l: Label): Promise<Buffer> {
  // GTINs (UPC/EAN) use bwip's standard layout with digits under the guard bars; Code 128 gets centered text.
  const text = l.isGtin ? { includetext: true } : { includetext: true, textxalign: "center" as const, textsize: 11 };
  return bwipjs.toBuffer({ bcid: l.bcid, text: l.code, scale: 8, height: 14, paddingwidth: 8, paddingheight: 6, backgroundcolor: "FFFFFF", ...text });
}

/** Barcode and case label files for these products, by path inside the zip. */
export async function barcodeFiles(products: Values[]): Promise<{ files: Record<string, Uint8Array>; skipped: string[] }> {
  const files: Record<string, Uint8Array> = {};
  const skipped: string[] = [];
  const add = (path: string, data: Uint8Array) => {
    let p = path;
    for (let i = 2; p in files; i++) p = path.replace(/(\.\w+)$/, ` (${i})$1`);
    files[p] = data;
  };
  const units: [LabelType, Values[]][] = [
    ["unit", products.filter((p) => !isSparePart(String(p.sku ?? "")))],
    ["unit-origin", products.filter((p) => isSparePart(String(p.sku ?? "")))],
  ];
  for (const [type, list] of units) {
    if (!list.length) continue;
    const r = buildLabels(type, list);
    skipped.push(...r.skipped);
    for (const l of r.labels) {
      const name = labelFileName(type, l);
      add(`Barcodes/${name}`, await labelPdf(type, l));
      try {
        add(`Barcodes/${name.replace(/\.pdf$/, ".png")}`, await barcodePng(l));
      } catch {
        /* the PDF is the label to print; the PNG is a bonus */
      }
    }
  }
  const cases = buildLabels("case", products);
  skipped.push(...cases.skipped);
  for (const l of cases.labels) add(`Case Labels/${labelFileName("case", l)}`, await labelPdf("case", l));
  return { files, skipped };
}

/** "Clip Brush Production Specifications V3.pdf" → "Clip Brush Production Specifications V3 - Production Package.zip". */
export function packageName(specFilename: string | null, family: string): string {
  const base = specFilename ? specFilename.replace(/\.pdf$/i, "") : `${family} Production`;
  return `${base} - Production Package.zip`;
}

/** The zip: the production specifications PDF at the top, then Barcodes/ and Case Labels/. */
export async function productionPackage(
  family: string,
  spec: { filename: string; content: Uint8Array } | null,
  products: Values[],
): Promise<{ filename: string; content: Buffer; skipped: string[] }> {
  const { files, skipped } = await barcodeFiles(products);
  const all: Record<string, Uint8Array> = { ...(spec ? { [spec.filename]: spec.content } : {}), ...files };
  return { filename: packageName(spec?.filename ?? null, family), content: Buffer.from(zipSync(all, { level: 6 })), skipped };
}
