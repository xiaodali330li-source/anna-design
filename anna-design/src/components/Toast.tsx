import { useEffect } from "react";
import { useAppState } from "../state/store";
import { clearToast } from "../state/controller";

export default function ToastStack() {
  const toast = useAppState().toast;

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => clearToast(), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  if (!toast) return null;

  const tone =
    toast.tone === "error"
      ? { background: "rgba(239,68,68,0.96)", color: "#fff" }
      : toast.tone === "success"
        ? { background: "rgba(16,185,129,0.96)", color: "#fff" }
        : { background: "var(--panel-solid)", color: "var(--ink)", border: "1px solid var(--line)" };

  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4"
      style={{ bottom: "calc(1rem + var(--safe-bottom))" }}
    >
      <div
        key={toast.id}
        className="pointer-events-auto max-w-md rounded-xl px-4 py-2.5 text-sm font-medium shadow-soft"
        style={tone}
        onClick={() => clearToast()}
      >
        {toast.text}
      </div>
    </div>
  );
}
