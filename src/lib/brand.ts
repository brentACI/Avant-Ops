/** Brand asset sections. Plain constants, safe to import from client components (files.ts isn't). */
export const BRAND_KINDS = ["web", "print", "bw"] as const;
export type BrandKind = (typeof BRAND_KINDS)[number];
export const BRAND_LABELS: Record<BrandKind, string> = { web: "Web", print: "Print", bw: "Black & white" };
