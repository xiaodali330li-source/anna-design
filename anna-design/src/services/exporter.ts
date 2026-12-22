// Exporters: a flat PNG, and a layered PSD (one layer per design layer).
//
// Both share the same drawing math so the PSD layers line up exactly with the
// PNG and with the on-screen canvas:
//   point(p) = translate(x, y) · rotate(rotation) · scale(scaleX, scaleY) · p
// with `p` in the layer's intrinsic box (0,0)–(width,height).

import { writePsdUint8Array, type Layer as PsdLayer, type Psd } from "ag-psd";
import { DesignDoc, Layer, isImage, isRect, isText } from "../types";
import { preloadDocImages } from "./images";

const TEXT_LINE_HEIGHT = 1.2; // must match CanvasStage's Konva.Text `lineHeight`

function applyTransform(ctx: CanvasRenderingContext2D, layer: Layer): void {
  ctx.translate(layer.x, layer.y);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  ctx.scale(layer.scaleX, layer.scaleY);
}

function roundRectPath(ctx: CanvasRenderingContext2D, w: number, h: number, r: number): void {
  const radius = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(radius, 0);
  ctx.lineTo(w - radius, 0);
  ctx.quadraticCurveTo(w, 0, w, radius);
  ctx.lineTo(w, h - radius);
  ctx.quadraticCurveTo(w, h, w - radius, h);
  ctx.lineTo(radius, h);
  ctx.quadraticCurveTo(0, h, 0, h - radius);
  ctx.lineTo(0, radius);
  ctx.quadraticCurveTo(0, 0, radius, 0);
  ctx.closePath();
}

/** Draw a layer's content at its intrinsic size, in local (0,0) space. */
function drawLayerContent(
  ctx: CanvasRenderingContext2D,
  layer: Layer,
  img: HTMLImageElement | undefined,
): void {
  if (isImage(layer)) {
    if (img) ctx.drawImage(img, 0, 0, layer.width, layer.height);
    return;
  }
  if (isRect(layer)) {
    ctx.fillStyle = layer.fill;
    if (layer.cornerRadius > 0) {
      roundRectPath(ctx, layer.width, layer.height, layer.cornerRadius);
      ctx.fill();
    } else {
      ctx.fillRect(0, 0, layer.width, layer.height);
    }
    return;
  }
  if (isText(layer)) {
    ctx.fillStyle = layer.fill;
    ctx.font = `${layer.fontSize}px ${layer.fontFamily}`;
    ctx.textBaseline = "top";
    ctx.textAlign = layer.align;
    const tx = layer.align === "center" ? layer.width / 2 : layer.align === "right" ? layer.width : 0;
    const lines = layer.text.split("\n");
    lines.forEach((line, i) => ctx.fillText(line, tx, i * layer.fontSize * TEXT_LINE_HEIGHT));
    return;
  }
}

/** Flatten the whole document onto one canvas. */
export async function renderDocCanvas(doc: DesignDoc, pixelRatio = 1): Promise<HTMLCanvasElement> {
  const images = await preloadDocImages(doc);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(doc.width * pixelRatio));
  canvas.height = Math.max(1, Math.round(doc.height * pixelRatio));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  ctx.scale(pixelRatio, pixelRatio);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  if (doc.background && doc.background !== "transparent") {
    ctx.fillStyle = doc.background;
    ctx.fillRect(0, 0, doc.width, doc.height);
  }
  for (const layer of doc.layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    ctx.save();
    ctx.globalAlpha = layer.opacity;
    applyTransform(ctx, layer);
    drawLayerContent(ctx, layer, isImage(layer) ? images.get(layer.src) : undefined);
    ctx.restore();
  }
  return canvas;
}

/** Render one layer's transformed content cropped to its bounding box. */
function renderLayerCanvas(
  layer: Layer,
  img: HTMLImageElement | undefined,
): { canvas: HTMLCanvasElement; left: number; top: number } {
  const rad = (layer.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const w = layer.width * layer.scaleX;
  const h = layer.height * layer.scaleY;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [cx, cy] of [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ]) {
    const px = cx * cos - cy * sin + layer.x;
    const py = cx * sin + cy * cos + layer.y;
    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    maxX = Math.max(maxX, px);
    maxY = Math.max(maxY, py);
  }
  const left = Math.floor(minX);
  const top = Math.floor(minY);
  const width = Math.max(1, Math.ceil(maxX) - left);
  const height = Math.max(1, Math.ceil(maxY) - top);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.translate(-left, -top);
  applyTransform(ctx, layer);
  drawLayerContent(ctx, layer, img);
  return { canvas, left, top };
}

function toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Export failed"))), type);
  });
}

export async function exportPng(doc: DesignDoc, pixelRatio = 2): Promise<Blob> {
  const canvas = await renderDocCanvas(doc, pixelRatio);
  return toBlob(canvas, "image/png");
}

export async function exportPsd(doc: DesignDoc): Promise<Blob> {
  const images = await preloadDocImages(doc);
  const children: PsdLayer[] = [];

  // A colored canvas background becomes the bottom PSD layer.
  if (doc.background && doc.background !== "transparent") {
    const bg = document.createElement("canvas");
    bg.width = doc.width;
    bg.height = doc.height;
    const ctx = bg.getContext("2d");
    if (ctx) {
      ctx.fillStyle = doc.background;
      ctx.fillRect(0, 0, doc.width, doc.height);
      children.push({ name: "Background", canvas: bg, left: 0, top: 0 });
    }
  }

  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    const img = isImage(layer) ? images.get(layer.src) : undefined;
    if (isImage(layer) && !img) continue; // skip layers whose bytes never loaded
    const { canvas, left, top } = renderLayerCanvas(layer, img);
    children.push({
      name: layer.name,
      canvas,
      left,
      top,
      opacity: layer.opacity, // ag-psd expects 0..1
    });
  }

  const composite = await renderDocCanvas(doc, 1);
  const psd: Psd = {
    width: doc.width,
    height: doc.height,
    canvas: composite,
    children,
  };
  const bytes = writePsdUint8Array(psd, { generateThumbnail: true, noBackground: true });
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Blob([buffer], { type: "image/vnd.adobe.photoshop" });
}
