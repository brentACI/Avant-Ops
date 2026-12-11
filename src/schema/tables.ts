/**
 * The single source of truth for every sheet tab the app reads or writes.
 *
 * Renaming, removing or duplicating one of these headers in the sheet makes the
 * app refuse to read or write that table and show exactly which header is wrong.
 * To rename a column on purpose: change the header in the sheet AND the
 * `header` value here in the same change. Never change a `key`.
 *
 * Column order in the sheet does not matter. Extra columns that are not listed
 * here are ignored, so you can add helper columns freely.
 */
import type { TableSchema } from "./types";

export const PO_STATUSES = [
  "Draft",
  "Quote Requested",
  "Ordered",
  "Closed",
  "Canceled",
] as const;
export type PoStatus = (typeof PO_STATUSES)[number];

export const PRODUCT_STATUSES = ["Active", "DRAFT", "Discontinued"] as const;

/** Avant PO Tracker > Master PO Lines. One row per SKU per PO. */
export const poLines: TableSchema = {
  name: "PO Lines",
  spreadsheet: "poTracker",
  tab: "Master PO Lines",
  headerRow: 5,
  identity: ["poNumber", "sku"],
  columns: [
    { key: "poNumber", header: "PO #", type: "string", required: true },
    { key: "orderQty", header: "Order Qty (Units)", type: "number", readOnly: true },
    { key: "totalLandedCost", header: "Total Landed Cost", type: "number", readOnly: true },
    { key: "sku", header: "SKU", type: "string", required: true },
    { key: "dateCreated", header: "Date Created", type: "date" },
    { key: "lastUpdated", header: "Last Updated", type: "date" },
    { key: "status", header: "Status", type: "enum", options: PO_STATUSES, required: true },
    { key: "vendor", header: "Vendor", type: "string" },
    { key: "productName", header: "Product Name", type: "string" },
    { key: "productBarcode", header: "Product Barcode", type: "string" },
    { key: "caseQty", header: "Case QTY", type: "number" },
    { key: "caseIdBarcode", header: "Case ID Barcode", type: "string" },
    { key: "usQty", header: "US Warehouse Qty", type: "number" },
    { key: "nlQty", header: "NL/EU Warehouse Qty", type: "number" },
    { key: "officeQty", header: "US Design Office Qty", type: "number" },
    { key: "unitCost", header: "Unit Cost", type: "number" },
    { key: "lineSubtotal", header: "Line Subtotal", type: "number", readOnly: true },
    { key: "poShipping", header: "Total PO Shipping", type: "number" },
    { key: "leadTimeDays", header: "Lead Time (Days)", type: "number" },
    { key: "expectedArrival", header: "Expected Arrival", type: "date", readOnly: true },
    { key: "shippingMethod", header: "Shipping Method", type: "string" },
    { key: "notes", header: "Notes", type: "string" },
  ],
};

/** PO line fields people can edit in the app. Everything else is set by the sheet or by other flows. */
export const PO_EDITABLE_FIELDS = [
  "status",
  "usQty",
  "nlQty",
  "officeQty",
  "unitCost",
  "poShipping",
  "leadTimeDays",
  "shippingMethod",
  "notes",
] as const;

/** Product MASTER > Product List. One row per SKU. */
export const products: TableSchema = {
  name: "Products",
  spreadsheet: "productMaster",
  tab: "Product List",
  headerRow: 2,
  identity: ["sku"],
  columns: [
    { key: "sku", header: "SKU", type: "string", required: true },
    { key: "name", header: "Name", type: "string" },
    { key: "status", header: "Status", type: "string" },
    { key: "barcode", header: "Barcode", type: "string" },
    { key: "caseQty", header: "Case QTY", type: "number" },
    { key: "unitCost", header: "Unit Cost", type: "number" },
    { key: "shippingCostEstimate", header: "Shipping Cost Estimate", type: "number" },
    { key: "cogs", header: "COGS", type: "number" },
    { key: "retailPrice", header: "Retail Price", type: "number" },
    { key: "primaryVendor", header: "Primary Vendor", type: "string" },
    { key: "leadTimeDays", header: "Lead Time (Days)", type: "number" },
    { key: "countryOfOrigin", header: "Country of Origin", type: "string" },
    { key: "hsCode", header: "Harmonization", type: "string" },
    { key: "caseIdBarcode", header: "Case ID Barcode", type: "string" },
  ],
};

/** Product MASTER > Vendor List. One row per vendor. */
export const vendors: TableSchema = {
  name: "Vendors",
  spreadsheet: "productMaster",
  tab: "Vendor List",
  headerRow: 1,
  identity: ["name"],
  columns: [
    { key: "name", header: "Vendor Name", type: "string", required: true },
    { key: "capabilities", header: "Vendor Capabilities", type: "string" },
    { key: "contactName", header: "Contact Name", type: "string" },
    { key: "email", header: "Email", type: "string" },
    { key: "addressEnglish", header: "Shipping Address (English)", type: "string" },
    { key: "paymentTerms", header: "Payment Terms", type: "string" },
  ],
};

export const ALL_TABLES = [poLines, products, vendors] as const;
