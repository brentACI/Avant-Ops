/** Orderable columns of the inventory table. Kept out of the client component so server code can read the list. */
export const INVENTORY_SORTS = ["sku", "name", "vendor", "lead", "tier", "suggested", "daysUntilOrder", "daysOfInventory", "daysToStockout", "available", "current", "openPo", "sales90"] as const;
export type InventorySort = (typeof INVENTORY_SORTS)[number];
