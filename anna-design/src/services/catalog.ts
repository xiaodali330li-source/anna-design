// Catalogue-driven model logic.
//
// Everything except `loadCatalog` is a pure function of the merged catalogue
// payload: the app never hard-codes model names, sizes or prices, because the
// platform serves them at runtime (`anna.llm.catalog`). See 设计方案 §4.1.1.

import type { AnnaRuntime } from "./annaRuntime";
import type { Catalog, CustomSizeRule, ImageModel, OptionSpec, RawImageModel } from "../types";

/** Options rendered as dedicated controls; everything else lands in the knobs bag. */
const FIRST_CLASS_KEYS = new Set([
  "size",
  "aspect_ratio",
  "n",
  "resolution",
  "quality",
  "output_format",
  "enable_web_search",
  "thinking_level",
]);

export function mergeByModelName(gen: RawImageModel[], edit: RawImageModel[]): ImageModel[] {
  const map = new Map<string, ImageModel>();
  for (const m of gen) {
    if (!m?.modelName || !m.capabilities) continue;
    map.set(m.modelName, { ...m, canGenerate: true, canEdit: Boolean(m.capabilities.edit) });
  }
  for (const m of edit) {
    if (!m?.modelName || !m.capabilities) continue;
    const prev = map.get(m.modelName);
    if (prev) {
      // The edit catalogue carries the authoritative `edit` capability block.
      map.set(m.modelName, {
        ...prev,
        canEdit: true,
        capabilities: { ...prev.capabilities, edit: m.capabilities.edit ?? prev.capabilities.edit },
        serviceTypes: Array.from(new Set([...(prev.serviceTypes ?? []), ...(m.serviceTypes ?? [])])),
      });
    } else {
      map.set(m.modelName, { ...m, canGenerate: Boolean(m.serviceTypes?.includes("image_gen")), canEdit: true });
    }
  }
  return sortModels([...map.values()]);
}

export function sortModels(models: ImageModel[]): ImageModel[] {
  return [...models].sort((a, b) => {
    const ra = a.isUserPreferred ? 0 : a.isPlatformDefault ? 1 : 2;
    const rb = b.isUserPreferred ? 0 : b.isPlatformDefault ? 1 : 2;
    if (ra !== rb) return ra - rb;
    return a.displayName.localeCompare(b.displayName);
  });
}

export async function loadCatalog(anna: AnnaRuntime): Promise<Catalog> {
  const [gen, edit] = await Promise.all([
    anna.llm.catalog({ serviceType: "image_gen" }),
    anna.llm.catalog({ serviceType: "image_edit" }),
  ]);
  const models = mergeByModelName(gen.models ?? [], edit.models ?? []);
  return { models, quota: { remainingCU: Number(gen.quota?.remainingCU ?? 0) }, fetchedAt: Date.now() };
}

export function resolveGenModel(models: ImageModel[], modelName: string | null): ImageModel | null {
  const gens = models.filter((m) => m.canGenerate);
  if (!gens.length) return null;
  return (
    (modelName && gens.find((m) => m.modelName === modelName)) ||
    gens.find((m) => m.isUserPreferred) ||
    gens.find((m) => m.isPlatformDefault) ||
    gens[0]
  );
}

/** The mask-capable model the region-repaint tool edits with. */
export function resolveEditModel(models: ImageModel[]): ImageModel | null {
  const edits = models.filter((m) => m.canEdit && capabilityRules(m).maskEnabled);
  return edits.find((m) => m.isUserPreferred) ?? edits.find((m) => m.isPlatformDefault) ?? edits[0] ?? null;
}

// ---- capability rules ------------------------------------------------------

export interface CapabilityRules {
  sizeInput: "size" | "aspect_ratio" | "both" | "none";
  sizeValues: string[];
  sizeDefault: string | null;
  customSize: CustomSizeRule | null;
  aspectValues: string[];
  aspectDefault: string | null;
  nMin: number;
  nMax: number;
  resolution: Extract<OptionSpec, { type: "select" }> | null;
  quality: Extract<OptionSpec, { type: "select" }> | null;
  outputFormats: string[];
  outputFormatDefault: string | null;
  webSearch: boolean;
  thinkingLevel: Extract<OptionSpec, { type: "select" }> | null;
  /** Catalogue-declared extra knobs rendered generically. */
  knobs: Record<string, OptionSpec>;
  refsEnabled: boolean;
  maxReferenceImages: number;
  maskEnabled: boolean;
}

export function capabilityRules(model: ImageModel | null | undefined): CapabilityRules {
  const c = model?.capabilities;
  const o = c?.options ?? {};
  const size = o.size?.type === "size" ? o.size : null;
  const aspect = o.aspect_ratio?.type === "select" ? o.aspect_ratio : null;
  const n = o.n?.type === "range" ? o.n : null;
  const resolution = o.resolution?.type === "select" ? o.resolution : null;
  const quality = o.quality?.type === "select" ? o.quality : null;
  const outputFormat = o.output_format?.type === "select" ? o.output_format : null;
  const thinking = o.thinking_level?.type === "select" ? o.thinking_level : null;
  const knobs: Record<string, OptionSpec> = {};
  for (const [k, spec] of Object.entries(o)) {
    if (!FIRST_CLASS_KEYS.has(k)) knobs[k] = spec;
  }
  const edit = c?.edit;
  const sizeInput = c?.sizeInput ?? (size ? "size" : aspect ? "aspect_ratio" : "none");
  return {
    sizeInput,
    sizeValues: size?.values ?? [],
    sizeDefault: size?.default ?? null,
    customSize: size?.custom ?? null,
    aspectValues: aspect?.values ?? [],
    aspectDefault: aspect?.default ?? null,
    nMin: n?.min ?? 1,
    nMax: n?.max ?? 1,
    resolution,
    quality,
    outputFormats: outputFormat?.values ?? [],
    outputFormatDefault: outputFormat?.default ?? null,
    webSearch: o.enable_web_search?.type === "boolean",
    thinkingLevel: thinking,
    knobs,
    refsEnabled: Boolean(edit?.referenceImages),
    maxReferenceImages: edit?.referenceImages ? (edit.maxReferenceImages ?? 1) : 0,
    maskEnabled: Boolean(edit?.mask),
  };
}

/** The default request params implied by a model's catalogue entry. */
export function defaultParams(model: ImageModel): Record<string, unknown> {
  const rules = capabilityRules(model);
  const params: Record<string, unknown> = {};
  if (rules.resolution?.default) params.resolution = rules.resolution.default;
  if (rules.quality?.default) params.quality = rules.quality.default;
  if (rules.outputFormatDefault) params.output_format = rules.outputFormatDefault;
  if (rules.thinkingLevel?.default) params.thinking_level = rules.thinkingLevel.default;
  if (rules.webSearch) params.enable_web_search = false;
  return params;
}

// ---- CU estimate -----------------------------------------------------------

export function estimateCUPerImage(
  m: ImageModel,
  req: { size?: string; params: Record<string, unknown> },
): { cu: number; exact: boolean } {
  const p = m.pricing;
  let cu = p.cuPerImage;
  let exact = true;
  if (p.cuByResolution && req.params.resolution != null) {
    const hit = p.cuByResolution[String(req.params.resolution)];
    if (hit != null) cu = hit;
    else exact = false;
  } else if (p.cuBySizeQuality) {
    const q = String(
      req.params.quality ??
        (m.capabilities.options.quality as { default?: string } | undefined)?.default ??
        "high",
    );
    const row = req.size ? p.cuBySizeQuality[req.size] : undefined;
    if (row?.[q] != null) cu = row[q];
    else exact = false; // a custom size not present in the price table → "≈"
  } else if (p.cuByMaxPixels && req.size) {
    const [w, h] = req.size.split(/[x×]/i).map(Number);
    const tier = [...p.cuByMaxPixels].sort((a, b) => a.maxPixels - b.maxPixels).find((t) => w * h <= t.maxPixels);
    if (tier) cu = tier.cu;
    else exact = false;
  }
  for (const [k, v] of Object.entries(p.surcharges ?? {})) {
    if (k === "enable_web_search" && req.params.enable_web_search) cu += v;
    if (k === "thinking_level=high" && req.params.thinking_level === "high") cu += v;
  }
  return { cu, exact };
}
