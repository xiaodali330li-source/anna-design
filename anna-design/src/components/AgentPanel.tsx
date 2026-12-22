import { useEffect, useRef, useState } from "react";
import { useAppState } from "../state/store";
import * as controller from "../state/controller";
import type { AgentMessage } from "../types";

const SUGGESTIONS = [
  "Add a bold title “Hello”",
  "Turn this into a 1080×1350 poster",
  "Generate a minimal sunset illustration",
  "Add a purple rounded rectangle behind the title",
];

function Bubble({ m }: { m: AgentMessage }) {
  const isUser = m.role === "user";
  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div className="flex max-w-[92%] flex-col gap-1">
        {m.text && (
          <div
            className="whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm"
            style={
              isUser
                ? { background: "linear-gradient(135deg, #8b6cff, #5b3fe0)", color: "#fff" }
                : { background: "var(--panel-solid)", border: "1px solid var(--line)" }
            }
          >
            {m.text}
          </div>
        )}
        {m.steps && m.steps.length > 0 && (
          <div className="flex flex-col gap-1">
            {m.steps.map((s, i) => (
              <div
                key={i}
                title={s.error}
                className="rounded-lg px-2 py-1 text-[11px] font-medium leading-snug"
                style={{
                  background: s.ok ? "rgba(16,185,129,0.12)" : "rgba(239,68,68,0.14)",
                  border: "1px solid var(--line)",
                }}
              >
                <span className="mr-1">{s.ok ? "✓" : "✕"}</span>
                {s.label}
                {!s.ok && s.error ? ` — ${s.error}` : ""}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function AgentPanel() {
  const { agentMessages: messages, agentBusy: busy } = useAppState();
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  const send = (text: string) => {
    const prompt = text.trim();
    if (!prompt || busy) return;
    setDraft("");
    void controller.sendAgentMessage(prompt);
  };

  return (
    <aside className="panel flex min-h-0 flex-col gap-2 p-3">
      <div className="flex shrink-0 items-center gap-1.5">
        <span className="label mr-auto">Assistant</span>
        <button
          type="button"
          className="btn-icon !min-h-0 !min-w-0 p-1 text-sm"
          title="Clear chat"
          disabled={!messages.length || busy}
          onClick={() => controller.clearAgentChat()}
        >
          🗑
        </button>
        <button
          type="button"
          className="btn-icon !min-h-0 !min-w-0 p-1 text-sm"
          title="Hide"
          onClick={() => controller.toggleAgent(false)}
        >
          ✕
        </button>
      </div>

      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto pr-1 scroll-thin">
        {messages.length === 0 ? (
          <div className="flex flex-col gap-2">
            <p className="hint">
              Ask me to edit the canvas — add text, shapes and generated images, resize the document, or tweak any
              layer. Every step is undoable.
            </p>
            <div className="flex flex-col gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="btn !min-h-0 justify-start py-1.5 text-left text-xs"
                  disabled={busy}
                  onClick={() => send(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => <Bubble key={m.id} m={m} />)
        )}
        {busy && <p className="hint animate-pulse">Thinking…</p>}
      </div>

      <div className="flex shrink-0 items-end gap-1.5">
        <textarea
          className="field resize-none"
          rows={2}
          placeholder="Tell the assistant what to do…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(draft);
            }
          }}
        />
        <button type="button" className="btn-primary" disabled={busy || !draft.trim()} onClick={() => send(draft)}>
          {busy ? "…" : "Send"}
        </button>
      </div>
    </aside>
  );
}
