// Turn a user-supplied file / clipboard image into a new image layer.

import { addImageLayer, toast } from "../state/controller";
import { errorMessage } from "./annaRuntime";
import { loadImage } from "./images";

export async function importImageFile(file: File): Promise<void> {
  if (!file.type.startsWith("image/")) {
    toast("That file is not an image", "error");
    return;
  }
  // A blob: URL stays valid for the session, so the layer renders immediately
  // and is only uploaded to Anna storage on save.
  const src = URL.createObjectURL(file);
  try {
    const img = await loadImage(src);
    addImageLayer(src, { w: img.naturalWidth, h: img.naturalHeight });
  } catch (e) {
    URL.revokeObjectURL(src);
    toast(errorMessage(e), "error");
  }
}

export async function importImageBlob(blob: Blob, name = "pasted"): Promise<void> {
  const file = new File([blob], name, { type: blob.type || "image/png" });
  await importImageFile(file);
}
