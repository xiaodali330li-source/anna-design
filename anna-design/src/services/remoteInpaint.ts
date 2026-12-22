// Cloud half of the "Erase" tool: sends the source bitmap plus the user's mask
// to a GPU inpainting service (LaMa on the team's Linux box) and returns the
// repainted bitmap.
//
// It is intentionally optional. When `VITE_INPAINT_API` is unset — or the
// service is unreachable — the controller falls back to the on-device
// implementation in services/inpaint.ts, so the tool keeps working offline.
//
// Backend contract (see the sibling anna-inpaint-service/):
//   POST {BASE}/v1/inpaint   multipart/form-data
//     image : source bitmap (PNG)
//     mask  : PNG, same size as `image`; WHITE = area to remove, BLACK = keep
//   -> 200 image/png, same size as the input
//
// Deployment notes:
//   1. Preferred: reverse-proxy the service under the app's own origin and build
//      with a relative base, e.g. VITE_INPAINT_API=/inpaint-api. The request is
//      then same-origin, so the host's CSP and external_origins stay untouched.
//      Dev: vite.config.ts already proxies /inpaint-api to 127.0.0.1:8080.
//   2. Only if it must live on its own origin, add that origin to
//      manifest.json -> ui.bundle.external_origins. An https origin needs no CSP
//      change (connect-src already allows `https:`); an http one does.

const BASE = ((import.meta.env.VITE_INPAINT_API as string | undefined) ?? "").replace(/\/+$/, "");

const REQUEST_TIMEOUT_MS = 120_000;

/** True when a GPU erase service is configured for this build. */
export function remoteInpaintConfigured(): boolean {
  return BASE.length > 0;
}

/** Repaint the masked area of `source` on the GPU backend. */
export async function remoteInpaint(source: HTMLImageElement, mask: HTMLCanvasElement): Promise<Blob> {
  const w = source.naturalWidth;
  const h = source.naturalHeight;
  if (!w || !h) throw new Error("Could not read the image size");

  const [imageBlob, maskBlob] = await Promise.all([bitmapToPng(source, w, h), maskToPng(mask, w, h)]);

  const body = new FormData();
  body.append("image", imageBlob, "image.png");
  body.append("mask", maskBlob, "mask.png");

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}/v1/inpaint`, { method: "POST", body, signal: ctrl.signal });
    if (!res.ok) throw new Error(`Erase service responded ${res.status}`);
    const type = res.headers.get("content-type") ?? "";
    if (type.startsWith("image/")) return await res.blob();
    // Tolerate a JSON envelope: { image: "data:image/png;base64,..." }
    const json = (await res.json()) as { image?: string };
    if (!json.image) throw new Error("Erase service returned no image");
    return await (await fetch(json.image)).blob();
  } finally {
    clearTimeout(timer);
  }
}

async function bitmapToPng(source: CanvasImageSource, w: number, h: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is unavailable here");
  ctx.drawImage(source, 0, 0, w, h);
  return canvas.convertToBlob({ type: "image/png" });
}

/**
 * The erase mask is red-on-transparent; inpainting models expect white-on-black,
 * so normalise it by alpha.
 */
async function maskToPng(mask: HTMLCanvasElement, w: number, h: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D is unavailable here");
  ctx.drawImage(mask, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h);
  const d = px.data;
  for (let i = 0; i < d.length; i += 4) {
    const on = d[i + 3] > 32;
    d[i] = d[i + 1] = d[i + 2] = on ? 255 : 0;
    d[i + 3] = 255;
  }
  ctx.putImageData(px, 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}
