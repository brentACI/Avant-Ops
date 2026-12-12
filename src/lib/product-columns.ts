/** The columns the Products table can show (picked per person; see the Columns menu). */
export const PRODUCT_COLUMN_KEYS = [
  "name", "status", "vendor", "barcode", "caseQty", "unitCost", "shipEst", "cogs", "retail", "margin", "leadTime",
  "origin", "hsCode", "weight", "dims", "launchGroup", "gaps",
] as const;
export type ProductColumn = (typeof PRODUCT_COLUMN_KEYS)[number];

export const PRODUCT_COLUMN_LABELS: Record<ProductColumn, string> = {
  name: "Name", status: "Status", vendor: "Vendor", barcode: "Unit barcode", caseQty: "Case qty", unitCost: "Unit cost", shipEst: "Weighted ship",
  cogs: "COGS", retail: "Retail", margin: "Margin", leadTime: "Lead time", origin: "Origin", hsCode: "HS code", weight: "Weight (lb)",
  dims: "L × W × H (in)", launchGroup: "Launch group", gaps: "Gaps",
};

export const DEFAULT_PRODUCT_COLUMNS: ProductColumn[] = ["name", "vendor", "caseQty", "unitCost", "cogs", "retail", "margin", "leadTime", "gaps"];

/** Columns that show costs or vendors: left out for roles that can't see them (seesProductCosts). */
export const PRODUCT_COST_COLUMNS = new Set<ProductColumn>(["vendor", "unitCost", "shipEst", "cogs", "margin"]);
