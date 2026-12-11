/** Which tables the generic record screens may edit, and which fields. */
import { NOTE_EDITABLE_FIELDS, PRODUCT_EDITABLE_FIELDS, VENDOR_EDITABLE_FIELDS, notes, products, vendors } from "@/schema/db";
import type { TableSchema } from "@/schema/types";

export const EDITABLE_TABLES = {
  products: { table: products, fields: PRODUCT_EDITABLE_FIELDS, path: "/products" },
  vendors: { table: vendors, fields: VENDOR_EDITABLE_FIELDS, path: "/vendors" },
  notes: { table: notes, fields: NOTE_EDITABLE_FIELDS, path: "/notes" },
} as const satisfies Record<string, { table: TableSchema; fields: readonly string[]; path: string }>;

export type EditableTableKey = keyof typeof EDITABLE_TABLES;

export function isEditableTable(k: unknown): k is EditableTableKey {
  return typeof k === "string" && k in EDITABLE_TABLES;
}

/** Fields edited in a multi-line box. */
export const MULTILINE_FIELDS = new Set(["body", "addressEnglish", "addressChinese", "vendorCostNotes"]);

/** Fields shown wide (full row) in forms. */
export const WIDE_FIELDS = new Set(["title", "body", "vendorCostNotes", "customsDescription", "addressEnglish", "addressChinese", "notes", "capabilities", "name", "subvendors"]);
