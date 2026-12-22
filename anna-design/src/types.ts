// Design document model.
//
// One document = one canvas (width × height) plus an ordered stack of layers.
// `layers[0]` is the BOTTOM of the stack; the layer panel shows the reverse.
// A layer's `x`/`y` is its top-left corner in canvas coordinates; `scaleX`/
// `scaleY` scale its intrinsic `width`/`height`; `rotation` is in degrees.

export type LayerType = "image" | "rect" | "text";

export interface BaseLayer {
  id: string;
  type: LayerType;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number; // 0..1
  x: number;
  y: number;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  rotation: number; // degrees
}

export interface ImageLayer extends BaseLayer {
  type: "image";
  /** Runtime-loadable source: a blob:/data:/https: URL. */
  src: string;
  /** Anna files path once persisted; absent for a not-yet-uploaded image. */
  assetPath?: string;
}

export interface RectLayer extends BaseLayer {
  type: "rect";
  fill: string;
  cornerRadius: number;
}

export interface TextLayer extends BaseLayer {
  type: "text";
  text: string;
  fontFamily: string;
  fontSize: number;
  fill: string;
  align: "left" | "center" | "right";
}

export type Layer = ImageLayer | RectLayer | TextLayer;

export interface DesignDoc {
  docId: string;
  name: string;
  width: number;
  height: number;
  /** Canvas background: a hex color, or "transparent". */
  background: string;
  layers: Layer[];
  collectedImages?: Array<{
    id: string;
    name: string;
    src: string;
    assetPath?: string;
    width: number;
    height: number;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface ViewState {
  scale: number;
  x: number;
  y: number;
}

export interface DocumentSummary {
  docId: string;
  name: string;
  width: number;
  height: number;
  layerCount: number;
  updatedAt: string;
}

// ---- helpers ---------------------------------------------------------------

export function makeDoc(name = "Untitled", width = 1080, height = 1080): DesignDoc {
  const now = new Date().toISOString();
  return {
    docId: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    width,
    height,
    background: "#ffffff",
    layers: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function isImage(l: Layer): l is ImageLayer {
  return l.type === "image";
}
export function isText(l: Layer): l is TextLayer {
  return l.type === "text";
}
export function isRect(l: Layer): l is RectLayer {
  return l.type === "rect";
}

export function cloneDoc(doc: DesignDoc): DesignDoc {
  return structuredClone(doc);
}

// ---- model catalogue (`anna.llm.catalog`) ----------------------------------
//
// The platform serves the model list at runtime; the app never hard-codes
// model names, sizes or prices (see 设计方案 §4.1.1).

export interface CustomSizeRule {
  multipleOf?: number;
  minEdge?: number;
  maxEdge?: number;
  minPixels?: number;
  maxPixels?: number;
  maxAspectRatio?: number;
}

export type OptionSpec =
  | { type: "size"; values: string[]; default?: string; custom?: CustomSizeRule; affectsPrice?: boolean }
  | { type: "select"; values: string[]; default?: string; affectsPrice?: boolean }
  | { type: "boolean"; default?: boolean; affectsPrice?: boolean }
  | { type: "range"; min: number; max: number; default?: number; step?: number }
  | { type: "text"; default?: string; maxLength?: number };

export interface EditCapability {
  referenceImages: boolean;
  maxReferenceImages?: number;
  mask: boolean;
}

export interface ImageCapabilities {
  sizeInput?: "size" | "aspect_ratio" | "both";
  options: Record<string, OptionSpec>;
  edit?: EditCapability;
}

export interface ImagePricing {
  unit: string;
  cuPerImage: number;
  cuByResolution?: Record<string, number>;
  cuBySizeQuality?: Record<string, Record<string, number>>;
  cuByMaxPixels?: Array<{ maxPixels: number; cu: number }>;
  surcharges?: Record<string, number>;
}

/** One raw catalogue entry (`llm.catalog({ serviceType: "image_gen" | "image_edit" })`). */
export interface RawImageModel {
  modelName: string;
  displayName: string;
  serviceTypes?: string[];
  isUserPreferred?: boolean;
  isPlatformDefault?: boolean;
  capabilities: ImageCapabilities;
  pricing: ImagePricing;
}

/** Merged entry: one row per `modelName` with derived generate/edit flags. */
export interface ImageModel extends RawImageModel {
  canGenerate: boolean;
  canEdit: boolean;
}

export interface Catalog {
  models: ImageModel[];
  quota: { remainingCU: number };
  fetchedAt: number;
}

// ---- generation wire types (`anna.image.*`) --------------------------------

export interface GenerateArgs {
  prompt: string;
  n?: number;
  size?: string;
  aspect_ratio?: string;
  params?: Record<string, unknown>;
  fit?: "nearest" | "strict";
  model?: string;
  clientTag?: string;
  idempotencyKey?: string;
}

/**
 * `anna.image.editAsync` / `editAwait`: redraw part of an existing bitmap.
 * Both `image_url` and `mask_url` must be https URLs the platform can fetch,
 * which is why services/repaint.ts uploads them to Anna files first.
 */
export interface EditArgs {
  image_url: string;
  prompt: string;
  /** Painted region transparent, keep area opaque black (see services/repaint.ts). */
  mask_url?: string;
  n?: number;
  fit?: "nearest" | "strict";
  model?: string;
  clientTag?: string;
  idempotencyKey?: string;
  params?: Record<string, unknown>;
}

export interface JobImage {
  url: string | null;
  r2Key: string;
  mimeType: string;
  width: number;
  height: number;
}

export interface ImageJobView {
  jobId: string;
  state: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "expired";
  estimatedCostCU?: number;
  billedCostCU?: number;
  error?: { code: string; message?: string } | null;
  result?: {
    images: JobImage[];
    requestedSize?: string | null;
    size?: string | null;
    sizeAdjusted?: boolean;
    ignoredParams?: string[];
  } | null;
}

// ---- agent sidebar ---------------------------------------------------------
//
// The platform's `llm.complete` has no native tool-calling, so the assistant
// runs on a small JSON protocol: the model answers with a `reply` plus an
// optional list of canvas actions, which the app parses and executes through
// the same controller that the UI uses (so every step is undoable).

/** One canvas operation the assistant asked for. */
export interface AgentAction {
  tool: string;
  args: Record<string, unknown>;
}

/** The outcome of running one action, shown as a chip in the transcript. */
export interface AgentStep {
  tool: string;
  label: string;
  ok: boolean;
  error?: string;
}

export interface AgentMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  steps?: AgentStep[];
  at: number;
}

// ---- materials library -----------------------------------------------------
//
// The user's own image collection, kept in Anna storage: the metadata index
// lives in KV (`design/material/index`) and the bytes live in files under
// `design/material/`. Anything saved here can be dropped onto the canvas.

export interface Material {
  id: string;
  name: string;
  /** Free-form grouping, e.g. a site name or "unsorted". */
  category: string;
  /** Anna files path; the bytes are uploaded at import time. */
  assetPath: string;
  width: number;
  height: number;
  addedAt: string;
}

export const MATERIAL_DEFAULT_CATEGORY = "unsorted";
