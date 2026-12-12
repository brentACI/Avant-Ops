import { io } from "next/cache";
import { folderIdOf, pickSpec, staleSpec, type FamilyDocs } from "@/lib/production-docs";
import { cachedFamilyDocs } from "@/lib/docs-cache";
import { SetUpDocsButton } from "./SetUpDocsButton";
import { CreateSpecsButton } from "./CreateSpecsButton";

const demo = () => process.env.DEMO_DATA === "1" && process.env.NODE_ENV !== "production";

const kind = (m: string) =>
  m.includes("presentation") ? "Slides" : m.includes("document") ? "Doc" : m.includes("spreadsheet") ? "Sheet" : m === "application/pdf" ? "PDF" : m.startsWith("image/") ? "Image" : m.includes("svg") ? "SVG" : "File";

type LogRow = { timestamp?: unknown; table?: unknown; recordId?: unknown; field?: unknown };

/** Production documents for a SKU family, from the Drive folder in Settings → Products. */
export async function ProductFiles({ sku, family, folderSetting, log, canEdit }: { sku: string; family: string; folderSetting: string; log: LogRow[]; canEdit: boolean }) {
  await io();
  const root = demo() ? "demo-root" : folderIdOf(folderSetting);
  if (!root) return <section className="card"><h2>Production documents</h2><p className="muted">Set the Production Documents folder in Settings → Products.</p></section>;
  let docs: FamilyDocs;
  try {
    docs = await cachedFamilyDocs(root, family);
  } catch (e) {
    return <section className="card"><h2>Production documents</h2><p className="error">{e instanceof Error ? e.message : String(e)}</p></section>;
  }
  const spec = pickSpec(docs.files);
  const stale = staleSpec(spec, family, log);
  return (
    <section className="card product-files">
      <h2>Production documents {docs.folder && <a className="small" href={docs.folder.url} target="_blank" rel="noreferrer">Open folder ↗</a>}</h2>
      {!spec && (
        <p className="cell-warn warn-line">
          ⚠ No production specifications yet. PO emails attach them automatically once they&apos;re in 01 Specs.
          {canEdit && " "}{canEdit && <CreateSpecsButton sku={sku} />}
        </p>
      )}
      {stale && (
        <p className="cell-warn warn-line">
          ⚠ The production specifications ({spec?.name}, last edited {spec?.modified}) may be out of date: {stale.field} on {stale.sku} changed {stale.date}.
        </p>
      )}
      {!docs.folder ? (
        <div className="muted">No folder for family {family} yet.{canEdit && " "}{canEdit && <SetUpDocsButton sku={sku} label="Create folder" />}</div>
      ) : (
        <>
          {docs.missing.length > 0 && canEdit && (
            <div className="muted small">Missing template folders: {docs.missing.join(", ")}. <SetUpDocsButton sku={sku} label="Add them" /></div>
          )}
          {docs.files.length === 0 ? (
            <p className="muted">The folder {docs.folder.name} has no files yet.</p>
          ) : (
            <table className="grid narrow">
              <thead><tr><th>File</th><th>Type</th><th>Folder</th><th>Changed</th></tr></thead>
              <tbody>
                {docs.files.map((f) => (
                  <tr key={f.id}>
                    <td><a href={f.url} target="_blank" rel="noreferrer">{f.name}</a>{spec?.id === f.id && <span className="muted small"> · production specifications sent with POs</span>}</td>
                    <td>{kind(f.mimeType)}</td>
                    <td className="small muted">{f.path}</td>
                    <td>{f.modified}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
