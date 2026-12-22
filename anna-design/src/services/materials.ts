// Materials library persistence: the metadata index lives in Anna KV, the
// image bytes live in Anna files under `design/material/`. The index is the
// single source of truth, so listing the library never downloads an image.

import type { Material } from "../types";
import { connectAnna } from "./annaRuntime";
import { blobFromUrl, getDownloadUrl, putBlob } from "./files";

const INDEX_KEY = "design/material/index";
const MATERIAL_PREFIX = "design/material/";

export function newMaterialId(): string {
  return `mat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function extFor(mime: string): string {
  const sub = mime.split("/")[1]?.split("+")[0] || "png";
  return sub === "jpeg" ? "jpg" : sub;
}

export async function loadMaterialsIndex(): Promise<Material[]> {
  const anna = await connectAnna();
  const res = await anna.storage.get({ key: INDEX_KEY });
  if (!res.exists || !Array.isArray(res.value)) return [];
  return (res.value as Material[]).filter((m) => m && typeof m.id === "string" && !!m.assetPath);
}

export async function saveMaterialsIndex(list: Material[]): Promise<void> {
  const anna = await connectAnna();
  await anna.storage.set({ key: INDEX_KEY, value: list });
}

/** Upload image bytes and return the asset path they were stored at. */
export async function putMaterialBytes(id: string, blob: Blob): Promise<string> {
  const path = `${MATERIAL_PREFIX}${id}.${extFor(blob.type || "image/png")}`;
  await putBlob(path, blob);
  return path;
}

export async function materialUrl(assetPath: string): Promise<string> {
  return getDownloadUrl(assetPath);
}

export async function fetchImageBlob(url: string): Promise<Blob> {
  return blobFromUrl(url);
}

export async function deleteMaterialBytes(assetPath: string): Promise<void> {
  const anna = await connectAnna();
  try {
    await anna.files.delete({ path: assetPath });
  } catch {
    /* the index is authoritative; a stray file is harmless */
  }
}
