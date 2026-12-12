/**
 * Demo data for local development and screenshots: `npm run dev:demo`.
 * Never used in production (see getDb in sheets.ts).
 */
import { DB_TABLES, poSuggestions, csTickets, fulfillmentCharges, fulfillmentInvoiceLines, notes, poLines, productIssues, marketingWeekly, productNotes, products, settings, licenseDeals, shops, shopifyInventory, vendors } from "@/schema/db";
import { previousWeeks, shiftDate } from "./reports";
import { todayIso } from "./forms";
import { MemorySheet } from "./memory-sheet";
import type { TableSchema } from "@/schema/types";
import type { CellValue } from "@/schema/types";
import { demoTickets } from "./cs/demo";
import { rowFromTicket } from "./cs/store";
import { demoFulfillment } from "./demo-fulfillment";

function tab(table: TableSchema, rows: Record<string, CellValue | undefined>[]): CellValue[][] {
  return [table.columns.map((c) => c.header), ...rows.map((r) => table.columns.map((c) => r[c.key] ?? ""))];
}

export function demoSheet(): MemorySheet {
  const p = [
    { sku: "1001", name: "Quick-Fire Cam Release (3 Pack)", status: "Active", caseQty: 50, primaryVendor: "Northwind Webbing Co.", leadTimeDays: 45, unitCost: 1.15, shippingCostEstimate: 0.12, cogs: 1.27, retailPrice: 14.95, unitBarcode: "198168000011", caseIdBarcode: "C-1001-50" },
    { sku: "1002", name: "Soft-Cinch Backfeed Preventer (5 Pack)", status: "Active", caseQty: 100, primaryVendor: "Northwind Webbing Co.", leadTimeDays: 45, unitCost: 0.82, shippingCostEstimate: 0.08, cogs: 0.9, retailPrice: 12.95, unitBarcode: "AV1002SCBP5PK" },
    { sku: "1004", name: "LRS Chest Harness", status: "Active", caseQty: 25, primaryVendor: "Harbor Buckle Ltd.", leadTimeDays: 120, unitCost: 9.4, shippingCostEstimate: 0.6, cogs: 10, retailPrice: 59.95, unitBarcode: "198168000042", caseIdBarcode: "10198168000049", countryOfOrigin: "Vietnam" },
    { sku: "1016", name: "Rip Strip Rope Protector", status: "Active", caseQty: 50, primaryVendor: "Summit Sports Products", leadTimeDays: 120, unitCost: 3.1, shippingCostEstimate: 0.25, cogs: 3.35, retailPrice: 24.95 },
    { sku: "1025", name: "Rip-Strip HD Rope Protector", status: "Active", primaryVendor: "Summit Sports Products", leadTimeDays: 120, unitCost: 4.2, retailPrice: 29.95 },
    { sku: "1026-BLK", name: "Clip Brush - Black", status: "Draft", primaryVendor: "Harbor Buckle Ltd.", unitCost: 4.75, retailPrice: 24.95 },
    { sku: "1026-RED", name: "Clip Brush - Red", status: "Draft", primaryVendor: "Harbor Buckle Ltd.", unitCost: 4.75, retailPrice: 24.95, launchChecklist: "- [x] Turn the product from Draft to Active — ✓ demo 2026-12-10" },
    { sku: "1032", name: "Crag Bucket", status: "Concept", targetLaunch: "2027-04-01" },
  ];
  const v = [
    { name: "Northwind Webbing Co.", contactName: "Lily Chen", email: "sales@example.com", paymentTerms: "30% deposit, 70% before shipping", website: "northwind.en.alibaba.com", notes: "Long-time webbing supplier; good on short runs." },
    { name: "Harbor Buckle Ltd.", contactName: "Kevin Wu", email: "kevin@example.com", paymentTerms: "Net 30" },
    { name: "Summit Sports Products", contactName: "Anna Lin", email: "anna@example.com", paymentTerms: "50/50" },
  ];
  const l = [
    { lineId: "83-1004", poNumber: "83", sku: "1004", status: "Ordered", vendor: "Harbor Buckle Ltd.", productName: "LRS Chest Harness", caseQty: 25, usQty: 400, nlQty: 200, unitCost: 9.4, shippingCost: 310, leadTimeDays: 120, shippingMethod: "Sea", dateCreated: "2026-09-02" },
    { lineId: "84-1001", poNumber: "84", sku: "1001", status: "Draft", vendor: "Northwind Webbing Co.", productName: "Quick-Fire Cam Release (3 Pack)", caseQty: 50, usQty: 500, nlQty: 250, unitCost: 1.15, shippingCost: 90, leadTimeDays: 45, dateCreated: "2026-12-08" },
    { lineId: "84-1002", poNumber: "84", sku: "1002", status: "Draft", vendor: "Northwind Webbing Co.", productName: "Soft-Cinch Backfeed Preventer (5 Pack)", caseQty: 100, usQty: 1000, nlQty: 500, unitCost: 0.82, shippingCost: 120, leadTimeDays: 45, dateCreated: "2026-12-08" },
  ];
  const inv = [
    { sku: "1001", name: "Quick-Fire Cam Release (3 Pack)", usAvailable: 97, nlAvailable: 109, usSales90: 146, nlSales90: 134, updatedAt: "2026-12-10 18:19:35", status: "Active" },
    { sku: "1002", name: "Soft-Cinch", usAvailable: 818, nlAvailable: 640, usSales90: 368, nlSales90: 293, updatedAt: "2026-12-10 18:19:35", status: "Active" },
    { sku: "1004", name: "LRS Chest Harness", usAvailable: 150, nlAvailable: 76, usSales90: 211, nlSales90: 137, updatedAt: "2026-12-10 12:12:05", status: "Active" },
    { sku: "1016", name: "Rip Strip", usAvailable: 565, nlAvailable: 120, usSales90: 826, nlSales90: 300, updatedAt: "2026-12-10 18:19:35", status: "Active" },
    { sku: "1025", name: "Rip-Strip HD", usAvailable: 518, nlAvailable: 90, usSales90: 287, nlSales90: 160, updatedAt: "2026-12-10 18:19:35", status: "Active" },
  ];
  const s = [
    { key: "company.name", value: "Avant Climbing Innovations" },
    { key: "company.address", value: "123 Example St\nBend, OR 97701\nUSA" },
    { key: "warehouse.us", value: "OTW Warehouse\n456 Example Ave\nReno, NV 89502\nUSA" },
    { key: "company.billTo", value: "Avant Climbing Innovations LLC\n123 Example St\nBend, OR 97701\nUnited States" },
    { key: "po.terms", value: "Please confirm the order and ship date within 3 business days." },
    { key: "marketing.summaryTo", value: "owner@example.com" },
    { key: "sales.sampleCustomer", value: "owner@example.com" },
    { key: "po.requirements", value: "PO Requirements — Avant Climbing Innovations\n\nINSPECTION SAMPLE REQUIREMENTS\n• Each PO batch must include 5 inspection sample pieces sent to the US Design Office (Ship by Air Express).\n• Samples must be randomly selected to represent the quality of the entire batch.\n\nSKU PACKAGING REQUIREMENTS\n• See the \"Production Specifications\" document for unit packaging requirements of each SKU.\n\nCASE & SHIPPING CARTON LABELING REQUIREMENTS\nCase Carton (Inner Carton or Bulk Polybag) Requirements:\n• Each case carton must contain only one SKU (No mixed SKUs inside cases).\n• Label each case with the provided \"Case Label\", which will include:\n   - Case ID\n   - Product SKU\n   - Quantity per Case\n\nShipping Carton (Outer / Master Carton) Requirements:\n• Shipping cartons may contain multiple SKUs, if all SKUs are labeled on the exterior.\n\nFULL ADDRESSES\nUS Warehouse:\nOTW Warehouse, 456 Example Ave, Reno, NV 89502, USA" },
    { key: "warehouse.nl", value: "NL Warehouse\nVoorbeeldstraat 1\n1234 AB Amsterdam\nNetherlands" },
  ];
  const n = [
    { id: "color-suffix-standards", title: "Color Suffix Standards", category: "Brand", body: "SKU suffixes for color variants.\n\nBlack: BLK\nSilver / Natural: SLV\nRed: RED\nBlue: BLU", updatedAt: "2026-12-10" },
    { id: "new-product-checklist", title: "New product checklist", category: "How-to", body: "1. Create the product in Shopify.\n2. Add it under Products with unit cost, case qty and barcode.\n3. Generate a UPC-A at https://example.com/upc and set DPI in settings.", updatedAt: "2026-12-10" },
  ];
  n.push({
    id: "monthly-finances",
    title: "Monthly finances",
    category: "Checklist",
    body: "Close out the previous month.\n\n- [x] Categorize expenses (QuickBooks) — ✓ brent 2026-12-02\n- [ ] Record Shopify payout & merchant fees journal entry\n- [ ] Book accrued EU fulfillment (NL orders × $17.50)\n- [ ] Inventory value check: POs + inventory = QuickBooks balance\n- [x] EU VAT report to Roelof — ✓ brent 2026-11-04",
    updatedAt: "2026-12-02",
    assignedRole: "Admin",
    repeats: "Monthly",
  } as (typeof n)[number]);
  const iss = [
    { id: "I-1", sku: "1016", title: "Loose threads in Velcro, edges fray", priority: "Fix ASAP", status: "Open", details: "Customer report: 2 months of use.", createdAt: "2025-09-12", createdBy: "Brent (Avant)" },
    { id: "I-2", sku: "1004", title: "Buckle webbing slips under load", priority: "Fix on Next PO", status: "Open", createdAt: "2026-07-04" },
    { id: "I-3", sku: "1025", title: "Rubber clamp mold quality worsening", priority: "Monitor", status: "Open", createdAt: "2026-07-04" },
    { id: "I-4", sku: "1001", title: "Add country of origin to insert card", priority: "Fix ASAP", status: "Done", createdAt: "2025-09-12", closedAt: "2026-01-12" },
  ];
  const tabs: Record<string, CellValue[][]> = {};
  for (const t of DB_TABLES) tabs[t.tab] = tab(t, []);
  tabs[products.tab] = tab(products, p);
  tabs[vendors.tab] = tab(vendors, v);
  tabs[poLines.tab] = tab(poLines, l);
  tabs[settings.tab] = tab(settings, s);
  tabs[notes.tab] = tab(notes, n);
  tabs[productIssues.tab] = tab(productIssues, iss);
  tabs[poSuggestions.tab] = tab(poSuggestions, [
    { id: "SG-1", poNumber: "83", step: "Ready", date: "2026-12-10", note: "Goods finished, booking the container for Dec 18.", vendor: "Harbor Buckle Ltd.", from: "Sunny <sunny@harborbuckle.example>", subject: "Re: Purchase order PO83", threadId: "t1", messageId: "m1", status: "New", createdAt: "2026-12-11T10:00:00Z" },
    { id: "SG-2", poNumber: "83", step: "Note", date: "2026-12-10", amount: 3760, currency: "USD", note: "Asks for the 70% balance before loading.", vendor: "Harbor Buckle Ltd.", from: "Sunny <sunny@harborbuckle.example>", subject: "Re: Purchase order PO83", threadId: "t1", messageId: "m1", status: "New", createdAt: "2026-12-11T10:00:00Z" },
  ]);
  // Four submitted weeks before last week, so the Marketing tab has history and last week is due.
  const lastWeek = previousWeeks(todayIso()).start;
  tabs[marketingWeekly.tab] = tab(
    marketingWeekly,
    [
      [14200.5, 131, 64.1, 3, 1, 1, 98000, 120500, 540.2, 5.6, 0, 0],
      [15798.91, 152, 63.35, 3, 0, 2, 63165, 45492, 476.16, 4.96, 0, 0],
      [11382.88, 93, 73.09, 3, 0, 2, 35653, 77898, 485.9, 7.65, 250, 0],
      [9328.93, 108, 61.26, 3, 0, 1, 175043, 186714, 359.04, 6.2, 0, 400],
    ].map(([retailSales, firstTimeCustomers, aov, reels, photos, emails, fbReach, igReach, adSpend, roas, hardware, talent], i) => ({
      weekStart: shiftDate(lastWeek, -7 * (i + 1)),
      retailSales, firstTimeCustomers, aov, retailOrders: Math.round(retailSales / aov),
      reels, photos, emails, fbReach, igReach, adSpend, roas, hardware, talent, mdCost: 948.75,
      submittedAt: "2026-12-01T19:00:00.000Z", submittedBy: "marketing@avantclimbing.com",
    })),
  );
  // Wholesale shops for the Wholesale tab: one follow-up due, one ready for a sample box, a live account.
  const today = todayIso();
  tabs[shops.tab] = tab(shops, [
    { id: "summit-gear", name: "Summit Gear Co.", region: "US", destination: "Red Rock / Las Vegas", focus: "Trad and big-wall shop", tier: "1", status: "Active Account", lastTouch: shiftDate(today, -20), nextAction: "Check reorder", email: "orders@summitgear.example", totalOrders: 12, totalSpent: 8450, street: "1 Canyon Rd", city: "Las Vegas", state: "NV", postalCode: "89161", country: "United States" },
    { id: "crag-supply", name: "Crag Supply", region: "US", destination: "Red River Gorge", focus: "Climber-run gear shop", tier: "1", status: "Cold Email Sent", lastTouch: shiftDate(today, -16), nextAction: "Send sample box", followUp: shiftDate(today, -2), buyer: "Jamie Lee", email: "jamie@cragsupply.example", phone: "+1-606-555-0100", street: "1960 Natural Bridge Rd", city: "Slade", state: "KY", postalCode: "40376", country: "United States" },
    { id: "bergsport-hall", name: "Bergsport Hall", region: "EU", destination: "Frankenjura", focus: "Sport climbing", tier: "2", status: "Not Contacted", nextAction: "Send cold email + EU sample box", street: "Hauptstraße 5", city: "Pottenstein", postalCode: "91278", country: "Germany" },
    { id: "granite-sports", name: "Granite Sports", region: "US", destination: "Black Hills", tier: "2", status: "Sample Box Sent", lastTouch: shiftDate(today, -5), sampleSent: shiftDate(today, -5), sampleOrder: "#20315", nextAction: "Follow up on the sample box", followUp: shiftDate(today, 9), email: "granite@example.org", country: "United States" },
  ]);
  tabs[licenseDeals.tab] = tab(licenseDeals, [
    { id: "LIC-DEMO-1", licensor: "Harbor Buckle Ltd.", sku: "1016", ratePct: 12, startDate: "2026-01-01", note: "Demo deal: 12% of net sales on the Rip Strip." },
  ]);
  tabs[productNotes.tab] = tab(productNotes, [
    { id: "PN-1", family: "1026", topic: "Quote", at: "2026-07-27", by: "Brent", text: "Jason: custom hex drive screws, 20,000 pcs at $0.035, $200 mold fee." },
    { id: "PN-2", family: "1026", topic: "Quote", at: "2026-10-12", by: "Brent", text: "Two mold options:\n\n- $265 mold (MOQ 500): $2.65/unit\n- $960 stamping mold (MOQ 1000–3000): $2.00/unit" },
    { id: "PN-3", family: "1026", topic: "Timeline", at: "2026-12-01T17:20:00Z", by: "Brent", byEmail: "demo@avantclimbing.com", text: "Goal: launched by March 2027. CNY runs Feb 5–20, so the brush ships in January." },
    { id: "PN-4", family: "1026", topic: "Testing", at: "2026-12-10T22:05:00Z", by: "Mantas", byEmail: "mantas@avantclimbing.com", text: "Samples in. Bristles hold shape after 50 cam cleanings; wiregate spring a bit stiff." },
  ]);
  tabs[shopifyInventory.tab] = tab(shopifyInventory, inv.map((r) => ({ ...r, syncedAt: r.updatedAt })));
  tabs[csTickets.tab] = tab(csTickets, demoTickets().map(rowFromTicket));
  const ful = demoFulfillment();
  tabs[fulfillmentCharges.tab] = tab(fulfillmentCharges, ful.charges);
  tabs[fulfillmentInvoiceLines.tab] = tab(fulfillmentInvoiceLines, ful.lines);
  return new MemorySheet(tabs);
}
