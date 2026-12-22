import { useEffect, useState } from "react";

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  onCommit,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(() => String(round(value)));

  useEffect(() => {
    setDraft(String(round(value)));
  }, [value]);

  const commit = () => {
    let n = Number(draft);
    if (!Number.isFinite(n)) {
      setDraft(String(round(value)));
      return;
    }
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    setDraft(String(round(n)));
    onCommit(n);
  };

  return (
    <label className="flex flex-col gap-1">
      <span className="label">{label}</span>
      <input
        className="field"
        type="number"
        value={draft}
        min={min}
        max={max}
        step={step}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

export function ColorField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
}) {
  const hex = /^#[0-9a-fA-F]{6}$/.test(value) ? value : "#000000";
  return (
    <label className="flex flex-col gap-1">
      <span className="label">{label}</span>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={hex}
          onChange={(e) => onCommit(e.target.value)}
          className="h-10 w-12 shrink-0 rounded-lg border"
          style={{ borderColor: "var(--line)", background: "var(--panel-solid)" }}
        />
        <input
          className="field"
          value={value}
          onChange={(e) => onCommit(e.target.value)}
          spellCheck={false}
        />
      </div>
    </label>
  );
}
