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

/**
 * "Concept": before Draft, a product still being worked out (Brent, 2026-12-11). Concepts and Drafts carry the
 * development checklist; neither gets gap or missing-data checks.
 * "Internal": warehouse-only SKUs such as the wholesale invite insert (Brent, 2026-12-11). Kept for
 * POs, warehouse uploads and stock, but left out of every gap, missing-data and Shopify check.
 */
export const PRODUCT_STATUSES = ["Active", "Draft", "Concept", "Internal", "Discontinued"] as const;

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
    { key: "shippingCostEstimate", header: "Shipping Cost Estimate (USD)", label: "Weighted Shipping Cost (USD)", type: "number" },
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
    // Products launched together (e.g. "1012-G2 Teal/Grey") share one launch checklist. Blank = its own.
    { key: "launchGroup", header: "Launch Group", type: "string", addedLater: true },
    // Ticks on the launch checklist ("- [x] Step — ✓ name date" lines), shown while the product is Draft.
    { key: "launchChecklist", header: "Launch Checklist", type: "string", addedLater: true },
    // When a Concept/Draft product should launch (Brent, 2026-12-11), shown on the Product Developer Notes cards.
    { key: "targetLaunch", header: "Target Launch", type: "date", addedLater: true },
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
    { key: "website", header: "Website / Store URL", type: "string", addedLater: true },
    // The vendor's recipient in Wise (picked from Wise's own list on Finance → Invoices), so payments can be drafted there.
    { key: "wiseRecipient", header: "Wise Recipient ID", type: "string", addedLater: true },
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
    // Brent, 2026-12-11: a manual expected arrival for one PO line, without touching the lead time.
    { key: "expectedOverride", header: "Expected Arrival (override)", type: "date", addedLater: true },
    // Receiving (Brent, 2026-12-11): units actually received so far, per warehouse. A partly received
    // line stays open and only its remaining units count as incoming; Received and Closed lines count
    // for nothing, even with units missing.
    { key: "usReceived", header: "US Received Qty", type: "number", addedLater: true },
    { key: "nlReceived", header: "NL Received Qty", type: "number", addedLater: true },
    { key: "officeReceived", header: "Design Office Received Qty", type: "number", addedLater: true },
    { key: "receivedDate", header: "Last Received Date", type: "date", addedLater: true },
    // The ShipHero purchase order these US warehouse units were sent to (roadmap 20). Set once; blocks a second send.
    { key: "shipheroPo", header: "ShipHero PO", type: "string", addedLater: true },
    // Frozen when the line turns Ordered (Brent, 2026-12-11: "everything should just freeze"), so later
    // product changes (lead time, cost) never rewrite what was ordered. For expected-vs-actual lead time.
    { key: "orderedDate", header: "Ordered Date", type: "date", addedLater: true },
    { key: "expectedAtOrder", header: "Expected Arrival (at order)", type: "date", addedLater: true },
    { key: "leadTimeAtOrder", header: "Lead Time at Order (days)", type: "number", addedLater: true },
    { key: "unitCostAtOrder", header: "Unit Cost at Order (USD)", type: "number", addedLater: true },
    { key: "firstReceivedDate", header: "First Received Date", type: "date", addedLater: true },
  ],
};

/** PO line fields people can edit in the app. */
export const PO_EDITABLE_FIELDS = [
  "usQty",
  "nlQty",
  "officeQty",
  "unitCost",
  // Shipping is entered once for the whole PO and split across lines by subtotal (Brent, 2026-12-11).
  // Lead time comes from the product; status, shipping method and expected arrival override are set once
  // for the whole PO (Brent, 2026-12-11).
  "notes",
] as const;

/** Product fields people can edit in the app (everything but the SKU). */
export const PRODUCT_EDITABLE_FIELDS = products.columns.map((c) => c.key).filter((k) => k !== "sku");
/** Vendor fields people can edit in the app (everything but the name, which POs refer to). */
export const VENDOR_EDITABLE_FIELDS = vendors.columns.map((c) => c.key).filter((k) => k !== "name" && k !== "wiseRecipient");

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
export const SETTING_GROUPS = [
  { id: "company", title: "Company", text: "Printed in the PO header and footer." },
  { id: "shipTo", title: "Ship-to addresses", text: "The three places a PO can ship to." },
  { id: "po", title: "PO printing", text: "Printed on every PO and RFQ." },
  { id: "inventory", title: "Inventory rules", text: "ABC tiers and suggested orders on the Inventory page." },
  { id: "reports", title: "Automated reports", text: "Who gets the emailed reports, and what they flag." },
  { id: "alerts", title: "Alerts", text: "Where the app emails errors: a connection that stops working, or a scheduled job that fails." },
  { id: "shopify", title: "Shopify", text: "How the nightly sync and the reports read Shopify." },
  { id: "cs", title: "Customer service desk", text: "Order-change guardrails (also on the desk's Settings button) and how replies are signed." },
  { id: "products", title: "Products", text: "The launch checklist shown on every Draft product, and the production documents folder." },
  { id: "sales", title: "Wholesale", text: "The Wholesale tab: follow-up timing and the sample box sent to new shops." },
  { id: "vat", title: "Monthly VAT export", text: "The CSV of last month's EU (NL-fulfilled) orders with their VAT invoice numbers, emailed on the 1st. Same columns as the old VAT Orders Monthly Report sheet." },
  { id: "fulfillment", title: "Fulfillment costs", text: "Finance → Fulfillment: how 3PL invoices are read and converted." },
  { id: "myGmail", title: "My Gmail", text: "The inbox-zero desk for the desk mailbox owner's own inbox (only they see it)." },
  { id: "quickbooks", title: "QuickBooks transactions", text: "Finance → Transactions: which QuickBooks accounts mean \"not categorized yet\", and the rules Claude follows when it suggests a category." },
  { id: "wise", title: "Wise payments", text: "Finance → Invoices & payments: the app drafts Wise transfers for invoices and PO payments. You approve and pay each one in Wise; the app never funds a transfer." },
  { id: "phone", title: "iPhone app", text: "Apple push notifications for the iPhone app's digest. Each person picks their own times in the app (Settings tab)." },
  { id: "marketing", title: "Marketing", text: "The Marketing tab: quick links, the weekly metrics summary email, the Marketing Director cost per week, and the meeting notes doc the To-dos tab reads." },
] as const;

export const SETTING_DEFS = [
  { key: "company.name", group: "company", label: "Company name", default: "Avant Climbing Innovations" },
  { key: "company.address", group: "company", label: "Company address (PO footer)", default: "" },
  { key: "company.email", group: "company", label: "Company email (PO footer)", default: "" },
  { key: "company.billTo", group: "company", label: "Bill to", default: "" },
  { key: "warehouse.us", group: "shipTo", label: "US warehouse", default: "" },
  { key: "warehouse.nl", group: "shipTo", label: "EU warehouse (NL)", default: "" },
  { key: "warehouse.office", group: "shipTo", label: "US design office", default: "" },
  { key: "po.terms", group: "po", label: "Notes to vendor", default: "" },
  { key: "po.requirements", group: "po", label: "PO Requirements (page 2)", default: "" },
  { key: "shiphero.warehouse", group: "po", label: "ShipHero warehouse for POs (name or ID; blank uses the only one)", default: "" },
  { key: "inventory.cycleA", group: "inventory", label: "Days of stock to order for A-tier SKUs", default: "60" },
  { key: "inventory.cycleB", group: "inventory", label: "Days of stock to order for B-tier SKUs", default: "90" },
  { key: "inventory.cycleC", group: "inventory", label: "Days of stock to order for C-tier SKUs", default: "180" },
  { key: "inventory.safetyDays", group: "inventory", label: "Safety stock (days of sales)", default: "15" },
  { key: "inventory.orderWindowDays", group: "inventory", label: "Suggest an order when it's due within this many days", default: "30" },
  { key: "inventory.roundTo", group: "inventory", label: "Round suggested orders up to this many units (unless a SKU sets its own)", default: "25" },
  { key: "inventory.seaLeadDays", group: "inventory", label: "Lead times of this many days or more ship by Sea, shorter by Air", default: "90" },
  { key: "inventory.stockoutRiskDays", group: "inventory", label: "Stockout risk: flag a SKU when stock incl. units in transit lasts fewer than this many days (blank = each SKU's lead time)", default: "" },
  { key: "inventory.tierA", group: "inventory", label: "A tier = top share of 90-day sales (0.8 = 80%)", default: "0.8" },
  { key: "inventory.tierB", group: "inventory", label: "B tier = up to this share of 90-day sales (0.95 = 95%)", default: "0.95" },
  { key: "alerts.to", group: "alerts", label: "Send error alerts to (comma-separated emails)", default: "admin@avantclimbing.com" },
  { key: "report.dailyTo", group: "reports", label: "Daily sales report: send to (comma-separated emails)", default: "" },
  { key: "report.weeklyTo", group: "reports", label: "Weekly retail report: send to (comma-separated emails)", default: "" },
  { key: "myGmail.autoArchive", group: "myGmail", label: "Archive Filtered mail in Gmail automatically (Yes / No). It's labeled \"HQ filtered\" so you can find it.", default: "No" },
  { key: "report.monthlyTo", group: "reports", label: "Monthly report: email to when marked final (comma-separated emails)", default: "" },
  { key: "report.categories", group: "reports", label: "Monthly report categories: Name = words in the product title or SKU prefixes; separate categories with ;", default: "TRS = trs, top rope; LRS = lrs, lead rope; Multipitch = multipitch, multi-pitch" },
  { key: "report.lowCoverDays", group: "reports", label: "Daily report: list SKUs with fewer than this many days of stock", default: "90" },
  { key: "shopify.usLocation", group: "shopify", label: "US warehouse location name in Shopify", default: "OTW Warehouse" },
  { key: "shopify.nlLocation", group: "shopify", label: "EU warehouse location name in Shopify", default: "NL Warehouse" },
  { key: "cs.autoApprove", group: "cs", label: "Auto-approve order changes (Yes / No)", default: "No" },
  { key: "cs.editWindowHours", group: "cs", label: "Edit window, hours since order (none = no limit)", default: "3" },
  { key: "cs.cancelWindowHours", group: "cs", label: "Cancel window, hours since order (none = no limit)", default: "3" },
  { key: "cs.editCap", group: "cs", label: "Edit price-change cap in $ (none = no cap)", default: "75" },
  { key: "cs.cancelCap", group: "cs", label: "Cancel refund cap in $ (none = no cap)", default: "none" },
  { key: "cs.archivePitches", group: "cs", label: "Cold sales pitches (Amazon agencies, SEO, lead gen…): label \"Cold pitch\" and archive them, never Spam (Yes / No). Senders with Shopify orders, known vendors, and threads Avant has written in are never touched.", default: "Yes" },
  { key: "cs.signature", group: "cs", label: "Reply signature, added to every desk reply when it's sent. {name} and {title} become the sender's name and title from Users.", default: "----\n{name}\n{title}\nAvant Climbing Innovations\nwww.avantclimbing.com" },
  { key: "products.docsFolder", group: "products", label: "Production Documents folder in Drive (link or id). One subfolder per SKU family, named by its number, made from the template (00 Archive, 01 Specs, 02 Design Files, 03 Vendor Communications & Samples; files in archive folders are not listed) when a new family is created. The app needs Content manager on its shared drive.", default: "https://drive.google.com/drive/folders/1SMR_jktd1YCENHrWLhLblOWKv9qRqkzN" },
  { key: "products.launchChecklist", group: "products", label: "Development checklist steps for Concept and Draft products, one per line. HQ ticks some by itself (shown \"✓ auto\"): Create UPCs, Production Specifications, Factory Quoting, First Production, Upload … Shopify, Product Page (a product that already has ticks keeps its own copy)", default: "Design - Functional Prototype Confirmation\nDevelopment - Initial Factory Quoting\nDevelopment - Order Factory Samples\nDesign - Final Aesthetic Prototype Confirmation\nDevelopment - Create UPCs\nDesign - Design Packaging\nDevelopment - Create Production Specifications\nDevelopment - Upload Product and Case info to Ship Hero & Shopify\nDevelopment - Order First Production\nMarketing - Take Studio Photos\nMarketing - Create Product Page\nMarketing - Create Instructions Page" },
  { key: "marketing.summaryTo", group: "marketing", label: "Weekly marketing summary: send to (comma-separated emails), when Marketing submits a week", default: "" },
  { key: "marketing.links", group: "marketing", label: "Quick links on the Marketing tab, one per line: Label | URL", default: "Air (media library) | https://app.air.inc/all\nGoogle Ads overview | https://ads.google.com/aw/overview\nMeta Ads Manager | https://adsmanager.facebook.com/adsmanager/manage/campaigns\nContent creation flow (Trello) | https://trello.com/b/67c9ac35caee498f9cdcf2d2/content-creation-flow\nTeam meeting notes (Google Doc) | https://docs.google.com/document/d/1A5da94LMFGmb2QBv4NsWFn0mJ3UH4ISuTHVeGAWSgN8/edit" },
  { key: "marketing.meetingNotesDoc", group: "marketing", label: "Team meeting notes Google Doc (link or id). Marketing → To-dos pulls the newest meeting's Action Items from it. Share it with the app's service account as Viewer.", default: "https://docs.google.com/document/d/1A5da94LMFGmb2QBv4NsWFn0mJ3UH4ISuTHVeGAWSgN8/edit" },
  { key: "marketing.mdMonthly", group: "marketing", label: "Marketing Director pay per month ($)", default: "3450" },
  { key: "marketing.mdMultiplier", group: "marketing", label: "Marketing Director cost multiplier (taxes, etc.; weekly cost = pay × this ÷ 4)", default: "1.1" },
  { key: "sales.emailSubject", group: "sales", label: "Bulk outreach email: subject ({shop} and {first_name} are filled in per shop)", default: "Avant Climbing gear for {shop}" },
  { key: "sales.emailBody", group: "sales", label: "Bulk outreach email: text ({first_name}, {shop}; your Gmail signature isn't added)", default: "Hi {first_name},\n\nI'm Brent, founder of Avant Climbing. We design small, clever climbing tools (Rip-Strip rope protectors, Snack Pack multipitch pouches, Tech-Tether phone leashes) and I think they'd be a good fit for {shop}.\n\nCould I send you a free sample box so you can see them in person?\n\nThanks,\nBrent" },
  { key: "sales.followUpDays", group: "sales", label: "Follow up this many days after a touch or a sample box", default: "14" },
  { key: "sales.deliveredFollowUpDays", group: "sales", label: "When Shopify shows a sample box delivered, the follow-up email is due this many days later", default: "2" },
  { key: "sales.sampleKit", group: "sales", label: "Sample box contents, one per line: SKU × quantity", default: "1013 × 2\n1028-RED × 2\n1016 × 2\n1010-G2 × 2\n1012-G2 × 2\nINSERT-WHSL-INVT-1 × 1" },
  { key: "sales.sampleCustomer", group: "sales", label: "Sample orders go under this one Shopify customer (your own email), so Shopify's order and shipping emails come to you, never to the shop. Required to send a sample box.", default: "" },
  { key: "sales.sampleShippingUs", group: "sales", label: "Shipping method for US and non-EU sample boxes (blank = the one Free Offer rate Shopify offers)", default: "" },
  { key: "sales.sampleShippingEu", group: "sales", label: "Shipping method for EU sample boxes (blank = the one Free Offer rate Shopify offers)", default: "" },
  { key: "fulfillment.eurUsd", group: "fulfillment", label: "EUR → USD rate for the fulfillment dashboard (estimate)", default: "1.08" },
  { key: "fulfillment.usQuery", group: "fulfillment", label: "Gmail search that finds the US warehouse's (OTW) bill emails with the CSV", default: "from:hq.bill.com \"OTW Shipping\" filename:csv" },
  { key: "fulfillment.usCsvQuery", group: "fulfillment", label: "Gmail search that finds the fulfillment data CSVs OTW emails (any column layout; files it can't read show as a failed job)", default: "filename:(csv OR xlsx) (from:otwshipping.com OR subject:(OTW fulfillment)) -from:hq.bill.com" },
  { key: "fulfillment.usCsvIgnore", group: "fulfillment", label: "OTW CSVs to ignore (file names or Gmail message ids, comma-separated): files that aren't billing data", default: "" },
  { key: "fulfillment.nlQuery", group: "fulfillment", label: "Gmail search that finds 3PL NL invoice emails", default: "from:(klantmail.snelstart.nl OR 3plnl.com) has:attachment (invoice OR factuur)" },
  { key: "wise.env", group: "wise", label: "Wise environment: Live (real money) or Sandbox (Wise's test site, for trying it out)", default: "Live" },
  { key: "wise.profileId", group: "wise", label: "Wise profile id (blank = the business profile on the token)", default: "" },
  { key: "wise.sourceCurrency", group: "wise", label: "Pay from this Wise balance currency", default: "USD" },
  { key: "wise.nlPayee", group: "wise", label: "Payee name for 3PL NL invoices", default: "3PL Service Netherlands B.V." },
  { key: "wise.nlRecipient", group: "wise", label: "Wise recipient id for 3PL NL (pick it on Finance → Invoices & payments)", default: "" },
  { key: "qb.reviewAccounts", group: "quickbooks", label: "QuickBooks accounts that mean \"not categorized yet\" (comma-separated). Transactions in them show on Finance → Transactions.", default: "Uncategorized Expense, Uncategorized Income, Uncategorized Asset, Ask My Accountant" },
  { key: "qb.historyFrom", group: "quickbooks", label: "Learn from QuickBooks history starting on this date (YYYY-MM-DD)", default: "2015-01-01" },
  { key: "qb.playbook", group: "quickbooks", label: "Categorizing rules Claude follows (Finance → Transactions writes the first version from your history; edit freely)", default: "" },
  // When HQ last read all of QuickBooks' history (the weekly relearn). Not on the Settings page.
  { key: "qb.historySyncedAt", group: "system", label: "QuickBooks history last read", default: "" },
  // Which Marketing content tables got their one-time Trello rows (src/lib/marketing-content.ts). Not on the Settings page.
  { key: "marketing.seeded", group: "system", label: "Marketing content tables already seeded from Trello", default: "" },
  { key: "vat.to", group: "vat", label: "Send the monthly VAT CSV to (comma-separated emails)", default: "" },
  { key: "vat.cc", group: "vat", label: "CC (e.g. the VAT broker, once you're happy with the file)", default: "" },
  { key: "vat.tag", group: "vat", label: "Order tag that marks EU (NL-fulfilled) orders", default: "NL Fulfillment" },
  { key: "vat.timeZone", group: "vat", label: "Months and invoice dates in this time zone", default: "Europe/Amsterdam" },
  // Old home of the routing list (now in Postgres, src/lib/pg-routing.ts). Read once to copy it over; not on the Settings page.
  { key: "db.tables", group: "system", label: "Tables that live in the database (Postgres) instead of the Sheet", default: "" },
  { key: "phone.apnsKeyId", group: "phone", label: "Apple push key ID (10 characters, from the key's file name AuthKey_XXXXXXXXXX.p8). Paste the key itself under Settings → Connections.", default: "" },
  { key: "phone.apnsTeamId", group: "phone", label: "Apple Team ID (10 characters, developer.apple.com → Membership details)", default: "" },
  { key: "phone.bundleId", group: "phone", label: "iPhone app bundle ID", default: "com.avantclimbing.hq" },
  { key: "shopify.wholesaleTag", group: "shopify", label: "Customer tags that mark wholesale (B2B) orders (comma-separated; a customer with any of them counts)", default: "wholesale" },
] as const;
export type SettingKey = (typeof SETTING_DEFS)[number]["key"];

export const ROLES = ["Admin", "Purchasing & product", "Customer service", "Marketing", "Sales", "Finance"] as const;
export type Role = (typeof ROLES)[number];

/**
 * Old role names still found in the sheets, and the role they are now. Purchasing and Product
 * developer were merged on 2026-12-11 (the work overlaps for now).
 */
export const ROLE_RENAMES: Record<string, Role> = { purchasing: "Purchasing & product", "product developer": "Purchasing & product" };

/** A role name as stored (any case, old or new) → today's role, or null. */
export function canonicalRole(raw: unknown): Role | null {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return null;
  return ROLES.find((r) => r.toLowerCase() === s) ?? ROLE_RENAMES[s] ?? null;
}

/**
 * People who may use the app and their roles (see src/lib/access.ts). Edited on the Users page.
 * While this tab has no active Admin, everyone with an Avant account is treated as an admin
 * (so the app can't lock everyone out); ADMIN_EMAILS are always admins.
 */
export const users: TableSchema = {
  name: "Users",
  spreadsheet: "db",
  tab: "Users",
  headerRow: 1,
  identity: ["email"],
  columns: [
    { key: "email", header: "Email", type: "string", required: true },
    { key: "name", header: "Name", type: "string" },
    { key: "roles", header: "Roles", type: "string" },
    { key: "active", header: "Active", type: "enum", options: ["Yes", "No"], required: true },
    { key: "addedBy", header: "Added By", type: "string" },
    { key: "addedAt", header: "Added At", type: "string" },
    // Shown under the name in the desk's reply signature, e.g. "Product Designer & Founder".
    { key: "title", header: "Title", type: "string", addedLater: true },
  ],
};

/** Admin-edited access matrix: one row per role and area that differs from the defaults in src/lib/access.ts. */
export const roleAccess: TableSchema = {
  name: "Role Access",
  spreadsheet: "db",
  tab: "Role Access",
  headerRow: 1,
  identity: ["role", "area"],
  columns: [
    { key: "role", header: "Role", type: "string", required: true },
    { key: "area", header: "Area", type: "string", required: true },
    { key: "access", header: "Access", type: "enum", options: ["None", "View", "Edit"], required: true },
  ],
};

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

export const NOTE_CATEGORIES = ["Checklist", "Brand", "How-to", "Products", "Vendors", "Shipping", "Accounting", "Other"] as const;
/** How often a checklist note starts over: ticks from an earlier month no longer count. */
export const NOTE_REPEATS = ["Weekly", "Monthly"] as const;
/** Which day a repeating checklist starts over and comes due (Brent, 2026-12-11): a weekday for Weekly, a day of the month for Monthly. */
export const NOTE_REPEAT_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", ...Array.from({ length: 28 }, (_, i) => String(i + 1)), "Last"] as const;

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
    { key: "assignedRole", header: "Assigned Role", type: "enum", options: ROLES, addedLater: true },
    { key: "repeats", header: "Repeats", type: "enum", options: NOTE_REPEATS, addedLater: true },
    { key: "archivedAt", header: "Archived", type: "string", addedLater: true },
    { key: "repeatOn", header: "Repeat On", type: "enum", options: NOTE_REPEAT_DAYS, addedLater: true },
  ],
};
export const NOTE_EDITABLE_FIELDS = ["title", "category", "assignedRole", "repeats", "repeatOn", "body"] as const;

/** Product issues (was the Trello "Product Issue Tracker" board): one card per problem to fix on a product. */
export const ISSUE_PRIORITIES = ["Fix ASAP", "Fix on Next PO", "Monitor"] as const;
/** "Fix Soon" was renamed "Fix on Next PO" (Brent, 2026-12-11); old rows and Trello labels still say it. */
export const issuePriority = (p: unknown): string | null => {
  const s = p === null || p === undefined ? "" : String(p).trim();
  return s === "Fix Soon" ? "Fix on Next PO" : s || null;
};
export const ISSUE_STATUSES = ["Open", "Done"] as const;
export const productIssues: TableSchema = {
  name: "Product Issues",
  spreadsheet: "db",
  tab: "Product Issues",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Issue ID", type: "string", required: true },
    { key: "sku", header: "SKU", type: "string", required: true },
    { key: "title", header: "Issue", type: "string", required: true },
    { key: "priority", header: "Priority", type: "enum", options: ISSUE_PRIORITIES },
    { key: "status", header: "Status", type: "enum", options: ISSUE_STATUSES, required: true },
    { key: "assignedRole", header: "Assigned Role", type: "enum", options: ROLES },
    { key: "details", header: "Details", type: "string" },
    { key: "createdAt", header: "Created", type: "date" },
    { key: "createdBy", header: "Created By", type: "string" },
    { key: "closedAt", header: "Closed", type: "date" },
    { key: "updatedAt", header: "Last Updated", type: "date" },
    { key: "updatedBy", header: "Updated By", type: "string" },
    { key: "source", header: "Source", type: "string" },
  ],
};
// No Assigned Role: every issue is for whoever has Products access (product developers). The old
// column stays in the sheet, unused.
export const ISSUE_EDITABLE_FIELDS = ["sku", "title", "priority", "status", "details"] as const;

/** Comments on product issues, oldest first (like a Trello card's activity). Added only, never edited. */
export const issueComments: TableSchema = {
  name: "Issue Comments",
  spreadsheet: "db",
  tab: "Issue Comments",
  headerRow: 1,
  identity: ["issueId", "at", "by"],
  columns: [
    { key: "issueId", header: "Issue ID", type: "string", required: true },
    { key: "at", header: "When", type: "string", required: true },
    { key: "by", header: "Who", type: "string" },
    { key: "text", header: "Comment", type: "string", required: true },
  ],
};

export const FEEDBACK_KINDS = ["Feature", "Bug"] as const;
export const FEEDBACK_STATUSES = ["New", "Planned", "Done", "Won't do"] as const;

/**
 * Feature ideas and bug reports from the floating + button on every page. Brent (and Claude, reading
 * this tab) works from it; admins set the status on /feedback.
 */
export const feedback: TableSchema = {
  name: "Feedback",
  spreadsheet: "db",
  tab: "Feedback",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Feedback ID", type: "string", required: true },
    { key: "at", header: "When", type: "string", required: true },
    { key: "kind", header: "Type", type: "enum", options: FEEDBACK_KINDS, required: true },
    { key: "text", header: "What", type: "string", required: true },
    { key: "page", header: "Page", type: "string" },
    { key: "by", header: "Who", type: "string" },
    { key: "byEmail", header: "Who (email)", type: "string" },
    { key: "status", header: "Status", type: "enum", options: FEEDBACK_STATUSES, required: true },
    { key: "note", header: "Admin Note", type: "string" },
    { key: "updatedAt", header: "Last Updated", type: "string" },
    // Screenshot paths in file storage (feedback/<id>/<file>), one per line.
    { key: "files", header: "Screenshots", type: "string", addedLater: true },
  ],
};

/** Topics a product developer note can carry (Trello-style labels). */
export const PRODUCT_NOTE_TOPICS = ["Note", "Prototyping", "Quote", "Timeline", "Testing", "Sourcing", "Decision"] as const;

/**
 * Product developer notes: a running, signed history per product family (the SKU's number, so
 * 1026-BLK and 1026-RED share one feed). Each row is one note; edits keep the row and set Edited.
 */
export const productNotes: TableSchema = {
  name: "Product Notes",
  spreadsheet: "db",
  tab: "Product Notes",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Note ID", type: "string", required: true },
    { key: "family", header: "Product", type: "string", required: true },
    { key: "topic", header: "Topic", type: "enum", options: PRODUCT_NOTE_TOPICS },
    { key: "at", header: "When", type: "string", required: true },
    { key: "by", header: "Who", type: "string" },
    { key: "byEmail", header: "Who (email)", type: "string" },
    { key: "text", header: "Note", type: "string", required: true },
    { key: "editedAt", header: "Edited", type: "string" },
    // Photo paths in file storage (notes/<note id>/<file>), one per line.
    { key: "photos", header: "Photos", type: "string", addedLater: true },
  ],
};

/**
 * Stock and 90-day sales per SKU from Shopify. Replaced in full by the nightly
 * sync (src/lib/jobs/sync-inventory.ts); never edited by hand or by a screen.
 * Replaces the "Inventory Sync" tab of the old Inventory Snapshot sheet.
 */
export const shopifyInventory: TableSchema = {
  name: "Shopify Inventory",
  spreadsheet: "db",
  tab: "Shopify Inventory",
  headerRow: 1,
  identity: ["sku"],
  columns: [
    { key: "sku", header: "SKU", type: "string", required: true },
    { key: "name", header: "Product Name", type: "string" },
    { key: "status", header: "Shopify Status", type: "string" },
    { key: "usAvailable", header: "US Available", type: "number" },
    { key: "nlAvailable", header: "NL Available", type: "number" },
    { key: "usSales90", header: "US Fulfilled 90 Day Sales", type: "number" },
    { key: "nlSales90", header: "NL Fulfilled 90 Day Sales", type: "number" },
    { key: "otherSales90", header: "Other Fulfilled 90 Day Sales", type: "number" },
    // New products (launch-sales.ts): the sales columns above then count from this date, not 90 days.
    // Blank = the normal rolling 90 days.
    { key: "salesStart", header: "Sales Start", type: "string", addedLater: true },
    // Days the sales columns cover: 90 normally, fewer after a launch, 0 = no real sale yet.
    { key: "salesDays", header: "Sales Days", type: "number", addedLater: true },
    { key: "updatedAt", header: "Stock Updated At", type: "string" },
    { key: "syncedAt", header: "Synced At", type: "string" },
  ],
};

/**
 * Saved results of the daily and weekly sales reports, one row per report.
 * The home screen shows the latest daily one; the email is built from the same data.
 * `data` is the report as JSON (see src/lib/reports.ts).
 */
/** My Gmail (src/lib/my-gmail.ts): one row per thread in the desk mailbox's inbox. */
export const myGmail: TableSchema = {
  name: "My Gmail",
  spreadsheet: "db",
  tab: "My Gmail",
  headerRow: 1,
  identity: ["threadId"],
  columns: [
    { key: "threadId", header: "Gmail Thread", type: "string", required: true },
    { key: "status", header: "Status", type: "enum", options: ["open", "done", "snoozed"], required: true },
    { key: "bucket", header: "Bucket", type: "enum", options: ["Needs you", "FYI", "Filtered"] },
    { key: "from", header: "From", type: "string" },
    { key: "subject", header: "Subject", type: "string" },
    { key: "summary", header: "Summary", type: "string" },
    { key: "suggestion", header: "Suggested Next Step", type: "string" },
    { key: "draft", header: "Draft Reply", type: "string" },
    { key: "receivedAt", header: "Received At", type: "string" },
    { key: "lastMessageId", header: "Last Message", type: "string" },
    { key: "doneNote", header: "Done How", type: "string" },
    { key: "updatedAt", header: "Updated At", type: "string" },
    /** Snoozed ("Remind me later"): when it comes back to the inbox. */
    { key: "remindAt", header: "Remind At", type: "string", addedLater: true },
  ],
};

export const MONTHLY_REPORT_STATUSES = ["Draft", "Final"] as const;

/** One row per month: the monthly report's frozen numbers (JSON), Brent's key takeaways, and whether it's final. */
export const monthlyReports: TableSchema = {
  name: "Monthly Reports",
  spreadsheet: "db",
  tab: "Monthly Reports",
  headerRow: 1,
  identity: ["month"],
  columns: [
    { key: "month", header: "Month", type: "string", required: true },
    { key: "status", header: "Status", type: "enum", options: MONTHLY_REPORT_STATUSES, required: true },
    { key: "data", header: "Data (JSON)", type: "string" },
    { key: "takeaways", header: "Key Takeaways", type: "string" },
    { key: "builtAt", header: "Built At", type: "string" },
    { key: "finalizedAt", header: "Finalized At", type: "string" },
    { key: "finalizedBy", header: "Finalized By", type: "string" },
    { key: "emailedTo", header: "Emailed To", type: "string" },
  ],
};

export const reports: TableSchema = {
  name: "Reports",
  spreadsheet: "db",
  tab: "Reports",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Report ID", type: "string", required: true },
    { key: "kind", header: "Kind", type: "string", required: true },
    { key: "period", header: "Period", type: "string" },
    { key: "createdAt", header: "Created At", type: "string", required: true },
    { key: "emailedTo", header: "Emailed To", type: "string" },
    { key: "data", header: "Data (JSON)", type: "string" },
  ],
};

/** Every scheduled or manual job run: what ran, when, how it went. Append only. */
export const jobRuns: TableSchema = {
  name: "Job Runs",
  spreadsheet: "db",
  tab: "Job Runs",
  headerRow: 1,
  identity: ["startedAt", "job"],
  columns: [
    { key: "startedAt", header: "Started At", type: "string", required: true },
    { key: "job", header: "Job", type: "string", required: true },
    { key: "trigger", header: "Trigger", type: "string" },
    { key: "status", header: "Status", type: "string", required: true },
    { key: "seconds", header: "Seconds", type: "number" },
    { key: "summary", header: "Summary", type: "string" },
  ],
};

/**
 * Customer Service Desk tickets: one row per customer email thread. The searchable basics are columns;
 * the rest of the ticket (draft reply, proposed actions, results, questions) is JSON in "Ticket Data".
 */
export const csTickets: TableSchema = {
  name: "CS Tickets",
  spreadsheet: "db",
  tab: "CS Tickets",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Ticket ID", type: "string", required: true },
    { key: "status", header: "Status", type: "enum", options: ["open", "done"], required: true },
    { key: "priority", header: "Priority", type: "enum", options: ["high", "normal", "low"] },
    { key: "category", header: "Category", type: "string" },
    { key: "customerName", header: "Customer", type: "string" },
    { key: "customerEmail", header: "Customer Email", type: "string" },
    { key: "orderName", header: "Order", type: "string" },
    { key: "title", header: "Title", type: "string" },
    { key: "threadId", header: "Gmail Thread", type: "string" },
    { key: "receivedAt", header: "Received At", type: "string" },
    { key: "updatedAt", header: "Updated At", type: "string" },
    { key: "updatedBy", header: "Updated By", type: "string" },
    { key: "closedAt", header: "Closed At", type: "string" },
    { key: "data", header: "Ticket Data", type: "string" },
  ],
};

/** Every DB table, in tab order. */
/**
 * One row per week (Monday start) of the Marketing weekly metrics, replacing the "Avant Weekly
 * Metrics Tracker" sheet. Marketing enters the counts and costs; the Shopify numbers and the
 * Marketing Director cost are filled in by the app and frozen when the week is submitted.
 */
export const marketingWeekly: TableSchema = {
  name: "Marketing Weekly",
  spreadsheet: "db",
  tab: "Marketing Weekly",
  headerRow: 1,
  identity: ["weekStart"],
  columns: [
    { key: "weekStart", header: "Week Start", type: "string", required: true },
    { key: "retailSales", header: "Total Retail Sales", type: "number" },
    { key: "retailOrders", header: "Retail Orders", type: "number" },
    { key: "firstTimeCustomers", header: "1st Time Customers", type: "number" },
    { key: "aov", header: "Average Order Value", type: "number" },
    { key: "reels", header: "Reels", type: "number" },
    { key: "photos", header: "Photos", type: "number" },
    { key: "emails", header: "Emails", type: "number" },
    { key: "fbReach", header: "FB Reach", type: "number" },
    { key: "igReach", header: "IG Reach", type: "number" },
    { key: "adSpend", header: "Total Ad Spend", type: "number" },
    { key: "roas", header: "ROAS Average", type: "number" },
    { key: "mdCost", header: "MD Role Cost", type: "number" },
    { key: "hardware", header: "Hardware, Shooting Gear", type: "number" },
    { key: "talent", header: "Talent, Contractors & Other", type: "number" },
    { key: "notes", header: "Notes", type: "string" },
    { key: "submittedAt", header: "Submitted", type: "string" },
    { key: "submittedBy", header: "Submitted By", type: "string" },
  ],
};

/**
 * Marketing content (was the Trello "Content Creation Flow" board). One row per piece of content, from idea
 * to posted. Stages follow the Trello lists: Content Brainstorming = Idea (the Content Ideas tab), Content
 * to REVISE = In progress, Content to APPROVE = Needs approval, APPROVED = Approved, the SCHEDULED label =
 * Scheduled, archived = Posted. Needs approval means the OTHER collaborator approves: whoever sent it
 * (submittedBy) can't approve their own card.
 */
export const CONTENT_STAGES = ["Idea", "In progress", "Needs approval", "Approved", "Scheduled", "Posted"] as const;
/** Card title prefixes used on the Trello board ("REEL | …", "EMAIL | …", "LONG | …"). */
export const CONTENT_TYPES = ["Reel", "Email", "Long video", "Story", "Photo", "Ad", "Blog", "Other"] as const;
export const contentCards: TableSchema = {
  name: "Content Cards",
  spreadsheet: "db",
  tab: "Content Cards",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Card ID", type: "string", required: true },
    { key: "title", header: "Title", type: "string", required: true },
    { key: "type", header: "Type", type: "enum", options: CONTENT_TYPES },
    { key: "stage", header: "Stage", type: "enum", options: CONTENT_STAGES, required: true },
    { key: "theme", header: "Theme", type: "string" },
    { key: "details", header: "Details", type: "string" },
    { key: "mediaLink", header: "Media Link", type: "string" },
    { key: "postDate", header: "Post Date", type: "date" },
    { key: "owner", header: "Owner", type: "string" },
    { key: "submittedBy", header: "Sent For Approval By", type: "string" },
    { key: "submittedAt", header: "Sent For Approval", type: "string" },
    { key: "approvedBy", header: "Approved By", type: "string" },
    { key: "approvedAt", header: "Approved", type: "string" },
    { key: "changesBy", header: "Changes Asked By", type: "string" },
    { key: "changesNote", header: "Changes Asked", type: "string" },
    { key: "postedAt", header: "Posted", type: "date" },
    { key: "createdAt", header: "Created", type: "date" },
    { key: "createdBy", header: "Created By", type: "string" },
    { key: "updatedAt", header: "Last Updated", type: "date" },
    { key: "updatedBy", header: "Updated By", type: "string" },
    { key: "source", header: "Source", type: "string" },
  ],
};
export const CONTENT_EDITABLE_FIELDS = ["title", "type", "theme", "postDate", "mediaLink", "owner", "details"] as const;

/** Comments on content cards, oldest first. Added only, never edited (like Issue Comments). */
export const contentComments: TableSchema = {
  name: "Content Comments",
  spreadsheet: "db",
  tab: "Content Comments",
  headerRow: 1,
  identity: ["cardId", "at", "by"],
  columns: [
    { key: "cardId", header: "Card ID", type: "string", required: true },
    { key: "at", header: "When", type: "string", required: true },
    { key: "by", header: "Who", type: "string" },
    { key: "text", header: "Comment", type: "string", required: true },
  ],
};

/** Shot lists: one row per shoot day (was a Trello card per shoot, e.g. "DONNER SUMMIT | 4/8/2026"). */
export const SHOOT_STATUSES = ["Planning", "Done"] as const;
export const shoots: TableSchema = {
  name: "Shoots",
  spreadsheet: "db",
  tab: "Shoots",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Shoot ID", type: "string", required: true },
    { key: "name", header: "Shoot", type: "string", required: true },
    { key: "date", header: "Date", type: "date" },
    { key: "location", header: "Location", type: "string" },
    { key: "crew", header: "Crew", type: "string" },
    { key: "notes", header: "Notes", type: "string" },
    { key: "status", header: "Status", type: "enum", options: SHOOT_STATUSES, required: true },
    { key: "createdAt", header: "Created", type: "date" },
    { key: "createdBy", header: "Created By", type: "string" },
    { key: "updatedAt", header: "Last Updated", type: "date" },
    { key: "updatedBy", header: "Updated By", type: "string" },
    { key: "source", header: "Source", type: "string" },
  ],
};

/** A shoot's checklist lines: shots grouped by scene, and the packing list grouped by bag or kit. */
export const SHOOT_ITEM_LISTS = ["Shot", "Pack"] as const;
export const shootItems: TableSchema = {
  name: "Shoot Items",
  spreadsheet: "db",
  tab: "Shoot Items",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Item ID", type: "string", required: true },
    { key: "shootId", header: "Shoot ID", type: "string", required: true },
    { key: "list", header: "List", type: "enum", options: SHOOT_ITEM_LISTS, required: true },
    { key: "group", header: "Scene Or Kit", type: "string" },
    { key: "text", header: "Item", type: "string", required: true },
    { key: "position", header: "Position", type: "number" },
    { key: "doneAt", header: "Done", type: "string" },
    { key: "doneBy", header: "Done By", type: "string" },
    { key: "cardId", header: "Content Card", type: "string" },
  ],
};

/**
 * The marketing to-do scratch pad (was the "Marketing Priorities" and "Marketing Ongoing" lists on the
 * Trello "Avant Projects" board, plus the meeting notes' Action Items). Repeating ones roll their due
 * date forward when ticked instead of closing.
 */
export const TODO_REPEATS = ["Weekly", "Every 2 weeks", "Monthly"] as const;
export const TODO_STATUSES = ["Open", "Done"] as const;
export const todos: TableSchema = {
  name: "To-dos",
  spreadsheet: "db",
  tab: "To-dos",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "To-do ID", type: "string", required: true },
    { key: "text", header: "To-do", type: "string", required: true },
    { key: "owner", header: "Owner", type: "string" },
    { key: "due", header: "Due", type: "date" },
    { key: "repeats", header: "Repeats", type: "enum", options: TODO_REPEATS },
    { key: "notes", header: "Notes", type: "string" },
    { key: "status", header: "Status", type: "enum", options: TODO_STATUSES, required: true },
    { key: "doneAt", header: "Done", type: "string" },
    { key: "doneBy", header: "Done By", type: "string" },
    { key: "source", header: "Source", type: "string" },
    { key: "createdAt", header: "Created", type: "date" },
    { key: "createdBy", header: "Created By", type: "string" },
    { key: "updatedAt", header: "Last Updated", type: "date" },
    { key: "updatedBy", header: "Updated By", type: "string" },
  ],
};

/** Outreach statuses, in pipeline order. The old sheet's "Active – Onboarding (0 Orders)" is "Onboarding". */
export const SHOP_STATUSES = ["Not Contacted", "Cold Email Sent", "Follow-Up Sent", "Sample Box Sent", "Interested - Warm", "Onboarding", "Active Account", "Closed"] as const;
export const SHOP_REGIONS = ["US", "EU", "Intl (Non-EU)"] as const;
export const SHOP_TIERS = ["1", "2", "3"] as const;

/** Wholesale shops: the Wholesale tab's list (was the "Winter 2026 Shop Outreach List" sheet). */
export const shops: TableSchema = {
  name: "Shops",
  spreadsheet: "db",
  tab: "Shops",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Shop ID", type: "string", required: true },
    { key: "name", header: "Shop Name", type: "string", required: true },
    { key: "region", header: "Region", type: "enum", options: SHOP_REGIONS },
    { key: "destination", header: "Crag / Climbing Destination", type: "string" },
    { key: "focus", header: "Specialty Focus", type: "string" },
    { key: "tier", header: "Priority Tier", type: "enum", options: SHOP_TIERS },
    { key: "status", header: "Outreach Status", type: "enum", options: SHOP_STATUSES, required: true },
    { key: "lastTouch", header: "Last Touch Date", type: "date" },
    { key: "nextAction", header: "Next Action", type: "string" },
    { key: "followUp", header: "Follow-Up Date", type: "date" },
    { key: "sampleSent", header: "Sample Box Sent", type: "date" },
    { key: "sampleOrder", header: "Sample Order", type: "string" },
    { key: "sampleOrderId", header: "Sample Order ID", type: "string" },
    { key: "sampleStatus", header: "Sample Delivery", type: "string" },
    { key: "sampleDelivered", header: "Sample Delivered", type: "date" },
    { key: "sampleTracking", header: "Sample Tracking", type: "string", addedLater: true },
    { key: "sampleDraftId", header: "Sample Draft ID", type: "string" },
    { key: "buyer", header: "Buyer / Contact Name", label: "Buyer Name", type: "string" },
    { key: "email", header: "Buyer / Store Email", type: "string" },
    { key: "billingEmail", header: "Billing Email", type: "string" },
    { key: "phone", header: "Phone", type: "string" },
    { key: "website", header: "Website", type: "string" },
    { key: "street", header: "Street Address", type: "string" },
    { key: "city", header: "City", type: "string" },
    { key: "state", header: "State / Province", type: "string" },
    { key: "postalCode", header: "Postal Code", type: "string" },
    { key: "country", header: "Country", type: "string" },
    { key: "taxNotes", header: "Tax / VAT ID & Account Notes", type: "string" },
    { key: "notes", header: "Notes", type: "string" },
    { key: "shopifyCustomerId", header: "Shopify Customer ID", type: "string" },
    { key: "totalOrders", header: "Total Orders", type: "number" },
    { key: "totalSpent", header: "Total Spent ($)", type: "number" },
    { key: "shopifyCheckedAt", header: "Shopify Checked", type: "string" },
    { key: "updatedAt", header: "Last Updated", type: "date" },
    { key: "updatedBy", header: "Updated By", type: "string" },
  ],
};
export const SHOP_EDITABLE_FIELDS = [
  "name", "status", "region", "tier", "destination", "focus", "lastTouch", "nextAction", "followUp", "buyer", "email", "billingEmail", "phone", "website",
  "street", "city", "state", "postalCode", "country", "taxNotes", "notes",
] as const;

/** Per-person settings, such as which columns a table shows (Brent, 2026-12-11). One row per person and key. */
export const userPrefs: TableSchema = {
  name: "User Prefs",
  spreadsheet: "db",
  tab: "User Prefs",
  headerRow: 1,
  identity: ["email", "key"],
  columns: [
    { key: "email", header: "Email", type: "string", required: true },
    { key: "key", header: "Key", type: "string", required: true },
    { key: "value", header: "Value", type: "string" },
    { key: "updatedAt", header: "Updated At", type: "string" },
  ],
};

/** The steps of a PO's life with its vendor (roadmap 23), in order. "Note" is a free comment. */
export const PO_EVENT_STEPS = ["Sent", "Confirmed", "Deposit paid", "Ready", "Balance paid", "Shipped", "Received", "Note"] as const;

/**
 * PO timeline (roadmap 23/24): one row per step reached on a PO, with payments (amount, fees) and
 * tracking. "Deposit paid" and "Balance paid" rows are what the PO has been paid.
 */
export const poEvents: TableSchema = {
  name: "PO Events",
  spreadsheet: "db",
  tab: "PO Events",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Event ID", type: "string", required: true },
    { key: "poNumber", header: "PO #", type: "string", required: true },
    { key: "step", header: "Step", type: "enum", options: PO_EVENT_STEPS, required: true },
    { key: "date", header: "Date", type: "date", required: true },
    { key: "amount", header: "Amount", type: "number" },
    { key: "currency", header: "Currency", type: "string" },
    { key: "fees", header: "Fees (USD)", type: "number" },
    { key: "tracking", header: "Tracking", type: "string" },
    { key: "note", header: "Note", type: "string" },
    { key: "by", header: "By", type: "string" },
    { key: "createdAt", header: "Created At", type: "string" },
  ],
};

/**
 * PO updates Claude read from vendor emails (Brent, 2026-12-11: vendor replies are a lane of the one
 * inbox pass). Each is a proposed timeline step; someone applies (adds it to PO Events) or dismisses it.
 */
export const PO_SUGGESTION_STATUSES = ["New", "Applied", "Dismissed"] as const;
export const poSuggestions: TableSchema = {
  name: "PO Suggestions",
  spreadsheet: "db",
  tab: "PO Suggestions",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Suggestion ID", type: "string", required: true },
    { key: "poNumber", header: "PO #", type: "string", required: true },
    { key: "step", header: "Step", type: "enum", options: PO_EVENT_STEPS, required: true },
    { key: "date", header: "Date", type: "date" },
    { key: "amount", header: "Amount", type: "number" },
    { key: "currency", header: "Currency", type: "string" },
    { key: "tracking", header: "Tracking", type: "string" },
    { key: "note", header: "Note", type: "string" },
    { key: "vendor", header: "Vendor", type: "string" },
    { key: "from", header: "From", type: "string" },
    { key: "subject", header: "Subject", type: "string" },
    { key: "threadId", header: "Thread ID", type: "string" },
    { key: "messageId", header: "Message ID", type: "string" },
    { key: "status", header: "Status", type: "enum", options: PO_SUGGESTION_STATUSES, required: true },
    { key: "createdAt", header: "Created At", type: "string" },
    { key: "decidedBy", header: "Decided By", type: "string" },
    { key: "decidedAt", header: "Decided At", type: "string" },
  ],
};

/**
 * Bills to pay (Brent, 2026-12-11): 3PL NL invoices read from email, and PO deposits and balances. Each can
 * become a draft Wise transfer that Brent approves and pays in Wise. The app never funds a transfer.
 * Status: To pay → Wise draft (waiting for Brent in Wise) → Paid; Ignored for ones paid elsewhere.
 */
export const BILL_STATUSES = ["To pay", "Wise draft", "Paid", "Ignored"] as const;
export const BILL_KINDS = ["3PL invoice", "PO deposit", "PO balance", "Royalty", "Other"] as const;
export const bills: TableSchema = {
  name: "Bills",
  spreadsheet: "db",
  tab: "Bills",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Bill ID", type: "string", required: true },
    { key: "kind", header: "Kind", type: "enum", options: BILL_KINDS, required: true },
    { key: "payee", header: "Payee", type: "string", required: true },
    { key: "poNumber", header: "PO #", type: "string" },
    { key: "invoiceNumber", header: "Invoice #", type: "string" },
    { key: "invoiceDate", header: "Invoice Date", type: "date" },
    { key: "dueDate", header: "Due Date", type: "date" },
    { key: "amount", header: "Amount", type: "number", required: true },
    { key: "currency", header: "Currency", type: "string", required: true },
    { key: "status", header: "Status", type: "enum", options: BILL_STATUSES, required: true },
    { key: "wiseRecipient", header: "Wise Recipient ID", type: "string" },
    { key: "wiseQuote", header: "Wise Quote ID", type: "string" },
    { key: "wiseTransfer", header: "Wise Transfer ID", type: "string" },
    { key: "wiseStatus", header: "Wise Status", type: "string" },
    { key: "sourceAmount", header: "Pay Amount", type: "number" },
    { key: "sourceCurrency", header: "Pay Currency", type: "string" },
    { key: "note", header: "Note", type: "string" },
    { key: "source", header: "Read From", type: "string" },
    { key: "gmailId", header: "Gmail Message ID", type: "string" },
    { key: "createdAt", header: "Created At", type: "string" },
    { key: "createdBy", header: "Created By", type: "string" },
    { key: "draftedAt", header: "Drafted At", type: "string" },
    { key: "draftedBy", header: "Drafted By", type: "string" },
    { key: "paidAt", header: "Paid At", type: "string" },
    // Royalty bills: the month's reconciliation in plain text (page 2 of the statement PDF).
    { key: "detail", header: "Statement", type: "string", addedLater: true },
    // When the statement went to the payee (once, after Wise marks it paid).
    { key: "notifiedAt", header: "Statement Sent At", type: "string", addedLater: true },
  ],
};

/**
 * License deals (Brent, 2026-12-11): an inventor (a vendor row, so Wise pays them like any payee) earns a
 * percentage of net sales on a SKU or a whole SKU family. Net sales = collected − discounts − refunds − COGS,
 * from each Shopify order line, so retail and wholesale work out on their own (Finance → Licensing).
 */
export const licenseDeals: TableSchema = {
  name: "License Deals",
  spreadsheet: "db",
  tab: "License Deals",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Deal ID", type: "string", required: true },
    { key: "licensor", header: "Licensor (Vendor)", type: "string", required: true },
    { key: "sku", header: "SKU or Family", type: "string", required: true },
    { key: "ratePct", header: "Royalty % of Net Sales", type: "number", required: true },
    { key: "startDate", header: "Start Date", type: "date" },
    { key: "endDate", header: "End Date", type: "date" },
    { key: "note", header: "Note", type: "string" },
    { key: "createdAt", header: "Created At", type: "string" },
    { key: "createdBy", header: "Created By", type: "string" },
  ],
};

/**
 * Cost buckets. Per order: pick & pack, postage, packaging, DDP duties and DDP broker fees, returns.
 * Overhead (spread over the month's orders): storage, inbound receiving, account fees, other.
 * Stock import duties (import duty and the 3PL's advance commission on inventory coming INTO the EU)
 * are landed cost of the stock, not fulfillment, so they stay out of the per-order numbers.
 * The first four are the old buckets, kept so earlier rows still read.
 */
export const FULFILLMENT_CATEGORIES = [
  "Fulfillment",
  "Customs",
  "Broker",
  "Other",
  "Pick & pack",
  "Postage",
  "Packaging",
  "DDP duties",
  "DDP broker",
  "Returns",
  "Storage",
  "Inbound",
  "Account fees",
  "Stock import duties",
] as const;

/**
 * Fulfillment cost tracker (roadmap 18): one row per line of a 3PL invoice, read from the invoice
 * emails (UBL XML when attached, else the PDF read by Claude). NL (3PL Service Netherlands) first.
 */
export const fulfillmentInvoiceLines: TableSchema = {
  name: "Fulfillment Invoice Lines",
  spreadsheet: "db",
  tab: "Fulfillment Invoice Lines",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Line ID", type: "string", required: true },
    { key: "warehouse", header: "Warehouse", type: "string", required: true },
    { key: "invoiceNumber", header: "Invoice #", type: "string", required: true },
    { key: "invoiceDate", header: "Invoice Date", type: "date", required: true },
    { key: "lineNo", header: "Line #", type: "number" },
    { key: "description", header: "Description", type: "string" },
    { key: "quantity", header: "Quantity", type: "number" },
    { key: "unitPrice", header: "Unit Price", type: "number" },
    { key: "amount", header: "Amount", type: "number", required: true },
    { key: "currency", header: "Currency", type: "string", required: true },
    { key: "category", header: "Category", type: "enum", options: FULFILLMENT_CATEGORIES, required: true },
    { key: "orderRef", header: "Order Ref", type: "string" },
    { key: "source", header: "Read From", type: "string" },
    { key: "gmailId", header: "Gmail Message ID", type: "string" },
    { key: "importedAt", header: "Imported At", type: "string" },
  ],
};

/**
 * Shopify orders for Finance → Fulfillment costs (Brent, 2026-12-12: the page read a year of orders from
 * Shopify on every open, which was too slow). Rebuilt daily by the fulfillment-orders job (and its Sync
 * now button); the page reads only this table.
 */
export const fulfillmentOrders: TableSchema = {
  name: "Fulfillment Orders",
  spreadsheet: "db",
  tab: "Fulfillment Orders",
  headerRow: 1,
  identity: ["name"],
  columns: [
    { key: "name", header: "Order", type: "string", required: true },
    { key: "createdAt", header: "Created At", type: "string", required: true },
    { key: "subtotal", header: "Subtotal", type: "number" },
    { key: "shipping", header: "Shipping Collected", type: "number" },
    { key: "duties", header: "Duties Collected", type: "number" },
    { key: "country", header: "Country", type: "string" },
    { key: "warehouse", header: "Warehouse", type: "string" },
    { key: "shipped", header: "Shipped", type: "string" },
    { key: "syncedAt", header: "Synced At", type: "string" },
  ],
};

/**
 * Per-order fulfillment charges (roadmap 18): one row per charge in a billing detail file. NL: the
 * spreadsheets attached to 3PL NL invoices (carrier shipments, outbound picks, storage, inbound, FedEx
 * DDP duties). US: the bill CSV OTW attaches to each weekly invoice, and the fulfillment CSVs OTW emails
 * (any layout, src/lib/fulfillment-us-csv.ts). Order # links a charge to its
 * Shopify order.
 */
export const fulfillmentCharges: TableSchema = {
  name: "Fulfillment Charges",
  spreadsheet: "db",
  tab: "Fulfillment Charges",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Charge ID", type: "string", required: true },
    { key: "warehouse", header: "Warehouse", type: "string", required: true },
    { key: "invoiceNumber", header: "Invoice / Bill #", type: "string", required: true },
    { key: "chargeDate", header: "Charge Date", type: "date" },
    { key: "category", header: "Category", type: "enum", options: FULFILLMENT_CATEGORIES, required: true },
    { key: "description", header: "Description", type: "string" },
    { key: "orderRef", header: "Order #", type: "string" },
    { key: "country", header: "Country", type: "string" },
    { key: "amount", header: "Amount", type: "number", required: true },
    { key: "currency", header: "Currency", type: "string", required: true },
    { key: "sourceFile", header: "Read From", type: "string" },
    { key: "gmailId", header: "Gmail Message ID", type: "string" },
    { key: "importedAt", header: "Imported At", type: "string" },
  ],
};

/**
 * Live package tracking (17TRACK): one row per tracking number HQ follows. Customer orders get one when a
 * desk ticket is about a shipped order; inbound PO shipments when a PO gets a tracking number. 17TRACK
 * pushes changes to the webhook; the morning run reads the rest. Kind + Ref say what it belongs to.
 */
export const TRACKING_KINDS = ["Customer order", "PO", "Other"] as const;
export const shipmentTracking: TableSchema = {
  name: "Shipment Tracking",
  spreadsheet: "db",
  tab: "Shipment Tracking",
  headerRow: 1,
  identity: ["number"],
  columns: [
    { key: "number", header: "Tracking #", type: "string", required: true },
    { key: "kind", header: "Kind", type: "enum", options: TRACKING_KINDS, required: true },
    { key: "ref", header: "Ref (order or PO #)", type: "string" },
    { key: "carrier", header: "Carrier", type: "string" },
    { key: "carrierCode", header: "17TRACK Carrier Code", type: "number" },
    { key: "status", header: "Status", type: "string" },
    { key: "subStatus", header: "Sub Status", type: "string" },
    { key: "lastEvent", header: "Last Event", type: "string" },
    { key: "lastEventAt", header: "Last Event At", type: "string" },
    { key: "lastLocation", header: "Last Location", type: "string" },
    { key: "etaFrom", header: "Expected From", type: "string" },
    { key: "etaTo", header: "Expected To", type: "string" },
    { key: "deliveredAt", header: "Delivered At", type: "string" },
    { key: "events", header: "Events (JSON)", type: "string" },
    { key: "problem", header: "Problem", type: "string" },
    { key: "registeredAt", header: "Registered At", type: "string" },
    { key: "updatedAt", header: "Updated At", type: "string" },
  ],
};

/**
 * Finance → Transactions (Brent, 2026-12-12): bank and card transactions in QuickBooks that still sit in an
 * "uncategorized" account. Claude (or a payee seen before) suggests the category; someone with Finance Edit
 * approves or changes it, and only then HQ writes that one account change back to QuickBooks.
 */
export const QB_TXN_STATUSES = ["To review", "Approved", "Skipped", "Done in QuickBooks"] as const;
export const QB_CONFIDENCE = ["High", "Medium", "Low"] as const;
export const qbTransactions: TableSchema = {
  name: "QB Transactions",
  spreadsheet: "db",
  tab: "QB Transactions",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Transaction ID", type: "string", required: true },
    { key: "qbType", header: "QuickBooks Type", type: "string", required: true },
    { key: "qbId", header: "QuickBooks ID", type: "string", required: true },
    { key: "syncToken", header: "Sync Token", type: "string" },
    { key: "date", header: "Date", type: "date" },
    { key: "bankAccount", header: "Bank or Card", type: "string" },
    { key: "payee", header: "Payee", type: "string" },
    { key: "text", header: "Description", type: "string" },
    { key: "amount", header: "Amount", type: "number" },
    { key: "direction", header: "In or Out", type: "string" },
    { key: "fromAccount", header: "Was In Account", type: "string" },
    { key: "suggestedAccountId", header: "Suggested Account ID", type: "string" },
    { key: "suggestedAccount", header: "Suggested Account", type: "string" },
    { key: "confidence", header: "Confidence", type: "string" },
    { key: "source", header: "Suggested By", type: "string" },
    { key: "reason", header: "Why", type: "string" },
    { key: "status", header: "Status", type: "enum", options: QB_TXN_STATUSES, required: true },
    { key: "finalAccountId", header: "Final Account ID", type: "string" },
    { key: "finalAccount", header: "Final Account", type: "string" },
    { key: "error", header: "Error", type: "string" },
    { key: "createdAt", header: "Found At", type: "string" },
    { key: "suggestedAt", header: "Suggested At", type: "string" },
    { key: "decidedBy", header: "Decided By", type: "string" },
    { key: "decidedAt", header: "Decided At", type: "string" },
  ],
};

/**
 * Every categorized expense, deposit and bill line from all past years of QuickBooks, plus each category HQ
 * wrote: the examples suggestions learn from. Rebuilt from QuickBooks weekly (the app owns it outright).
 */
export const qbHistory: TableSchema = {
  name: "QB Category History",
  spreadsheet: "db",
  tab: "QB Category History",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Line ID", type: "string", required: true },
    { key: "qbType", header: "QuickBooks Type", type: "string" },
    { key: "date", header: "Date", type: "date" },
    { key: "bankAccount", header: "Bank or Card", type: "string" },
    { key: "payee", header: "Payee", type: "string" },
    { key: "text", header: "Description", type: "string" },
    { key: "amount", header: "Amount", type: "number" },
    { key: "direction", header: "In or Out", type: "string" },
    { key: "accountId", header: "Account ID", type: "string" },
    { key: "account", header: "Account", type: "string" },
    { key: "source", header: "Source", type: "string" },
  ],
};

/**
 * iPhone app sign-ins (roadmap 28): one row per phone. The app's session token names its row, so
 * "Sign out" here (or on the phone) cuts that phone off on its next request. Push Token is the Apple
 * push address for the digest notifications; Last Digest is the last hour slot sent, so an hour
 * never sends twice.
 */
export const phoneDevices: TableSchema = {
  name: "Phone Devices",
  spreadsheet: "db",
  tab: "Phone Devices",
  headerRow: 1,
  identity: ["id"],
  columns: [
    { key: "id", header: "Device ID", type: "string", required: true },
    { key: "email", header: "Email", type: "string", required: true },
    { key: "name", header: "Device Name", type: "string" },
    { key: "model", header: "Model", type: "string" },
    { key: "appVersion", header: "App Version", type: "string" },
    { key: "pushToken", header: "Push Token", type: "string" },
    { key: "pushEnv", header: "Push Environment", type: "enum", options: ["production", "sandbox"] },
    { key: "createdAt", header: "Signed In At", type: "string" },
    { key: "lastSeenAt", header: "Last Seen At", type: "string" },
    { key: "lastDigest", header: "Last Digest", type: "string" },
    { key: "pushError", header: "Push Error", type: "string" },
    { key: "signedOutAt", header: "Signed Out At", type: "string" },
    { key: "signedOutBy", header: "Signed Out By", type: "string" },
  ],
};

export const DB_TABLES = [
  users,
  userPrefs,
  roleAccess,
  csTickets,
  products,
  vendors,
  poLines,
  poEvents,
  poSuggestions,
  fulfillmentInvoiceLines,
  fulfillmentCharges,
  fulfillmentOrders,
  bills,
  licenseDeals,
  qbTransactions,
  qbHistory,
  shipmentTracking,
  phoneDevices,
  inventoryInputs,
  shopifyInventory,
  reports,
  monthlyReports,
  myGmail,
  notes,
  productIssues,
  issueComments,
  productNotes,
  marketingWeekly,
  contentCards,
  contentComments,
  shoots,
  shootItems,
  todos,
  shops,
  feedback,
  cogsHistory,
  settings,
  changeLog,
  jobRuns,
] as const;
