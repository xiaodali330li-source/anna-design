import { useRef, useState } from "react";
import { useAppState } from "../state/store";
import * as controller from "../state/controller";
import { Layer } from "../types";
import { importImageFile } from "../services/importer";
import StyleGallery from "./StyleGallery";

function typeGlyph(layer: Layer): string {
  if (layer.type === "image") return "🖼";
  if (layer.type === "rect") return "▭";
  return "T";
}

function LayerRow({
  layer,
  selected,
  onSelect,
}: {
  layer: Layer;
  selected: boolean;
  onSelect: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(layer.name);

  const commit = () => {
    setEditing(false);
    const name = draft.trim();
    if (name && name !== layer.name) controller.renameLayer(layer.id, name);
    else setDraft(layer.name);
  };

  return (
    <div
      className={`group flex items-center gap-1 rounded-lg px-1.5 py-1.5 ${
        selected ? "ring-1 ring-accent" : ""
      }`}
      style={selected ? { background: "rgba(124,92,255,0.10)" } : undefined}
      onClick={onSelect}
    >
      <button
        type="button"
        className="btn-icon !min-h-0 !min-w-0 p-1 text-sm"
        title={layer.visible ? "Hide" : "Show"}
        onClick={(e) => {
          e.stopPropagation();
          controller.toggleVisible(layer.id);
        }}
      >
        {layer.visible ? "👁" : "🚫"}
      </button>
      <button
        type="button"
        className="btn-icon !min-h-0 !min-w-0 p-1 text-xs"
        title={layer.locked ? "Unlock" : "Lock"}
        onClick={(e) => {
          e.stopPropagation();
          controller.toggleLock(layer.id);
        }}
      >
        {layer.locked ? "🔒" : "🔓"}
      </button>

      <span className="w-4 shrink-0 text-center text-xs opacity-70">{typeGlyph(layer)}</span>

      {editing ? (
        <input
          autoFocus
          className="field !py-1 text-xs"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") {
              setDraft(layer.name);
              setEditing(false);
            }
          }}
        />
      ) : (
        <span
          className="flex-1 truncate text-xs"
          title={layer.name}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setDraft(layer.name);
            setEditing(true);
          }}
        >
          {layer.name}
        </span>
      )}
    </div>
  );
}

export default function LayersPanel() {
  const { doc, selectedId } = useAppState();
  const fileRef = useRef<HTMLInputElement>(null);

  const ordered = [...doc.layers].reverse(); // top of the stack first

  return (
    <aside className="panel flex min-h-0 flex-col gap-2 p-3">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <span className="label mr-auto">Layers</span>
        <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
          + Image
        </button>
        <button type="button" className="btn" onClick={() => controller.addRectLayer()}>
          + Rect
        </button>
        <button type="button" className="btn" onClick={() => controller.addTextLayer()}>
          + Text
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importImageFile(f);
            e.target.value = "";
          }}
        />
      </div>

      <div className="min-h-[2.5rem] shrink-0 overflow-auto scroll-thin" style={{ maxHeight: "38%" }}>
        {ordered.length === 0 ? (
          <p className="hint p-2">No layers yet. Add an image, a rectangle, or some text.</p>
        ) : (
          <div className="flex flex-col gap-0.5">
            {ordered.map((layer) => (
              <LayerRow
                key={layer.id}
                layer={layer}
                selected={layer.id === selectedId}
                onSelect={() => controller.select(layer.id)}
              />
            ))}
          </div>
        )}
      </div>

      <StyleGallery key={doc.docId} doc={doc} />

      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t pt-2" style={{ borderColor: "var(--line)" }}>
        <button
          type="button"
          className="btn"
          disabled={!selectedId}
          title="Move up"
          onClick={() => selectedId && controller.moveLayer(selectedId, 1)}
        >
          ↑
        </button>
        <button
          type="button"
          className="btn"
          disabled={!selectedId}
          title="Move down"
          onClick={() => selectedId && controller.moveLayer(selectedId, -1)}
        >
          ↓
        </button>
        <button
          type="button"
          className="btn"
          disabled={!selectedId}
          onClick={() => selectedId && controller.duplicateLayer(selectedId)}
        >
          Duplicate
        </button>
        <button
          type="button"
          className="btn ml-auto"
          disabled={!selectedId}
          onClick={() => selectedId && controller.deleteLayer(selectedId)}
        >
          Delete
        </button>
      </div>
    </aside>
  );
}
