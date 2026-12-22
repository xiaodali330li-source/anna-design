// All side effects and document mutations funnel through here. Components
// dispatch actions; nothing else touches the store's document directly.

import {
  BaseLayer,
  DesignDoc,
  ImageLayer,
  Layer,
  RectLayer,
  TextLayer,
  ViewState,
  cloneDoc,
  makeDoc,
} from "../types";
import { genId } from "../utils/id";
import { getState, setState, ToastTone } from "./store";
import { loadDoc, loadLibrary, saveDoc, deleteDoc } from "../services/persist";
import {
  deleteMaterialBytes,
  fetchImageBlob,
  loadMaterialsIndex,
  materialUrl as resolveMaterialUrl,
  newMaterialId,
  putMaterialBytes,
  saveMaterialsIndex,
} from "../services/materials";
import { getLoadedImage, loadImage } from "../services/images";
import { removeBackground } from "../services/matting";
import { upscaleImage } from "../services/upscale";
import { vectorizeToSvg } from "../services/vectorize";
import { inpaintRegion } from "../services/inpaint";
import { remoteInpaint, remoteInpaintConfigured } from "../services/remoteInpaint";
import { beginErase, currentErase, endErase, eraseHasContent } from "../services/eraseSession";
import { errorMessage, getAnna } from "../services/annaRuntime";
import { capabilityRules, defaultParams, loadCatalog, resolveEditModel, resolveGenModel } from "../services/catalog";
import { generateImages } from "../services/generate";
import { editMaskPng, PRESIGN_TTL, repaintRegion } from "../services/repaint";
import { blobFromUrl, getDownloadUrl, putBlob } from "../services/files";
import { askAgent } from "../services/agent";
import { AgentAction, AgentMessage, AgentStep, ImageModel, MATERIAL_DEFAULT_CATEGORY, Material } from "../types";

const HISTORY_LIMIT = 60;

let toastSeq = 0;
export function toast(text: string, tone: ToastTone = "info"): void {
  setState({ toast: { id: ++toastSeq, text, tone } });
}
export function clearToast(): void {
  setState({ toast: null });
}

export function select(id: string | null): void {
  // Moving off the layer being erased would strand its mask with no controls.
  const e = getState().erase;
  if (e && id !== e.layerId) cancelErase();
  setState({ selectedId: id });
}

export function setView(view: ViewState): void {
  setState({ view });
}

// ---- history ---------------------------------------------------------------

export function snapshot(): DesignDoc {
  return cloneDoc(getState().doc);
}

function commit(before: DesignDoc, next: DesignDoc): void {
  const s = getState();
  const past = [...s.past, before].slice(-HISTORY_LIMIT);
  setState({ doc: { ...next, updatedAt: new Date().toISOString() }, past, future: [], dirty: true });
}

/** Mutate the document, recording one undo step. */
export function update(fn: (doc: DesignDoc) => void): void {
  const before = snapshot();
  const next = cloneDoc(before);
  fn(next);
  commit(before, next);
}

/** Commit a change whose "before" snapshot was taken at gesture start. */
export function commitFrom(before: DesignDoc, fn: (doc: DesignDoc) => void): void {
  const next = cloneDoc(getState().doc);
  fn(next);
  commit(before, next);
}

export function undo(): void {
  const s = getState();
  if (!s.past.length) return;
  const past = s.past.slice();
  const prev = past.pop()!;
  setState({ doc: prev, past, future: [cloneDoc(s.doc), ...s.future].slice(0, HISTORY_LIMIT), dirty: true });
}

export function redo(): void {
  const s = getState();
  if (!s.future.length) return;
  const future = s.future.slice();
  const next = future.shift()!;
  setState({ doc: next, past: [...s.past, cloneDoc(s.doc)].slice(-HISTORY_LIMIT), future, dirty: true });
}

// ---- layers ----------------------------------------------------------------

export function addImageLayer(
  src: string,
  natural: { w: number; h: number },
  assetPath?: string,
  name = "Image",
): void {
  const id = genId("L");
  update((doc) => {
    const scale = Math.min(1, (doc.width * 0.82) / natural.w, (doc.height * 0.82) / natural.h);
    const layer: ImageLayer = {
      id,
      type: "image",
      name,
      visible: true,
      locked: false,
      opacity: 1,
      x: (doc.width - natural.w * scale) / 2,
      y: (doc.height - natural.h * scale) / 2,
      width: natural.w,
      height: natural.h,
      scaleX: scale,
      scaleY: scale,
      rotation: 0,
      src,
      assetPath,
    };
    doc.layers.push(layer);
  });
  select(id);
}

/** Drop a bundled style preset onto the canvas as an image layer. */
export async function addStylePreset(url: string, name: string): Promise<void> {
  try {
    const img = await loadImage(url);
    addImageLayer(url, { w: img.naturalWidth, h: img.naturalHeight }, undefined, name);
  } catch (e) {
    toast(errorMessage(e), "error");
  }
}

export function addRectLayer(fill = "#7c5cff", overrides: Partial<RectLayer> = {}): void {
  const id = genId("L");
  update((doc) => {
    const w = Math.max(1, Math.round(overrides.width ?? doc.width * 0.4));
    const h = Math.max(1, Math.round(overrides.height ?? doc.height * 0.4));
    const layer: RectLayer = {
      id,
      type: "rect",
      name: "Rectangle",
      visible: true,
      locked: false,
      opacity: 1,
      x: overrides.x ?? (doc.width - w) / 2,
      y: overrides.y ?? (doc.height - h) / 2,
      width: w,
      height: h,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      fill,
      cornerRadius: 0,
    };
    Object.assign(layer, overrides);
    layer.id = id;
    layer.type = "rect";
    doc.layers.push(layer);
  });
  select(id);
}

export function addTextLayer(text = "Double-click to edit", overrides: Partial<TextLayer> = {}): void {
  const id = genId("L");
  update((doc) => {
    const fontSize = Math.max(1, Math.round(overrides.fontSize ?? doc.height / 12));
    const layer: TextLayer = {
      id,
      type: "text",
      name: "Text",
      visible: true,
      locked: false,
      opacity: 1,
      x: overrides.x ?? Math.round(doc.width * 0.1),
      y: overrides.y ?? Math.round(doc.height * 0.42),
      width: overrides.width ?? Math.max(1, Math.round(fontSize * 0.6 * text.length)),
      height: overrides.height ?? Math.round(fontSize * 1.2),
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      text,
      fontFamily: "Inter, system-ui, sans-serif",
      fontSize,
      fill: "#1c1a24",
      align: "left",
    };
    Object.assign(layer, overrides);
    layer.id = id;
    layer.type = "text";
    doc.layers.push(layer);
  });
  select(id);
}

export function patchLayer(id: string, patch: Partial<BaseLayer>): void {
  update((doc) => {
    const l = doc.layers.find((x) => x.id === id);
    if (l) Object.assign(l, patch);
  });
}

export function patchLayerLive(id: string, patch: Partial<BaseLayer>): void {
  const next = cloneDoc(getState().doc);
  const l = next.layers.find((x) => x.id === id);
  if (l) Object.assign(l, patch);
  setState({ doc: next, dirty: true });
}

export function patchLayerProps(id: string, patch: Partial<RectLayer> & Partial<TextLayer>): void {
  update((doc) => {
    const l = doc.layers.find((x) => x.id === id);
    if (l) Object.assign(l, patch);
  });
}

export function deleteLayer(id: string): void {
  update((doc) => {
    doc.layers = doc.layers.filter((l) => l.id !== id);
  });
  if (getState().selectedId === id) select(null);
}

export function duplicateLayer(id: string): void {
  const newId = genId("L");
  update((doc) => {
    const idx = doc.layers.findIndex((l) => l.id === id);
    if (idx < 0) return;
    const src = doc.layers[idx];
    const dup = structuredClone(src) as Layer;
    dup.id = newId;
    dup.name = `${src.name} copy`;
    dup.x += 24;
    dup.y += 24;
    doc.layers.splice(idx + 1, 0, dup);
  });
  select(newId);
}

// ---- layer clipboard -------------------------------------------------------
//
// An in-memory clipboard for whole layers (⌘C / ⌘V). It is deliberately not
// persisted: it only ever feeds a document edit.

let layerClipboard: Layer | null = null;

export function copySelectedLayer(): void {
  const id = getState().selectedId;
  if (!id) return;
  const layer = getState().doc.layers.find((l) => l.id === id);
  if (!layer) return;
  layerClipboard = structuredClone(layer) as Layer;
}

/** Paste the copied layer; returns whether anything was pasted. */
export function pasteLayer(): boolean {
  if (!layerClipboard) return false;
  const dup = structuredClone(layerClipboard) as Layer;
  dup.id = genId("L");
  dup.x += 24;
  dup.y += 24;
  // Advance the clipboard so repeated pastes cascade instead of stacking.
  layerClipboard.x = dup.x;
  layerClipboard.y = dup.y;
  update((doc) => {
    doc.layers.push(dup);
  });
  select(dup.id);
  return true;
}

/** Move a layer up (+1) or down (-1) in the stack. */
export function moveLayer(id: string, delta: number): void {
  update((doc) => {
    const idx = doc.layers.findIndex((l) => l.id === id);
    if (idx < 0) return;
    const to = Math.min(doc.layers.length - 1, Math.max(0, idx + delta));
    if (to === idx) return;
    const [l] = doc.layers.splice(idx, 1);
    doc.layers.splice(to, 0, l);
  });
}

export function toggleVisible(id: string): void {
  update((doc) => {
    const l = doc.layers.find((x) => x.id === id);
    if (l) l.visible = !l.visible;
  });
}

export function toggleLock(id: string): void {
  update((doc) => {
    const l = doc.layers.find((x) => x.id === id);
    if (l) l.locked = !l.locked;
  });
}

export function renameLayer(id: string, name: string): void {
  update((doc) => {
    const l = doc.layers.find((x) => x.id === id);
    if (l) l.name = name;
  });
}

export function setDocMeta(patch: Partial<Pick<DesignDoc, "name" | "width" | "height" | "background">>): void {
  update((doc) => {
    Object.assign(doc, patch);
  });
}

// ---- documents -------------------------------------------------------------

export function newDoc(): void {
  setState({ doc: makeDoc(), past: [], future: [], selectedId: null, dirty: false, showLibrary: false });
}

export function openLibrary(): void {
  setState({ showLibrary: true });
  void refreshLibrary();
}
export function closeLibrary(): void {
  setState({ showLibrary: false });
}

export async function refreshLibrary(): Promise<void> {
  try {
    const library = await loadLibrary();
    setState({ library });
  } catch (e) {
    toast(errorMessage(e), "error");
  }
}

export async function saveCurrent(): Promise<void> {
  setState({ saving: true });
  try {
    const current = getState().doc;
    const stored = await saveDoc(current);
    setState(getState().doc === current ? { doc: stored, saving: false, dirty: false } : { saving: false });
    toast("Saved to your library", "success");
  } catch (e) {
    setState({ saving: false });
    toast(errorMessage(e), "error");
  }
}

export async function openDoc(docId: string): Promise<void> {
  try {
    const doc = await loadDoc(docId);
    setState({ doc, past: [], future: [], selectedId: null, dirty: false, showLibrary: false });
    fitView();
  } catch (e) {
    toast(errorMessage(e), "error");
  }
}

export async function deleteDocument(docId: string): Promise<void> {
  try {
    await deleteDoc(docId);
    await refreshLibrary();
    toast("Document deleted", "success");
  } catch (e) {
    toast(errorMessage(e), "error");
  }
}

// ---- materials library -----------------------------------------------------

async function persistMaterials(list: Material[]): Promise<void> {
  setState({ materials: list });
  await saveMaterialsIndex(list);
}

export function openMaterials(): void {
  setState({ showMaterials: true });
  void refreshMaterials();
}
export function closeMaterials(): void {
  setState({ showMaterials: false });
}

export function setMaterialFilter(value: string): void {
  setState({ materialFilter: value });
}
export function setMaterialQuery(value: string): void {
  setState({ materialQuery: value });
}

export async function refreshMaterials(): Promise<void> {
  setState({ materialsLoading: true });
  try {
    const materials = await loadMaterialsIndex();
    setState({ materials, materialsLoading: false });
  } catch (e) {
    setState({ materialsLoading: false });
    toast(errorMessage(e), "error");
  }
}

/** A signed URL for one material's thumbnail (resolved on demand). */
export async function materialUrl(material: Material): Promise<string> {
  return resolveMaterialUrl(material.assetPath);
}

function categoryForUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || MATERIAL_DEFAULT_CATEGORY;
  } catch {
    return MATERIAL_DEFAULT_CATEGORY;
  }
}

/** Upload an image blob and record it in the library index. */
export async function importMaterialBlob(blob: Blob, name?: string, category?: string): Promise<void> {
  try {
    if (!blob.type.startsWith("image/")) throw new Error("That file is not an image");
    const bitmap = await createImageBitmap(blob);
    const width = bitmap.width;
    const height = bitmap.height;
    bitmap.close();
    const id = newMaterialId();
    const assetPath = await putMaterialBytes(id, blob);
    const material: Material = {
      id,
      name: name?.trim() || `Image ${width}×${height}`,
      category: category?.trim() || MATERIAL_DEFAULT_CATEGORY,
      assetPath,
      width,
      height,
      addedAt: new Date().toISOString(),
    };
    await persistMaterials([material, ...getState().materials]);
    toast("Saved to your image library", "success");
  } catch (e) {
    toast(errorMessage(e), "error");
  }
}

export async function importMaterialFile(file: File, category?: string): Promise<void> {
  const name = file.name.replace(/\.[^.]+$/, "");
  await importMaterialBlob(file, name, category);
}

/** Import straight from a web URL. Needs the remote host to allow CORS. */
export async function importMaterialUrl(url: string, category?: string): Promise<void> {
  const trimmed = url.trim();
  if (!trimmed) return;
  try {
    const blob = await fetchImageBlob(trimmed);
    if (!blob.type.startsWith("image/")) throw new Error("That URL did not return an image");
    const tail = trimmed.split("/").pop()?.split("?")[0] ?? "";
    const name = decodeURIComponent(tail).replace(/\.[^.]+$/, "");
    await importMaterialBlob(blob, name || undefined, category?.trim() || categoryForUrl(trimmed));
  } catch (e) {
    toast(`${errorMessage(e)} — try uploading the file instead.`, "error");
  }
}

/** Save an existing image layer into the library. */
export async function saveImageLayerToMaterials(layerId: string): Promise<void> {
  const layer = getState().doc.layers.find((l) => l.id === layerId);
  if (!layer || layer.type !== "image") {
    toast("Select an image layer first", "error");
    return;
  }
  try {
    const blob = await fetchImageBlob(layer.src);
    await importMaterialBlob(blob, layer.name);
  } catch (e) {
    toast(errorMessage(e), "error");
  }
}

/**
 * Cut the subject out of an image layer, replacing it in place. The work
 * happens locally (u2netp on WebAssembly), so this needs no platform service.
 * The new bytes have no `assetPath`, so the next save uploads them.
 */
export async function removeBackgroundFromLayer(layerId: string): Promise<void> {
  const layer = getState().doc.layers.find((l) => l.id === layerId);
  if (!layer || layer.type !== "image") {
    toast("Select an image layer first", "error");
    return;
  }
  if (getState().matting) return;
  setState({ matting: true });
  try {
    const img = await loadImage(layer.src);
    const blob = await removeBackground(img);
    const url = URL.createObjectURL(blob);
    // Decode before the state change: the canvas only draws a layer whose
    // bitmap is already cached.
    await loadImage(url);
    update((doc) => {
      const l = doc.layers.find((x) => x.id === layerId);
      if (!l || l.type !== "image") return;
      l.src = url;
      l.assetPath = undefined;
      if (!/ cutout$/.test(l.name)) l.name = `${l.name} cutout`;
    });
    toast("Background removed", "success");
  } catch (e) {
    toast(errorMessage(e), "error");
  } finally {
    setState({ matting: false });
  }
}

/**
 * Replace an image layer's bitmap with freshly computed bytes, in place. The
 * new bytes have no `assetPath`, so the next save uploads them.
 */
async function replaceLayerImage(layerId: string, blob: Blob, suffix: string): Promise<void> {
  const url = URL.createObjectURL(blob);
  // Decode before the state change: the canvas only draws a layer whose bitmap
  // is already cached.
  await loadImage(url);
  update((doc) => {
    const l = doc.layers.find((x) => x.id === layerId);
    if (!l || l.type !== "image") return;
    l.src = url;
    l.assetPath = undefined;
    if (suffix && !l.name.endsWith(suffix)) l.name = `${l.name}${suffix}`;
  });
}

/**
 * Enlarge an image layer with a local Lanczos resample (no model, no network),
 * replacing it in place. The factor is a request: memory ceilings may cap it,
 * and the toast reports the size actually produced.
 */
export async function upscaleLayer(layerId: string, factor = 2): Promise<void> {
  const layer = getState().doc.layers.find((l) => l.id === layerId);
  if (!layer || layer.type !== "image") {
    toast("Select an image layer first", "error");
    return;
  }
  if (getState().upscaling) return;
  setState({ upscaling: true });
  try {
    const img = await loadImage(layer.src);
    const result = await upscaleImage(img, factor);
    await replaceLayerImage(layerId, result.blob, " upscaled");
    toast(`Upscaled to ${result.width}×${result.height}`, "success");
  } catch (e) {
    toast(errorMessage(e), "error");
  } finally {
    setState({ upscaling: false });
  }
}

/**
 * Trace an image layer into a flat-colour SVG and drop it on the canvas as a
 * new layer, leaving the original for comparison. Pure TypeScript, offline.
 */
export async function vectorizeLayer(layerId: string): Promise<void> {
  const layer = getState().doc.layers.find((l) => l.id === layerId);
  if (!layer || layer.type !== "image") {
    toast("Select an image layer first", "error");
    return;
  }
  if (getState().vectorizing) return;
  setState({ vectorizing: true });
  try {
    const img = await loadImage(layer.src);
    const svg = vectorizeToSvg(img);
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const decoded = await loadImage(url);
    const w = decoded.naturalWidth || img.naturalWidth;
    const h = decoded.naturalHeight || img.naturalHeight;
    addImageLayer(url, { w, h }, undefined, `${layer.name} vector`);
    toast("Vectorised into an SVG layer", "success");
  } catch (e) {
    toast(errorMessage(e), "error");
  } finally {
    setState({ vectorizing: false });
  }
}

// ---- erase -----------------------------------------------------------------
//
// The user paints a mask on the canvas (see components/CanvasStage.tsx); the
// mask lives in services/eraseSession.ts. Applying runs a local multi-scale
// inpaint, so it needs no platform service.

export function startErase(layerId: string): void {
  const layer = getState().doc.layers.find((l) => l.id === layerId);
  if (!layer || layer.type !== "image") {
    toast("Select an image layer first", "error");
    return;
  }
  const img = getLoadedImage(layer.src);
  beginErase(layerId, img?.naturalWidth || layer.width, img?.naturalHeight || layer.height);
  setState({ erase: { layerId, brush: 48, mode: "erase" } });
}

export function setEraseBrush(brush: number): void {
  const e = getState().erase;
  if (!e) return;
  setState({ erase: { ...e, brush } });
}

export function cancelErase(): void {
  endErase();
  setState({ erase: null, repaintPrompt: "" });
}

/**
 * Prefer the GPU erase service when one is configured, but never let the tool
 * depend on it: any failure degrades to the on-device inpainter.
 */
async function eraseWithFallback(img: HTMLImageElement, mask: HTMLCanvasElement): Promise<Blob> {
  if (!remoteInpaintConfigured()) return inpaintRegion(img, mask);
  try {
    return await remoteInpaint(img, mask);
  } catch (e) {
    toast(`Cloud erase unavailable (${errorMessage(e)}) — using on-device`, "info");
    return inpaintRegion(img, mask);
  }
}

export async function applyErase(): Promise<void> {
  const e = getState().erase;
  if (!e) return;
  const session = currentErase();
  if (!session || session.layerId !== e.layerId || !eraseHasContent()) {
    toast("Paint the area to erase first", "info");
    return;
  }
  const layer = getState().doc.layers.find((l) => l.id === e.layerId);
  if (!layer || layer.type !== "image") {
    cancelErase();
    return;
  }
  try {
    const img = await loadImage(layer.src);
    const blob = await eraseWithFallback(img, session.mask);
    cancelErase();
    await replaceLayerImage(e.layerId, blob, " erased");
    toast("Erased", "success");
  } catch (err) {
    toast(errorMessage(err), "error");
  }
}

// ---- region repaint --------------------------------------------------------
//
// The same brush paints a mask, but instead of erasing locally the mask travels
// to a platform edit model (`anna.image.editAsync`), which redraws only the
// painted region from a text prompt. Unlike erase this needs the host and costs
// CU, so the model and URLs are resolved at apply time.

/** Arm the repaint brush on a layer; reuses the erase mask canvas. */
export function startRepaint(layerId: string): void {
  const layer = getState().doc.layers.find((l) => l.id === layerId);
  if (!layer || layer.type !== "image") {
    toast("Select an image layer first", "error");
    return;
  }
  const img = getLoadedImage(layer.src);
  beginErase(layerId, img?.naturalWidth || layer.width, img?.naturalHeight || layer.height);
  setState({ erase: { layerId, brush: 48, mode: "repaint" } });
}

export function setRepaintPrompt(value: string): void {
  setState({ repaintPrompt: value });
}

/**
 * The platform fetches the source bitmap over https, so a volatile blob URL has
 * to be uploaded first; a persisted layer can just be re-signed.
 */
async function resolveRepaintImageUrl(layer: ImageLayer, path: string): Promise<string> {
  if (layer.assetPath) return getDownloadUrl(layer.assetPath, PRESIGN_TTL);
  const blob = await blobFromUrl(layer.src);
  await putBlob(path, blob);
  return getDownloadUrl(path, PRESIGN_TTL);
}

export async function applyRepaint(): Promise<void> {
  const e = getState().erase;
  if (!e || e.mode !== "repaint") return;
  const session = currentErase();
  if (!session || session.layerId !== e.layerId || !eraseHasContent()) {
    toast("Paint the area to repaint first", "info");
    return;
  }
  const layer = getState().doc.layers.find((l) => l.id === e.layerId);
  if (!layer || layer.type !== "image") {
    cancelErase();
    return;
  }
  const prompt = getState().repaintPrompt.trim();
  if (!prompt) {
    toast("Describe what to paint there", "info");
    return;
  }
  const model = resolveEditModel(getState().catalog?.models ?? []);
  if (!model) {
    toast("No mask-capable edit model is available", "error");
    return;
  }
  if (getState().repainting) return;
  setState({ repainting: true });
  try {
    const docId = getState().doc.docId;
    const imageUrl = await resolveRepaintImageUrl(layer, `design/${docId}/repaint-src-${layer.id}.png`);
    const mask = await editMaskPng(session.mask);
    const result = await repaintRegion({
      model,
      imageUrl,
      prompt,
      mask,
      maskPath: `design/${docId}/repaint-mask-${layer.id}.png`,
    });
    const blob = await blobFromUrl(result.url);
    cancelErase();
    await replaceLayerImage(e.layerId, blob, " repainted");
    toast("Region repainted", "success");
  } catch (err) {
    toast(errorMessage(err), "error");
  } finally {
    setState({ repainting: false });
  }
}

/** Drop a material onto the canvas as a new image layer. */
export async function placeMaterial(id: string): Promise<void> {
  const material = getState().materials.find((m) => m.id === id);
  if (!material) return;
  try {
    const url = await resolveMaterialUrl(material.assetPath);
    addImageLayer(url, { w: material.width, h: material.height }, undefined, material.name);
    toast("Added to canvas", "success");
  } catch (e) {
    toast(errorMessage(e), "error");
  }
}

export async function updateMaterial(id: string, patch: { name?: string; category?: string }): Promise<void> {
  try {
    await persistMaterials(getState().materials.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  } catch (e) {
    toast(errorMessage(e), "error");
  }
}

export async function deleteMaterial(id: string): Promise<void> {
  const material = getState().materials.find((m) => m.id === id);
  try {
    await persistMaterials(getState().materials.filter((m) => m.id !== id));
    if (material) void deleteMaterialBytes(material.assetPath);
    toast("Removed from your library", "success");
  } catch (e) {
    toast(errorMessage(e), "error");
  }
}

// ---- view ------------------------------------------------------------------

export function fitView(): void {
  const { doc } = getState();
  const el = document.getElementById("design-canvas-host");
  if (!el) {
    setState({ view: { scale: 1, x: 0, y: 0 } });
    return;
  }
  const rect = el.getBoundingClientRect();
  const pad = 48;
  const scale = Math.min(
    1,
    (rect.width - pad * 2) / doc.width,
    (rect.height - pad * 2) / doc.height,
  );
  const x = (rect.width - doc.width * scale) / 2;
  const y = (rect.height - doc.height * scale) / 2;
  setState({ view: { scale, x, y } });
}

export function zoomBy(factor: number): void {
  const { view } = getState();
  const scale = Math.min(8, Math.max(0.05, view.scale * factor));
  setState({ view: { ...view, scale } });
}

// ---- model catalogue & generation ------------------------------------------

const CATALOG_TTL_MS = 10 * 60 * 1000;

/** The parameter-bar state implied by a model's catalogue entry. */
function defaultsForModel(model: ImageModel | null) {
  const rules = capabilityRules(model);
  return {
    genSize: rules.sizeDefault,
    genAspect: rules.aspectDefault,
    genN: Math.min(Math.max(1, rules.nMin), rules.nMax),
    genParams: model ? defaultParams(model) : {},
  };
}

/** Fetch the platform model list (`llm.catalog`); safe to call repeatedly. */
export async function loadModelCatalog(force = false): Promise<void> {
  const s = getState();
  if (s.catalogLoading) return;
  if (!force && s.catalog && Date.now() - s.catalog.fetchedAt < CATALOG_TTL_MS) return;
  const anna = getAnna();
  if (!anna) return;
  setState({ catalogLoading: true });
  try {
    const catalog = await loadCatalog(anna);
    const current = getState();
    const model = resolveGenModel(catalog.models, current.genModelName);
    const keep = current.genModelName !== null && model?.modelName === current.genModelName;
    setState({
      catalog,
      catalogLoading: false,
      genModelName: model?.modelName ?? null,
      ...(keep ? {} : defaultsForModel(model)),
    });
  } catch (e) {
    setState({ catalogLoading: false });
    toast(errorMessage(e), "error");
  }
}

export function setGenModel(modelName: string): void {
  const model = getState().catalog?.models.find((m) => m.modelName === modelName);
  setState({ genModelName: modelName, ...defaultsForModel(model ?? null) });
}

export function setGenPrompt(value: string): void {
  setState({ genPrompt: value });
}

export function setGenN(value: number): void {
  setState({ genN: value });
}

export function setGenSize(value: string | null): void {
  setState({ genSize: value });
}

export function setGenAspect(value: string | null): void {
  setState({ genAspect: value });
}

/** Set / clear one entry of the model's catalogue-declared parameter bag. */
export function setGenParam(key: string, value: unknown): void {
  const params = { ...getState().genParams };
  if (value === undefined || value === null || value === "") delete params[key];
  else params[key] = value;
  setState({ genParams: params });
}

/** Generate with the current bar settings and drop the results onto the canvas. */
export async function generate(): Promise<void> {
  const s = getState();
  const model = resolveGenModel(s.catalog?.models ?? [], s.genModelName);
  if (!model) {
    toast("No image model available", "error");
    return;
  }
  const prompt = s.genPrompt.trim();
  if (!prompt) {
    toast("Describe the image first", "info");
    return;
  }
  setState({ generating: true });
  try {
    const images = await generateImages(model, {
      prompt,
      n: s.genN,
      size: s.genSize,
      aspectRatio: s.genAspect,
      params: s.genParams,
    });
    images.forEach((im, i) => {
      const name = images.length > 1 ? `${model.displayName} ${i + 1}` : model.displayName;
      addImageLayer(im.url, { w: im.width || 1024, h: im.height || 1024 }, undefined, name);
    });
    toast(`Generated ${images.length} image${images.length > 1 ? "s" : ""}`, "success");
    void loadModelCatalog(true);
  } catch (e) {
    toast(errorMessage(e), "error");
  } finally {
    setState({ generating: false });
  }
}

// ---- assistant sidebar -----------------------------------------------------
//
// The assistant answers with a small JSON protocol (see services/agent.ts).
// Every action it requests is executed here, through the very same mutations
// the UI uses, so each step lands on the undo stack like a manual edit.

let agentSeq = 0;
function agentMsgId(): string {
  return `m_${Date.now().toString(36)}_${++agentSeq}`;
}

export function toggleAgent(open?: boolean): void {
  setState({ agentOpen: open ?? !getState().agentOpen });
}

export function clearAgentChat(): void {
  setState({ agentMessages: [] });
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}
function num(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}
function bool(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}
function truncate(s: string, max = 28): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** Resolve an action's `target` to the layer it points at, or null. */
function findLayer(target: unknown): Layer | null {
  const t = str(target);
  if (!t) return null;
  const layers = getState().doc.layers;
  const lower = t.toLowerCase();
  return (
    layers.find((l) => l.id === t) ??
    layers.find((l) => l.name === t) ??
    layers.find((l) => l.name.toLowerCase() === lower) ??
    layers.find((l) => l.name.toLowerCase().includes(lower)) ??
    null
  );
}

function describeAction(tool: string, args: Record<string, unknown>): string {
  switch (tool) {
    case "add_text":
      return `Add text “${truncate(str(args.text) ?? "")}”`;
    case "add_rect":
      return "Add rectangle";
    case "generate_image":
      return `Generate “${truncate(str(args.prompt) ?? "")}”`;
    case "add_image":
      return "Add image";
    case "set_background":
      return `Set background ${str(args.color) ?? ""}`.trim();
    case "set_canvas":
      return "Resize canvas";
    case "select_layer":
      return `Select ${str(args.target) ?? "layer"}`;
    case "update_layer":
      return `Update ${str(args.target) ?? "layer"}`;
    case "update_text":
      return `Edit text ${str(args.target) ?? "layer"}`;
    case "update_rect":
      return `Edit rectangle ${str(args.target) ?? "layer"}`;
    case "duplicate_layer":
      return `Duplicate ${str(args.target) ?? "layer"}`;
    case "delete_layer":
      return `Delete ${str(args.target) ?? "layer"}`;
    case "reorder_layer":
      return `Reorder ${str(args.target) ?? "layer"}`;
    default:
      return tool;
  }
}

async function runAction(action: AgentAction): Promise<AgentStep> {
  const { tool, args } = action;
  const label = describeAction(tool, args);
  try {
    switch (tool) {
      case "add_text": {
        const text = str(args.text) ?? "";
        const overrides: Partial<TextLayer> = {};
        const x = num(args.x);
        const y = num(args.y);
        const fontSize = num(args.fontSize);
        const fill = str(args.fill);
        const align = str(args.align);
        const name = str(args.name);
        if (x !== undefined) overrides.x = x;
        if (y !== undefined) overrides.y = y;
        if (fontSize !== undefined) overrides.fontSize = fontSize;
        if (fill) overrides.fill = fill;
        if (align === "left" || align === "center" || align === "right") overrides.align = align;
        if (name) overrides.name = name;
        addTextLayer(text, overrides);
        break;
      }
      case "add_rect": {
        const overrides: Partial<RectLayer> = {};
        const x = num(args.x);
        const y = num(args.y);
        const width = num(args.width);
        const height = num(args.height);
        const cornerRadius = num(args.cornerRadius);
        const name = str(args.name);
        if (x !== undefined) overrides.x = x;
        if (y !== undefined) overrides.y = y;
        if (width !== undefined) overrides.width = width;
        if (height !== undefined) overrides.height = height;
        if (cornerRadius !== undefined) overrides.cornerRadius = cornerRadius;
        if (name) overrides.name = name;
        addRectLayer(str(args.fill) ?? "#7c5cff", overrides);
        break;
      }
      case "generate_image": {
        const prompt = str(args.prompt);
        if (!prompt) throw new Error("a prompt is required");
        const s = getState();
        const model = resolveGenModel(s.catalog?.models ?? [], s.genModelName);
        if (!model) throw new Error("no image model is available");
        const images = await generateImages(model, {
          prompt,
          n: Math.min(4, Math.max(1, Math.trunc(num(args.n) ?? 1))),
          size: str(args.size) ?? null,
          aspectRatio: str(args.aspect_ratio) ?? null,
          params: {},
        });
        images.forEach((im, i) => {
          const name = images.length > 1 ? `${model.displayName} ${i + 1}` : model.displayName;
          addImageLayer(im.url, { w: im.width || 1024, h: im.height || 1024 }, undefined, name);
        });
        void loadModelCatalog(true);
        break;
      }
      case "add_image": {
        const url = str(args.url);
        if (!url || !/^https?:\/\//i.test(url)) throw new Error("an http(s) image URL is required");
        const img = await loadImage(url);
        addImageLayer(url, { w: img.naturalWidth, h: img.naturalHeight }, undefined, str(args.name) ?? "Image");
        break;
      }
      case "set_background": {
        const color = str(args.color);
        if (!color || (color !== "transparent" && !/^#[0-9a-f]{6}$/i.test(color)))
          throw new Error('a "#rrggbb" colour or "transparent" is required');
        setDocMeta({ background: color });
        break;
      }
      case "set_canvas": {
        const patch: { width?: number; height?: number; name?: string } = {};
        const width = num(args.width);
        const height = num(args.height);
        const name = str(args.name);
        if (width !== undefined) patch.width = Math.max(1, Math.round(width));
        if (height !== undefined) patch.height = Math.max(1, Math.round(height));
        if (name) patch.name = name;
        if (!Object.keys(patch).length) throw new Error("nothing to change");
        setDocMeta(patch);
        break;
      }
      case "select_layer": {
        const layer = findLayer(args.target);
        if (!layer) throw new Error(`no layer matches "${str(args.target) ?? ""}"`);
        select(layer.id);
        break;
      }
      case "update_layer": {
        const layer = findLayer(args.target);
        if (!layer) throw new Error(`no layer matches "${str(args.target) ?? ""}"`);
        const patch: Partial<BaseLayer> = {};
        for (const key of ["x", "y", "width", "height", "rotation", "opacity"] as const) {
          const v = num(args[key]);
          if (v !== undefined) patch[key] = v;
        }
        const visible = bool(args.visible);
        const locked = bool(args.locked);
        const name = str(args.name);
        if (visible !== undefined) patch.visible = visible;
        if (locked !== undefined) patch.locked = locked;
        if (name) patch.name = name;
        if (!Object.keys(patch).length) throw new Error("nothing to change");
        patchLayer(layer.id, patch);
        break;
      }
      case "update_text": {
        const layer = findLayer(args.target);
        if (!layer) throw new Error(`no layer matches "${str(args.target) ?? ""}"`);
        if (layer.type !== "text") throw new Error(`"${layer.name}" is not a text layer`);
        const patch: Partial<Omit<TextLayer, "type">> = {};
        const text = str(args.text);
        const fontSize = num(args.fontSize);
        const fill = str(args.fill);
        const align = str(args.align);
        const fontFamily = str(args.fontFamily);
        if (text !== undefined) patch.text = text;
        if (fontSize !== undefined) patch.fontSize = fontSize;
        if (fill) patch.fill = fill;
        if (align === "left" || align === "center" || align === "right") patch.align = align;
        if (fontFamily) patch.fontFamily = fontFamily;
        if (!Object.keys(patch).length) throw new Error("nothing to change");
        patchLayerProps(layer.id, patch);
        break;
      }
      case "update_rect": {
        const layer = findLayer(args.target);
        if (!layer) throw new Error(`no layer matches "${str(args.target) ?? ""}"`);
        if (layer.type !== "rect") throw new Error(`"${layer.name}" is not a rectangle`);
        const patch: Partial<Omit<RectLayer, "type">> = {};
        const fill = str(args.fill);
        const cornerRadius = num(args.cornerRadius);
        if (fill) patch.fill = fill;
        if (cornerRadius !== undefined) patch.cornerRadius = cornerRadius;
        if (!Object.keys(patch).length) throw new Error("nothing to change");
        patchLayerProps(layer.id, patch);
        break;
      }
      case "duplicate_layer": {
        const layer = findLayer(args.target);
        if (!layer) throw new Error(`no layer matches "${str(args.target) ?? ""}"`);
        duplicateLayer(layer.id);
        break;
      }
      case "delete_layer": {
        const layer = findLayer(args.target);
        if (!layer) throw new Error(`no layer matches "${str(args.target) ?? ""}"`);
        deleteLayer(layer.id);
        break;
      }
      case "reorder_layer": {
        const layer = findLayer(args.target);
        if (!layer) throw new Error(`no layer matches "${str(args.target) ?? ""}"`);
        const delta = num(args.delta);
        if (delta === undefined || !delta) throw new Error("a non-zero delta is required");
        moveLayer(layer.id, Math.trunc(delta));
        break;
      }
      default:
        throw new Error("unknown tool");
    }
    return { tool, label, ok: true };
  } catch (e) {
    return { tool, label, ok: false, error: errorMessage(e) };
  }
}

/** Send one user turn to the assistant and apply whatever it asks for. */
export async function sendAgentMessage(text: string): Promise<void> {
  const prompt = text.trim();
  if (!prompt || getState().agentBusy) return;
  const anna = getAnna();
  if (!anna) {
    toast("The assistant needs the Anna host.", "error");
    return;
  }

  const history = getState().agentMessages;
  const userMsg: AgentMessage = { id: agentMsgId(), role: "user", text: prompt, at: Date.now() };
  setState({ agentMessages: [...history, userMsg], agentBusy: true, agentOpen: true });

  try {
    const { reply, actions } = await askAgent(anna, { doc: getState().doc, history, text: prompt });
    const steps: AgentStep[] = [];
    for (const action of actions) steps.push(await runAction(action));
    const assistantMsg: AgentMessage = {
      id: agentMsgId(),
      role: "assistant",
      text: reply || (steps.length ? "" : "(no response)"),
      steps: steps.length ? steps : undefined,
      at: Date.now(),
    };
    setState({ agentMessages: [...getState().agentMessages, assistantMsg] });
  } catch (e) {
    setState({
      agentMessages: [...getState().agentMessages, { id: agentMsgId(), role: "assistant", text: errorMessage(e), at: Date.now() }],
    });
  } finally {
    setState({ agentBusy: false });
  }
}
