// On-device image upscaling.
//
// A separable Lanczos-3 resample followed by an unsharp mask. It runs entirely
// in the browser — no model download, no network, no platform service — so it
// works inside the sandboxed (CSP-locked) host iframe.

const LANCZOS_A = 3;
/** Soft ceiling on the output resolution, to bound peak memory. */
const MAX_OUTPUT_PIXELS = 16_000_000;

function sinc(x: number): number {
  if (x === 0) return 1;
  const px = Math.PI * x;
  return Math.sin(px) / px;
}

function lanczos(x: number): number {
  const ax = Math.abs(x);
  if (ax >= LANCZOS_A) return 0;
  return sinc(x) * sinc(x / LANCZOS_A);
}

interface Taps {
  indices: Int32Array;
  weights: Float32Array;
  taps: number; // slots per output sample (weights past the real taps are 0)
}

/**
 * For every output sample on one axis, the source indices it reads and their
 * normalised weights. Kernel width grows when downscaling so we do not alias.
 */
function buildTaps(srcLen: number, dstLen: number): Taps {
  const scale = dstLen / srcLen;
  const filterScale = Math.min(1, scale);
  const support = LANCZOS_A * filterScale;
  const taps = Math.ceil(support) * 2 + 1;
  const indices = new Int32Array(dstLen * taps);
  const weights = new Float32Array(dstLen * taps);

  for (let i = 0; i < dstLen; i++) {
    const center = (i + 0.5) / scale - 0.5;
    const left = Math.ceil(center - support);
    const right = Math.floor(center + support);
    let sum = 0;
    let k = 0;
    for (let s = left; s <= right; s++) {
      const w = lanczos((s - center) / filterScale);
      if (w === 0) continue;
      const c = s < 0 ? 0 : s >= srcLen ? srcLen - 1 : s;
      indices[i * taps + k] = c;
      weights[i * taps + k] = w;
      sum += w;
      k++;
    }
    if (sum !== 0) for (let j = 0; j < k; j++) weights[i * taps + j] /= sum;
  }
  return { indices, weights, taps };
}

/** Separable Lanczos resample of an interleaved RGBA buffer. */
function resampleRgba(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8ClampedArray {
  const hT = buildTaps(srcW, dstW);
  // Horizontal pass first: the intermediate is a byte buffer, which keeps the
  // peak footprint proportional to (dstW × srcH) rather than the full output.
  const tmp = new Uint8ClampedArray(dstW * srcH * 4);
  for (let y = 0; y < srcH; y++) {
    const srcRow = y * srcW * 4;
    const dstRow = y * dstW * 4;
    for (let x = 0; x < dstW; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      const base = x * hT.taps;
      for (let k = 0; k < hT.taps; k++) {
        const w = hT.weights[base + k];
        if (w === 0) continue;
        const si = srcRow + hT.indices[base + k] * 4;
        r += src[si] * w;
        g += src[si + 1] * w;
        b += src[si + 2] * w;
        a += src[si + 3] * w;
      }
      const di = dstRow + x * 4;
      tmp[di] = r;
      tmp[di + 1] = g;
      tmp[di + 2] = b;
      tmp[di + 3] = a;
    }
  }

  const vT = buildTaps(srcH, dstH);
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  for (let x = 0; x < dstW; x++) {
    for (let y = 0; y < dstH; y++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      const base = y * vT.taps;
      for (let k = 0; k < vT.taps; k++) {
        const w = vT.weights[base + k];
        if (w === 0) continue;
        const si = (vT.indices[base + k] * dstW + x) * 4;
        r += tmp[si] * w;
        g += tmp[si + 1] * w;
        b += tmp[si + 2] * w;
        a += tmp[si + 3] * w;
      }
      const di = (y * dstW + x) * 4;
      out[di] = r;
      out[di + 1] = g;
      out[di + 2] = b;
      out[di + 3] = a;
    }
  }
  return out;
}

/** Light 3×3 Gaussian blur (separable [1,2,1]). */
function blur(src: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const tmp = new Uint8ClampedArray(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const l = (y * w + Math.max(0, x - 1)) * 4;
      const r = (y * w + Math.min(w - 1, x + 1)) * 4;
      for (let c = 0; c < 4; c++) tmp[i + c] = (src[l + c] + 2 * src[i + c] + src[r + c]) / 4;
    }
  }
  const out = new Uint8ClampedArray(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const u = (Math.max(0, y - 1) * w + x) * 4;
      const d = (Math.min(h - 1, y + 1) * w + x) * 4;
      for (let c = 0; c < 4; c++) out[i + c] = (tmp[u + c] + 2 * tmp[i + c] + tmp[d + c]) / 4;
    }
  }
  return out;
}

/** Unsharp mask on the RGB channels; alpha is left untouched. */
function unsharp(src: Uint8ClampedArray, w: number, h: number, amount: number): Uint8ClampedArray {
  const soft = blur(src, w, h);
  const out = new Uint8ClampedArray(src.length);
  for (let i = 0; i < src.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const v = src[i + c];
      out[i + c] = v + amount * (v - soft[i + c]);
    }
    out[i + 3] = src[i + 3];
  }
  return out;
}

export interface UpscaleResult {
  blob: Blob;
  width: number;
  height: number;
}

/**
 * Enlarge `source` by (up to) `factor`, returning a PNG blob plus its size.
 * The factor is clamped so the result stays under the memory ceiling; callers
 * should compare the returned size to the request to report a downgrade.
 */
export async function upscaleImage(source: HTMLImageElement, factor: number): Promise<UpscaleResult> {
  const srcW = source.naturalWidth;
  const srcH = source.naturalHeight;
  if (!srcW || !srcH) throw new Error("Could not read the image size");

  // Clamp the factor to the ceiling (and never below 1×).
  let scale = Math.max(1, Math.min(8, Math.round(factor)));
  while (scale > 1 && srcW * scale * srcH * scale > MAX_OUTPUT_PIXELS) scale--;
  if (scale === 1) throw new Error("Image is already at the maximum size for local upscaling");

  const dstW = srcW * scale;
  const dstH = srcH * scale;

  const srcCanvas = new OffscreenCanvas(srcW, srcH);
  const sctx = srcCanvas.getContext("2d", { willReadFrequently: true });
  if (!sctx) throw new Error("Canvas 2D is unavailable here");
  sctx.drawImage(source, 0, 0, srcW, srcH);
  const data = sctx.getImageData(0, 0, srcW, srcH).data;

  const resampled = resampleRgba(data, srcW, srcH, dstW, dstH);
  const sharpened = unsharp(resampled, dstW, dstH, 0.5);

  const out = new OffscreenCanvas(dstW, dstH);
  const octx = out.getContext("2d");
  if (!octx) throw new Error("Canvas 2D is unavailable here");
  const image = octx.createImageData(dstW, dstH);
  image.data.set(sharpened);
  octx.putImageData(image, 0, 0);

  return { blob: await out.convertToBlob({ type: "image/png" }), width: dstW, height: dstH };
}
