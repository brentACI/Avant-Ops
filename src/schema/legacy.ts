/**
 * The OLD sheets (Product MASTER, Avant PO Tracker), as they were laid out on
 * 2026-12-10. The app only READS these, for the one-time import into the clean
 * Avant Ops DB (src/schema/db.ts). Don't build new features on them.
 */
import type { TableSchema } from "./types";

/** Avant PO Tracker > Master PO Lines. One row per SKU per PO. */
export const legacyPoLines: TableSchema = {
  name: "Legacy PO Lines",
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
    { key: "status", header: "Status", type: "string" },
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
    { key: "shippingCost", header: "Total PO Shipping", type: "number" },
    { key: "leadTimeDays", header: "Lead Time (Days)", type: "number" },
    { key: "expectedArrival", header: "Expected Arrival", type: "date", readOnly: true },
    { key: "shippingMethod", header: "Shipping Method", type: "string" },
    { key: "notes", header: "Notes", type: "string" },
  ],
};

/** Product MASTER > Product List. One row per SKU. Header is on row 2. */
export const legacyProducts: TableSchema = {
  name: "Legacy Products",
  spreadsheet: "productMaster",
  tab: "Product List",
  headerRow: 2,
  identity: ["sku"],
  columns: [
    { key: "sku", header: "SKU", type: "string", required: true },
    { key: "name", header: "Name", type: "string" },
    { key: "status", header: "Status", type: "string" },
    { key: "unitBarcode", header: "Barcode", type: "string" },
    { key: "caseQty", header: "Case QTY", type: "number" },
    { key: "vendorCostNotes", header: "Vendor Cost Notes (Include unit cost and shipping cost details)", type: "string" },
    { key: "unitCost", header: "Unit Cost", type: "number" },
    { key: "shippingCostEstimate", header: "Shipping Cost Estimate", type: "number" },
    { key: "cogs", header: "COGS", type: "number" },
    { key: "lastCogsUpdate", header: "Last COG Update", type: "date" },
    { key: "retailPrice", header: "Retail Price", type: "number" },
    { key: "moldFee", header: "Mold Fee", type: "number" },
    { key: "primaryVendor", header: "Primary Vendor", type: "string" },
    { key: "subvendors", header: "Subvendors", type: "string" },
    { key: "leadTimeDays", header: "Lead Time (Days)", type: "number" },
    { key: "countryOfOrigin", header: "Country of Origin", type: "string" },
    { key: "hsCode", header: "Harmonization", type: "string" },
    { key: "customsDescription", header: "Customs Description", type: "string" },
    { key: "weightLbs", header: "Weight (lbs)", type: "number" },
    { key: "heightIn", header: "Height (in)", type: "number" },
    { key: "widthIn", header: "Width (in)", type: "number" },
    { key: "lengthIn", header: "Length (in)", type: "number" },
    { key: "caseIdBarcode", header: "Case ID Barcode", type: "string" },
  ],
};

/** Product MASTER > Vendor List. */
export const legacyVendors: TableSchema = {
  name: "Legacy Vendors",
  spreadsheet: "productMaster",
  tab: "Vendor List",
  headerRow: 1,
  identity: ["name"],
  columns: [
    { key: "name", header: "Vendor Name", type: "string", required: true },
    { key: "capabilities", header: "Vendor Capabilities", type: "string" },
    { key: "notes", header: "Notes", type: "string" },
    { key: "contactName", header: "Contact Name", type: "string" },
    { key: "email", header: "Email", type: "string" },
    { key: "phone", header: "Phone/Whats App", type: "string" },
    { key: "addressChinese", header: "Shipping Address (Chinese)", type: "string" },
    { key: "addressEnglish", header: "Shipping Address (English)", type: "string" },
    { key: "paymentTerms", header: "Payment Terms", type: "string" },
  ],
};

/** Product MASTER > COG History. Written by the old onEdit script. */
export const legacyCogsHistory: TableSchema = {
  name: "Legacy COGS History",
  spreadsheet: "productMaster",
  tab: "COG History",
  headerRow: 1,
  identity: ["timestamp", "sku"],
  columns: [
    { key: "timestamp", header: "Timestamp", type: "string", required: true },
    { key: "sku", header: "SKU", type: "string", required: true },
    { key: "productName", header: "Product Name", type: "string" },
    { key: "previousCogs", header: "Previous COG", type: "number" },
    { key: "newCogs", header: "New COG", type: "number" },
    { key: "notes", header: "Vendor Cost Notes", type: "string" },
  ],
};

/**
 * Avant Inventory Snapshot > Inventory Sync. Written by the old "Shopify Daily
 * Automations" script from Shopify stock and sales. The Reorder screen reads it
 * until the Shopify sync moves into the app (roadmap phase 7).
 */
export const inventorySync: TableSchema = {
  name: "Inventory Sync",
  spreadsheet: "inventorySnapshot",
  tab: "Inventory Sync",
  headerRow: 1,
  identity: ["sku"],
  columns: [
    { key: "sku", header: "SKU (Synced from Shopify)", type: "string", required: true, readOnly: true },
    { key: "name", header: "Product Name (Synced from Shopify)", type: "string", readOnly: true },
    { key: "usAvailable", header: "US Availability (Synced from Shopify)", type: "number", readOnly: true },
    { key: "nlAvailable", header: "NL Availability (Synced from Shopify)", type: "number", readOnly: true },
    { key: "usSales90", header: "US Fulfilled 90 Day Sales (Synced from Shopify)", type: "number", readOnly: true },
    { key: "nlSales90", header: "NL Fulfilled 90 Day Sales (Synced from Shopify)", type: "number", readOnly: true },
    { key: "updatedAt", header: "Updated At (Synced from Shopify)", type: "string", readOnly: true },
    { key: "status", header: "Product Status (Synced from Shopify)", type: "string", readOnly: true },
  ],
};
