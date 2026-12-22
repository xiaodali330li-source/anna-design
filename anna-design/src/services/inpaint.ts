// On-device "erase": fill a painted region from its surroundings.
//
// A coarse-to-fine (multi-scale) fill: the region is closed at a heavily
// downsampled level, then refined level by level, finishing with a few
// smoothing passes at full resolution. Plain TypeScript — no model, no network.

interface Level {
  w: number;
  h: number;
  rgba: Float32Array;
  known: Uint8Array;
}

function maxFilter(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  let src = mask;
  // Horizontal then vertical dilation, both O(n) with a sliding window.
  let dst = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let k = -radius; k <= radius && !v; k++) {
        const xx = x + k;
        if (xx >= 0 && xx < w && src[y * w + xx]) v = 1;
      }
      dst[y * w + x] = v;
    }
  }
  src = dst;
  dst = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let k = -radius; k <= radius && !v; k++) {
        const yy = y + k;
        if (yy >= 0 && yy < h && src[yy * w + x]) v = 1;
      }
      dst[y * w + x] = v;
    }
  }
  return dst;
}

function buildPyramid(base: Level): Level[] {
  const levels: Level[] = [base];
  let cur = base;
  while (Math.max(cur.w, cur.h) > 24) {
    const w = Math.max(1, cur.w >> 1);
    const h = Math.max(1, cur.h >> 1);
    const rgba = new Float32Array(w * h * 4);
    const known = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        let all = 1;
        let n = 0;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const sx = Math.min(cur.w - 1, x * 2 + dx);
            const sy = Math.min(cur.h - 1, y * 2 + dy);
            const si = (sy * cur.w + sx) * 4;
            r += cur.rgba[si];
            g += cur.rgba[si + 1];
            b += cur.rgba[si + 2];
            a += cur.rgba[si + 3];
            if (!cur.known[sy * cur.w + sx]) all = 0;
            n++;
          }
        }
        const di = (y * w + x) * 4;
        rgba[di] = r / n;
        rgba[di + 1] = g / n;
        rgba[di + 2] = b / n;
        rgba[di + 3] = a / n;
        known[y * w + x] = all;
      }
    }
    const next: Level = { w, h, rgba, known };
    levels.push(next);
    cur = next;
  }
  return levels;
}

/** Relaxation: unknown pixels take the average of their neighbours. */
function relax(level: Level, iterations: number): void {
  const { w, h, rgba, known } = level;
  const size = w * h;
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let sa = 0;
  let n = 0;
  for (let i = 0; i < size; i++) {
    if (!known[i]) continue;
    sr += rgba[i * 4];
    sg += rgba[i * 4 + 1];
    sb += rgba[i * 4 + 2];
    sa += rgba[i * 4 + 3];
    n++;
  }
  // Seed the unknown area with the region average so it never starts at black.
  if (n) {
    const ar = sr / n;
    const ag = sg / n;
    const ab = sb / n;
    const aa = sa / n;
    for (let i = 0; i < size; i++) {
      if (known[i]) continue;
      rgba[i * 4] = ar;
      rgba[i * 4 + 1] = ag;
      rgba[i * 4 + 2] = ab;
      rgba[i * 4 + 3] = aa;
    }
  }

  const nb = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
  for (let it = 0; it < iterations; it++) {
    // Alternate the sweep direction between passes to avoid directional bias.
    const back = it % 2 === 1;
    for (let idx = 0; idx < size; idx++) {
      const i = back ? size - 1 - idx : idx;
      if (known[i]) continue;
      const x = i % w;
      const y = (i / w) | 0;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let cnt = 0;
      for (let k = 0; k < 8; k++) {
        const nx = x + (k % 3) - 1;
        const ny = y + ((k / 3) | 0) - 1;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (ni === i) continue;
        r += rgba[ni * 4];
        g += rgba[ni * 4 + 1];
        b += rgba[ni * 4 + 2];
        a += rgba[ni * 4 + 3];
        cnt++;
        void nb;
      }
      if (!cnt) continue;
      rgba[i * 4] = r / cnt;
      rgba[i * 4 + 1] = g / cnt;
      rgba[i * 4 + 2] = b / cnt;
      rgba[i * 4 + 3] = a / cnt;
    }
  }
}

function isKnown(known: Uint8Array, w: number, h: number, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= w || y >= h) return false;
  return known[y * w + x] === 1;
}

/** Copy the coarse level into the fine level's unknown pixels (bilinear). */
function upsampleInto(coarse: Level, fine: Level): void {
  const { w, h, rgba, known } = fine;
  const sx = coarse.w / w;
  const sy = coarse.h / h;
  const bounce = (v: number, max: number): number => (v < 0 ? 0 : v > max ? max : v);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (known[i]) continue;
      const fx = (x + 0.5) * sx - 0.5;
      const fy = (y + 0.5) * sy - 0.5;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const cx = bounce(x0 + dx, coarse.w - 1);
          const cy = bounce(y0 + dy, coarse.h - 1);
          const weight = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty);
          const si = (cy * coarse.w + cx) * 4;
          r += coarse.rgba[si] * weight;
          g += coarse.rgba[si + 1] * weight;
          b += coarse.rgba[si + 2] * weight;
          a += coarse.rgba[si + 3] * weight;
        }
      }
      rgba[i * 4] = r;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = b;
      rgba[i * 4 + 3] = a;
    }
  }
  void isKnown;
}

/**
 * Inpaint `mask` (alpha > 32 is treated as "erase me") out of `source`,
 * returning a PNG blob at the source's own resolution. Known pixels are copied
 * through untouched, so the fill blends into the original without a seam.
 */
export async function inpaintRegion(source: HTMLImageElement, mask: HTMLCanvasElement): Promise<Blob> {
  const w = source.naturalWidth;
  const h = source.naturalHeight;
  if (!w || !h) throw new Error("Could not read the image size");

  const srcCanvas = new OffscreenCanvas(w, h);
  const sctx = srcCanvas.getContext("2d", { willReadFrequently: true });
  if (!sctx) throw new Error("Canvas 2D is unavailable here");
  sctx.drawImage(source, 0, 0, w, h);
  const img = sctx.getImageData(0, 0, w, h);

  const maskCanvas = new OffscreenCanvas(w, h);
  const mctx = maskCanvas.getContext("2d", { willReadFrequently: true });
  if (!mctx) throw new Error("Canvas 2D is unavailable here");
  mctx.drawImage(mask, 0, 0, w, h);
  const maskData = mctx.getImageData(0, 0, w, h);

  const unknown = new Uint8Array(w * h);
  let any = false;
  for (let i = 0; i < w * h; i++) {
    if (maskData.data[i * 4 + 3] > 32) {
      unknown[i] = 1;
      any = true;
    }
  }
  if (!any) throw new Error("Paint the area to erase first");

  // Grow the hole slightly so anti-aliased edges of the removed object go too.
  const dilated = maxFilter(unknown, w, h, 2);
  const known = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) known[i] = dilated[i] ? 0 : 1;

  const rgba = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = img.data[i * 4];
    rgba[i * 4 + 1] = img.data[i * 4 + 1];
    rgba[i * 4 + 2] = img.data[i * 4 + 2];
    rgba[i * 4 + 3] = img.data[i * 4 + 3];
  }

  const levels = buildPyramid({ w, h, rgba, known });
  relax(levels[levels.length - 1], 80);
  for (let i = levels.length - 2; i >= 0; i--) {
    upsampleInto(levels[i + 1], levels[i]);
    relax(levels[i], i === 0 ? 10 : 24);
  }

  const out = new OffscreenCanvas(w, h);
  const octx = out.getContext("2d");
  if (!octx) throw new Error("Canvas 2D is unavailable here");
  const image = octx.createImageData(w, h);
  image.data.set(levels[0].rgba);
  octx.putImageData(image, 0, 0);
  return out.convertToBlob({ type: "image/png" });
}
