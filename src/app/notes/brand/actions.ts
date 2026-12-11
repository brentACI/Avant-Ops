"use server";

import { refresh } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { getFiles } from "@/lib/services";
import { BRAND_KINDS, MAX_FILE_BYTES, safeName, validPath, type BrandKind } from "@/lib/files";

export interface BrandResult {
  error?: string;
  message?: string;
}

/** Adds files to Brand assets (web or print). Same name replaces the old file. */
export async function uploadBrandAssets(form: FormData): Promise<BrandResult> {
  const user = await getCurrentUser("notes.edit");
  if (!user) return { error: "Your role can't change brand assets. Ask an Avant HQ admin." };
  const store = getFiles();
  if (!store) return { error: "File storage isn't set up yet (docs/SETUP.md §11)." };
  const kind = String(form.get("kind")) as BrandKind;
  if (!BRAND_KINDS.includes(kind)) return { error: "Choose Web, Print or Black & white." };
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return { error: "Choose a file first." };
  const big = files.find((f) => f.size > MAX_FILE_BYTES);
  if (big) return { error: `${big.name} is over ${MAX_FILE_BYTES / 1024 / 1024} MB.` };
  for (const f of files) await store.put(`brand/${kind}/${safeName(f.name)}`, Buffer.from(await f.arrayBuffer()), f.type || "application/octet-stream");
  refresh();
  return { message: `${files.length} file${files.length === 1 ? "" : "s"} added.` };
}

export async function deleteBrandAsset(path: string): Promise<BrandResult> {
  const user = await getCurrentUser("notes.edit");
  if (!user) return { error: "Your role can't change brand assets. Ask an Avant HQ admin." };
  const store = getFiles();
  if (!store || !validPath(path) || !path.startsWith("brand/")) return { error: "That file isn't a brand asset." };
  await store.remove(path);
  refresh();
  return { message: "Removed." };
}
