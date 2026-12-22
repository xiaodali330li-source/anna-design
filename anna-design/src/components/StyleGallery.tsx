import { useEffect, useRef, useState } from "react";
import type { DesignDoc } from "../types";
import * as controller from "../state/controller";
import { STYLE_CATEGORIES, STYLE_PRESETS, StylePreset } from "../data/styles";

/**
 * Inline style picker shown at the bottom of the layers panel.
 *
 * The preview grid lives inside a bordered box with its own scroll area, so a
 * growing catalogue of presets never pushes the panel layout out of shape.
 */
export default function StyleGallery({ doc }: { doc: DesignDoc }) {
  const [active, setActive] = useState<string>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const collected = doc.collectedImages ?? [];
  const count = useRef(collected.length);
  useEffect(() => {
    if (collected.length > count.current) setActive("favorites");
    count.current = collected.length;
  }, [collected.length]);

  const items =
    active === "all" ? STYLE_PRESETS : STYLE_PRESETS.filter((p) => p.category === active);

  const add = async (preset: StylePreset) => {
    setBusy(preset.id);
    try {
      await controller.addStylePreset(preset.url, preset.name);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      data-anna-design-doc={doc.docId}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5 rounded-xl border p-2"
      style={{ borderColor: "var(--line)" }}
    >
      <div className="flex items-center gap-1.5">
        <span className="label">样式</span>
        <span className="hint ml-auto">点击添加到画布</span>
      </div>

      <div className="flex flex-wrap gap-1">
        {["all", "favorites", ...STYLE_CATEGORIES].map((category) => {
          const on = category === active;
          return (
            <button
              key={category}
              type="button"
              aria-pressed={on}
              className="btn !min-h-[1.5rem] !px-2 text-[11px] !font-medium"
              style={
                on
                  ? { borderColor: "var(--accent)", background: "rgba(124,92,255,0.12)" }
                  : undefined
              }
              onClick={() => setActive(category)}
            >
              {category === "favorites" ? `收藏 · ${collected.length}` :
                ({ all: "全部", Painting: "绘画", Graphic: "图形", Digital: "数字" } as Record<string, string>)[category]}
            </button>
          );
        })}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-2 content-start gap-1.5 overflow-auto scroll-thin">
        {active === "favorites" && !collected.length &&
          <p className="hint col-span-2 p-2">还没有收藏。用插件采集的图片会出现在这里。</p>}
        {(active === "favorites" || active === "all") && collected.map((item) => (
          <button key={item.id} type="button" title={`${item.name}：添加到画布`}
            className="flex flex-col gap-1 rounded-lg border p-1 text-left hover:border-accent"
            onClick={() => controller.addImageLayer(item.src, { w: item.width, h: item.height }, item.assetPath, item.name)}>
            <img className="aspect-square w-full rounded-md object-contain" src={item.src} alt={item.name} />
            <span className="w-full truncate px-0.5 text-[10px] font-semibold">{item.name}</span>
          </button>
        ))}
        {items.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="flex flex-col gap-1 rounded-lg border p-1 text-left transition hover:border-accent disabled:opacity-60"
            style={{ borderColor: "var(--line)" }}
            disabled={busy !== null}
            title={preset.name}
            onClick={() => void add(preset)}
          >
            <img
              src={preset.url}
              alt={preset.name}
              className="aspect-square w-full rounded-md object-cover"
            />
            <span className="truncate px-0.5 text-[10px] font-semibold">
              {busy === preset.id ? "Adding…" : preset.name}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
