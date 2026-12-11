/**
 * The clean Avant Ops DB: one spreadsheet in the company Shared Drive, one tab
 * per table, headers in row 1, plain values only (no formulas, merges or colors).
 * The app is the only writer. People get view access to read, filter and export.
 *
 * Rules:
 * - Headers are the contract. Rename one only together with `header` here.
 * - Never change a `key`.
 * - Totals (order qty, subtotal, landed cost, expected arrival) are computed in
 *   src/lib/po.ts, not stored, so they can never drift from their inputs.
 * - Dates are stored as text "YYYY-MM-DD" and timestamps as ISO 8601 (UTC).
 */
import type { TableSchema } from "./types";

export const PO_STATUSES = ["Draft", "Quote Requested", "Ordered", "Received", "Closed", "Canceled"] as const;
export type PoStatus = (typeof PO_STATUSES)[number];
/** Statuses that count as incoming stock. */
export const OPEN_PO_STATUSES: readonly string[] = ["Draft", "Quote Requested", "Ordered"];

export const PRODUCT_STATUSES = ["Active", "Draft", "Discontinued"] as const;

export const products: TableSchema = {
  name: "Products",
  spreadsheet: "db",
  tab: "Products",
  headerRow: 1,
  identity: ["sku"],
  columns: [
    { key: "sku", header: "SKU", type: "string", required: true },
    { key: "name", header: "Name", type: "string", required: true },
    { key: "status", header: "Status", type: "enum", options: PRODUCT_STATUSES, required: true },
    { key: "unitBarcode", header: "Unit Barcode", type: "string" },
    { key: "caseQty", header: "Case Qty", type: "number" },
    { key: "caseIdBarcode", header: "Case ID Barcode", type: "string" },
    { key: "primaryVendor", header: "Primary Vendor", type: "string" },
    { key: "subvendors", header: "Subvendors", type: "string" },
    { key: "leadTimeDays", header: "Lead Time (days)", type: "number" },
    { key: "unitCost", header: "Unit Cost (USD)", type: "number" },
    { key: "shippingCostEstimate", header: "Shipping Cost Estimate (USD)", type: "number" },
    { key: "cogs", header: "COGS (USD)", type: "number" },
    { key: "vendorCostNotes", header: "Vendor Cost Notes", type: "string" },
    { key: "retailPrice", header: "Retail Price (USD)", type: "number" },
    { key: "moldFee", header: "Mold Fee (USD)", type: "number" },
    { key: "countryOfOrigin", header: "Country of Origin", type: "string" },
    { key: "hsCode", header: "HS Code", type: "string" },
    { key: "customsDescription", header: "Customs Description", type: "string" },
    { key: "weightLbs", header: "Weight (lbs)", type: "number" },
    { key: "heightIn", header: "Height (in)", type: "number" },
    { key: "widthIn", header: "Width (in)", type: "number" },
    { key: "lengthIn", header: "Length (in)", type: "number" },
  ],
};

export const vendors: TableSchema = {
  name: "Vendors",
  spreadsheet: "db",
  tab: "Vendors",
  headerRow: 1,
  identity: ["name"],
  columns: [
    { key: "name", header: "Vendor Name", type: "string", required: true },
    { key: "capabilities", header: "Capabilities", type: "string" },
    { key: "contactName", header: "Contact Name", type: "string" },
    { key: "email", header: "Email", type: "string" },
    { key: "phone", header: "Phone / WhatsApp", type: "string" },
    { key: "addressEnglish", header: "Address (English)", type: "string" },
    { key: "addressChinese", header: "Address (Chinese)", type: "string" },
    { key: "paymentTerms", header: "Payment Terms", type: "string" },
    { key: "notes", header: "Notes", type: "string" },
  ],
};

/** One row per SKU per PO. `lineId` is permanent and unique (e.g. "83-1028-RED"). */
export const poLines: TableSchema = {
  name: "PO Lines",
  spreadsheet: "db",
  tab: "PO Lines",
  headerRow: 1,
  identity: ["lineId"],
  columns: [
    { key: "lineId", header: "Line ID", type: "string", required: true },
    { key: "poNumber", header: "PO #", type: "string", required: true },
    { key: "sku", header: "SKU", type: "string", required: true },
    { key: "status", header: "Status", type: "enum", options: PO_STATUSES, required: true },
    { key: "vendor", header: "Vendor", type: "string" },
    { key: "productName", header: "Product Name", type: "string" },
    { key: "unitBarcode", header: "Unit Barcode", type: "string" },
    { key: "caseQty", header: "Case Qty", type: "number" },
    { key: "caseIdBarcode", header: "Case ID Barcode", type: "string" },
    { key: "usQty", header: "US Warehouse Qty", type: "number" },
    { key: "nlQty", header: "NL Warehouse Qty", type: "number" },
    { key: "officeQty", header: "Design Office Qty", type: "number" },
    { key: "unitCost", header: "Unit Cost (USD)", type: "number" },
    { key: "shippingCost", header: "Shipping Cost (USD)", type: "number" },
    { key: "leadTimeDays", header: "Lead Time (days)", type: "number" },
    { key: "shippingMethod", header: "Shipping Method", type: "string" },
    { key: "dateCreated", header: "Date Created", type: "date", required: true },
    { key: "lastUpdated", header: "Last Updated", type: "date" },
    { key: "updatedBy", header: "Updated By", type: "string" },
    { key: "notes", header: "Notes", type: "string" },
  ],
};

/** PO line fields people can edit in the app. */
export const PO_EDITABLE_FIELDS = [
  "status",
  "usQty",
  "nlQty",
  "officeQty",
  "unitCost",
  "shippingCost",
  "leadTimeDays",
  "shippingMethod",
  "notes",
] as const;

/** Product fields people can edit in the app (everything but the SKU). */
export const PRODUCT_EDITABLE_FIELDS = products.columns.map((c) => c.key).filter((k) => k !== "sku");
/** Vendor fields people can edit in the app (everything but the name, which POs refer to). */
export const VENDOR_EDITABLE_FIELDS = vendors.columns.map((c) => c.key).filter((k) => k !== "name");

export const cogsHistory: TableSchema = {
  name: "COGS History",
  spreadsheet: "db",
  tab: "COGS History",
  headerRow: 1,
  identity: ["timestamp", "sku"],
  columns: [
    { key: "timestamp", header: "Timestamp", type: "string", required: true },
    { key: "sku", header: "SKU", type: "string", required: true },
    { key: "productName", header: "Product Name", type: "string" },
    { key: "previousCogs", header: "Previous COGS (USD)", type: "number" },
    { key: "newCogs", header: "New COGS (USD)", type: "number" },
    { key: "notes", header: "Notes", type: "string" },
    { key: "changedBy", header: "Changed By", type: "string" },
  ],
};

/** Company settings: warehouse addresses, PO terms. One row per key. */
export const settings: TableSchema = {
  name: "Settings",
  spreadsheet: "db",
  tab: "Settings",
  headerRow: 1,
  identity: ["key"],
  columns: [
    { key: "key", header: "Key", type: "string", required: true },
    { key: "value", header: "Value", type: "string" },
    { key: "description", header: "Description", type: "string" },
  ],
};

/**
 * The settings the app knows about, with defaults used until a value is saved.
 * Shown and edited on /settings.
 */
export const SETTING_DEFS = [
  { key: "company.name", label: "Company name (on POs)", default: "Avant Climbing" },
  { key: "company.address", label: "Company address (on POs)", default: "" },
  { key: "company.email", label: "PO contact email", default: "" },
  { key: "warehouse.us", label: "US warehouse ship-to address", default: "" },
  { key: "warehouse.nl", label: "NL warehouse ship-to address", default: "" },
  { key: "warehouse.office", label: "Design office ship-to address", default: "" },
  { key: "po.terms", label: "Terms printed on every PO", default: "" },
  { key: "reorder.cycleDays", label: "Reorder: days between orders", default: "30" },
  { key: "reorder.safetyDays", label: "Reorder: safety stock (days of sales)", default: "14" },
  { key: "reorder.roundTo", label: "Reorder: round up to this many units if a product has no case qty", default: "25" },
] as const;
export type SettingKey = (typeof SETTING_DEFS)[number]["key"];

/** Every change made through the app: who, when, what, before and after. Append only. */
export const changeLog: TableSchema = {
  name: "Change Log",
  spreadsheet: "db",
  tab: "Change Log",
  headerRow: 1,
  identity: ["timestamp", "recordId", "field"],
  columns: [
    { key: "timestamp", header: "Timestamp", type: "string", required: true },
    { key: "user", header: "User", type: "string", required: true },
    { key: "table", header: "Table", type: "string", required: true },
    { key: "recordId", header: "Record", type: "string", required: true },
    { key: "field", header: "Field", type: "string", required: true },
    { key: "oldValue", header: "Old Value", type: "string" },
    { key: "newValue", header: "New Value", type: "string" },
  ],
};

export const NOTE_CATEGORIES = ["Brand", "How-to", "Products", "Vendors", "Shipping", "Other"] as const;

/**
 * Notes: brand standards, how-tos and reference info that used to live in
 * stray sheet cells. One row per note; the body is plain text.
 */
export const notes: TableSchema = {
  name: "Notes",
  spreadsheet: "db",
  tab: "Notes",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Note ID", type: "string", required: true },
    { key: "title", header: "Title", type: "string", required: true },
    { key: "category", header: "Category", type: "enum", options: NOTE_CATEGORIES, required: true },
    { key: "body", header: "Body", type: "string" },
    { key: "updatedAt", header: "Last Updated", type: "date" },
    { key: "updatedBy", header: "Updated By", type: "string" },
  ],
};
export const NOTE_EDITABLE_FIELDS = ["title", "category", "body"] as const;

/** Every DB table, in tab order. */
export const DB_TABLES = [products, vendors, poLines, notes, cogsHistory, settings, changeLog] as const;

/*
 * Order changes: customer requests to add, remove or swap products on a Shopify
 * order, or cancel it. One row per request (a "ticket"). See src/lib/order-changes/.
 */
export const ORDER_CHANGE_KINDS = ["Edit", "Cancel"] as const;
export const ORDER_CHANGE_TICKET_STATUSES = ["Open", "Done"] as const;
/**
 * Suggested: waiting for approval. Working: a Shopify call is running.
 * Check Shopify: a call may or may not have gone through; look before retrying.
 */
export const ORDER_CHANGE_ACTION_STATUSES = [
  "Suggested",
  "Working",
  "Auto-completed",
  "Approved",
  "Failed",
  "Check Shopify",
  "Skipped",
  "Undone",
] as const;
export const ORDER_CHANGE_REPLY_STATUSES = ["To send", "Sent", "Not needed"] as const;

export const orderChanges: TableSchema = {
  name: "Order Changes",
  spreadsheet: "db",
  tab: "Order Changes",
  headerRow: 1,
  identity: ["ticketId"],
  columns: [
    { key: "ticketId", header: "Ticket ID", type: "string", required: true },
    { key: "createdAt", header: "Created", type: "string", required: true },
    { key: "createdBy", header: "Created By", type: "string" },
    { key: "status", header: "Ticket Status", type: "enum", options: ORDER_CHANGE_TICKET_STATUSES, required: true },
    { key: "orderNumber", header: "Order #", type: "string", required: true },
    { key: "orderId", header: "Shopify Order ID", type: "string" },
    { key: "customerName", header: "Customer Name", type: "string" },
    { key: "customerEmail", header: "Customer Email", type: "string" },
    { key: "sourceLink", header: "Source Link", type: "string" },
    { key: "summary", header: "Request Summary", type: "string" },
    { key: "kind", header: "Change Type", type: "enum", options: ORDER_CHANGE_KINDS, required: true },
    /** JSON list of {op: "add"|"remove", sku, quantity}. Empty for cancellations. */
    { key: "lines", header: "Requested Lines", type: "string" },
    { key: "suggestedAction", header: "Suggested Action", type: "string" },
    { key: "priceDifference", header: "Price Difference (USD)", type: "number" },
    { key: "guardrails", header: "Guardrail Result", type: "string" },
    { key: "actionStatus", header: "Action Status", type: "enum", options: ORDER_CHANGE_ACTION_STATUSES, required: true },
    { key: "actionResult", header: "Action Result", type: "string" },
    /** JSON: what was done in Shopify, enough to undo an edit. */
    { key: "undoData", header: "Undo Data", type: "string" },
    { key: "replyDraft", header: "Reply Draft", type: "string" },
    { key: "replyStatus", header: "Reply Status", type: "enum", options: ORDER_CHANGE_REPLY_STATUSES, required: true },
    { key: "lastUpdated", header: "Last Updated", type: "string" },
    { key: "updatedBy", header: "Updated By", type: "string" },
  ],
};
