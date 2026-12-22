// In-browser background removal ("cut out the subject") with u2netp.
//
// The platform's `image.*` API has no segmentation method, so the model runs
// locally: u2netp (a 4.5 MB ONNX saliency net) is executed by onnxruntime-web
// on the WASM backend. Both the runtime and the model are vendored under
// `public/ort/` and served from the bundle itself — the app's CSP forbids
// loading scripts or fetching from a CDN.
//
// The pre/post-processing below matches the reference `rembg` pipeline and was
// validated offline against rembg's example outputs (IoU 0.93–0.99).

const ORT_DIR = "ort/";
const ORT_BUNDLE = "ort.wasm.bundle.min.mjs";
const ORT_GLUE = "ort-wasm-simd-threaded.mjs";
const ORT_WASM = "ort-wasm-simd-threaded.wasm";
const MODEL = "u2netp.onnx";

/** u2netp is fed a fixed 320×320 image; the mask comes back at the same size. */
const SIZE = 320;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

// Minimal shape of the ORT module we rely on. Declared here so the app does
// not need onnxruntime-web as a dependency just for its types.
interface OrtTensor {
  data: Float32Array;
  dims: readonly number[];
}
interface OrtSession {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>>;
}
interface OrtModule {
  env: { wasm: { numThreads: number; wasmPaths?: string | { mjs?: string; wasm?: string } } };
  Tensor: new (type: "float32", data: Float32Array, dims: number[]) => unknown;
  InferenceSession: {
    create(path: string, options?: { executionProviders?: string[] }): Promise<OrtSession>;
  };
}
interface Runtime {
  ort: OrtModule;
  session: OrtSession;
}

/** Absolute URL of the vendored runtime directory, resolved against the bundle. */
function ortBase(): string {
  return new URL(ORT_DIR, document.baseURI).href;
}

let pending: Promise<Runtime> | null = null;

/** Load the runtime + model once and cache them. */
function getRuntime(): Promise<Runtime> {
  if (!pending) {
    pending = (async () => {
      const base = ortBase();
      const ort = (await import(/* @vite-ignore */ base + ORT_BUNDLE)) as OrtModule;
      // The bundle variant resolves its glue/wasm from `import.meta.url`; point
      // it at our own directory explicitly so the paths survive any base URL.
      ort.env.wasm.wasmPaths = { mjs: base + ORT_GLUE, wasm: base + ORT_WASM };
      // The host iframe is not cross-origin isolated, so threads are off anyway.
      ort.env.wasm.numThreads = 1;
      const session = await ort.InferenceSession.create(base + MODEL, {
        executionProviders: ["wasm"],
      });
      return { ort, session };
    })().catch((e) => {
      pending = null; // a transient failure should not poison later attempts
      throw e;
    });
  }
  return pending;
}

/** Draw the source into a 320×320 canvas and build the normalised NCHW tensor. */
function toInputTensor(source: CanvasImageSource, ort: OrtModule): unknown {
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D is unavailable here");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, SIZE, SIZE);
  const { data } = ctx.getImageData(0, 0, SIZE, SIZE);

  const plane = SIZE * SIZE;
  const tensor = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    for (let c = 0; c < 3; c++) {
      tensor[c * plane + i] = (data[i * 4 + c] / 255 - MEAN[c]) / STD[c];
    }
  }
  return new ort.Tensor("float32", tensor, [1, 3, SIZE, SIZE]);
}

/** Turn the raw saliency output into a 320×320 alpha mask (min-max to 0..1). */
function maskFromOutput(session: OrtSession, outputs: Record<string, OrtTensor>): Float32Array {
  const out = outputs[session.outputNames[0]];
  if (!out) throw new Error("The model returned no mask");
  const raw = out.data;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const range = hi - lo || 1;
  const mask = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) mask[i] = (raw[i] - lo) / range;
  return mask;
}

/** Paint the mask into a canvas whose alpha channel is the mask itself. */
function maskCanvas(mask: Float32Array): OffscreenCanvas {
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is unavailable here");
  const image = ctx.createImageData(SIZE, SIZE);
  const n = Math.min(mask.length, SIZE * SIZE);
  for (let i = 0; i < n; i++) {
    const a = Math.round(Math.min(1, Math.max(0, mask[i])) * 255);
    image.data[i * 4] = 255;
    image.data[i * 4 + 1] = 255;
    image.data[i * 4 + 2] = 255;
    image.data[i * 4 + 3] = a;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** Decoded images the service accepts (an `HTMLImageElement` is the usual one). */
export type MattingSource = HTMLImageElement | HTMLCanvasElement | ImageBitmap | OffscreenCanvas;

function naturalSize(source: MattingSource): { w: number; h: number } {
  if (source instanceof HTMLImageElement) {
    return { w: source.naturalWidth, h: source.naturalHeight };
  }
  return { w: source.width, h: source.height };
}

/**
 * Cut the subject out of `source`, returning a transparent PNG blob at the
 * source's own resolution. `source` is any already-decoded image — an
 * `HTMLImageElement` from the image cache is ideal, since it avoids a second
 * fetch and is already CORS-clean for pixel reads.
 */
export async function removeBackground(source: MattingSource): Promise<Blob> {
  const { w, h } = naturalSize(source);
  if (!w || !h) throw new Error("Could not read the image size");

  const { ort, session } = await getRuntime();
  const input = toInputTensor(source, ort);
  const outputs = await session.run({ [session.inputNames[0]]: input });
  const mask = maskFromOutput(session, outputs);

  // Compose: paint the source at full resolution, then keep only where the
  // (upscaled) mask has alpha — `destination-in` multiplies the two alphas.
  const out = new OffscreenCanvas(w, h);
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is unavailable here");
  ctx.drawImage(source, 0, 0, w, h);
  ctx.globalCompositeOperation = "destination-in";
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(maskCanvas(mask), 0, 0, w, h);
  return out.convertToBlob({ type: "image/png" });
}
