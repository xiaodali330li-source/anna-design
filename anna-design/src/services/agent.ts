// The canvas assistant.
//
// The platform's `llm.complete` has no native tool-calling, so the assistant
// speaks a tiny JSON protocol: it answers with `{"reply": "…", "actions":
// [...]}`. This module only talks to the model and turns its text into a
// structured reply — it never touches the canvas. The controller executes the
// returned actions through the same mutations the UI uses, so every step is
// undoable.

import { completionText, type AnnaRuntime, type LlmCompleteInput } from "./annaRuntime";
import type { AgentAction, AgentMessage, DesignDoc, Layer } from "../types";

/** Upper bound on how many canvas edits one turn may apply. */
export const MAX_ACTIONS = 12;

export interface AgentToolSpec {
  name: string;
  summary: string;
  params: string;
}

/**
 * The canvas operations the assistant may request. `target` names an existing
 * layer by id (preferred) or by its exact/partial name.
 */
export const AGENT_TOOLS: AgentToolSpec[] = [
  {
    name: "add_text",
    summary: "Add a text layer.",
    params: "{ text, x?, y?, fontSize?, fill?, align?, name? }",
  },
  {
    name: "add_rect",
    summary: "Add a rectangle layer.",
    params: "{ fill?, x?, y?, width?, height?, cornerRadius?, name? }",
  },
  {
    name: "generate_image",
    summary: "Generate an image with a platform model and add it as a layer.",
    params: "{ prompt, size?, aspect_ratio?, n? }",
  },
  {
    name: "add_image",
    summary: "Add an image from a direct http(s) image URL as a layer.",
    params: "{ url, name? }",
  },
  {
    name: "set_background",
    summary: "Set the canvas background.",
    params: '{ color } // "#rrggbb" or "transparent"',
  },
  {
    name: "set_canvas",
    summary: "Resize the canvas and/or rename the document.",
    params: "{ width?, height?, name? }",
  },
  {
    name: "select_layer",
    summary: "Select a layer so the user can see what you are working on.",
    params: "{ target }",
  },
  {
    name: "update_layer",
    summary: "Move, resize, rotate, fade, hide, lock or rename a layer.",
    params: "{ target, x?, y?, width?, height?, opacity?, rotation?, visible?, locked?, name? }",
  },
  {
    name: "update_text",
    summary: "Change a text layer's content or typography.",
    params: '{ target, text?, fontSize?, fill?, align?, fontFamily? }',
  },
  {
    name: "update_rect",
    summary: "Change a rectangle layer's fill or corner radius.",
    params: "{ target, fill?, cornerRadius? }",
  },
  {
    name: "duplicate_layer",
    summary: "Duplicate a layer.",
    params: "{ target }",
  },
  {
    name: "delete_layer",
    summary: "Delete a layer.",
    params: "{ target }",
  },
  {
    name: "reorder_layer",
    summary: "Move a layer up (+) or down (−) in the stack.",
    params: "{ target, delta } // delta is an integer, e.g. 1 or -1",
  },
];

/** Compact, model-readable description of the current canvas. */
export function summarizeDoc(doc: DesignDoc): string {
  const head = `Canvas "${doc.name}" ${doc.width}×${doc.height}px, background ${doc.background}.`;
  if (!doc.layers.length) return `${head}\nNo layers yet.`;
  const lines = doc.layers.map((l, i) => `- ${layerLine(l, i)}`);
  return `${head}\nLayers (bottom → top):\n${lines.join("\n")}`;
}

function layerLine(l: Layer, index: number): string {
  const geo = `x=${Math.round(l.x)} y=${Math.round(l.y)} ${Math.round(l.width * l.scaleX)}×${Math.round(
    l.height * l.scaleY,
  )}`;
  const flags = [l.visible ? null : "hidden", l.locked ? "locked" : null, l.opacity < 1 ? `opacity ${l.opacity}` : null]
    .filter(Boolean)
    .join(", ");
  const detail =
    l.type === "text"
      ? ` text="${l.text}" fontSize=${l.fontSize} fill=${l.fill}`
      : l.type === "rect"
        ? ` fill=${l.fill}`
        : "";
  return `[${index + 1}] id=${l.id} ${l.type} "${l.name}" (${geo}${flags ? `, ${flags}` : ""})${detail}`;
}

export function buildSystemPrompt(doc: DesignDoc): string {
  const tools = AGENT_TOOLS.map((t) => `- ${t.name}: ${t.params} — ${t.summary}`).join("\n");
  return [
    "You are the design assistant inside Anna's Design app. You edit the user's canvas by replying with JSON.",
    "",
    "Reply with ONLY a JSON object, no markdown fences and no text around it:",
    '{ "reply": "<1–3 sentences, in the user\'s language>", "actions": [ { "tool": "<name>", "args": { ... } } ] }',
    "",
    "Rules:",
    "- `actions` is optional; omit it (or use []) when the user is only chatting or asking a question.",
    "- Reference existing layers with `target`, using the layer id from the snapshot (or its exact name).",
    `- Keep a turn small: at most ${MAX_ACTIONS} actions, only what the user asked for.`,
    "- Never invent layers that are not in the snapshot; if a `target` is missing, explain in `reply` and skip it.",
    "- Coordinates are canvas pixels with the origin at the top-left; `x`/`y` are a layer's top-left corner.",
    "- Use `#rrggbb` for colours. To create new artwork, use `generate_image`.",
    "",
    "Tools:",
    tools,
    "",
    "Canvas snapshot:",
    summarizeDoc(doc),
  ].join("\n");
}

export interface ParsedReply {
  reply: string;
  actions: AgentAction[];
}

/** Pull the outermost JSON object out of a model reply (fences tolerated). */
function extractJson(s: string): string | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  const body = (fenced ? fenced[1] : s).trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  return body.slice(start, end + 1);
}

/** Turn raw model text into a reply plus a validated action list. */
export function parseAgentReply(raw: string): ParsedReply {
  const text = raw.trim();
  const json = extractJson(text);
  if (!json) return { reply: text, actions: [] };
  try {
    const obj = JSON.parse(json) as { reply?: unknown; actions?: unknown };
    const reply = typeof obj.reply === "string" ? obj.reply.trim() : "";
    const actions: AgentAction[] = [];
    if (Array.isArray(obj.actions)) {
      for (const item of obj.actions) {
        if (!item || typeof item !== "object") continue;
        const tool = (item as { tool?: unknown }).tool;
        if (typeof tool !== "string" || !AGENT_TOOLS.some((t) => t.name === tool)) continue;
        const args = (item as { args?: unknown }).args;
        actions.push({ tool, args: args && typeof args === "object" ? (args as Record<string, unknown>) : {} });
        if (actions.length >= MAX_ACTIONS) break;
      }
    }
    return { reply: reply || (actions.length ? "" : text), actions };
  } catch {
    return { reply: text, actions: [] };
  }
}

export interface AgentTurnInput {
  doc: DesignDoc;
  /** Prior turns, oldest first; only the tail is sent for context. */
  history: AgentMessage[];
  text: string;
}

function transcript(m: AgentMessage): string {
  const steps = m.steps?.length ? `\n(actions: ${m.steps.map((s) => s.label).join(", ")})` : "";
  return `${m.text}${steps}`;
}

/** One `llm.complete` round-trip, parsed into a reply plus actions. */
export async function askAgent(anna: AnnaRuntime, input: AgentTurnInput): Promise<ParsedReply> {
  const messages: LlmCompleteInput["messages"] = [
    { role: "system", content: { type: "text", text: buildSystemPrompt(input.doc) } },
    ...input.history.slice(-8).map((m) => ({
      role: m.role,
      content: { type: "text" as const, text: transcript(m) },
    })),
    { role: "user", content: { type: "text" as const, text: input.text } },
  ];
  const res = await anna.llm.complete({ messages, maxTokens: 1500, temperature: 0.3 }, { timeoutMs: 90_000 });
  return parseAgentReply(completionText(res));
}
