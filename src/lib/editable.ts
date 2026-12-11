/** Which tables the generic record screens may edit, and which fields. */
import { ISSUE_EDITABLE_FIELDS, NOTE_EDITABLE_FIELDS, PRODUCT_EDITABLE_FIELDS, SHOP_EDITABLE_FIELDS, VENDOR_EDITABLE_FIELDS, notes, productIssues, products, shops, vendors } from "@/schema/db";
import type { TableSchema } from "@/schema/types";

export const EDITABLE_TABLES = {
  products: { table: products, fields: PRODUCT_EDITABLE_FIELDS, path: "/products" },
  vendors: { table: vendors, fields: VENDOR_EDITABLE_FIELDS, path: "/vendors" },
  notes: { table: notes, fields: NOTE_EDITABLE_FIELDS, path: "/notes" },
  issues: { table: productIssues, fields: ISSUE_EDITABLE_FIELDS, path: "/products/issues" },
  shops: { table: shops, fields: SHOP_EDITABLE_FIELDS, path: "/wholesale" },
} as const satisfies Record<string, { table: TableSchema; fields: readonly string[]; path: string }>;

export type EditableTableKey = keyof typeof EDITABLE_TABLES;

export function isEditableTable(k: unknown): k is EditableTableKey {
  return typeof k === "string" && k in EDITABLE_TABLES;
}

/** Fields edited in a multi-line box. */
export const MULTILINE_FIELDS = new Set(["body", "details", "addressEnglish", "addressChinese", "vendorCostNotes", "taxNotes", "notes"]);

/** Fields shown wide (full row) in forms. */
export const WIDE_FIELDS = new Set(["title", "body", "details", "vendorCostNotes", "customsDescription", "addressEnglish", "addressChinese", "notes", "capabilities", "name", "subvendors", "taxNotes", "nextAction", "street"]);
