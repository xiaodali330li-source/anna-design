import { useState } from "react";
import { useAppState } from "../state/store";
import * as controller from "../state/controller";
import { exportPng, exportPsd } from "../services/exporter";
import { errorMessage } from "../services/annaRuntime";
import { downloadBlob, safeFileName } from "../utils/download";

export default function Toolbar() {
  const { doc, saving, dirty, past, future, agentOpen } = useAppState();
  const [busy, setBusy] = useState<"png" | "psd" | null>(null);

  const runExport = async (kind: "png" | "psd") => {
    setBusy(kind);
    try {
      const blob = kind === "png" ? await exportPng(doc) : await exportPsd(doc);
      downloadBlob(blob, safeFileName(doc.name, kind));
      controller.toast(`${kind === "png" ? "PNG" : "PSD"} exported`, "success");
    } catch (e) {
      controller.toast(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <header className="flex shrink-0 flex-wrap items-center gap-2">
      <div className="flex items-center gap-2">
        <img src="./icon.svg" alt="" className="h-7 w-7" />
        <span className="text-base font-bold">Design</span>
      </div>

      <input
        key={doc.docId}
        className="field w-44"
        defaultValue={doc.name}
        aria-label="Document name"
        onBlur={(e) => controller.setDocMeta({ name: e.target.value.trim() || "Untitled" })}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
      <span className="chip">{doc.width}×{doc.height}</span>
      {dirty && <span className="chip">unsaved</span>}

      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          className={agentOpen ? "btn-primary" : "btn"}
          title="Toggle the assistant sidebar"
          onClick={() => controller.toggleAgent()}
        >
          ✨ Assistant
        </button>
        <button
          type="button"
          className="btn"
          title="Undo (⌘Z)"
          disabled={past.length === 0}
          onClick={() => controller.undo()}
        >
          ↶ Undo
        </button>
        <button
          type="button"
          className="btn"
          title="Redo (⇧⌘Z)"
          disabled={future.length === 0}
          onClick={() => controller.redo()}
        >
          ↷ Redo
        </button>
        <button type="button" className="btn" onClick={() => controller.newDoc()}>
          New
        </button>
        <button type="button" className="btn" onClick={() => controller.openLibrary()}>
          Open
        </button>
        <button type="button" className="btn" title="Your image library" onClick={() => controller.openMaterials()}>
          🖼 Images
        </button>
        <button
          type="button"
          className="btn"
          disabled={saving}
          onClick={() => void controller.saveCurrent()}
        >
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy !== null}
          onClick={() => void runExport("png")}
        >
          {busy === "png" ? "Exporting…" : "Export PNG"}
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={busy !== null}
          onClick={() => void runExport("psd")}
        >
          {busy === "psd" ? "Exporting…" : "Export PSD"}
        </button>
      </div>
    </header>
  );
}
