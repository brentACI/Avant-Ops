/**
 * Packaging labels and the OTW (ShipHero) product upload. Port of the old
 * Label Generator menus "Avant Labels" and "Create OTW Upload".
 *
 * Barcodes are drawn here with bwip-js (no outside barcode web services, unlike
 * the old script). Labels are printed from the browser at their real size:
 * case label 4 × 6 in, unit barcode 60 × 25 mm, matching the old Slides templates.
 */
import { caseBarcodeFor } from "./po";
import bwipjs from "bwip-js/node";
import type { CellValue } from "@/schema/types";

type Values = Record<string, CellValue>;

export const LABEL_TYPES = {
  case: { title: "Case label", size: { w: "4in", h: "6in" } },
  unit: { title: "Unit barcode (no origin)", size: { w: "60mm", h: "25mm" } },
  "unit-origin": { title: "Unit barcode (with origin, spare parts)", size: { w: "60mm", h: "25mm" } },
} as const;
export type LabelType = keyof typeof LABEL_TYPES;
export const isLabelType = (s: unknown): s is LabelType => typeof s === "string" && s in LABEL_TYPES;

const COUNTRY_MAP: Record<string, string> = { CN: "Made in China", US: "Made in USA", TW: "Made in Taiwan", VN: "Made in Vietnam" };
const COUNTRY_NAMES: Record<string, string> = { CHINA: "CN", USA: "US", "UNITED STATES": "US", TAIWAN: "TW", VIETNAM: "VN", "VIET NAM": "VN" };

/** Country code or name → label text. Unknown names keep their own capitalization ("Made in Portugal"). */
export function originText(code: CellValue | undefined): string {
  const raw = String(code ?? "").trim();
  const c = raw.toUpperCase() || "CN";
  const known = COUNTRY_MAP[c] ?? COUNTRY_MAP[COUNTRY_NAMES[c] ?? ""];
  if (known) return known;
  return `Made in ${raw.length > 2 ? raw.charAt(0).toUpperCase() + raw.slice(1) : c}`;
}

/** GS1 mod-10 check digit, as in the old script. */
export function isValidGs1Mod10(digits: string): boolean {
  let sum = 0;
  const len = digits.length;
  for (let i = 0; i < len - 1; i++) {
    const n = Number(digits[i]);
    sum += (len - 2 - i) % 2 === 0 ? n * 3 : n;
  }
  return (10 - (sum % 10)) % 10 === Number(digits[len - 1]);
}

export interface BarcodeSpec {
  code: string;
  bcid: "upca" | "ean13" | "code128";
  label: "UPC-A" | "EAN-13" | "Code 128";
  isGtin: boolean;
}

/** 12 valid digits → UPC-A, 13 → EAN-13, anything else → Code 128. */
export function classifyUnitBarcode(raw: string): BarcodeSpec {
  const compact = raw.replace(/\s+/g, "");
  if (/^\d{12}$/.test(compact) && isValidGs1Mod10(compact)) return { code: compact, bcid: "upca", label: "UPC-A", isGtin: true };
  if (/^\d{13}$/.test(compact) && isValidGs1Mod10(compact)) return { code: compact, bcid: "ean13", label: "EAN-13", isGtin: true };
  return { code: raw.trim(), bcid: "code128", label: "Code 128", isGtin: false };
}

/** SVG markup for a barcode. GTINs carry their own human-readable digits, like the old labels. */
export function barcodeSvg(spec: Pick<BarcodeSpec, "code" | "bcid" | "isGtin">): string {
  const svg = bwipjs.toSVG({
    bcid: spec.bcid,
    text: spec.code,
    scale: 2,
    height: 12,
    includetext: spec.isGtin,
    paddingwidth: spec.isGtin ? 2 : 6,
    paddingheight: 1,
  });
  // Barcodes without printed digits (Code 128) fill their box: bars stretch to the full height instead of
  // keeping bwip's aspect ratio, which left a short barcode with gaps above and below. Stretching keeps
  // every bar's relative width, so it still scans. GTINs keep their ratio so their digits aren't distorted.
  return spec.isGtin ? svg : svg.replace("<svg ", '<svg preserveAspectRatio="none" ');
}

const str = (v: CellValue | undefined) => String(v ?? "").trim().replace(/^"+|"+$/g, "");
const blank = (s: string) => !s || s.toUpperCase() === "N/A";

export interface Label {
  sku: string;
  name: string;
  /** What's encoded in the barcode. */
  code: string;
  symbology: string;
  svg: string;
  caseQty?: string;
  origin?: string;
  /** Show the code as text under the barcode (Code 128 unit labels). */
  showCodeText: boolean;
  bcid: BarcodeSpec["bcid"];
  isGtin: boolean;
}

/**
 * Builds labels for the chosen products. Products without the needed barcode
 * are skipped with a reason, like the old script.
 */
export function buildLabels(type: LabelType, products: Values[]): { labels: Label[]; skipped: string[] } {
  const labels: Label[] = [];
  const skipped: string[] = [];
  for (const p of products) {
    const sku = str(p.sku);
    const name = str(p.name);
    if (type === "case") {
      const code = str(p.caseIdBarcode) || caseBarcodeFor(sku, p.caseQty);
      if (blank(code)) {
        skipped.push(`${sku}: no Case ID Barcode`);
        continue;
      }
      const spec = { code, bcid: "code128" as const, isGtin: false };
      labels.push({ sku, name, code, symbology: "Code 128", svg: barcodeSvg(spec), caseQty: str(p.caseQty), origin: originText(p.countryOfOrigin), showCodeText: true, bcid: spec.bcid, isGtin: false });
    } else {
      const raw = str(p.unitBarcode);
      if (blank(raw)) {
        skipped.push(`${sku}: no Unit Barcode`);
        continue;
      }
      const spec = classifyUnitBarcode(raw);
      try {
        labels.push({
          sku,
          name,
          code: spec.code,
          symbology: spec.label,
          svg: barcodeSvg(spec),
          origin: type === "unit-origin" ? originText(p.countryOfOrigin) : undefined,
          showCodeText: !spec.isGtin,
          bcid: spec.bcid,
          isGtin: spec.isGtin,
        });
      } catch (e) {
        skipped.push(`${sku}: barcode "${raw}" can't be drawn (${e instanceof Error ? e.message : String(e)})`);
      }
    }
  }
  return { labels, skipped };
}

// ---------------------------------------------------------------------------
// OTW (ShipHero) product upload

export const SHIPHERO_HEADERS = [
  "Name", "SKU", "On Hand", "Thumbnail", "Reorder Level", "Reorder Amount", "Bin", "Overstock Bin", "Barcode", "Value",
  "Customs Value", "Customs Description", "Price", "No Air", "Weight", "Height", "Width", "Length", "Reserved",
  "Country Of Manufacture", "Tariff Code", "Do Not Cycle Count", "Ignore On Invoice", "Ignore On Customs", "Not Owned",
  "Product Note", "Virtual Product", "Custom Product", "Value Currency", "Final Sale", "Build Kit", "Dropship", "Tags", "Active",
] as const;

const numOrBlank = (v: CellValue | undefined): number | "" => {
  if (v === null || v === undefined || v === "") return "";
  const n = typeof v === "number" ? v : Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : "";
};

/** Same columns and rules as the old script: Value = COGS, Customs Value = Price = retail price, Active = 1. */
export function otwUploadRows(products: Values[]): { rows: (string | number)[][]; warnings: string[] } {
  const rows: (string | number)[][] = [];
  const warnings: string[] = [];
  for (const p of products) {
    const sku = str(p.sku);
    const name = str(p.name);
    if (!sku || !name) continue;
    const barcode = str(p.unitBarcode);
    const origin = (str(p.countryOfOrigin) || "CN").toUpperCase();
    const tariff = str(p.hsCode);
    const value = numOrBlank(p.cogs);
    const price = numOrBlank(p.retailPrice);
    const customs = str(p.customsDescription);
    const weight = numOrBlank(p.weightLbs);
    const height = numOrBlank(p.heightIn);
    const width = numOrBlank(p.widthIn);
    const length = numOrBlank(p.lengthIn);
    const missing = [
      [!barcode, "Barcode"],
      [value === "", "COGS"],
      [price === "", "Retail Price"],
      [!customs, "Customs Description"],
      [weight === "", "Weight (lbs)"],
      [height === "", "Height (in)"],
      [width === "", "Width (in)"],
      [length === "", "Length (in)"],
      [!tariff, "HS Code"],
    ]
      .filter(([m]) => m)
      .map(([, label]) => label);
    if (missing.length) warnings.push(`${sku}: missing ${missing.join(", ")}`);
    const row: (string | number)[] = Array(SHIPHERO_HEADERS.length).fill("");
    const set = (h: (typeof SHIPHERO_HEADERS)[number], v: string | number) => (row[SHIPHERO_HEADERS.indexOf(h)] = v);
    set("Name", name);
    set("SKU", sku);
    set("Barcode", barcode);
    set("Value", value);
    set("Customs Value", price);
    set("Customs Description", customs);
    set("Price", price);
    set("Weight", weight);
    set("Height", height);
    set("Width", width);
    set("Length", length);
    set("Country Of Manufacture", origin);
    set("Tariff Code", tariff);
    set("Active", 1);
    rows.push(row);
  }
  return { rows, warnings };
}

export function toCsv(rows: readonly (readonly (string | number)[])[]): string {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function otwFileName(skus: string[]): string {
  const label = skus.length <= 5 ? skus.join(", ") : `${skus.slice(0, 4).join(", ")} +${skus.length - 4} more`;
  return `shiphero_upload - ${label}.csv`;
}
