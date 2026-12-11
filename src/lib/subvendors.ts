/**
 * Subvendors are stored in one sheet cell as a comma-separated list of vendor names. A name that has a
 * comma in it ("Yiwu Shuoke Crafts Co., Ltd.") is wrapped in double quotes; an unquoted company suffix
 * after a comma (Ltd., Inc., LLC…) stays with the name before it.
 */
const SUFFIX = /^(co|corp|corporation|inc|ltd|llc|limited|gmbh|bv|b\.v|s\.a|sa|srl|pty|plc|ag|oy|ab|company)\.?\)?$/i;

export function splitVendors(value: unknown): string[] {
  const parts: string[] = [];
  const s = String(value ?? "");
  let cur = "";
  let quoted = false;
  let wasQuoted = false;
  const push = () => {
    const name = cur.trim();
    if (name && !wasQuoted && parts.length && SUFFIX.test(name)) parts[parts.length - 1] += `, ${name}`;
    else if (name) parts.push(name);
    cur = "";
    wasQuoted = false;
  };
  for (const ch of s) {
    if (ch === '"') {
      quoted = !quoted;
      wasQuoted = true;
    } else if (!quoted && (ch === "," || ch === ";" || ch === "\n")) push();
    else cur += ch;
  }
  push();
  return [...new Set(parts)];
}

export function joinVendors(names: readonly string[]): string {
  const seen = [...new Set(names.map((n) => n.trim().replace(/"/g, "")).filter(Boolean))];
  return seen.map((n) => (/[,;]/.test(n) ? `"${n}"` : n)).join(", ");
}

/** Whether a product lists this vendor as a subvendor (and not as its primary vendor). */
export function isSubvendorOf(product: { primaryVendor?: unknown; subvendors?: unknown }, vendor: string): boolean {
  return product.primaryVendor !== vendor && splitVendors(product.subvendors).includes(vendor);
}
