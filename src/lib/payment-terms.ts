/**
 * Vendor payment terms (Brent, 2026-12-11): a short pick list that drives PO payments. Older free-text
 * terms still work: they're read for a deposit percentage, "upfront" or "at shipping".
 */
export const PAYMENT_TERMS = ["100% upfront", "50% deposit, 50% at shipping", "100% at shipping"] as const;

export interface PaymentPlan {
  /** Share of the goods paid as a deposit when the PO is placed (0–1). */
  deposit: number;
  /** Share paid at shipping, the balance (0–1). */
  balance: number;
  /** True when the terms were understood; false = unknown, ask before drafting. */
  known: boolean;
}

export function paymentPlan(terms: unknown): PaymentPlan {
  const t = String(terms ?? "").toLowerCase().trim();
  if (!t) return { deposit: 0, balance: 1, known: false };
  if (/^100\s*%\s*(up\s*front|upfront|in advance|before production|prepay)/.test(t) || /\b(full )?(prepayment|pay upfront|paid upfront|100% upfront)\b/.test(t)) return { deposit: 1, balance: 0, known: true };
  if (/^100\s*%\s*(at|on|before)\s*ship/.test(t) || /\b(pay|paid)\s*(in full\s*)?(at|on|before)\s*ship/.test(t)) return { deposit: 0, balance: 1, known: true };
  const pct = t.match(/(\d{1,3})\s*%\s*(deposit|down|advance|upfront|up front|t\/t)/)?.[1] ?? t.match(/deposit\D{0,6}(\d{1,3})\s*%/)?.[1];
  if (pct) {
    const d = Math.min(100, Math.max(0, Number(pct))) / 100;
    return { deposit: d, balance: Math.round((1 - d) * 100) / 100, known: true };
  }
  if (/up\s*front|in advance|prepa/.test(t)) return { deposit: 1, balance: 0, known: true };
  if (/ship/.test(t)) return { deposit: 0, balance: 1, known: true };
  return { deposit: 0, balance: 1, known: false };
}

export interface NextPayment {
  kind: "PO deposit" | "PO balance";
  amount: number;
  why: string;
}

/**
 * The next payment on a PO from the vendor's terms: the deposit first (if any and not yet paid or drafted),
 * then the balance (goods minus what's paid or drafted). Null when nothing is left to pay.
 */
export function nextPoPayment(p: { goods: number; paidUsd: number; draftedUsd: number; depositDone: boolean }, terms: unknown): NextPayment | null {
  const plan = paymentPlan(terms);
  const covered = p.paidUsd + p.draftedUsd;
  const left = Math.round((p.goods - covered) * 100) / 100;
  if (left <= 0.005) return null;
  if (plan.deposit > 0 && plan.deposit < 1 && !p.depositDone && covered < 0.005) {
    return { kind: "PO deposit", amount: Math.round(p.goods * plan.deposit * 100) / 100, why: `${Math.round(plan.deposit * 100)}% deposit` };
  }
  if (plan.deposit >= 1 && covered < 0.005) return { kind: "PO deposit", amount: left, why: "100% upfront" };
  return { kind: "PO balance", amount: left, why: plan.known ? (plan.deposit > 0 ? "balance at shipping" : "100% at shipping") : "balance (terms not set)" };
}
