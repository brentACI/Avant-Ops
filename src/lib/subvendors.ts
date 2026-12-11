/** Subvendors are stored in one sheet cell as a comma-separated list of vendor names. */
export function splitVendors(value: unknown): string[] {
  const seen = new Set<string>();
  for (const part of String(value ?? "").split(/[,;\n]/)) {
    const name = part.trim();
    if (name) seen.add(name);
  }
  return [...seen];
}

export function joinVendors(names: readonly string[]): string {
  return splitVendors(names.join(",")).join(", ");
}

/** Whether a product lists this vendor as a subvendor (and not as its primary vendor). */
export function isSubvendorOf(product: { primaryVendor?: unknown; subvendors?: unknown }, vendor: string): boolean {
  return product.primaryVendor !== vendor && splitVendors(product.subvendors).includes(vendor);
}
