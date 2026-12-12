/**
 * Demo mode (`npm run dev:demo`) and tests for the desk: sample tickets, a pretend inbox, a pretend
 * Shopify for the desk's operations, and a canned "Claude". Never used in production.
 */
import type { ThreadMessage } from "./gmail";
import { MemoryDesk } from "./gmail";
import type { AskJson } from "./claude";
import type { Ticket } from "./types";

const SIG = "----\nBrent Barghahn\nProduct Designer & Founder\nAvant Climbing Innovations\nwww.avantclimbing.com";
const V = {
  snack: "gid://shopify/ProductVariant/54812215279900",
  rip: "gid://shopify/ProductVariant/51509638005020",
  ripHd: "gid://shopify/ProductVariant/54192094314780",
  hat: "gid://shopify/ProductVariant/54037401600284",
  noflip: "gid://shopify/ProductVariant/54192102637852",
};

interface DemoOrder {
  id: string;
  name: string;
  createdAt: string;
  email: string;
  financial: string;
  fulfillment: string;
  cancelled: boolean;
  lines: { variantId: string; name: string; qty: number; price: number }[];
}

export interface DeskDemoState {
  orders: DemoOrder[];
  created: { name: string; input: unknown }[];
  nextOrder: number;
}

export function deskDemoState(now = new Date()): DeskDemoState {
  const ago = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
  return {
    orders: [
      { id: "gid://shopify/Order/9493", name: "#9493", createdAt: ago(24 * 200), email: "maya@example.com", financial: "PAID", fulfillment: "FULFILLED", cancelled: false, lines: [{ variantId: V.snack, name: "Snack-Pack Multipitch Storage Pouch", qty: 1, price: 34.95 }] },
      { id: "gid://shopify/Order/20412", name: "#20412", createdAt: ago(1), email: "jonas@example.com", financial: "PAID", fulfillment: "UNFULFILLED", cancelled: false, lines: [{ variantId: V.rip, name: "Rip-Strip Rope Protector", qty: 1, price: 24.95 }] },
      { id: "gid://shopify/Order/20388", name: "#20388", createdAt: ago(30), email: "sam@example.com", financial: "PAID", fulfillment: "FULFILLED", cancelled: false, lines: [{ variantId: V.hat, name: "Approach Hat", qty: 1, price: 29.95 }] },
    ],
    created: [],
    nextOrder: 30001,
  };
}

export function demoTickets(now = new Date()): Ticket[] {
  const ago = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
  return [
    {
      id: "demo-maya",
      status: "open",
      priority: "normal",
      category: "Warranty",
      flags: [],
      title: "Snack Pack drawstring snapped after a season",
      summary: "Maya's Snack Pack drawstring broke after about six months of use. She'd like a fix or a replacement.",
      facts: ["Order #9493, placed in May, delivered", "First warranty request from this customer", "Sent a photo of the broken cord end"],
      customer: { name: "Maya Ortiz", email: "maya@example.com" },
      order: { name: "#9493", date: "2026-05-24", items: "1× Snack-Pack Multipitch Storage Pouch", shipTo: "Boulder, CO, US", status: "paid · fulfilled · Delivered, OTW Warehouse", url: "https://admin.shopify.com/store/c75c99-4/orders/9493", id: "gid://shopify/Order/9493" },
      gmailUrl: "https://mail.google.com/mail/#all/demo-thread-maya",
      threadId: "demo-thread-maya",
      receivedAt: ago(5),
      draft: {
        to: "maya@example.com",
        cc: "support@avantclimbing.com",
        subject: "Re: Snack pack drawstring",
        body: `Hey Maya,\n\nSorry about that! The first batch of Snack Packs had a weaker drawstring, and we've since improved it. I just created a replacement order for you, and it will ship out tomorrow.\n\nThanks for supporting Avant!\n\n${SIG}`,
        replyToMessageId: "demo-msg-maya",
      },
      actions: [
        { type: "gmail_reply", label: "Send reply", detail: "", state: "pending" },
        {
          type: "shopify_replacement",
          label: "Create $0 order: 1× Snack-Pack",
          detail: "1× Snack-Pack Multipitch Storage Pouch\nDiscount: Warranty Unit - #9493\nShipping: Free Offer Shipping · Tag: Replacement Unit\nShip to: Maya Ortiz, 12 Pine St, Boulder, CO 80302, US",
          state: "pending",
          params: {
            lineItems: [{ variantId: V.snack, quantity: 1 }],
            discountTitle: "Warranty Unit - #9493",
            tags: ["Replacement Unit"],
            shippingTitle: "Free Offer Shipping",
            email: "maya@example.com",
            customerId: "gid://shopify/Customer/501",
            shippingAddress: { firstName: "Maya", lastName: "Ortiz", address1: "12 Pine St", city: "Boulder", provinceCode: "CO", zip: "80302", countryCode: "US" },
          },
        },
      ],
      questions: [],
      answers: [],
    },
    {
      id: "demo-jonas",
      status: "open",
      priority: "high",
      category: "Order change",
      flags: [],
      title: "Swap the Rip-Strip for the HD version before it ships",
      summary: "Jonas ordered an hour ago and wants the Rip-Strip HD instead of the standard Rip-Strip.",
      facts: ["Order #20412, placed 1 hour ago, unfulfilled", "Request came from the order's email"],
      customer: { name: "Jonas Berg", email: "jonas@example.com" },
      order: { name: "#20412", date: ago(1).slice(0, 10), items: "1× Rip-Strip Rope Protector", shipTo: "Portland, OR, US", status: "paid · unfulfilled", url: "https://admin.shopify.com/store/c75c99-4/orders/20412", id: "gid://shopify/Order/20412" },
      gmailUrl: "https://mail.google.com/mail/#all/demo-thread-jonas",
      threadId: "demo-thread-jonas",
      receivedAt: ago(0.8),
      draft: {
        to: "jonas@example.com",
        cc: "orders@avantclimbing.com",
        subject: "Re: Order #20412",
        body: `Hi Jonas,\n\nNo problem! I swapped the Rip-Strip for the Rip-Strip HD on your order. Shopify will email you a link for the $5.00 difference.\n\nThanks for your order!\n\n${SIG}`,
        replyToMessageId: "demo-msg-jonas",
      },
      actions: [
        {
          type: "shopify_edit",
          label: "Edit #20412: swap Rip-Strip for Rip-Strip HD",
          detail: "Remove 1× Rip-Strip Rope Protector\nAdd 1× Rip-Strip HD Rope Protector",
          state: "pending",
          params: { orderId: "gid://shopify/Order/20412", add: [{ variantId: V.ripHd, quantity: 1 }], remove: [{ variantId: V.rip, quantity: 1 }] },
          guardrails: [
            { ok: true, label: "Ordered 1 hour ago (window 3 hours)" },
            { ok: true, label: "Order paid (paid)" },
            { ok: true, label: "Unfulfilled (unfulfilled)" },
            { ok: true, label: "Price change +$5.00 (cap $75.00)" },
            { ok: true, label: "Added items in stock" },
            { ok: true, label: "Request came from the order's email" },
            { ok: true, label: "No earlier automatic change on this order" },
          ],
        },
        { type: "gmail_reply", label: "Send reply", detail: "", state: "pending" },
      ],
      questions: [],
      answers: [],
    },
    {
      id: "demo-sam",
      status: "open",
      priority: "normal",
      category: "Product question",
      flags: ["needs Brent"],
      title: "Which LRS absorber for a 70 m single-pitch setup?",
      summary: "Sam asks whether the Compact or the Plush Comfort-Catch absorber suits top-rope soloing on a 70 m rope.",
      facts: ["Bought an Approach Hat (#20388) last month", "No earlier tickets"],
      customer: { name: "Sam Patel", email: "sam@example.com" },
      gmailUrl: "https://mail.google.com/mail/#all/demo-thread-sam",
      threadId: "demo-thread-sam",
      receivedAt: ago(20),
      draft: {
        to: "sam@example.com",
        cc: "support@avantclimbing.com",
        subject: "Re: Compact or Plush?",
        body: `Hi Sam,\n\nGreat question. [your answer on Compact vs Plush for a 70 m rope]\n\nLet me know if you have any other questions!\n\n${SIG}`,
        replyToMessageId: "demo-msg-sam",
      },
      actions: [{ type: "gmail_reply", label: "Send reply", detail: "", state: "pending" }],
      questions: ["Compact or Plush for top-rope soloing on a 70 m rope?"],
      answers: [],
    },
    {
      id: "demo-lena",
      status: "done",
      priority: "normal",
      category: "Missing item",
      flags: [],
      title: "Hat missing from the package",
      summary: "Lena's order arrived without the Approach Hat.",
      facts: ["Order #20290, delivered"],
      customer: { name: "Lena Fischer", email: "lena@example.com" },
      gmailUrl: "https://mail.google.com/mail/#all/demo-thread-lena",
      threadId: "demo-thread-lena",
      receivedAt: ago(70),
      closedAt: ago(50),
      draft: { to: "lena@example.com", subject: "Re: Missing hat", body: `Hey Lena,\n\nSorry about that! I will reship the hat right away.\n\n${SIG}` },
      actions: [
        { type: "gmail_reply", label: "Send reply", detail: "", state: "done", result: { text: "Sent, archived and marked read." } },
        { type: "manual", label: "Reship the hat", detail: "Missing Item Reship - #20290", state: "done", result: { text: "Marked done." } },
      ],
    },
  ];
}

/** A pretend inbox with one new customer email, for the triage job in demo mode. */
export function demoInbox(): MemoryDesk {
  const box = new MemoryDesk();
  const msg: ThreadMessage = {
    id: "demo-msg-alex",
    from: "Alex Kim <alex@example.com>",
    to: "support@avantclimbing.com",
    cc: "",
    replyTo: "",
    subject: "Rip strip velcro fraying",
    date: new Date().toUTCString(),
    labels: ["INBOX", "Support"],
    text: "Hi! The velcro stitching on my Rip-Strip (order #9493) is fraying after a year. Anything you can do? Thanks, Alex",
  };
  box.threads["demo-thread-alex"] = [msg];
  return box;
}

/** Demo: a few emails in the owner's own inbox, for My Gmail (not in demoInbox, which tests use). */
export function seedMyGmailDemo(box: MemoryDesk): MemoryDesk {
  // Brent's own inbox (My Gmail).
  const mine = (id: string, from: string, subject: string, text: string): ThreadMessage => ({ id, from, to: "brent@avantclimbing.com", cc: "", replyTo: "", subject, date: new Date().toUTCString(), labels: ["INBOX"], text });
  box.threads["demo-mine-quote"] = [mine("demo-mine-quote-1", "Lily Chen <lily@factory.example>", "Quote for 2,000 Rip-Strip HD", "Hi Brent, attached is our quote for 2,000 Rip-Strip HD at $3.10 each, 35 days. Please confirm the color by Friday so we can book the fabric. Thanks, Lily")];
  box.threads["demo-mine-payout"] = [mine("demo-mine-payout-1", "Shopify <no-reply@shopify.com>", "Your payout of $4,212.40 is on its way", "Your payout of $4,212.40 has been sent to your bank account ending 1234.")];
  box.threads["demo-mine-3pl"] = [mine("demo-mine-3pl-1", "3PL Service Netherlands <info@3plnl.example>", "Holiday schedule", "Dear customer, our warehouse is closed Dec 25 and 26. Orders after 12:00 on Dec 24 ship Dec 27.")];
  return box;
}

/** Canned "Claude" for demo triage and Update the plan. */
export const demoAsk: AskJson = async (system, prompt) => {
  // Finance → Transactions: a category per transaction from a few keywords; the rules from history.
  if (system.includes("categorizing rules for Avant")) {
    return { playbook: "Advertising: Facebook Ads, Google Ads.\nSoftware & Subscriptions: Shopify, Klaviyo, Figma.\nFulfillment and shipping: OTW Shipping (Bill.com), Wise transfers to 3PL Service Netherlands.\nInventory Asset: Wise transfers to product factories (PO deposits and balances).\nRoyalties: Wise transfers to inventors.\nShopify Payouts Clearing: Shopify transfers in.\n\nWhen unsure: Low confidence, say what's missing." };
  }
  if (system.includes("categorize Avant Climbing's bank")) {
    const pick = (t: string) =>
      /united|delta|airbnb|hotel/i.test(t) ? ["44", "Medium", "Airline ticket; looks like travel."]
      : /figma/i.test(t) ? ["41", "High", "Design software subscription."]
      : /printful/i.test(t) ? ["47", "Low", "Printed goods; could be samples or marketing swag. Check the order."]
      : /blue bottle|coffee/i.test(t) ? ["43", "High", "Coffee shop, like past Blue Bottle charges."]
      : /ningbo|factory/i.test(t) ? ["30", "High", "Wise payment to a product factory: PO payment goes to Inventory Asset."]
      : /3pl/i.test(t) ? ["42", "High", "Wise payment to 3PL Service Netherlands: fulfillment."]
      : /shopify transfer/i.test(t) ? ["22", "High", "Shopify payout."]
      : /deposit/i.test(t) ? ["21", "Medium", "Check from a climbing gym or shop: likely a wholesale payment."]
      : ["46", "Low", "Not sure; no similar past transactions."];
    const blocks = prompt.split("### id: ").slice(1);
    return { suggestions: blocks.map((b) => { const id = b.split("\n")[0].trim(); const [accountId, confidence, reason] = pick(b.split("\n")[1] ?? ""); return { id, accountId, confidence, reason }; }) };
  }
  if (prompt.startsWith("MY GMAIL")) {
    if (prompt.includes("Quote for 2,000")) return { bucket: "Needs you", summary: "Lily at the factory quoted 2,000 Rip-Strip HD at $3.10 each and needs the color by Friday.", suggestion: "Confirm the color (black) and ask for a proforma invoice.", draft: "Hi Lily,\n\nThanks for the quote. Please go with black. Could you send the proforma invoice?\n\nThanks!" };
    if (prompt.includes("payout")) return { bucket: "Filtered", summary: "Shopify payout of $4,212.40 sent.", suggestion: "Nothing to do.", draft: "" };
    return { bucket: "FYI", summary: "3PL NL is closed Dec 25 and 26; late Dec 24 orders ship Dec 27.", suggestion: "Nothing to do. Maybe mention it in the holiday banner.", draft: "" };
  }
  if (prompt.startsWith("MONTHLY REPORT")) {
    return {
      takeaways: [
        "LRS Chest Harness was again our biggest profit driver.",
        "EU sales held up well against the US this month.",
        "Rip-Strip sales are steady; the HD version keeps growing.",
      ],
    };
  }
  if (prompt.includes("BRENT'S")) {
    return {
      draftBody: prompt.includes("Plush")
        ? `Hi Sam,\n\nFor a 70 m rope I'd go with the Plush. It gives a softer catch on the longer stretch of rope.\n\nLet me know if you have any other questions!\n\n${SIG}`
        : undefined,
      actions: [{ type: "gmail_reply", label: "Send reply", detail: "" }],
      questions: [],
      changeSummary: "Filled in your answer.",
    };
  }
  return {
    category: "Warranty",
    priority: "normal",
    flags: [],
    title: "Rip-Strip Velcro stitching fraying",
    summary: "Alex's Rip-Strip Velcro stitching is fraying after a year.",
    facts: ["Early Rip-Strips had stitching close to the Velcro edge"],
    customerName: "Alex Kim",
    orderId: null,
    draft: { to: "alex@example.com", cc: "support@avantclimbing.com", subject: "Re: Rip strip velcro fraying", body: `Hey Alex,\n\nSorry about that! Early Rip-Strips had the stitching too close to the Velcro edge. I'll send you the new heavy-duty Rip-Strip HD.\n\n${SIG}` },
    actions: [
      { type: "gmail_reply", label: "Send reply" },
      { type: "manual", label: "Create the Warranty Unit order once Alex confirms the address", detail: "1× Rip-Strip HD Rope Protector" },
    ],
    questions: [],
  };
};

/** Answers the desk's named Shopify operations (DeskXxx) from `s`, or returns undefined. */
export function deskDemoAnswer(s: DeskDemoState, query: string, v: Record<string, unknown>): unknown {
  const op = query.match(/(?:query|mutation)\s+(Desk\w+)/)?.[1];
  if (!op) return undefined;
  const order = (id: unknown) => s.orders.find((o) => o.id === id) ?? null;
  const total = (o: DemoOrder) => o.lines.reduce((t, l) => t + l.qty * l.price, 0);
  const PRICES: Record<string, number> = { [V.snack]: 34.95, [V.rip]: 24.95, [V.ripHd]: 29.95, [V.hat]: 29.95, [V.noflip]: 9.95 };
  switch (op) {
    case "DeskCatalog":
      return { productVariants: { nodes: [] } }; // demo uses the artifact's list
    case "DeskOrderStatus": {
      const o = order(v.id);
      return { order: o && { id: o.id, name: o.name, cancelledAt: o.cancelled ? o.createdAt : null, displayFulfillmentStatus: o.fulfillment, displayFinancialStatus: o.financial } };
    }
    case "DeskGuardrails": {
      const o = order(v.id);
      return {
        order: o && { name: o.name, createdAt: o.createdAt, email: o.email, displayFinancialStatus: o.financial, displayFulfillmentStatus: o.fulfillment, cancelledAt: null, totalPriceSet: { shopMoney: { amount: total(o).toFixed(2) } }, lineItems: { nodes: o.lines.map((l) => ({ variant: { id: l.variantId }, originalUnitPriceSet: { shopMoney: { amount: String(l.price) } } })) } },
        nodes: ((v.v as string[]) ?? []).map((id) => ({ id, price: String(PRICES[id] ?? 10), inventoryQuantity: 50, inventoryItem: { tracked: true } })),
      };
    }
    case "DeskOrders": {
      const q = String(v.q);
      const hits = s.orders.filter((o) => q.includes(o.name) || q.includes(o.email));
      return {
        orders: {
          nodes: hits.map((o) => ({
            id: o.id, name: o.name, createdAt: o.createdAt, email: o.email, displayFinancialStatus: o.financial, displayFulfillmentStatus: o.fulfillment, cancelledAt: null, tags: [],
            totalPriceSet: { shopMoney: { amount: total(o).toFixed(2) } }, customer: { id: "gid://shopify/Customer/501", displayName: "Demo Customer" },
            shippingAddress: { firstName: "Demo", lastName: "Customer", address1: "12 Pine St", city: "Boulder", provinceCode: "CO", zip: "80302", countryCodeV2: "US" },
            discountApplications: { nodes: [] }, lineItems: { nodes: o.lines.map((l) => ({ name: l.name, quantity: l.qty, sku: null, variant: { id: l.variantId } })) }, fulfillments: [],
          })),
        },
      };
    }
    case "DeskDraftCalculate":
      return { draftOrderCalculate: { calculatedDraftOrder: { availableShippingRates: SHIPPING_RATES }, userErrors: [] } };
    case "DeskDraftCreate": {
      const n = s.nextOrder++;
      s.created.push({ name: `#D${n}`, input: v.input });
      return { draftOrderCreate: { draftOrder: { id: `gid://shopify/DraftOrder/${n}`, name: `#D${n}` }, userErrors: [] } };
    }
    case "DeskDraftComplete": {
      const n = String(v.id).split("/").pop();
      return { draftOrderComplete: { draftOrder: { id: v.id, order: { id: `gid://shopify/Order/${n}`, name: `#${n}` } }, userErrors: [] } };
    }
    case "DeskEditBegin": {
      const o = order(v.id);
      if (!o) return { orderEditBegin: { calculatedOrder: null, userErrors: [{ message: "Order not found" }] } };
      (s as DeskDemoState & { editing?: { order: DemoOrder; lines: DemoOrder["lines"] } }).editing = { order: o, lines: o.lines.map((l) => ({ ...l })) };
      return { orderEditBegin: { calculatedOrder: { id: "gid://shopify/CalculatedOrder/1", lineItems: { nodes: o.lines.map((l, i) => ({ id: `li${i}`, editableQuantity: l.qty, variant: { id: l.variantId } })) } }, userErrors: [] } };
    }
    case "DeskEditSetQuantity": {
      const e = (s as DeskDemoState & { editing?: { lines: DemoOrder["lines"] } }).editing!;
      e.lines[Number(String(v.li).slice(2))].qty = Number(v.q);
      return { orderEditSetQuantity: { userErrors: [] } };
    }
    case "DeskEditAddVariant": {
      const e = (s as DeskDemoState & { editing?: { lines: DemoOrder["lines"] } }).editing!;
      e.lines.push({ variantId: String(v.v), name: "Added item", qty: Number(v.q), price: PRICES[String(v.v)] ?? 10 });
      return { orderEditAddVariant: { userErrors: [] } };
    }
    case "DeskEditCommit": {
      const e = (s as DeskDemoState & { editing?: { order: DemoOrder; lines: DemoOrder["lines"] } }).editing!;
      const before = total(e.order);
      e.order.lines = e.lines.filter((l) => l.qty > 0);
      const owed = total(e.order) - before;
      return { orderEditCommit: { order: { id: e.order.id, name: e.order.name, totalOutstandingSet: { shopMoney: { amount: owed.toFixed(2) } }, totalPriceSet: { shopMoney: { amount: total(e.order).toFixed(2) } } }, userErrors: [] } };
    }
    case "DeskCancel": {
      const o = order(v.id);
      if (o) o.cancelled = true;
      return { orderCancel: { job: { id: "job1" }, orderCancelUserErrors: o ? [] : [{ message: "Order not found" }] } };
    }
  }
  return undefined;
}

const SHIPPING_RATES = [
  { handle: "free-offer", title: "Free Offer Shipping", price: { amount: "0.00" } },
  { handle: "standard", title: "Standard", price: { amount: "8.00" } },
];
