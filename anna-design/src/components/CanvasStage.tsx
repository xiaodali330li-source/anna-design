// Konva canvas: renders the document, handles select / move / scale / rotate,
// and viewport zoom + pan. It reconciles Konva nodes against the document so a
// live edit (e.g. an in-progress drag) updates props in place instead of
// rebuilding the scene.

import { useEffect, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from "react";
import Konva from "konva";
import { getState, useAppState } from "../state/store";
import * as controller from "../state/controller";
import { DesignDoc, Layer, isImage, isRect, isText } from "../types";
import { getLoadedImage, loadImage } from "../services/images";
import { importImageFile } from "../services/importer";
import { currentErase, paintErase } from "../services/eraseSession";

const TEXT_LINE_HEIGHT = 1.2; // keep in sync with services/exporter.ts
const MIN_SCALE = 0.05;
const MAX_SCALE = 8;

function createNode(layer: Layer): Konva.Image | Konva.Rect | Konva.Text {
  if (isImage(layer)) return new Konva.Image({ image: undefined });
  if (isRect(layer)) return new Konva.Rect();
  return new Konva.Text({ lineHeight: TEXT_LINE_HEIGHT });
}

function applyNodeProps(node: Konva.Node, layer: Layer): void {
  node.position({ x: layer.x, y: layer.y });
  node.scale({ x: layer.scaleX, y: layer.scaleY });
  node.rotation(layer.rotation);
  node.opacity(layer.opacity);
  node.visible(layer.visible);
  node.draggable(!layer.locked && layer.visible);
  node.listening(!layer.locked && layer.visible);

  if (isImage(layer)) {
    const img = node as Konva.Image;
    img.size({ width: layer.width, height: layer.height });
    const bitmap = layer.src ? getLoadedImage(layer.src) : undefined;
    if (bitmap && img.image() !== bitmap) img.image(bitmap);
    return;
  }
  if (isRect(layer)) {
    const rect = node as Konva.Rect;
    rect.size({ width: layer.width, height: layer.height });
    rect.fill(layer.fill);
    rect.cornerRadius(layer.cornerRadius);
    return;
  }
  if (isText(layer)) {
    const text = node as Konva.Text;
    text.text(layer.text);
    text.width(layer.width);
    text.height(layer.height);
    text.fontFamily(layer.fontFamily);
    text.fontSize(layer.fontSize);
    text.fill(layer.fill);
    text.align(layer.align);
    text.lineHeight(TEXT_LINE_HEIGHT);
  }
}

function ContextMenuItem({
  label,
  danger,
  onClick,
}: {
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`flex w-full items-center rounded-lg px-3 py-1.5 text-left text-sm transition hover:bg-accent/10 ${
        danger ? "text-red-500" : ""
      }`}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

export default function CanvasStage() {
  const { doc, view, selectedId, erase } = useAppState();

  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const docLayerRef = useRef<Konva.Layer | null>(null);
  const docRootRef = useRef<Konva.Group | null>(null);
  const bgRef = useRef<Konva.Rect | null>(null);
  const trRef = useRef<Konva.Transformer | null>(null);
  const nodesRef = useRef<Map<string, Konva.Shape>>(new Map());
  // Red translucent preview of the in-progress erase mask, kept in the doc
  // group so it inherits the viewport transform for free.
  const previewRef = useRef<Konva.Image | null>(null);
  const gestureBeforeRef = useRef<DesignDoc | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Right-click menu: canvas-space anchor plus the layer it targets.
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);

  // --- build the stage once -------------------------------------------------
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const stage = new Konva.Stage({
      container,
      width: container.clientWidth || 800,
      height: container.clientHeight || 600,
    });
    const layer = new Konva.Layer();
    const docRoot = new Konva.Group();
    const bg = new Konva.Rect({ listening: false, shadowColor: "rgba(28,26,36,0.35)", shadowBlur: 24, shadowOffsetY: 6 });
    docRoot.add(bg);
    layer.add(docRoot);

    const tr = new Konva.Transformer({
      rotateEnabled: true,
      keepRatio: false,
      ignoreStroke: true,
      padding: 1,
      anchorSize: 9,
      anchorCornerRadius: 2,
      anchorStroke: "#7c5cff",
      anchorFill: "#ffffff",
      borderStroke: "#7c5cff",
      boundBoxFunc: (oldBox, newBox) => (newBox.width < 6 || newBox.height < 6 ? oldBox : newBox),
    });
    layer.add(tr);
    stage.add(layer);

    stageRef.current = stage;
    docLayerRef.current = layer;
    docRootRef.current = docRoot;
    bgRef.current = bg;
    trRef.current = tr;

    tr.on("transformstart", () => {
      gestureBeforeRef.current = controller.snapshot();
    });
    tr.on("transform", () => {
      const n = tr.nodes()[0];
      if (!n) return;
      controller.patchLayerLive(n.id(), {
        x: n.x(),
        y: n.y(),
        scaleX: n.scaleX(),
        scaleY: n.scaleY(),
        rotation: n.rotation(),
      });
    });
    tr.on("transformend", () => {
      const n = tr.nodes()[0];
      const before = gestureBeforeRef.current;
      gestureBeforeRef.current = null;
      if (!n || !before) return;
      controller.commitFrom(before, (d) => {
        const l = d.layers.find((x) => x.id === n.id());
        if (l) {
          l.x = n.x();
          l.y = n.y();
          l.scaleX = n.scaleX();
          l.scaleY = n.scaleY();
          l.rotation = n.rotation();
        }
      });
    });

    // background pan (hand): empty-space drag, middle-button drag, or Space+drag.
    // A plain click on empty space deselects.
    let panning = false;
    let moved = false;
    let directPan = false; // Space / middle-button grab, never deselects
    let spaceDown = false;
    let last = { x: 0, y: 0 };

    const toggleSpace = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.code !== "Space") return;
      // Keep Space as a hand toggle, not a page scroll / button activation.
      e.preventDefault();
      const down = e.type === "keydown";
      if (spaceDown === down) return;
      spaceDown = down;
      container.style.cursor = down ? "grab" : "";
      // Freeze layer dragging so Space+drag grabs the view, not the layer.
      for (const node of nodesRef.current.values()) {
        const layer = getState().doc.layers.find((l) => l.id === node.id());
        node.draggable(down ? false : !!layer && !layer.locked && layer.visible);
      }
    };
    window.addEventListener("keydown", toggleSpace);
    window.addEventListener("keyup", toggleSpace);

    stage.on("mousedown touchstart", (e) => {
      const isMiddle = (e.evt as MouseEvent).button === 1;
      if (!(isMiddle || spaceDown || e.target === stage)) return;
      if (isMiddle) e.evt.preventDefault();
      const p = stage.getPointerPosition();
      if (!p) return;
      panning = true;
      moved = false;
      directPan = isMiddle || spaceDown;
      last = p;
      container.style.cursor = "grabbing";
    });
    stage.on("mousemove touchmove", () => {
      if (!panning) return;
      const p = stage.getPointerPosition();
      if (!p) return;
      const dx = p.x - last.x;
      const dy = p.y - last.y;
      if (Math.abs(dx) + Math.abs(dy) > 1) moved = true;
      last = p;
      const v = getState().view;
      controller.setView({ ...v, x: v.x + dx, y: v.y + dy });
    });
    const endPan = () => {
      if (!panning) return;
      if (!moved && !directPan) controller.select(null);
      panning = false;
      container.style.cursor = spaceDown ? "grab" : "";
    };
    stage.on("mouseup touchend", endPan);
    window.addEventListener("mouseup", endPan);
    stage.on("mouseleave", () => {
      panning = false;
    });

    // right-click a layer: select it and open the context menu
    stage.on("contextmenu", (e) => {
      e.evt.preventDefault();
      let id = e.target === stage ? "" : e.target.id();
      if (!id) {
        const sel = trRef.current?.nodes()[0];
        id = sel ? sel.id() : "";
      }
      const p = stage.getPointerPosition();
      if (!id || !p) {
        setMenu(null);
        return;
      }
      controller.select(id);
      setMenu({ x: p.x, y: p.y, id });
    });

    // wheel: zoom in/out around the pointer. Panning is done with the hand
    // gestures above, so the wheel never moves the view.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = getState().view;
      // deltaMode 1 reports lines rather than pixels (some mouse wheels).
      const k = e.deltaMode === 1 ? 16 : 1;
      const p = stage.getPointerPosition() ?? { x: stage.width() / 2, y: stage.height() / 2 };
      // Proportional to the scroll amount so a trackpad pinch feels smooth.
      const factor = Math.exp(-e.deltaY * k * 0.0015);
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor));
      const mx = (p.x - v.x) / v.scale;
      const my = (p.y - v.y) / v.scale;
      controller.setView({ scale: next, x: p.x - mx * next, y: p.y - my * next });
    };
    container.addEventListener("wheel", onWheel, { passive: false });

    const ro = new ResizeObserver(() => {
      stage.size({ width: container.clientWidth, height: container.clientHeight });
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      container.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", toggleSpace);
      window.removeEventListener("keyup", toggleSpace);
      window.removeEventListener("mouseup", endPan);
      stage.destroy();
      nodesRef.current.clear();
      previewRef.current = null;
      stageRef.current = null;
      docLayerRef.current = null;
      docRootRef.current = null;
      bgRef.current = null;
      trRef.current = null;
    };
  }, []);

  // --- viewport: move + scale the document group ----------------------------
  useEffect(() => {
    const docRoot = docRootRef.current;
    if (!docRoot) return;
    docRoot.position({ x: view.x, y: view.y });
    docRoot.scale({ x: view.scale, y: view.scale });
    docLayerRef.current?.batchDraw();
  }, [view]);

  // --- document: reconcile layer nodes --------------------------------------
  useEffect(() => {
    const docRoot = docRootRef.current;
    const bg = bgRef.current;
    const layer = docLayerRef.current;
    if (!docRoot || !bg || !layer) return;

    bg.size({ width: doc.width, height: doc.height });
    bg.fill(doc.background === "transparent" ? "" : doc.background);
    bg.visible(doc.background !== "transparent");

    const map = nodesRef.current;
    const seen = new Set<string>();

    doc.layers.forEach((item, index) => {
      seen.add(item.id);
      let node = map.get(item.id);
      if (!node) {
        node = createNode(item);
        node.id(item.id);
        node.on("dragstart", () => {
          gestureBeforeRef.current = controller.snapshot();
        });
        node.on("dragmove", () => {
          controller.patchLayerLive(node!.id(), { x: node!.x(), y: node!.y() });
        });
        node.on("dragend", () => {
          const before = gestureBeforeRef.current;
          gestureBeforeRef.current = null;
          if (!before) return;
          controller.commitFrom(before, (d) => {
            const l = d.layers.find((x) => x.id === node!.id());
            if (l) {
              l.x = node!.x();
              l.y = node!.y();
            }
          });
        });
        node.on("mousedown touchstart", (e) => {
          e.cancelBubble = true;
          controller.select(node!.id());
        });
        map.set(item.id, node);
        docRoot.add(node);
      }
      applyNodeProps(node, item);
      node.zIndex(index + 1); // 0 is the background rect

      if (isImage(item) && item.src && !getLoadedImage(item.src)) {
        loadImage(item.src)
          .then(() => layer.batchDraw())
          .catch(() => undefined);
      }
    });

    for (const [id, node] of [...map.entries()]) {
      if (!seen.has(id)) {
        node.destroy();
        map.delete(id);
      }
    }

    const selected = selectedId ? map.get(selectedId) : undefined;
    // The transformer would fight the erase brush for pointer events.
    trRef.current?.nodes(selected && selected.visible() && !erase ? [selected] : []);

    layer.batchDraw();
  }, [doc, selectedId, erase]);

  // --- erase mask preview ---------------------------------------------------
  // Mirrors the in-progress mask (services/eraseSession.ts) as a translucent
  // red overlay on the layer being erased, reusing the layer's own transform.
  useEffect(() => {
    const docRoot = docRootRef.current;
    const konvaLayer = docLayerRef.current;
    if (!docRoot || !konvaLayer) return;

    const target = erase ? doc.layers.find((l) => l.id === erase.layerId) : undefined;
    const session = erase ? currentErase() : null;

    if (!erase || !target || target.type !== "image" || !session) {
      if (previewRef.current) {
        previewRef.current.destroy();
        previewRef.current = null;
        konvaLayer.batchDraw();
      }
      return;
    }

    let node = previewRef.current;
    if (!node) {
      node = new Konva.Image({ image: session.mask, opacity: 0.45, listening: false });
      previewRef.current = node;
      docRoot.add(node);
    }
    node.image(session.mask);
    node.position({ x: target.x, y: target.y });
    node.scale({ x: target.scaleX, y: target.scaleY });
    node.rotation(target.rotation);
    node.size({ width: session.width, height: session.height });
    node.moveToTop();
    konvaLayer.batchDraw();
  }, [erase, doc]);

  // --- dismiss the context menu ---------------------------------------------
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      setMenu(null);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("wheel", onDown, { passive: true });
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("wheel", onDown);
      window.removeEventListener("keydown", onEsc);
    };
  }, [menu]);

  const menuLayer = menu ? doc.layers.find((l) => l.id === menu.id) : undefined;

  // keep the menu inside the canvas box
  const host = containerRef.current;
  const menuStyle: CSSProperties | undefined = menu
    ? {
        left: Math.max(4, Math.min(menu.x, (host?.clientWidth ?? 0) - 188)),
        top: Math.max(4, Math.min(menu.y, (host?.clientHeight ?? 0) - 260)),
      }
    : undefined;

  // --- drop image files onto the canvas -------------------------------------
  const onDrop = (e: ReactDragEvent) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer?.files ?? []);
    files.filter((f) => f.type.startsWith("image/")).forEach((f) => void importImageFile(f));
  };

  // --- erase brush ----------------------------------------------------------
  // Pointer coordinates arrive in canvas-container space; the target layer's
  // inverse absolute transform turns them into that layer's own pixel space,
  // which handles the viewport, layer scale and rotation in one step.
  const strokeRef = useRef<{ x: number; y: number } | null>(null);
  const paintingRef = useRef(false);

  const brushRadius = (clientX: number, clientY: number, layerId: string): { x: number; y: number; radius: number } | null => {
    const node = nodesRef.current.get(layerId);
    const stage = stageRef.current;
    if (!node || !stage) return null;
    const rect = stage.container().getBoundingClientRect();
    const p = { x: clientX - rect.left, y: clientY - rect.top };
    const local = node.getAbsoluteTransform().copy().invert().point(p);
    const scale = node.getAbsoluteScale().x || 1;
    return { x: local.x, y: local.y, radius: erase ? erase.brush / 2 / scale : 1 };
  };

  const repaintPreview = () => previewRef.current?.getLayer()?.batchDraw();

  const onEraseDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!erase) return;
    const hit = brushRadius(e.clientX, e.clientY, erase.layerId);
    if (!hit) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    paintingRef.current = true;
    paintErase(null, { x: hit.x, y: hit.y }, hit.radius);
    strokeRef.current = { x: hit.x, y: hit.y };
    repaintPreview();
  };

  const onEraseMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!erase || !paintingRef.current) return;
    const hit = brushRadius(e.clientX, e.clientY, erase.layerId);
    if (!hit) return;
    paintErase(strokeRef.current, { x: hit.x, y: hit.y }, hit.radius);
    strokeRef.current = { x: hit.x, y: hit.y };
    repaintPreview();
  };

  const endEraseStroke = () => {
    paintingRef.current = false;
    strokeRef.current = null;
  };

  return (
    <div
      className="relative h-full w-full touch-none overflow-hidden rounded-2xl"
      style={{
        background:
          "repeating-conic-gradient(var(--line) 0% 25%, transparent 0% 50%) 50% / 22px 22px",
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div ref={containerRef} id="design-canvas-host" className="h-full w-full" />

      {erase && (
        <div
          className="absolute inset-0 z-10"
          style={{ cursor: "crosshair", touchAction: "none" }}
          onPointerDown={onEraseDown}
          onPointerMove={onEraseMove}
          onPointerUp={endEraseStroke}
          onPointerCancel={endEraseStroke}
          onPointerLeave={endEraseStroke}
          onContextMenu={(e) => e.preventDefault()}
        />
      )}

      {menu && menuLayer && (
        <div
          ref={menuRef}
          className="absolute z-20 min-w-[184px] rounded-xl p-1 shadow-soft"
          style={{ ...menuStyle, background: "var(--panel-solid)", border: "1px solid var(--line)" }}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <ContextMenuItem
            label="Copy"
            onClick={() => {
              controller.copySelectedLayer();
              setMenu(null);
            }}
          />
          <ContextMenuItem
            label="Duplicate"
            onClick={() => {
              controller.duplicateLayer(menuLayer.id);
              setMenu(null);
            }}
          />
          <ContextMenuItem
            label="Bring forward"
            onClick={() => {
              controller.moveLayer(menuLayer.id, 1);
              setMenu(null);
            }}
          />
          <ContextMenuItem
            label="Send backward"
            onClick={() => {
              controller.moveLayer(menuLayer.id, -1);
              setMenu(null);
            }}
          />
          {isImage(menuLayer) && (
            <ContextMenuItem
              label="Save to image library"
              onClick={() => {
                void controller.saveImageLayerToMaterials(menuLayer.id);
                setMenu(null);
              }}
            />
          )}
          <div className="my-1 border-t" style={{ borderColor: "var(--line)" }} />
          <ContextMenuItem
            label="Delete"
            danger
            onClick={() => {
              controller.deleteLayer(menuLayer.id);
              setMenu(null);
            }}
          />
        </div>
      )}
    </div>
  );
}
