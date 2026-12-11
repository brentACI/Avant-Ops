"use client";

import { useActionState, useTransition } from "react";
import { deleteBrandAsset, uploadBrandAssets, type BrandResult } from "@/app/settings/brand/actions";
import type { BrandKind, StoredFile } from "@/lib/files";

const fileUrl = (path: string, download = false) => `/files/${path.split("/").map(encodeURIComponent).join("/")}${download ? "?download=1" : ""}`;
const size = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const previewable = (t: string) => /^image\/(png|jpeg|gif|webp)$/.test(t);

export function BrandUpload({ kind }: { kind: BrandKind }) {
  const [state, action, pending] = useActionState<BrandResult | null, FormData>((_prev, form) => uploadBrandAssets(form), null);
  return (
    <form action={action} className="import">
      <input type="hidden" name="kind" value={kind} />
      <input type="file" name="files" multiple required />
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Uploading…" : "Upload"}</button>
      {state && <p className={state.error ? "fail" : "ok"} role="status">{state.error ?? state.message}</p>}
    </form>
  );
}

export function BrandFiles({ files, canEdit }: { files: StoredFile[]; canEdit: boolean }) {
  const [pending, start] = useTransition();
  if (!files.length) return <p className="muted">Nothing here yet.</p>;
  return (
    <ul className="brand-files">
      {files.map((f) => (
        <li key={f.path}>
          <a href={fileUrl(f.path)} target="_blank" rel="noopener noreferrer" className="brand-thumb">
            {previewable(f.type) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={fileUrl(f.path)} alt={f.name} />
            ) : (
              <span>{f.name.split(".").pop()?.toUpperCase()}</span>
            )}
          </a>
          <div className="brand-meta">
            <strong>{f.name}</strong>
            <span className="muted">{size(f.size)}</span>
            <span>
              <a href={fileUrl(f.path, true)}>Download</a>
              {canEdit && (
                <>
                  {" · "}
                  <button
                    type="button"
                    className="link"
                    disabled={pending}
                    onClick={() => {
                      if (confirm(`Remove ${f.name} from Brand assets?`)) start(async () => void (await deleteBrandAsset(f.path)));
                    }}
                  >
                    Remove
                  </button>
                </>
              )}
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}
