// HTMLImageElement cache shared by the on-screen canvas and the exporters,
// so a layer's bitmap is decoded once per `src`.

import { DesignDoc, isImage } from "../types";

const cache = new Map<string, HTMLImageElement>();
const inflight = new Map<string, Promise<HTMLImageElement>>();

export function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = cache.get(src);
  if (cached) return Promise.resolve(cached);
  const running = inflight.get(src);
  if (running) return running;

  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    // Needed so signed-URL bitmaps can be drawn into an export canvas without
    // tainting it (blob:/data: URLs ignore this).
    img.crossOrigin = "anonymous";
    img.onload = () => {
      cache.set(src, img);
      inflight.delete(src);
      resolve(img);
    };
    img.onerror = () => {
      inflight.delete(src);
      reject(new Error("Could not load image"));
    };
    img.src = src;
  });
  inflight.set(src, p);
  return p;
}

export function getLoadedImage(src: string): HTMLImageElement | undefined {
  return cache.get(src);
}

/** Decode every image layer in the document; unresolved sources are skipped. */
export async function preloadDocImages(doc: DesignDoc): Promise<Map<string, HTMLImageElement>> {
  const srcs = new Set<string>();
  for (const l of doc.layers) {
    if (isImage(l) && l.src) srcs.add(l.src);
  }
  const out = new Map<string, HTMLImageElement>();
  await Promise.all(
    [...srcs].map(async (src) => {
      try {
        out.set(src, await loadImage(src));
      } catch {
        /* a broken layer simply renders empty */
      }
    }),
  );
  return out;
}
