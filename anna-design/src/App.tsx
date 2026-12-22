import { useEffect, useState } from "react";
import { connectAnna } from "./services/annaRuntime";
import { importImageFile } from "./services/importer";
import { getState, setState, useAppState } from "./state/store";
import * as controller from "./state/controller";
import AgentPanel from "./components/AgentPanel";
import CanvasStage from "./components/CanvasStage";
import GenerateBar from "./components/GenerateBar";
import InspectorPanel from "./components/InspectorPanel";
import LayersPanel from "./components/LayersPanel";
import LibraryDialog from "./components/LibraryDialog";
import MaterialsDialog from "./components/MaterialsDialog";
import ToastStack from "./components/Toast";
import Toolbar from "./components/Toolbar";

function ZoomControl() {
  const { view } = useAppState();
  return (
    <div
      className="absolute bottom-3 right-3 flex items-center gap-1 rounded-xl p-1 shadow-soft"
      style={{ background: "var(--panel-solid)", border: "1px solid var(--line)" }}
    >
      <button type="button" className="btn !min-h-[2rem] !px-2" onClick={() => controller.zoomBy(1 / 1.2)}>
        −
      </button>
      <button type="button" className="btn !min-h-[2rem] !px-2" onClick={() => controller.fitView()}>
        {Math.round(view.scale * 100)}%
      </button>
      <button type="button" className="btn !min-h-[2rem] !px-2" onClick={() => controller.zoomBy(1.2)}>
        +
      </button>
    </div>
  );
}

async function handleEntry(payload: Record<string, unknown>): Promise<void> {
  if (payload.new) {
    controller.newDoc();
    requestAnimationFrame(() => controller.fitView());
    return;
  }
  if (typeof payload.docId === "string") {
    await controller.openDoc(payload.docId);
  }
}

export default function App() {
  const { agentOpen } = useAppState();
  const [connected, setConnected] = useState<boolean | null>(null);

  // boot: attach to the Anna host if present; otherwise run standalone.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const anna = await connectAnna();
        const theme = anna.theme ?? anna.themeMode;
        if (theme === "light" || theme === "dark") {
          document.documentElement.setAttribute("data-theme", theme);
        }
        anna.on("entry_payload", (p) => void handleEntry(p));
        void anna.window.set_title({ title: "Design" }).catch(() => undefined);
        if (anna.entryPayload) await handleEntry(anna.entryPayload);
        if (!cancelled) setConnected(true);
        void controller.loadModelCatalog();
      } catch {
        if (!cancelled) setConnected(false);
      }
      if (!cancelled) {
        setState({ booted: true });
        requestAnimationFrame(() => controller.fitView());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // global shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        !!t &&
        (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      const meta = e.metaKey || e.ctrlKey;

      if (meta && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) controller.redo();
        else controller.undo();
        return;
      }
      if (meta && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void controller.saveCurrent();
        return;
      }
      if (typing) return;
      if (meta && e.key.toLowerCase() === "c") {
        if (getState().selectedId) {
          e.preventDefault();
          controller.copySelectedLayer();
        }
        return;
      }
      if (meta && e.key.toLowerCase() === "d") {
        const id = getState().selectedId;
        if (id) {
          e.preventDefault();
          controller.duplicateLayer(id);
        }
        return;
      }
      if (e.key.startsWith("Arrow")) {
        const id = getState().selectedId;
        if (id) {
          const layer = getState().doc.layers.find((l) => l.id === id);
          if (layer) {
            e.preventDefault();
            const step = e.shiftKey ? 10 : 1;
            const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
            const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
            controller.patchLayer(id, { x: layer.x + dx, y: layer.y + dy });
          }
        }
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        const id = getState().selectedId;
        if (id) {
          e.preventDefault();
          controller.deleteLayer(id);
        }
      } else if (e.key === "Escape") {
        controller.select(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // paste: an image from the OS clipboard, otherwise the in-app layer clipboard
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const items = e.clipboardData?.items;
      if (items) {
        for (const item of items) {
          if (item.type.startsWith("image/")) {
            const file = item.getAsFile();
            if (file) {
              e.preventDefault();
              // While the image library is open, paste files it there.
              if (getState().showMaterials) void controller.importMaterialFile(file);
              else void importImageFile(file);
              return;
            }
          }
        }
      }
      // No image in the clipboard: fall back to pasting a copied layer.
      if (controller.pasteLayer()) e.preventDefault();
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  // 只在真实工作台挂载后标记接收端，避免把图片投给其他本地页面。
  useEffect(() => {
    const root = document.documentElement;
    const markActive = () => { root.dataset.annaDesignActive = String(Date.now()); };
    root.dataset.annaDesignActive = "0";
    if (document.hasFocus()) markActive();
    window.addEventListener("focus", markActive);
    window.addEventListener("pointerdown", markActive, true);
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== location.origin) return;
      const d = e.data as { __annaDesignBridge?: unknown } | null;
      if (!d || d.__annaDesignBridge !== true) return;
      const msg = d as { kind?: unknown; dataUrl?: unknown; name?: unknown; docId?: unknown };
      const src = msg.dataUrl;
      if (msg.kind !== "import-image" || typeof src !== "string" || !src.startsWith("data:image/")) return;
      const docId = getState().doc.docId;
      const reply = (ok: boolean, message: string) => e.ports[0]?.postMessage({ ok, message });
      void (async () => {
        try {
          const img = new Image();
          img.src = src;
          await img.decode();
          if (getState().doc.docId !== docId || (msg.docId && msg.docId !== docId)) {
            reply(false, "设计稿已切换，请重新采集");
            return;
          }
          const item = { id: crypto.randomUUID(), name: typeof msg.name === "string" ? msg.name : "图片",
            width: img.naturalWidth, height: img.naturalHeight, src };
          controller.update((doc) => { (doc.collectedImages ??= []).unshift(item); });
          reply(true, "已加入当前设计稿的「样式 → 收藏」");
        } catch {
          reply(false, "无法读取这张图片");
          controller.toast("无法读取这张图片", "error");
        }
      })();
    };
    window.addEventListener("message", onMessage);
    return () => {
      delete root.dataset.annaDesignActive;
      window.removeEventListener("focus", markActive);
      window.removeEventListener("pointerdown", markActive, true);
      window.removeEventListener("message", onMessage);
    };
  }, []);

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <Toolbar />
      <GenerateBar />

      {connected === false && (
        <div className="panel px-3 py-2">
          <p className="hint">
            Running standalone. <span className="font-semibold">Export PNG / PSD</span> works offline;{" "}
            <span className="font-semibold">Save / Open</span> need the Anna host.
          </p>
        </div>
      )}

      <main
        className={`grid min-h-0 flex-1 gap-3 overflow-auto scroll-thin ${
          agentOpen
            ? "lg:grid-cols-[210px_minmax(0,1fr)_280px_320px]"
            : "lg:grid-cols-[210px_minmax(0,1fr)_280px]"
        }`}
      >
        <LayersPanel />
        <section className="panel relative min-h-[420px] p-2">
          <CanvasStage />
          <ZoomControl />
        </section>
        <InspectorPanel />
        {agentOpen && <AgentPanel />}
      </main>

      <LibraryDialog />
      <MaterialsDialog />
      <ToastStack />
    </div>
  );
}
