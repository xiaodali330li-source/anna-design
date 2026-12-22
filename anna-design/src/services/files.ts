// Anna files (APS) helpers: put bytes, get a signed download URL.

import { connectAnna } from "./annaRuntime";

export async function putBlob(path: string, blob: Blob): Promise<string> {
  const anna = await connectAnna();
  const init = await anna.files.upload_init({
    path,
    content_type: blob.type || "application/octet-stream",
    size: blob.size,
  });
  const res = await fetch(init.put_url, { method: "PUT", headers: init.headers, body: blob });
  if (!res.ok) throw new Error(`Upload failed (${res.status})`);
  const etag = res.headers.get("ETag") ?? res.headers.get("etag") ?? undefined;
  await anna.files.upload_finalize({ path, etag, size_bytes: blob.size });
  return path;
}

/** `ttlSeconds` matters when the URL travels to the platform on a job (see repaint.ts). */
export async function getDownloadUrl(path: string, ttlSeconds?: number): Promise<string> {
  const anna = await connectAnna();
  const { get_url } = await anna.files.download_url({ path, ttl_seconds: ttlSeconds });
  return get_url;
}

export async function blobFromUrl(url: string): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Fetch failed (${res.status})`);
  return res.blob();
}
