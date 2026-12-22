import { useEffect, useRef, useState } from "react";
import { useAppState } from "../state/store";
import * as controller from "../state/controller";
import { MATERIAL_DEFAULT_CATEGORY } from "../types";

export default function MaterialsDialog() {
  const { showMaterials, materials, materialsLoading, materialFilter, materialQuery } = useAppState();
  const [urlDraft, setUrlDraft] = useState("");
  const [catDraft, setCatDraft] = useState("");
  const [urls, setUrls] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const requestedRef = useRef(new Set<string>());

  // Resolve signed thumbnail URLs lazily, once per material per session.
  useEffect(() => {
    if (!showMaterials) return;
    let cancelled = false;
    void (async () => {
      for (const m of materials) {
        if (requestedRef.current.has(m.id)) continue;
        requestedRef.current.add(m.id);
        try {
          const url = await controller.materialUrl(m);
          if (!cancelled) setUrls((prev) => ({ ...prev, [m.id]: url }));
        } catch {
          /* the thumbnail stays blank; the card still works */
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showMaterials, materials]);

  if (!showMaterials) return null;

  const categories = ["all", ...Array.from(new Set(materials.map((m) => m.category)))];
  const query = materialQuery.trim().toLowerCase();
  const visible = materials.filter(
    (m) => (materialFilter === "all" || m.category === materialFilter) && (!query || m.name.toLowerCase().includes(query)),
  );

  const importUrl = () => {
    void controller.importMaterialUrl(urlDraft, catDraft);
    setUrlDraft("");
  };

  const onFiles = (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) void controller.importMaterialFile(file, catDraft);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4"
      style={{ background: "rgba(20,16,38,0.45)" }}
      onClick={() => controller.closeMaterials()}
    >
      <div
        className="panel flex max-h-[85vh] w-full max-w-3xl flex-col gap-3 p-4"
        style={{ background: "var(--panel-solid)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <span className="text-base font-bold">Image library</span>
          <span className="chip">{materials.length}</span>
          <button type="button" className="btn ml-auto" onClick={() => controller.closeMaterials()}>
            Close
          </button>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-[220px] flex-1 flex-col gap-1">
            <span className="label">Import from URL</span>
            <input
              className="field"
              placeholder="https://…/photo.jpg"
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") importUrl();
              }}
            />
          </label>
          <label className="flex w-40 flex-col gap-1">
            <span className="label">Category</span>
            <input
              className="field"
              placeholder={MATERIAL_DEFAULT_CATEGORY}
              value={catDraft}
              list="material-categories"
              onChange={(e) => setCatDraft(e.target.value)}
            />
            <datalist id="material-categories">
              {categories
                .filter((c) => c !== "all")
                .map((c) => (
                  <option key={c} value={c} />
                ))}
            </datalist>
          </label>
          <button type="button" className="btn" onClick={importUrl}>
            Import
          </button>
          <button type="button" className="btn-primary" onClick={() => fileRef.current?.click()}>
            Upload files
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              onFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        <p className="hint">
          URL import only works for sites that allow cross-origin reads — otherwise drag the image onto the canvas or
          copy it and paste it here.
        </p>

        <div className="flex flex-wrap items-center gap-1.5">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              className="chip"
              style={materialFilter === c ? { background: "var(--accent)", color: "#fff" } : undefined}
              onClick={() => controller.setMaterialFilter(c)}
            >
              {c}
            </button>
          ))}
          <input
            className="field ml-auto w-40"
            placeholder="Search…"
            value={materialQuery}
            onChange={(e) => controller.setMaterialQuery(e.target.value)}
          />
        </div>

        <div className="min-h-0 flex-1 overflow-auto pr-1 scroll-thin">
          {materialsLoading ? (
            <p className="hint p-2">Loading…</p>
          ) : visible.length === 0 ? (
            <p className="hint p-2">
              {materials.length === 0
                ? "Your image library is empty. Import from a URL, upload files, or save an image layer from the canvas."
                : "No images match this filter."}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {visible.map((m) => (
                <figure
                  key={m.id}
                  className="flex flex-col gap-1.5 rounded-xl border p-2"
                  style={{ borderColor: "var(--line)" }}
                >
                  <button
                    type="button"
                    className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg"
                    style={{ background: "var(--bg)" }}
                    title="Add to canvas"
                    onClick={() => void controller.placeMaterial(m.id)}
                  >
                    {urls[m.id] ? (
                      <img src={urls[m.id]} alt={m.name} className="h-full w-full object-contain" />
                    ) : (
                      <span className="hint">…</span>
                    )}
                  </button>
                  <div className="truncate text-xs font-semibold" title={m.name}>
                    {m.name}
                  </div>
                  <input
                    className="field !py-1 text-xs"
                    key={`${m.id}:${m.category}`}
                    defaultValue={m.category}
                    aria-label="Category"
                    onBlur={(e) =>
                      void controller.updateMaterial(m.id, { category: e.target.value.trim() || MATERIAL_DEFAULT_CATEGORY })
                    }
                  />
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className="btn flex-1 !min-h-0 !py-1 text-xs"
                      onClick={() => void controller.placeMaterial(m.id)}
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      className="btn !min-h-0 !py-1 text-xs"
                      onClick={() => void controller.deleteMaterial(m.id)}
                    >
                      Delete
                    </button>
                  </div>
                </figure>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
