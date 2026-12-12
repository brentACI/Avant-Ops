/**
 * A pretend Shopify store for demo mode (`npm run dev:demo`) and tests. It
 * answers the handful of queries in src/lib/shopify.ts from in-memory data.
 */
import type { ShopifyClient, ShopifyOrder } from "./shopify";
import { dateInZone } from "./reports";
import { deskDemoAnswer, deskDemoState, type DeskDemoState } from "./cs/demo";
import { demoFulfillment } from "./demo-fulfillment";

export interface DemoStore {
  locations: { id: string; name: string }[];
  items: { sku: string; title: string; status: string; inventoryItemId: string; cost: number | null; us: number; nl: number }[];
  /** Shipped lines. `price` is the line total after discounts (default: a paid sale); `email`/`tags`/`test` mark samples and tests. */
  fulfilled: { sku: string; qty: number; locationId: string; createdAt: string; price?: number; email?: string; tags?: string[]; test?: boolean }[];
  orders: ShopifyOrder[];
  /** Older orders (15 days to ~2 years back), only for the monthly report. */
  history?: ShopifyOrder[];
  wholesaleCustomers: string[];
  unfulfilledLate: number;
}

const page = <T,>(nodes: T[]) => ({ pageInfo: { hasNextPage: false, endCursor: null }, nodes });

function order(createdAt: string, customer: string | null, country: string, lines: [string, string, number, number][]): ShopifyOrder {
  const total = lines.reduce((s, l) => s + l[3], 0);
  return {
    createdAt,
    totalPriceSet: { shopMoney: { amount: total.toFixed(2) } },
    customer: customer ? { id: customer } : null,
    shippingAddress: { countryCodeV2: country },
    lineItems: {
      nodes: lines.map(([sku, title, qty, amount]) => ({
        name: title,
        quantity: qty,
        discountedTotalSet: { shopMoney: { amount: amount.toFixed(2) } },
        variant: { sku, product: { title } },
      })),
    },
  };
}

/** Sample store, with dates relative to `now` so the demo always has "yesterday". */
export function demoStore(now = new Date()): DemoStore {
  // Noon, Pacific time, n days before today (Pacific), so "yesterday" is always yesterday.
  const day = (n: number) => `${dateInZone(new Date(now.getTime() - n * 86400_000), "America/Los_Angeles")}T20:00:00Z`;
  const us = "gid://shopify/Location/1";
  const nl = "gid://shopify/Location/2";
  const W = "gid://shopify/Customer/900";
  return {
    locations: [
      { id: us, name: "OTW Warehouse" },
      { id: nl, name: "NL Warehouse" },
    ],
    items: [
      { sku: "1001", title: "Quick-Fire Cam Release (3 Pack)", status: "ACTIVE", inventoryItemId: "gid://shopify/InventoryItem/1001", cost: 1.27, us: 97, nl: 109 },
      { sku: "1002", title: "Soft-Cinch Backfeed Preventer (5 Pack)", status: "ACTIVE", inventoryItemId: "gid://shopify/InventoryItem/1002", cost: 0.85, us: 818, nl: 640 },
      { sku: "1004", title: "LRS Chest Harness", status: "ACTIVE", inventoryItemId: "gid://shopify/InventoryItem/1004", cost: null, us: 150, nl: 76 },
      { sku: "1016", title: "Rip Strip Rope Protector", status: "ACTIVE", inventoryItemId: "gid://shopify/InventoryItem/1016", cost: 3.35, us: 565, nl: 120 },
      { sku: "1025", title: "Rip-Strip HD Rope Protector", status: "ACTIVE", inventoryItemId: "gid://shopify/InventoryItem/1025", cost: 4.2, us: 518, nl: 90 },
    ],
    fulfilled: [
      { sku: "1001", qty: 146, locationId: us, createdAt: day(30) },
      { sku: "1001", qty: 134, locationId: nl, createdAt: day(30) },
      { sku: "1002", qty: 368, locationId: us, createdAt: day(20) },
      { sku: "1002", qty: 293, locationId: nl, createdAt: day(20) },
      { sku: "1004", qty: 211, locationId: us, createdAt: day(10) },
      { sku: "1004", qty: 137, locationId: nl, createdAt: day(10) },
      { sku: "1016", qty: 826, locationId: us, createdAt: day(40) },
      { sku: "1016", qty: 300, locationId: nl, createdAt: day(40) },
      { sku: "1025", qty: 287, locationId: us, createdAt: day(50) },
      { sku: "1025", qty: 160, locationId: nl, createdAt: day(50) },
      // Older sales (before the 90-day window): these products aren't new launches.
      ...["1001", "1002", "1004", "1016", "1025"].map((sku) => ({ sku, qty: 1, locationId: us, createdAt: day(200) })),
    ],
    orders: [
      order(day(1), null, "US", [["1004", "LRS Chest Harness", 2, 119.9], ["1001", "Quick-Fire Cam Release (3 Pack)", 1, 14.95]]),
      order(day(1), null, "DE", [["1016", "Rip Strip Rope Protector", 3, 74.85]]),
      order(day(1), W, "US", [["1002", "Soft-Cinch Backfeed Preventer (5 Pack)", 100, 650]]),
      order(day(3), null, "US", [["1025", "Rip-Strip HD Rope Protector", 2, 59.9]]),
      order(day(5), null, "NL", [["1004", "LRS Chest Harness", 1, 59.95], ["1016", "Rip Strip Rope Protector", 1, 24.95]]),
      order(day(6), null, "CA", [["1001", "Quick-Fire Cam Release (3 Pack)", 4, 59.8]]),
      order(day(9), null, "US", [["1004", "LRS Chest Harness", 1, 59.95]]),
      order(day(10), null, "US", [["1016", "Rip Strip Rope Protector", 2, 49.9]]),
    ],
    history: Array.from({ length: 140 }, (_, i) => {
      const n = 15 + i * 5;
      const season = 1 + 0.5 * Math.sin((n / 365) * 2 * Math.PI) + (n < 380 ? 0.25 : 0);
      const lines: [string, string, number, number][] = [
        ["1004", "LRS Chest Harness", 1 + (i % 3), 59.95 * (1 + (i % 3)) * season],
        ...(i % 2 ? [["1016", "Rip Strip Rope Protector", 2, 49.9 * season] as [string, string, number, number]] : []),
        ...(i % 4 === 0 ? [["1025", "Rip-Strip HD Rope Protector", 1, 29.95] as [string, string, number, number]] : []),
        ...(i % 5 === 0 ? [["1001", "Quick-Fire Cam Release (3 Pack)", 1, 14.95] as [string, string, number, number]] : []),
      ];
      return order(day(n), i % 9 === 0 ? W : null, ["US", "US", "DE", "NL", "US", "CA", "FR"][i % 7], lines);
    }),
    wholesaleCustomers: [W],
    unfulfilledLate: 2,
  };
}

/** Demo prices, barcodes, tariff codes and weights by SKU (Gaps page). */
const demoInfo: Record<string, { price: string; barcode: string; hs: string; origin: string; lbs: number }> = {};

/** A ShopifyClient backed by a DemoStore. Records unit-cost updates in `store.items`. */
export function demoShopify(store: DemoStore = demoStore(), desk: DeskDemoState = deskDemoState()): ShopifyClient & { store: DemoStore; desk: DeskDemoState } {
  return {
    store,
    desk,
    async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
      const q = query.replace(/\s+/g, " ");
      let data: unknown = deskDemoAnswer(desk, q, variables);
      if (data !== undefined) {
        // answered by the desk's demo store
      } else if (q.includes("FulfillmentOrders")) {
        const m = String(variables.q ?? "").match(/created_at:>=(\S+) created_at:<(\S+)/);
        const money = (n: number) => ({ shopMoney: { amount: n.toFixed(2) } });
        const nodes = demoFulfillment()
          .orders.filter((o) => !m || (o.createdAt.slice(0, 10) >= m[1] && o.createdAt.slice(0, 10) < m[2]))
          .map((o) => ({
            name: o.name,
            createdAt: o.createdAt,
            cancelledAt: null,
            test: false,
            tags: o.warehouse === "NL" ? ["NL Fulfillment"] : [],
            displayFulfillmentStatus: o.shipped ? "FULFILLED" : "UNFULFILLED",
            currentSubtotalPriceSet: money(o.subtotal),
            currentShippingPriceSet: money(o.shipping),
            currentTotalDutiesSet: money(o.duties),
            shippingAddress: { countryCodeV2: o.country },
          }));
        data = { orders: page(nodes) };
      } else if (q.includes("SalesKitVariants")) {
        // Every SKU exists in the demo store.
        const skus = [...String(variables.q ?? "").matchAll(/sku:"([^"]+)"/g)].map((m) => m[1]);
        data = { productVariants: { nodes: skus.map((sku) => ({ id: `gid://shopify/ProductVariant/demo-${sku}`, sku, title: "Default Title", product: { title: `Demo ${sku}` } })) } };
      } else if (q.includes("SalesCustomer")) {
        const email = String(variables.q ?? "").match(/email:"([^"]+)"/)?.[1] ?? "";
        const known: Record<string, [number, string]> = { "orders@summitgear.example": [12, "8450.00"], "owner@example.com": [3, "0.00"] };
        data = { customers: { nodes: known[email] ? [{ id: `gid://shopify/Customer/demo-${email.split("@")[0]}`, email, numberOfOrders: String(known[email][0]), amountSpent: { amount: known[email][1] } }] : [] } };
      } else if (q.includes("WholesaleCustomers")) {
        // One wholesale customer already on the Wholesale tab, one that isn't yet.
        const c = (id: string, email: string, name: string, company: string, orders: number, spent: string, city: string, cc: string, country: string) => ({
          id, email, displayName: name, phone: null, numberOfOrders: String(orders), amountSpent: { amount: spent },
          defaultAddress: { company, address1: "1 Main St", address2: null, city, provinceCode: null, zip: "00000", country, countryCodeV2: cc, phone: null },
        });
        data = { customers: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
          c("gid://shopify/Customer/demo-summit", "orders@summitgear.example", "Dana Ruiz", "Summit Gear Co.", 13, "9120.00", "Las Vegas", "US", "United States"),
          c("gid://shopify/Customer/demo-alpin", "einkauf@alpinhaus.example", "Mia Berger", "Alpinhaus Innsbruck", 2, "1480.00", "Innsbruck", "AT", "Austria"),
        ] } };
      } else if (q.includes("ShopEmailLookup")) {
        const emails = [...String(variables.q ?? "").matchAll(/email:"([^"]+)"/g)].map((m) => m[1]);
        data = { customers: { nodes: emails.includes("granite@example.org") ? [{ id: "gid://shopify/Customer/demo-granite", email: "granite@example.org", displayName: "Granite Sports", phone: null, numberOfOrders: "0", amountSpent: { amount: "0.00" }, defaultAddress: null }] : [] } };
      } else if (q.includes("SalesSampleOrders")) {
        // Demo sample boxes arrive the day after they're ordered.
        data = { nodes: ((variables.ids as string[]) ?? []).map((id) => ({ id, displayFulfillmentStatus: "FULFILLED", cancelledAt: null, fulfillments: [{ displayStatus: "DELIVERED", deliveredAt: new Date(Date.now() - 86_400_000).toISOString(), trackingInfo: [{ number: "9400100000000000000000", url: "https://tools.usps.com/go/TrackConfirmAction_input?strOrigTrackNum=9400100000000000000000", company: "USPS" }] }] })) };
      } else if (q.includes("PastSamples")) {
        data = { orders: { nodes: [{ id: "gid://shopify/Order/20315", name: "#20315", createdAt: new Date(Date.now() - 5 * 86_400_000).toISOString(), shippingAddress: { name: "Attn: Buyer", company: "Granite Sports" } }] } };
      } else if (q.includes("VatOrders")) {
        const ev = (n: string, at: string) => ({ nodes: [{ message: `VAT invoice <a href="#">${n}</a> was generated for this order.`, createdAt: at }] });
        const o = (name: string, at: string, cur: string, gross: string, tax: string, rate: number, cc: string, inv: string | null) => ({
          id: `gid://shopify/Order/${name.slice(1)}`, name, createdAt: at, displayFinancialStatus: "PAID", cancelledAt: null, presentmentCurrencyCode: cur,
          totalPriceSet: { presentmentMoney: { amount: gross } }, totalTaxSet: { presentmentMoney: { amount: tax } }, taxLines: [{ rate }],
          billingAddress: { countryCodeV2: cc }, shippingAddress: { countryCodeV2: cc }, purchasingEntity: { __typename: "Customer" }, localizedFields: { nodes: [] },
          events: inv ? ev(inv, at) : { nodes: [] },
        });
        data = { orders: page([o("#20101", "2026-11-03T10:00:00Z", "EUR", "142.80", "23.80", 0.2, "AT", "INV-AT-242"), o("#20102", "2026-11-12T15:30:00Z", "EUR", "91.85", "14.67", 0.19, "DE", "INV-DE-456"), o("#20103", "2026-11-20T09:10:00Z", "USD", "40.98", "8.20", 0.25, "NO", null)]) };
      } else if (q.includes("locations(")) {
        data = { locations: { nodes: store.locations } };
      } else if (q.includes("inventoryItems(")) {
        const level = (n: number) => ({ updatedAt: "2026-12-10T18:19:35Z", quantities: [{ name: "available", quantity: n }] });
        data = {
          inventoryItems: page(
            store.items.map((i) => ({ sku: i.sku, variant: { product: { title: i.title, status: i.status } }, usLevel: level(i.us), nlLevel: level(i.nl) })),
          ),
        };
      } else if (q.includes("fulfillments(")) {
        data = {
          orders: page(
            store.fulfilled
              .filter((f) => {
                const v = String(variables.query ?? "");
                const from = v.match(/created_at:>=(\S+)/)?.[1];
                const before = v.match(/created_at:<(\S+)/)?.[1];
                const sku = v.match(/sku:"([^"]+)"/)?.[1];
                return (!from || f.createdAt >= from) && (!before || f.createdAt < before) && (!sku || f.sku === sku);
              })
              .map((f) => {
                const price = (f.price ?? f.qty * 10).toFixed(2);
                return {
                  createdAt: f.createdAt,
                  cancelledAt: null,
                  test: f.test ?? false,
                  tags: f.tags ?? [],
                  email: f.email ?? "customer@example.com",
                  totalPriceSet: { shopMoney: { amount: price } },
                  fulfillments: [{ status: "SUCCESS", location: { id: f.locationId }, fulfillmentLineItems: { nodes: [{ quantity: f.qty, lineItem: { sku: f.sku, discountedTotalSet: { shopMoney: { amount: price } } } }] } }],
                };
              }),
          ),
        };
      } else if (q.includes("fulfillment_status") || String(variables.query ?? "").includes("fulfillment_status")) {
        // Late ones (5 and 4 days old) plus two from today, like a normal morning.
        const ages = [...Array.from({ length: store.unfulfilledLate }, (_, i) => 5 - i), ...(q.includes("displayFulfillmentStatus") ? [0, 0] : [])];
        data = {
          orders: page(
            ages.map((days, i) => ({
              id: `gid://shopify/Order/${7790000000000 + i}`,
              name: `#${20440 + i}`,
              createdAt: new Date(Date.now() - days * 86_400_000).toISOString(),
              displayFulfillmentStatus: i === 1 ? "PARTIALLY_FULFILLED" : "UNFULFILLED",
              tags: i === 0 ? ["NL Fulfillment"] : [],
              customer: { displayName: ["Lena Vogel", "Sam Ortiz", "Jo Park", "Ravi Shah"][i % 4] },
              shippingAddress: { city: ["Utrecht", "Boulder", "Austin", "Leeds"][i % 4], countryCodeV2: ["NL", "US", "US", "GB"][i % 4] },
              totalPriceSet: { shopMoney: { amount: ["62.40", "118.00", "45.50", "89.95"][i % 4] } },
            })),
          ),
        };
      } else if (q.includes("orders(first: 1, sortKey: CREATED_AT)")) {
        // Marketing weekly numbers: every other retail order is the customer's first.
        const m = String(variables.query ?? "").match(/created_at:>=(\S+) created_at:<=(\S+)/);
        data = {
          orders: page(
            store.orders
              .map((o, i) => ({ o, i }))
              .filter(({ o }) => !m || (o.createdAt.slice(0, 10) >= m[1] && o.createdAt.slice(0, 10) <= m[2]))
              .map(({ o, i }) => {
                const id = `gid://shopify/Order/${5550000000000 + i}`;
                const cid = o.customer?.id ?? `gid://shopify/Customer/${100 + i}`;
                return { id, createdAt: o.createdAt, totalPriceSet: o.totalPriceSet, customer: { id: cid, orders: { nodes: [{ id: i % 2 === 0 ? id : "gid://shopify/Order/1" }] } } };
              }),
          ),
        };
      } else if (q.includes("orders(") && q.includes("originalTotalSet")) {
        // Licensing: order lines with discounts and refunds.
        const m = String(variables.query ?? "").match(/created_at:>=(\S+) created_at:<=(\S+)/);
        const inRange = (o: ShopifyOrder) => !m || (o.createdAt.slice(0, 10) >= m[1] && o.createdAt.slice(0, 10) <= m[2]);
        data = {
          orders: page(
            [...store.orders, ...(store.history ?? [])].filter(inRange).map((o, i) => ({
              name: `#${19000 + i}`,
              createdAt: o.createdAt,
              cancelledAt: null,
              test: false,
              lineItems: {
                nodes: o.lineItems.nodes.map((li, j) => {
                  const paid = Number(li.discountedTotalSet.shopMoney.amount);
                  const gross = (i + j) % 4 === 0 ? Math.round(paid / 0.9 * 100) / 100 : paid;
                  return { sku: li.variant?.sku ?? null, quantity: li.quantity, originalTotalSet: { shopMoney: { amount: String(gross) } }, discountedTotalSet: li.discountedTotalSet };
                }),
              },
              refunds: [],
            })),
          ),
        };
      } else if (q.includes("orders(") && q.includes("subtotalPriceSet")) {
        const m = String(variables.query ?? "").match(/created_at:>=(\S+) created_at:<=(\S+)/);
        const inRange = (o: ShopifyOrder) => !m || (o.createdAt.slice(0, 10) >= m[1] && o.createdAt.slice(0, 10) <= m[2]);
        data = { orders: page([...store.orders, ...(store.history ?? [])].filter(inRange).map((o) => ({ createdAt: o.createdAt, customer: o.customer, shippingAddress: o.shippingAddress, subtotalPriceSet: o.totalPriceSet }))) };
      } else if (q.includes("orders(")) {
        const m = String(variables.query ?? "").match(/created_at:>=(\S+) created_at:<=(\S+)/);
        const inRange = (o: ShopifyOrder) => !m || (o.createdAt.slice(0, 10) >= m[1] && o.createdAt.slice(0, 10) <= m[2]);
        // The monthly report reads whole months; the daily and weekly reports only the last two weeks.
        const all = q.includes("discountedTotalSet") ? [...store.orders, ...(store.history ?? [])] : store.orders;
        data = { orders: page(all.filter(inRange)) };
      } else if (q.includes("customers(")) {
        data = { customers: page(store.wholesaleCustomers.map((id) => ({ id }))) };
      } else if (q.includes("productVariants(")) {
        data = {
          productVariants: page(
            store.items.map((i) => {
              const x = (demoInfo[i.sku] ??= { price: "19.95", barcode: "", hs: "", origin: "", lbs: 0 });
              return {
                id: `gid://shopify/ProductVariant/demo-${i.sku}`,
                product: { id: `gid://shopify/Product/demo-${i.sku}`, onlineStoreUrl: null },
                sku: i.sku,
                price: x.price,
                barcodes: { nodes: x.barcode ? [{ value: x.barcode }] : [] },
                inventoryItem: {
                  id: i.inventoryItemId,
                  unitCost: i.cost === null ? null : { amount: String(i.cost) },
                  harmonizedSystemCode: x.hs,
                  countryCodeOfOrigin: x.origin,
                  measurement: { weight: x.lbs ? { unit: "POUNDS", value: x.lbs } : null },
                },
              };
            }),
          ),
        };
      } else if (q.includes("productVariantsBulkUpdate")) {
        type V = { id: string; price?: string; barcodes?: { value: string }[]; inventoryItem?: { harmonizedSystemCode?: string; countryCodeOfOrigin?: string; measurement?: { weight: { value: number } } } };
        for (const v of variables.variants as V[]) {
          const x = (demoInfo[v.id.split("demo-")[1]] ??= { price: "19.95", barcode: "", hs: "", origin: "", lbs: 0 });
          if (v.price) x.price = v.price;
          if (v.barcodes) x.barcode = v.barcodes[0]?.value ?? "";
          if (v.inventoryItem?.harmonizedSystemCode) x.hs = v.inventoryItem.harmonizedSystemCode;
          if (v.inventoryItem?.countryCodeOfOrigin) x.origin = v.inventoryItem.countryCodeOfOrigin;
          if (v.inventoryItem?.measurement) x.lbs = v.inventoryItem.measurement.weight.value;
        }
        data = { productVariantsBulkUpdate: { userErrors: [] } };
      } else if (q.includes("inventoryItemUpdate")) {
        const item = store.items.find((i) => i.inventoryItemId === variables.id);
        if (item) item.cost = Number((variables.input as { cost: number }).cost);
        data = { inventoryItemUpdate: { inventoryItem: { id: variables.id }, userErrors: item ? [] : [{ message: "Not found" }] } };
      } else {
        throw new Error(`Demo Shopify doesn't know this query: ${q.slice(0, 80)}`);
      }
      return data as T;
    },
  };
}
