// Region repaint: the platform's edit model redraws the part of a bitmap the
// user painted (设计方案 §5.6).
//
// The mask follows anna-image's convention — painted area TRANSPARENT, keep
// area opaque black. Both the bitmap and the mask are uploaded to Anna files
// first, because the platform fetches them over https instead of receiving
// bytes through the host bridge.

import { genId } from "../utils/id";
import type { EditArgs, ImageModel } from "../types";
import { getAnna } from "./annaRuntime";
import { getDownloadUrl, putBlob } from "./files";

/**
 * Lifetime of the presigned URLs handed to the platform, in seconds. The
 * platform caps this at an hour, which comfortably outlives a queued job.
 */
export const PRESIGN_TTL = 3600;

/** Painted area → transparent, untouched area → opaque black. */
export function editMaskPng(mask: HTMLCanvasElement): Promise<Blob> {
  const out = document.createElement("canvas");
  out.width = mask.width;
  out.height = mask.height;
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("Could not create the mask canvas");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, out.width, out.height);
  // Punch the painted strokes out of the black field.
  ctx.globalCompositeOperation = "destination-out";
  ctx.drawImage(mask, 0, 0);
  return new Promise<Blob>((resolve, reject) =>
    out.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode the mask"))), "image/png"),
  );
}

export interface RepaintInput {
  model: ImageModel;
  /** https URL of the bitmap being edited. */
  imageUrl: string;
  prompt: string;
  mask: Blob;
  /** APS path for the mask; rewritten on every run, so it never accumulates. */
  maskPath: string;
}

export interface RepaintResult {
  url: string;
  width: number;
  height: number;
}

/**
 * Submit one edit job and wait for it. `editAsync` mints the job (and its
 * estimated cost) immediately; the following `editAwait` replays the same
 * request, so the idempotency key is shared between the two calls.
 */
export async function repaintRegion(input: RepaintInput): Promise<RepaintResult> {
  const anna = getAnna();
  if (!anna) throw new Error("Not connected to the Anna host.");

  await putBlob(input.maskPath, input.mask);
  const key = genId("repaint");
  const args: EditArgs = {
    image_url: input.imageUrl,
    prompt: input.prompt,
    mask_url: await getDownloadUrl(input.maskPath, PRESIGN_TTL),
    n: 1,
    fit: "nearest",
    model: input.model.modelName,
    clientTag: key,
    idempotencyKey: `${key}:1`,
  };
  await anna.image.editAsync(args);
  const job = await anna.image.editAwait(args);
  if (job.state !== "succeeded") throw new Error(job.error?.message || `Repaint ${job.state}.`);
  const image = job.result?.images?.[0];
  if (!image) throw new Error("The model returned no image.");
  let url = image.url;
  if (!url && image.r2Key) {
    const signed = await anna.image.resign({ r2Keys: [image.r2Key] }).catch(() => null);
    url = signed?.urls?.[0]?.url ?? null;
  }
  if (!url) throw new Error("The model returned no image.");
  return { url, width: image.width, height: image.height };
}
