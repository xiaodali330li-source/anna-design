// Holds the in-progress erase mask.
//
// The mask lives at the target layer's own resolution: the canvas paints into
// it (letting the user rub out what they want gone) and the controller reads it
// back when the user applies the erase. Keeping it outside React state avoids
// re-rendering on every brush stroke.

interface EraseSession {
  layerId: string;
  width: number;
  height: number;
  mask: HTMLCanvasElement;
  painted: boolean;
}

let session: EraseSession | null = null;

/** Start (or restart) an erase session for a layer of the given pixel size. */
export function beginErase(layerId: string, width: number, height: number): HTMLCanvasElement {
  const mask = document.createElement("canvas");
  mask.width = Math.max(1, Math.round(width));
  mask.height = Math.max(1, Math.round(height));
  session = { layerId, width: mask.width, height: mask.height, mask, painted: false };
  return mask;
}

export function currentErase(): EraseSession | null {
  return session;
}

export function endErase(): void {
  session = null;
}

export function eraseHasContent(): boolean {
  return !!session?.painted;
}

/**
 * Paint one brush segment between two points given in the layer's own pixel
 * space. `from` may be null for a single tap.
 */
export function paintErase(from: { x: number; y: number } | null, to: { x: number; y: number }, radius: number): void {
  if (!session) return;
  const ctx = session.mask.getContext("2d");
  if (!ctx) return;
  ctx.strokeStyle = "rgba(255,60,60,1)";
  ctx.fillStyle = "rgba(255,60,60,1)";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(1, radius * 2);
  if (from) {
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(to.x, to.y, Math.max(1, radius), 0, Math.PI * 2);
  ctx.fill();
  session.painted = true;
}
