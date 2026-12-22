// On-device bitmap → SVG vectoriser.
//
// Colours are reduced with a median-cut quantiser, then each colour's region is
// traced along pixel "cracks" into closed loops (outer edges and holes alike)
// and simplified with Douglas–Peucker. Everything is plain TypeScript — no wasm,
// no network — which keeps it inside the app's CSP and works offline.

export interface VectorizeOptions {
  /** Palette size (default 12). More colours = more fidelity, more paths. */
  colors?: number;
  /** Douglas–Peucker tolerance in pixels (default 1). Higher = fewer nodes. */
  detail?: number;
}

const BITS = 6; // per channel in the colour histogram
const LEVELS = 1 << BITS;
const HIST = LEVELS * LEVELS * LEVELS;
/** Regions smaller than this (in pixels) are dropped as noise. */
const MIN_REGION_PX = 6;

interface Box {
  bins: number[];
  count: number;
  min: [number, number, number];
  max: [number, number, number];
}

function binOf(r: number, g: number, b: number): number {
  return ((r >> (8 - BITS)) << (2 * BITS)) | ((g >> (8 - BITS)) << BITS) | (b >> (8 - BITS));
}

function medianCut(data: Uint8ClampedArray, colors: number): { palette: number[][]; binColor: Int16Array } {
  const counts = new Int32Array(HIST);
  const sumR = new Float64Array(HIST);
  const sumG = new Float64Array(HIST);
  const sumB = new Float64Array(HIST);

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const bin = binOf(data[i], data[i + 1], data[i + 2]);
    counts[bin]++;
    sumR[bin] += data[i];
    sumG[bin] += data[i + 1];
    sumB[bin] += data[i + 2];
  }

  const allBins: number[] = [];
  for (let b = 0; b < HIST; b++) if (counts[b] > 0) allBins.push(b);
  if (!allBins.length) return { palette: [], binColor: new Int16Array(HIST).fill(-1) };

  const boxOf = (bins: number[]): Box => {
    const min: [number, number, number] = [LEVELS, LEVELS, LEVELS];
    const max: [number, number, number] = [0, 0, 0];
    let count = 0;
    for (const b of bins) {
      const r = (b >> (2 * BITS)) & (LEVELS - 1);
      const g = (b >> BITS) & (LEVELS - 1);
      const bl = b & (LEVELS - 1);
      if (r < min[0]) min[0] = r;
      if (g < min[1]) min[1] = g;
      if (bl < min[2]) min[2] = bl;
      if (r > max[0]) max[0] = r;
      if (g > max[1]) max[1] = g;
      if (bl > max[2]) max[2] = bl;
      count += counts[b];
    }
    return { bins, count, min, max };
  };

  let boxes: Box[] = [boxOf(allBins)];
  while (boxes.length < colors) {
    // Split the box with the widest colour spread and the most pixels.
    let pick = -1;
    let best = -1;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.bins.length < 2) continue;
      const spread = Math.max(
        box.max[0] - box.min[0],
        box.max[1] - box.min[1],
        box.max[2] - box.min[2],
      );
      const score = spread * box.count;
      if (score > best) {
        best = score;
        pick = i;
      }
    }
    if (pick < 0) break;

    const box = boxes[pick];
    const ranges = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]];
    const channel = ranges[0] >= ranges[1] && ranges[0] >= ranges[2] ? 0 : ranges[1] >= ranges[2] ? 1 : 2;
    const shift = channel === 0 ? 2 * BITS : channel === 1 ? BITS : 0;
    const sorted = [...box.bins].sort((a, b) => ((a >> shift) & (LEVELS - 1)) - ((b >> shift) & (LEVELS - 1)));

    let half = 0;
    const target = box.count / 2;
    let acc = 0;
    let split = 1;
    for (let i = 0; i < sorted.length; i++) {
      acc += counts[sorted[i]];
      if (acc >= target) {
        half = i + 1;
        break;
      }
    }
    split = Math.min(Math.max(half, 1), sorted.length - 1);

    boxes = [...boxes.slice(0, pick), boxOf(sorted.slice(0, split)), boxOf(sorted.slice(split)), ...boxes.slice(pick + 1)];
  }

  const palette: number[][] = [];
  const binColor = new Int16Array(HIST).fill(-1);
  boxes.forEach((box, index) => {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (const bin of box.bins) {
      r += sumR[bin];
      g += sumG[bin];
      b += sumB[bin];
      n += counts[bin];
      binColor[bin] = index;
    }
    palette.push(n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [0, 0, 0]);
  });
  return { palette, binColor };
}

/**
 * Trace one label's pixels into closed loops of pixel-corner vertices.
 * Walking the "cracks" between region and non-region and always taking the
 * sharpest available turn keeps loops from crossing at diagonal pinches.
 */
function traceLoops(mask: Uint8Array, w: number, h: number): number[][] {
  const stride = w + 1;
  const out = new Map<number, number[]>();
  const addEdge = (from: number, dir: number) => {
    const list = out.get(from);
    if (list) list.push(dir);
    else out.set(from, [dir]);
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      const v = y * stride + x;
      if (y === 0 || !mask[(y - 1) * w + x]) addEdge(v, 0); // E
      if (x === w - 1 || !mask[y * w + x + 1]) addEdge(v + 1, 1); // S
      if (y === h - 1 || !mask[(y + 1) * w + x]) addEdge(v + stride + 1, 2); // W
      if (x === 0 || !mask[y * w + x - 1]) addEdge(v + stride, 3); // N
    }
  }

  const step = (v: number, dir: number): number =>
    dir === 0 ? v + 1 : dir === 1 ? v + stride : dir === 2 ? v - 1 : v - stride;

  const used = new Set<number>();
  const loops: number[][] = [];

  for (const [start, dirs] of out) {
    for (const first of dirs) {
      if (used.has(start * 4 + first)) continue;
      const loop: number[] = [];
      let v = start;
      let dir = first;
      // Bounded walk; a malformed adjacency can never spin forever.
      for (let guard = 0; guard < w * h * 4 + 16; guard++) {
        used.add(v * 4 + dir);
        loop.push(v % stride, Math.floor(v / stride));
        v = step(v, dir);
        const options = out.get(v);
        let next = -1;
        if (options) {
          for (const pref of [(dir + 1) % 4, dir, (dir + 3) % 4, (dir + 2) % 4]) {
            if (options.includes(pref) && !used.has(v * 4 + pref)) {
              next = pref;
              break;
            }
          }
        }
        if (next < 0) break;
        dir = next;
        if (v === start && dir === first) break;
      }
      if (loop.length >= 6) loops.push(loop);
    }
  }
  return loops;
}

function polygonArea(flat: number[]): number {
  let area = 0;
  for (let i = 0; i < flat.length; i += 2) {
    const x1 = flat[i];
    const y1 = flat[i + 1];
    const x2 = flat[(i + 2) % flat.length];
    const y2 = flat[(i + 3) % flat.length];
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

/** Douglas–Peucker on an open polyline; `flat` is [x,y,x,y,…]. */
function simplify(flat: number[], tolerance: number): number[] {
  const n = flat.length / 2;
  if (n < 3) return flat;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack: [number, number][] = [[0, n - 1]];
  const tol2 = tolerance * tolerance;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const ax = flat[a * 2];
    const ay = flat[a * 2 + 1];
    const bx = flat[b * 2];
    const by = flat[b * 2 + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    let far = -1;
    let farD = 0;
    for (let i = a + 1; i < b; i++) {
      const px = flat[i * 2];
      const py = flat[i * 2 + 1];
      const t = ((px - ax) * dx + (py - ay) * dy) / len2;
      const tc = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = ax + tc * dx - px;
      const ey = ay + tc * dy - py;
      const d = ex * ex + ey * ey;
      if (d > farD) {
        farD = d;
        far = i;
      }
    }
    if (far > 0 && farD > tol2) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }

  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(flat[i * 2], flat[i * 2 + 1]);
  return out;
}

function toHex(rgb: number[]): string {
  return `#${rgb.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Vectorise a decoded image into an SVG document string. The viewBox matches
 * the source pixel grid, so the result drops in at the same size.
 */
export function vectorizeToSvg(source: HTMLImageElement, options: VectorizeOptions = {}): string {
  const w = source.naturalWidth;
  const h = source.naturalHeight;
  if (!w || !h) throw new Error("Could not read the image size");
  const colors = Math.max(2, Math.min(32, Math.round(options.colors ?? 12)));
  const detail = Math.max(0.2, options.detail ?? 1);

  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D is unavailable here");
  ctx.drawImage(source, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const { palette, binColor } = medianCut(data, colors);
  if (!palette.length) throw new Error("Nothing to vectorise");

  const label = new Int16Array(w * h).fill(-1);
  const counts = new Int32Array(palette.length);
  for (let i = 0; i < w * h; i++) {
    if (data[i * 4 + 3] < 128) continue; // transparent stays transparent
    const index = binColor[binOf(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])];
    if (index >= 0) {
      label[i] = index;
      counts[index]++;
    }
  }

  const order = [...palette.keys()].sort((a, b) => counts[b] - counts[a]);
  const paths: { d: string; fill: string }[] = [];

  for (const index of order) {
    if (counts[index] < MIN_REGION_PX) continue;
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) if (label[i] === index) mask[i] = 1;

    const loops = traceLoops(mask, w, h);
    let d = "";
    for (const loop of loops) {
      if (polygonArea(loop) < 2) continue;
      const pts = simplify(loop, detail);
      if (pts.length < 6) continue;
      d += `M${pts[0]} ${pts[1]}`;
      for (let i = 2; i < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`;
      d += "Z";
    }
    if (d) paths.push({ d, fill: toHex(palette[index]) });
  }

  if (!paths.length) throw new Error("Could not trace any shapes");

  const body = paths
    .map((p) => `  <path d="${p.d}" fill="${p.fill}" fill-rule="evenodd"/>`)
    .join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">\n${body}\n</svg>\n`;
}
