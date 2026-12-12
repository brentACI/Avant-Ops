/** Production documents per family, kept 5 minutes per server (Drive listings take a moment). */
import { demoLister, driveLister, familyDocs, type FamilyDocs } from "./production-docs";

const demo = () => process.env.DEMO_DATA === "1" && process.env.NODE_ENV !== "production";
const cache = new Map<string, { at: number; value: Promise<FamilyDocs> }>();

export function cachedFamilyDocs(root: string, family: string): Promise<FamilyDocs> {
  const key = `${root}|${family}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.value;
  const value = familyDocs(root, family, demo() ? demoLister : driveLister());
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  return value;
}

/** After HQ changes the folders (Set up folders). */
export function clearDocsCache(): void {
  cache.clear();
}
