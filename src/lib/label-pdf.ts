/**
 * Label PDFs: one PDF per label, sized to the label, laid out like the old Google Slides templates
 * (and the /labels preview). File names follow the old Label Generator script:
 *   case:  "<SKU>_Case Label_<name> <case barcode>.pdf"
 *   unit:  "<SKU>_No Origin_<name> <barcode>.pdf" / "<SKU>_With Origin_<name> <barcode>.pdf"
 */
import bwipjs from "bwip-js/node";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { zipSync } from "fflate";
import type { Label, LabelType } from "./labels";
import { BLACK_LOGO_PNG_BASE64, LOGO_ASPECT } from "./label-logo";

const IN = 72;
const MM = 72 / 25.4;
const BLACK = rgb(0, 0, 0);

/** Same cleanup as the old script's cleanFileName_: drop *notes*, then characters files can't have. */
export function cleanFileName(name: string): string {
  return name.replace(/\*[^*]*\*\s*-?\s*/g, "").replace(/[\\/:*?"<>|]/g, "").trim();
}
const cleanSku = (sku: string) => sku.replace(/[\\/:*?"<>|]/g, "").trim();

export function labelFileName(type: LabelType, l: Pick<Label, "sku" | "name" | "code">): string {
  const tag = type === "case" ? "Case Label" : type === "unit-origin" ? "With Origin" : "No Origin";
  const code = type === "case" ? l.code.trim() : l.code.replace(/\s+/g, "");
  return `${cleanSku(l.sku)}_${tag}_${cleanFileName(l.name)} ${code}.pdf`;
}

async function barcodePng(l: Label): Promise<Buffer> {
  return bwipjs.toBuffer({
    bcid: l.bcid,
    text: l.code,
    scale: 6,
    height: 12,
    includetext: l.isGtin,
    textsize: 12,
    paddingwidth: l.isGtin ? 2 : 0,
    paddingheight: 0,
  });
}

/** Splits text into lines that fit `width` at `size`. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function centered(page: PDFPage, text: string, font: PDFFont, size: number, y: number, pageWidth: number) {
  page.drawText(text, { x: (pageWidth - font.widthOfTextAtSize(text, size)) / 2, y, size, font, color: BLACK });
}

async function casePdf(doc: PDFDocument, l: Label) {
  const W = 4 * IN;
  const H = 6 * IN;
  const page = doc.addPage([W, H]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const margin = 0.25 * IN;
  const inner = W - 2 * 0.3 * IN;

  // Logo, top centre.
  const logo = await doc.embedPng(Buffer.from(BLACK_LOGO_PNG_BASE64, "base64"));
  const logoW = 2.1 * IN;
  const logoH = logoW * LOGO_ASPECT;
  let y = H - margin - logoH;
  page.drawImage(logo, { x: (W - logoW) / 2, y, width: logoW, height: logoH });

  // Barcode, stretched to its box (Code 128 has no printed digits to distort).
  const png = await doc.embedPng(await barcodePng(l));
  const bcW = 3.4 * IN;
  const bcH = 1.05 * IN;
  y -= 0.22 * IN + bcH;
  page.drawImage(png, { x: (W - bcW) / 2, y, width: bcW, height: bcH });

  // Code text.
  y -= 0.08 * IN + 15;
  centered(page, l.code, regular, 15, y, W);

  // Origin, small at the bottom.
  const originSize = 9;
  const originY = margin;
  if (l.origin) centered(page, l.origin, regular, originSize, originY, W);

  // Fields: as big as fit (up to 19 pt), centred in the space between the code and the origin.
  const top = y - 0.2 * IN;
  const bottom = originY + originSize + 0.2 * IN;
  const raw = [`Product SKU: ${l.sku}`, `Product Name: "${l.name}"`, "Case Quantity:", `${l.caseQty ?? ""}pcs`, "Case: ___/___", "PO: ______"];
  let size = 19;
  let lines: string[] = [];
  for (; size >= 10; size -= 0.5) {
    lines = raw.flatMap((t) => wrap(t, bold, size, inner));
    if (lines.length * size * 1.3 <= top - bottom) break;
  }
  const lead = size * 1.3;
  let ly = (top + bottom) / 2 + (lines.length * lead) / 2 - size;
  for (const line of lines) {
    centered(page, line, bold, size, ly, W);
    ly -= lead;
  }
}

async function unitPdf(doc: PDFDocument, l: Label, withOrigin: boolean) {
  const W = 60 * MM;
  const H = 25 * MM;
  const page = doc.addPage([W, H]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const pad = 1 * MM;

  // Name on one line, shrunk to fit.
  let nameSize = 7.5;
  while (nameSize > 4 && bold.widthOfTextAtSize(l.name, nameSize) > W - 4 * MM) nameSize -= 0.25;
  const nameY = H - pad - nameSize;
  centered(page, l.name, bold, nameSize, nameY, W);

  // Text under the barcode: the code (Code 128 only; GTINs print their own digits) and the origin.
  const codeSize = l.showCodeText ? Math.min(7.5, 7.5 * (12 / Math.max(12, l.code.length))) : 0;
  const originSize = withOrigin ? 6.5 : 0;
  let by = pad;
  if (withOrigin && l.origin) {
    centered(page, l.origin, regular, originSize, by, W);
    by += originSize + 0.6;
  }
  if (l.showCodeText) {
    centered(page, l.code, regular, codeSize, by, W);
    by += codeSize + 0.8;
  }

  // Barcode fills the rest.
  const png = await doc.embedPng(await barcodePng(l));
  const boxW = (withOrigin ? 44 : 50) * MM;
  const boxH = nameY - nameSize * 0.3 - 1.2 - by; // clear of the name's descenders
  let w = boxW;
  let h = boxH;
  if (l.isGtin) {
    // Keep GTIN proportions (their digits are part of the image).
    const ratio = png.width / png.height;
    if (w / h > ratio) w = h * ratio;
    else h = w / ratio;
  }
  page.drawImage(png, { x: (W - w) / 2, y: by + (boxH - h) / 2, width: w, height: h });

  if (withOrigin) {
    const logo = await doc.embedPng(Buffer.from(BLACK_LOGO_PNG_BASE64, "base64"));
    const lw = 12 * MM;
    page.drawImage(logo, { x: W - 1.5 * MM - lw, y: 1 * MM, width: lw, height: lw * LOGO_ASPECT });
  }
}

export async function labelPdf(type: LabelType, l: Label): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(labelFileName(type, l).replace(/\.pdf$/, ""));
  doc.setCreator("Avant Ops");
  if (type === "case") await casePdf(doc, l);
  else await unitPdf(doc, l, type === "unit-origin");
  return doc.save();
}

/** One PDF per label: the PDF itself for one label, otherwise a .zip of separate PDFs. */
export async function labelDownload(type: LabelType, labels: Label[], today: string): Promise<{ body: Uint8Array; fileName: string; contentType: string }> {
  if (labels.length === 1) {
    return { body: await labelPdf(type, labels[0]), fileName: labelFileName(type, labels[0]), contentType: "application/pdf" };
  }
  const files: Record<string, Uint8Array> = {};
  for (const l of labels) {
    let name = labelFileName(type, l);
    for (let i = 2; name in files; i++) name = labelFileName(type, l).replace(/\.pdf$/, ` (${i}).pdf`);
    files[name] = await labelPdf(type, l);
  }
  const tag = type === "case" ? "Case Labels" : type === "unit-origin" ? "Unit Barcodes With Origin" : "Unit Barcodes No Origin";
  return { body: zipSync(files, { level: 0 }), fileName: `Avant ${tag} ${today}.zip`, contentType: "application/zip" };
}
