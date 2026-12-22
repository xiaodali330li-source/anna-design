import { useAppState } from "../state/store";
import * as controller from "../state/controller";
import { capabilityRules, estimateCUPerImage, resolveGenModel } from "../services/catalog";

/** A tight label + control pair used across the bar. */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

export default function GenerateBar() {
  const s = useAppState();
  const models = (s.catalog?.models ?? []).filter((m) => m.canGenerate);
  const model = resolveGenModel(models, s.genModelName);
  const rules = capabilityRules(model);

  const showSize = (rules.sizeInput === "size" || rules.sizeInput === "both") && rules.sizeValues.length > 0;
  const showAspect = (rules.sizeInput === "aspect_ratio" || rules.sizeInput === "both") && rules.aspectValues.length > 0;
  const estimate = model ? estimateCUPerImage(model, { size: s.genSize ?? undefined, params: s.genParams }) : null;

  return (
    <section className="panel shrink-0 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="field min-w-[12rem] flex-1"
          placeholder="Describe an image to generate onto the canvas…"
          value={s.genPrompt}
          disabled={!s.catalog}
          onChange={(e) => controller.setGenPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void controller.generate();
          }}
        />
        <button
          type="button"
          className="btn-primary"
          disabled={s.generating || !model || !s.genPrompt.trim()}
          onClick={() => void controller.generate()}
        >
          {s.generating ? "Generating…" : "Generate"}
        </button>
      </div>

      <div className="mt-2 flex flex-wrap items-end gap-2">
        {models.length === 0 ? (
          <span className="hint">
            {s.catalogLoading
              ? "Loading models…"
              : s.catalog
                ? "No image models available."
                : "Models load once the Anna host is connected."}
          </span>
        ) : (
          <>
            <Field label="Model">
              <select
                className="field"
                value={model?.modelName ?? ""}
                onChange={(e) => controller.setGenModel(e.target.value)}
              >
                {models.map((m) => (
                  <option key={m.modelName} value={m.modelName}>
                    {m.displayName}
                    {m.isUserPreferred ? " · preferred" : m.isPlatformDefault ? " · default" : ""}
                  </option>
                ))}
              </select>
            </Field>

            {showSize && (
              <Field label="Size">
                <select
                  className="field"
                  value={s.genSize ?? ""}
                  onChange={(e) => controller.setGenSize(e.target.value || null)}
                >
                  {rules.sizeValues.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
            )}

            {showAspect && (
              <Field label="Aspect">
                <select
                  className="field"
                  value={s.genAspect ?? ""}
                  onChange={(e) => controller.setGenAspect(e.target.value || null)}
                >
                  {rules.aspectValues.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
            )}

            {rules.nMax > 1 && (
              <Field label="Count">
                <select
                  className="field"
                  value={String(s.genN)}
                  onChange={(e) => controller.setGenN(Number(e.target.value))}
                >
                  {Array.from({ length: rules.nMax - rules.nMin + 1 }, (_, i) => rules.nMin + i).map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
            )}

            {rules.resolution && (
              <Field label="Resolution">
                <select
                  className="field"
                  value={String(s.genParams.resolution ?? rules.resolution.default ?? "")}
                  onChange={(e) => controller.setGenParam("resolution", e.target.value)}
                >
                  {rules.resolution.values.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
            )}

            {rules.quality && (
              <Field label="Quality">
                <select
                  className="field"
                  value={String(s.genParams.quality ?? rules.quality.default ?? "")}
                  onChange={(e) => controller.setGenParam("quality", e.target.value)}
                >
                  {rules.quality.values.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
            )}

            {rules.outputFormats.length > 0 && (
              <Field label="Format">
                <select
                  className="field"
                  value={String(s.genParams.output_format ?? rules.outputFormatDefault ?? "")}
                  onChange={(e) => controller.setGenParam("output_format", e.target.value)}
                >
                  {rules.outputFormats.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
            )}

            {rules.webSearch && (
              <label className="flex min-h-[2.5rem] items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={Boolean(s.genParams.enable_web_search)}
                  onChange={(e) => controller.setGenParam("enable_web_search", e.target.checked)}
                />
                Web search
              </label>
            )}

            <div className="ml-auto flex flex-col items-end gap-0.5">
              <span className="hint">
                {estimate ? `${estimate.exact ? "" : "≈"}${estimate.cu} CU / image` : "—"}
                {estimate && s.genN > 1 ? ` · ${estimate.cu * s.genN} CU total` : ""}
              </span>
              <span className="hint">Quota: {s.catalog?.quota.remainingCU ?? 0} CU</span>
            </div>

            <button
              type="button"
              className="btn !min-h-[2.5rem] !px-2"
              title="Refresh models"
              disabled={s.catalogLoading}
              onClick={() => void controller.loadModelCatalog(true)}
            >
              ⟳
            </button>
          </>
        )}
      </div>
    </section>
  );
}
