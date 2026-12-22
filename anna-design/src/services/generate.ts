// Generation: turn the parameter bar's model + settings into a platform job
// and hand back the resulting images so the canvas can host them as layers.

import { getAnna } from "./annaRuntime";
import { capabilityRules } from "./catalog";
import { genId } from "../utils/id";
import type { GenerateArgs, ImageModel } from "../types";

export interface GenRequest {
  prompt: string;
  n: number;
  size: string | null;
  aspectRatio: string | null;
  params: Record<string, unknown>;
}

export interface GeneratedImage {
  url: string;
  width: number;
  height: number;
}

function prune(params: Record<string, unknown>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Every request key is justified by the selected model's capabilities. */
export function buildGenerateArgs(model: ImageModel, req: GenRequest, key: string): GenerateArgs {
  const rules = capabilityRules(model);
  const args: GenerateArgs = {
    prompt: req.prompt,
    n: Math.min(Math.max(req.n, rules.nMin), rules.nMax),
    fit: "nearest",
    model: model.modelName,
    clientTag: key,
    idempotencyKey: `${key}:1`,
  };
  if (rules.sizeInput === "size" || rules.sizeInput === "both") {
    if (req.size) args.size = req.size;
  }
  if (rules.sizeInput === "aspect_ratio" || rules.sizeInput === "both") {
    if (req.aspectRatio) args.aspect_ratio = req.aspectRatio;
  }
  const params = prune(req.params);
  if (params) args.params = params;
  return args;
}

/**
 * Submit one job and wait for it. `generateAsync` mints the job (and its
 * estimated cost) immediately; the following `generateAwait` replays the same
 * request, so the idempotency key is shared between the two calls.
 */
export async function generateImages(model: ImageModel, req: GenRequest): Promise<GeneratedImage[]> {
  const anna = getAnna();
  if (!anna) throw new Error("Not connected to the Anna host.");
  const key = genId("gen");
  const args = buildGenerateArgs(model, req, key);
  await anna.image.generateAsync(args);
  const job = await anna.image.generateAwait(args);
  if (job.state === "failed" || job.state === "cancelled" || job.state === "expired") {
    throw new Error(job.error?.message || `Generation ${job.state}.`);
  }
  const images = job.result?.images ?? [];
  const out: GeneratedImage[] = [];
  for (const im of images) {
    let url = im.url;
    if (!url && im.r2Key) {
      const signed = await anna.image.resign({ r2Keys: [im.r2Key] }).catch(() => null);
      url = signed?.urls?.[0]?.url ?? null;
    }
    if (url) out.push({ url, width: im.width, height: im.height });
  }
  if (!out.length) throw new Error("The model returned no image.");
  return out;
}
