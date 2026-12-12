import { cachedFamilyDocs } from "@/lib/docs-cache";
import { SpecsVersions } from "./SpecsVersions";

/** Production specifications line on a product development tile, one per SKU family in the launch group. */
export async function SpecsTile({ root, families, canEdit }: { root: string; families: { family: string; sku: string }[]; canEdit: boolean }) {
  if (!root) return null;
  const rows = await Promise.all(
    families.map(async (f) => ({ ...f, docs: await cachedFamilyDocs(root, f.family).catch(() => null) })),
  );
  return (
    <>
      {rows.map((r) =>
        r.docs ? (
          <div key={r.family}>
            {families.length > 1 && <span className="muted small">{r.family}: </span>}
            <SpecsVersions sku={r.sku} docs={r.docs} canEdit={canEdit} compact />
          </div>
        ) : null,
      )}
    </>
  );
}
