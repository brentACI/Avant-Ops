import { latestPublished, pickSpec, publishedVersions, versionOf, type FamilyDocs } from "@/lib/production-docs";
import { CreateSpecsButton } from "./CreateSpecsButton";
import { PublishSpecsButton } from "./PublishSpecsButton";

const SLIDES = "application/vnd.google-apps.presentation";

/**
 * Production specifications status for one SKU family: the published versions (PDFs in Drive,
 * 01 Specs/Published), whether the live deck has changes since, and Create / Publish buttons.
 * `compact` is the product development tile; the full one is the product page card.
 */
export function SpecsVersions({ sku, docs, canEdit, compact = false }: { sku: string; docs: FamilyDocs; canEdit: boolean; compact?: boolean }) {
  const live = pickSpec(docs.files);
  const versions = publishedVersions(docs.files);
  const pub = latestPublished(docs.files);
  const v = pub ? versionOf(pub.name) : null;
  const drafts = !!(live && pub && live.modified > pub.modified);
  const canPublish = canEdit && live?.mimeType === SLIDES;
  if (!live && !pub) {
    return (
      <div className={compact ? "small specs-status" : "specs-status"}>
        <span className="muted">No production specifications yet.</span>{canEdit && " "}{canEdit && <CreateSpecsButton sku={sku} />}
      </div>
    );
  }
  return (
    <div className={compact ? "small specs-status" : "specs-status"}>
      {pub ? (
        <>
          Production specifications <strong>V{v}</strong> published {pub.modified} · <a href={pub.url} target="_blank" rel="noreferrer">PDF ↗</a>
          {live && <> · <a href={live.url} target="_blank" rel="noreferrer">Edit deck ↗</a></>}
          {" · "}<a href={`/products/${encodeURIComponent(sku)}/package`} title="Production specifications PDF, printable barcodes and case labels">Production package (zip)</a>
          {!compact && versions.length > 1 && (
            <span className="muted small"> · Earlier: {versions.slice(1).map((f, i) => <span key={f.id}>{i ? ", " : ""}<a href={f.url} target="_blank" rel="noreferrer">V{versionOf(f.name)}</a> ({f.modified})</span>)}</span>
          )}
        </>
      ) : (
        <>
          Production specifications: <span className="cell-warn">not published yet</span>
          {live && <> · <a href={live.url} target="_blank" rel="noreferrer">Edit deck ↗</a></>}
          {" · "}<a href={`/products/${encodeURIComponent(sku)}/package`} title="Production specifications PDF, printable barcodes and case labels">Production package (zip)</a>
          {!compact && <span className="muted small"> PO emails send the live deck until a version is published.</span>}
        </>
      )}
      {drafts && <div className="cell-warn small">⚠ Deck edited {live?.modified}, after V{v} was published. PO emails still send V{v}.</div>}
      {canPublish && (!pub || drafts || !compact) && (
        <div><PublishSpecsButton sku={sku} next={pub ? `V${(v ?? 0) + 1}` : "first version"} first={!pub} /></div>
      )}
    </div>
  );
}
