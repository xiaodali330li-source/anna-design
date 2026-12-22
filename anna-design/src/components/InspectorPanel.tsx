import { useRef, useState } from "react";
import { useAppState } from "../state/store";
import * as controller from "../state/controller";
import { DesignDoc, Layer, isImage, isRect, isText } from "../types";
import { resolveEditModel } from "../services/catalog";
import { ColorField, NumberField } from "./Fields";

const FONT_FAMILIES = [
  "Inter, system-ui, sans-serif",
  "Georgia, serif",
  "ui-monospace, Menlo, monospace",
  "Impact, sans-serif",
];

function OpacityRow({ layer }: { layer: Layer }) {
  const beforeRef = useRef<DesignDoc | null>(null);
  const value = Math.round(layer.opacity * 100);

  const commit = () => {
    const before = beforeRef.current;
    beforeRef.current = null;
    if (!before) return;
    const opacity = layer.opacity;
    controller.commitFrom(before, (d) => {
      const l = d.layers.find((x) => x.id === layer.id);
      if (l) l.opacity = opacity;
    });
  };

  return (
    <label className="flex flex-col gap-1">
      <span className="label">Opacity · {value}%</span>
      <input
        type="range"
        min={0}
        max={100}
        value={value}
        onFocus={() => {
          if (!beforeRef.current) beforeRef.current = controller.snapshot();
        }}
        onPointerDown={() => {
          beforeRef.current = controller.snapshot();
        }}
        onChange={(e) => controller.patchLayerLive(layer.id, { opacity: Number(e.target.value) / 100 })}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
    </label>
  );
}

function ToggleRow({ layer }: { layer: Layer }) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        className={`btn flex-1 ${layer.visible ? "" : "opacity-60"}`}
        onClick={() => controller.toggleVisible(layer.id)}
      >
        {layer.visible ? "👁 Visible" : "🚫 Hidden"}
      </button>
      <button
        type="button"
        className={`btn flex-1 ${layer.locked ? "opacity-60" : ""}`}
        onClick={() => controller.toggleLock(layer.id)}
      >
        {layer.locked ? "🔒 Locked" : "🔓 Unlocked"}
      </button>
    </div>
  );
}

function LayerInspector({ layer }: { layer: Layer }) {
  const { matting, upscaling, vectorizing, erase, repainting, repaintPrompt, catalog } = useAppState();
  const [factor, setFactor] = useState(2);
  const displayW = Math.round(layer.width * layer.scaleX);
  const displayH = Math.round(layer.height * layer.scaleY);
  const erasing = erase?.layerId === layer.id;
  const repaintMode = erasing && erase?.mode === "repaint";
  const editModel = resolveEditModel(catalog?.models ?? []);

  return (
    <div className="flex flex-col gap-3">
      <div className="label">{layer.name}</div>

      <div className="grid grid-cols-2 gap-2">
        <NumberField label="X" value={layer.x} onCommit={(v) => controller.patchLayer(layer.id, { x: v })} />
        <NumberField label="Y" value={layer.y} onCommit={(v) => controller.patchLayer(layer.id, { y: v })} />
        <NumberField
          label="Width"
          value={displayW}
          min={1}
          onCommit={(v) =>
            layer.width > 0 && controller.patchLayer(layer.id, { scaleX: Math.max(1, v) / layer.width })
          }
        />
        <NumberField
          label="Height"
          value={displayH}
          min={1}
          onCommit={(v) =>
            layer.height > 0 && controller.patchLayer(layer.id, { scaleY: Math.max(1, v) / layer.height })
          }
        />
        <NumberField
          label="Rotation°"
          value={layer.rotation}
          onCommit={(v) => controller.patchLayer(layer.id, { rotation: v })}
        />
      </div>

      <OpacityRow layer={layer} />
      <ToggleRow layer={layer} />

      {isRect(layer) && (
        <div className="flex flex-col gap-3 border-t pt-3" style={{ borderColor: "var(--line)" }}>
          <ColorField
            label="Fill"
            value={layer.fill}
            onCommit={(v) => controller.patchLayerProps(layer.id, { fill: v })}
          />
          <NumberField
            label="Corner radius"
            value={layer.cornerRadius}
            min={0}
            onCommit={(v) => controller.patchLayerProps(layer.id, { cornerRadius: v })}
          />
        </div>
      )}

      {isText(layer) && (
        <div className="flex flex-col gap-3 border-t pt-3" style={{ borderColor: "var(--line)" }}>
          <label className="flex flex-col gap-1">
            <span className="label">Text</span>
            <textarea
              className="field min-h-[72px] resize-y"
              value={layer.text}
              onChange={(e) => controller.patchLayerProps(layer.id, { text: e.target.value })}
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label="Font size"
              value={layer.fontSize}
              min={1}
              onCommit={(v) => controller.patchLayerProps(layer.id, { fontSize: v })}
            />
            <label className="flex flex-col gap-1">
              <span className="label">Align</span>
              <div className="flex gap-1">
                {(["left", "center", "right"] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={`btn flex-1 !px-1 ${
                      layer.align === a ? "ring-1 ring-accent" : ""
                    }`}
                    onClick={() => controller.patchLayerProps(layer.id, { align: a })}
                  >
                    {a === "left" ? "⇤" : a === "center" ? "↔" : "⇥"}
                  </button>
                ))}
              </div>
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="label">Font</span>
            <select
              className="field"
              value={layer.fontFamily}
              onChange={(e) => controller.patchLayerProps(layer.id, { fontFamily: e.target.value })}
            >
              {FONT_FAMILIES.map((f) => (
                <option key={f} value={f}>
                  {f.split(",")[0]}
                </option>
              ))}
            </select>
          </label>
          <ColorField
            label="Color"
            value={layer.fill}
            onCommit={(v) => controller.patchLayerProps(layer.id, { fill: v })}
          />
        </div>
      )}

      {isImage(layer) && (
        <div className="flex flex-col gap-2 border-t pt-3" style={{ borderColor: "var(--line)" }}>
          {erasing ? (
            <>
              {repaintMode && (
                <label className="flex flex-col gap-1">
                  <span className="label">What to paint there</span>
                  <textarea
                    className="field min-h-[64px] resize-y"
                    placeholder="e.g. a vase of sunflowers"
                    value={repaintPrompt}
                    onChange={(e) => controller.setRepaintPrompt(e.target.value)}
                  />
                </label>
              )}
              <label className="flex flex-col gap-1">
                <span className="label">Brush · {erase?.brush ?? 0}px</span>
                <input
                  type="range"
                  min={8}
                  max={240}
                  value={erase?.brush ?? 48}
                  onChange={(e) => controller.setEraseBrush(Number(e.target.value))}
                />
              </label>
              <div className="flex gap-2">
                {repaintMode ? (
                  <button
                    type="button"
                    className="btn-primary flex-1"
                    disabled={repainting || !repaintPrompt.trim()}
                    onClick={() => void controller.applyRepaint()}
                  >
                    {repainting ? "Repainting…" : "Apply repaint"}
                  </button>
                ) : (
                  <button type="button" className="btn flex-1" onClick={() => void controller.applyErase()}>
                    Apply erase
                  </button>
                )}
                <button type="button" className="btn flex-1" onClick={() => controller.cancelErase()}>
                  Cancel
                </button>
              </div>
              <p className="hint">
                {repaintMode
                  ? "Paint the area to redraw, describe it, then apply."
                  : "Paint over what you want gone on the canvas, then apply."}
              </p>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn"
                disabled={matting}
                onClick={() => void controller.removeBackgroundFromLayer(layer.id)}
              >
                {matting ? "Removing background…" : "Remove background"}
              </button>
              <div className="flex gap-2">
                <select
                  className="field"
                  value={factor}
                  onChange={(e) => setFactor(Number(e.target.value))}
                >
                  <option value={2}>2×</option>
                  <option value={3}>3×</option>
                  <option value={4}>4×</option>
                </select>
                <button
                  type="button"
                  className="btn flex-1"
                  disabled={upscaling}
                  onClick={() => void controller.upscaleLayer(layer.id, factor)}
                >
                  {upscaling ? "Upscaling…" : "Upscale"}
                </button>
              </div>
              <button
                type="button"
                className="btn"
                disabled={vectorizing}
                onClick={() => void controller.vectorizeLayer(layer.id)}
              >
                {vectorizing ? "Vectorising…" : "Vectorise to SVG"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={!editModel}
                title={editModel ? undefined : "No mask-capable edit model is available"}
                onClick={() => controller.startRepaint(layer.id)}
              >
                Repaint region
              </button>
              <button type="button" className="btn" onClick={() => controller.startErase(layer.id)}>
                Erase
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void controller.saveImageLayerToMaterials(layer.id)}
              >
                Save to image library
              </button>
              <p className="hint">
                These tools run on-device — no upload, no model download. Background removal loads a small model on
                first use, so it takes a moment.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function DocumentInspector() {
  const { doc } = useAppState();
  return (
    <div className="flex flex-col gap-3">
      <div className="label">Document</div>
      <label className="flex flex-col gap-1">
        <span className="label">Name</span>
        <input
          className="field"
          defaultValue={doc.name}
          key={doc.docId}
          onBlur={(e) => controller.setDocMeta({ name: e.target.value.trim() || "Untitled" })}
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          label="Width"
          value={doc.width}
          min={16}
          max={8000}
          onCommit={(v) => controller.setDocMeta({ width: Math.round(v) })}
        />
        <NumberField
          label="Height"
          value={doc.height}
          min={16}
          max={8000}
          onCommit={(v) => controller.setDocMeta({ height: Math.round(v) })}
        />
      </div>
      <ColorField
        label="Background"
        value={doc.background === "transparent" ? "#ffffff" : doc.background}
        onCommit={(v) => controller.setDocMeta({ background: v })}
      />
      <p className="hint border-t pt-3" style={{ borderColor: "var(--line)" }}>
        Nothing selected. Pick a layer on the canvas or in the Layers panel to edit it.
      </p>
    </div>
  );
}

export default function InspectorPanel() {
  const { doc, selectedId } = useAppState();
  const layer = selectedId ? doc.layers.find((l) => l.id === selectedId) : undefined;

  return (
    <aside className="panel flex min-h-0 flex-col overflow-auto scroll-thin p-3">
      {layer ? <LayerInspector layer={layer} /> : <DocumentInspector />}
    </aside>
  );
}
