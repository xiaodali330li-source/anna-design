import { useAppState } from "../state/store";
import * as controller from "../state/controller";

export default function LibraryDialog() {
  const { showLibrary, library } = useAppState();
  if (!showLibrary) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4"
      style={{ background: "rgba(20,16,38,0.45)" }}
      onClick={() => controller.closeLibrary()}
    >
      <div
        className="panel flex max-h-[80vh] w-full max-w-lg flex-col gap-3 p-4"
        style={{ background: "var(--panel-solid)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <span className="text-base font-bold">Your documents</span>
          <button
            type="button"
            className="btn ml-auto"
            onClick={() => {
              controller.newDoc();
            }}
          >
            New
          </button>
          <button type="button" className="btn" onClick={() => controller.closeLibrary()}>
            Close
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto scroll-thin">
          {library.length === 0 ? (
            <p className="hint p-2">
              No saved documents yet. Use <span className="font-semibold">Save</span> to keep the current
              document in your Anna library.
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {library.map((item) => (
                <div
                  key={item.docId}
                  className="flex items-center gap-3 rounded-xl border p-2.5"
                  style={{ borderColor: "var(--line)" }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{item.name}</div>
                    <div className="hint">
                      {item.width}×{item.height} · {item.layerCount} layers
                      {item.updatedAt ? ` · ${new Date(item.updatedAt).toLocaleString()}` : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void controller.openDoc(item.docId)}
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void controller.deleteDocument(item.docId)}
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
