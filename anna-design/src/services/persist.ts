// Document persistence: the document lives in Anna KV; image bytes live in
// Anna files. A persisted image layer keeps `assetPath` and drops its volatile
// `src`; loading resolves a fresh signed URL.

import { DesignDoc, DocumentSummary, cloneDoc, isImage } from "../types";
import { connectAnna } from "./annaRuntime";
import { blobFromUrl, getDownloadUrl, putBlob } from "./files";

const DOC_PREFIX = "design/doc/";

function extFor(mime: string): string {
  const sub = mime.split("/")[1]?.split("+")[0] || "png";
  return sub === "jpeg" ? "jpg" : sub;
}

/** Upload any new image bytes, strip volatile `src`, and write the doc to KV. */
export async function saveDoc(doc: DesignDoc): Promise<DesignDoc> {
  const anna = await connectAnna();
  const stored = cloneDoc(doc);

  const images = [...stored.layers.filter(isImage), ...(stored.collectedImages ?? [])];
  const sources = images.map((image) => image.src);
  for (const layer of images) {
    if (!layer.assetPath) {
      const blob = await blobFromUrl(layer.src);
      const path = `design/${doc.docId}/${layer.id}.${extFor(blob.type || "image/png")}`;
      await putBlob(path, blob);
      layer.assetPath = path;
    }
    // Drop the volatile source; `loadDoc` resolves a fresh signed URL from the
    // persisted `assetPath` on next open.
    layer.src = "";
  }

  await anna.storage.set({
    key: DOC_PREFIX + doc.docId,
    value: stored,
    metadata: {
      name: doc.name,
      width: doc.width,
      height: doc.height,
      layerCount: doc.layers.length,
      updatedAt: new Date().toISOString(),
    },
  });
  images.forEach((image, index) => { image.src = sources[index]; });
  return stored;
}

/** Read a doc from KV and resolve signed URLs for its image layers. */
export async function loadDoc(docId: string): Promise<DesignDoc> {
  const anna = await connectAnna();
  const res = await anna.storage.get({ key: DOC_PREFIX + docId });
  if (!res.exists || !res.value) throw new Error("Document not found");
  const doc = res.value as DesignDoc;
  for (const layer of [...doc.layers.filter(isImage), ...(doc.collectedImages ?? [])]) {
    if (layer.assetPath && !layer.src) {
      try {
        layer.src = await getDownloadUrl(layer.assetPath);
      } catch {
        layer.src = "";
      }
    }
  }
  return doc;
}

export async function loadLibrary(): Promise<DocumentSummary[]> {
  const anna = await connectAnna();
  const out: DocumentSummary[] = [];
  let cursor: string | undefined;
  do {
    const page = await anna.storage.list({ prefix: DOC_PREFIX, limit: 100, cursor });
    for (const item of page.items) {
      const m = (item.metadata ?? {}) as Record<string, unknown>;
      out.push({
        docId: item.key.slice(DOC_PREFIX.length),
        name: typeof m.name === "string" ? m.name : "Untitled",
        width: typeof m.width === "number" ? m.width : 0,
        height: typeof m.height === "number" ? m.height : 0,
        layerCount: typeof m.layerCount === "number" ? m.layerCount : 0,
        updatedAt: typeof m.updatedAt === "string" ? m.updatedAt : "",
      });
    }
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
  out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return out;
}

export async function deleteDoc(docId: string): Promise<void> {
  const anna = await connectAnna();
  await anna.storage.delete({ key: DOC_PREFIX + docId });
}
