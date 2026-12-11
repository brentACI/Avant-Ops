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
  { key: "company.name", label: "Company name (PO header)", default: "Avant Climbing Innovations" },
  { key: "company.address", label: "Company address (PO footer)", default: "" },
  { key: "company.email", label: "Company email (PO footer)", default: "" },
  { key: "company.billTo", label: "Bill to (printed on every PO)", default: "" },
  { key: "warehouse.us", label: "Ship to: US warehouse", default: "" },
  { key: "warehouse.nl", label: "Ship to: EU warehouse (NL)", default: "" },
  { key: "warehouse.office", label: "Ship to: US design office", default: "" },
  { key: "po.terms", label: "Notes to supplier (printed on every PO and RFQ)", default: "" },
  { key: "po.requirements", label: "PO Requirements (printed as page 2 of every PO and RFQ)", default: "" },
  { key: "inventory.cycleA", label: "Inventory: days of stock to order for A-tier SKUs", default: "60" },
  { key: "inventory.cycleB", label: "Inventory: days of stock to order for B-tier SKUs", default: "90" },
  { key: "inventory.cycleC", label: "Inventory: days of stock to order for C-tier SKUs", default: "180" },
  { key: "inventory.safetyDays", label: "Inventory: safety stock (days of sales)", default: "15" },
  { key: "inventory.orderWindowDays", label: "Inventory: suggest an order when it's due within this many days", default: "30" },
  { key: "inventory.roundTo", label: "Inventory: round suggested orders up to this many units (unless a SKU sets its own)", default: "25" },
  { key: "inventory.seaLeadDays", label: "Inventory: lead times of this many days or more ship by Sea, shorter by Air", default: "90" },
  { key: "inventory.tierA", label: "Inventory: A tier = top share of 90-day sales (0.8 = 80%)", default: "0.8" },
  { key: "inventory.tierB", label: "Inventory: B tier = up to this share of 90-day sales (0.95 = 95%)", default: "0.95" },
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

/**
 * Per-SKU inventory inputs that used to be the "Manual Inputs" columns of the
 * old US/NL Inventory Snapshot tabs. One row per SKU, only for SKUs that need one.
 */
export const inventoryInputs: TableSchema = {
  name: "Inventory Inputs",
  spreadsheet: "db",
  tab: "Inventory Inputs",
  headerRow: 1,
  identity: ["sku"],
  columns: [
    { key: "sku", header: "SKU", type: "string", required: true },
    { key: "usPreBooks", header: "US Pre-Books Committed", type: "number" },
    { key: "nlPreBooks", header: "NL Pre-Books Committed", type: "number" },
    { key: "orderMultiple", header: "Order Multiple (units)", type: "number" },
    { key: "notes", header: "Notes", type: "string" },
    { key: "updatedAt", header: "Last Updated", type: "date" },
    { key: "updatedBy", header: "Updated By", type: "string" },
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
export const DB_TABLES = [products, vendors, poLines, inventoryInputs, notes, cogsHistory, settings, changeLog] as const;
