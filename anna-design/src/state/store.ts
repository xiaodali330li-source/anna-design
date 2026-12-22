// Tiny store: a single state object, listeners, and a React binding.
// No state library — the document is the state, and history lives next to it.

import { useSyncExternalStore } from "react";
import { AgentMessage, Catalog, DesignDoc, DocumentSummary, Material, ViewState, makeDoc } from "../types";

export type ToastTone = "info" | "success" | "error";
export interface Toast {
  id: number;
  text: string;
  tone: ToastTone;
}

export interface AppState {
  booted: boolean;
  doc: DesignDoc;
  selectedId: string | null;
  view: ViewState;
  past: DesignDoc[];
  future: DesignDoc[];
  toast: Toast | null;
  saving: boolean;
  dirty: boolean;
  library: DocumentSummary[];
  showLibrary: boolean;
  /** Platform model catalogue (`llm.catalog`); null until first load. */
  catalog: Catalog | null;
  catalogLoading: boolean;
  genModelName: string | null;
  genPrompt: string;
  genN: number;
  genSize: string | null;
  genAspect: string | null;
  genParams: Record<string, unknown>;
  generating: boolean;
  /** Local background removal (u2netp on WASM) is running. */
  matting: boolean;
  /** Local (no-network) Lanczos upscaling of a layer is running. */
  upscaling: boolean;
  /** Local bitmap → SVG vectorising of a layer is running. */
  vectorizing: boolean;
  /** Erase brush session: the layer being painted and the brush diameter (px). */
  erase: { layerId: string; brush: number; mode: "erase" | "repaint" } | null;
  /** Prompt for the region repaint armed on the selected layer. */
  repaintPrompt: string;
  /** A platform repaint job is in flight. */
  repainting: boolean;
  /** Assistant sidebar: visibility, transcript and in-flight flag. */
  agentOpen: boolean;
  agentMessages: AgentMessage[];
  agentBusy: boolean;
  /** Materials library: the modal, its collection and the list filters. */
  showMaterials: boolean;
  materials: Material[];
  materialsLoading: boolean;
  materialFilter: string;
  materialQuery: string;
}

function initialState(): AppState {
  return {
    booted: false,
    doc: makeDoc(),
    selectedId: null,
    view: { scale: 1, x: 0, y: 0 },
    past: [],
    future: [],
    toast: null,
    saving: false,
    dirty: false,
    library: [],
    showLibrary: false,
    catalog: null,
    catalogLoading: false,
    genModelName: null,
    genPrompt: "",
    genN: 1,
    genSize: null,
    genAspect: null,
    genParams: {},
    generating: false,
    matting: false,
    upscaling: false,
    vectorizing: false,
    erase: null,
    repaintPrompt: "",
    repainting: false,
    agentOpen: false,
    agentMessages: [],
    agentBusy: false,
    showMaterials: false,
    materials: [],
    materialsLoading: false,
    materialFilter: "all",
    materialQuery: "",
  };
}

let state: AppState = initialState();
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

export function getState(): AppState {
  return state;
}

export function setState(patch: Partial<AppState>): void {
  state = { ...state, ...patch };
  emit();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, getState, getState);
}
