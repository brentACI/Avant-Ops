import { io } from "next/cache";
import { demoLister, driveLister, familyDocs, folderIdOf, type FamilyDocs } from "@/lib/production-docs";

const demo = () => process.env.DEMO_DATA === "1" && process.env.NODE_ENV !== "production";
const cache = new Map<string, { at: number; value: Promise<FamilyDocs> }>();
function cached(root: string, family: string): Promise<FamilyDocs> {
  const key = `${root}|${family}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.value;
  const value = familyDocs(root, family, demo() ? demoLister : driveLister());
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  return value;
}

const kind = (m: string) =>
  m.includes("presentation") ? "Slides" : m.includes("document") ? "Doc" : m.includes("spreadsheet") ? "Sheet" : m === "application/pdf" ? "PDF" : m.startsWith("image/") ? "Image" : m.includes("svg") ? "SVG" : "File";

/** Production documents for a SKU family, from the Drive folder in Settings → Products. */
export async function ProductFiles({ family, folderSetting }: { family: string; folderSetting: string }) {
  await io();
  const root = demo() ? "demo-root" : folderIdOf(folderSetting);
  if (!root) return <section className="card"><h2>Production documents</h2><p className="muted">Set the Production Documents folder in Settings → Products.</p></section>;
  let docs: FamilyDocs;
  try {
    docs = await cached(root, family);
  } catch (e) {
    return <section className="card"><h2>Production documents</h2><p className="error">{e instanceof Error ? e.message : String(e)}</p></section>;
  }
  return (
    <section className="card product-files">
      <h2>Production documents {docs.folder && <a className="small" href={docs.folder.url} target="_blank" rel="noreferrer">Open folder ↗</a>}</h2>
      {!docs.folder ? (
        <p className="muted">No folder for family {family} yet. Add one named &quot;{family} …&quot; inside Production Documents.</p>
      ) : docs.files.length === 0 ? (
        <p className="muted">The folder {docs.folder.name} is empty.</p>
      ) : (
        <table className="grid narrow">
          <thead><tr><th>File</th><th>Type</th><th>Folder</th><th>Changed</th></tr></thead>
          <tbody>
            {docs.files.map((f, i) => (
              <tr key={i}>
                <td><a href={f.url} target="_blank" rel="noreferrer">{f.name}</a></td>
                <td>{kind(f.mimeType)}</td>
                <td className="small muted">{f.path}</td>
                <td>{f.modified}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
