// Thin typed facade over the host runtime SDK (`@anna-ai/app-runtime`).
//
// The SDK is served by the host at a fixed URL (production nexus and the
// `anna-app dev` harness alike), so it is imported at runtime instead of
// bundled — the host contract pins the path, not a package version.

const SDK_URL = "/static/anna-apps/_sdk/latest/index.js";

import type { EditArgs, GenerateArgs, ImageJobView, RawImageModel } from "../types";

export type HostTheme = "light" | "dark";

export interface RpcError extends Error {
  code?: string | number;
  details?: { jsonrpc_code?: number; [k: string]: unknown };
}

export interface StorageListItem {
  key: string;
  etag?: string;
  size_bytes?: number;
  metadata?: Record<string, unknown> | null;
  updated_at?: string | null;
}

export interface FilesListItem {
  path: string;
  size_bytes?: number;
  content_type?: string;
  metadata?: Record<string, unknown> | null;
  updated_at?: string | null;
}

export interface LlmContentBlock {
  type: "text" | "image";
  text?: string;
  data?: string;
  mimeType?: string;
  url?: string;
}

export interface LlmCompleteResult {
  role: string;
  content: { type: "text"; text: string } | Array<{ type: string; text?: string }> | string;
  model?: string;
  stopReason?: "endTurn" | "maxTokens" | "contentFilter" | "toolUse";
}

export interface LlmCompleteInput {
  messages: Array<{ role: "system" | "user" | "assistant"; content: LlmContentBlock | LlmContentBlock[] }>;
  maxTokens?: number;
  temperature?: number;
  systemPrompt?: string;
}

export interface AnnaRuntime {
  entryPayload?: Record<string, unknown>;
  app?: { id: number; slug: string; name: string } | null;
  theme?: HostTheme | null;
  themeMode?: "light" | "dark" | "system" | null;
  locale?: string | null;
  on(event: "entry_payload", fn: (payload: Record<string, unknown>) => void): () => void;
  llm: {
    catalog(args: { serviceType: string }): Promise<{ models: RawImageModel[]; quota: { remainingCU: number } }>;
    complete(req: LlmCompleteInput, opts?: { timeoutMs?: number }): Promise<LlmCompleteResult>;
  };
  image: {
    generateAsync(args: GenerateArgs): Promise<ImageJobView>;
    generateAwait(
      args: GenerateArgs,
      opts?: { onProgress?: (p: { state?: string | null; queuePosition?: number | null }) => void; signal?: AbortSignal; timeoutMs?: number },
    ): Promise<ImageJobView>;
    /** Same job protocol as generate, but over an existing bitmap (± a mask). */
    editAsync(args: EditArgs): Promise<ImageJobView>;
    editAwait(
      args: EditArgs,
      opts?: { onProgress?: (p: { state?: string | null; queuePosition?: number | null }) => void; signal?: AbortSignal; timeoutMs?: number },
    ): Promise<ImageJobView>;
    resign(args: { r2Keys: string[] }): Promise<{ urls: Array<{ r2Key: string; url: string | null }> }>;
  };
  storage: {
    get(args: { key: string }): Promise<{ value: unknown; etag?: string; exists?: boolean }>;
    set(args: {
      key: string;
      value: unknown;
      if_match?: string;
      metadata?: Record<string, unknown>;
    }): Promise<{ etag?: string; ok?: boolean }>;
    delete(args: { key: string; if_match?: string }): Promise<unknown>;
    list(args: { prefix?: string; cursor?: string; limit?: number }): Promise<{
      items: StorageListItem[];
      next_cursor?: string | null;
    }>;
  };
  files: {
    upload_init(args: {
      path: string;
      content_type: string;
      size: number;
      ttl_seconds?: number;
      metadata?: Record<string, unknown>;
    }): Promise<{ upload_id: string; put_url: string; headers: Record<string, string>; expires_at: string }>;
    upload_finalize(args: { path: string; etag?: string; size_bytes: number; metadata?: Record<string, unknown> }): Promise<{
      path: string;
      etag?: string;
      size_bytes?: number;
    }>;
    download_url(args: { path: string; ttl_seconds?: number; disposition?: string }): Promise<{
      get_url: string;
      expires_at: string;
      content_type?: string;
      size_bytes?: number;
    }>;
    list(args: { prefix?: string; cursor?: string; limit?: number }): Promise<{
      items: FilesListItem[];
      next_cursor?: string | null;
    }>;
    delete(args: { path: string }): Promise<unknown>;
  };
  chat: {
    append_artifact(args: { artifact: { kind: string; summary?: string; data?: unknown } }): Promise<{ artifact_id?: string }>;
  };
  window: {
    set_title(args: { title: string }): Promise<unknown>;
  };
}

let runtimePromise: Promise<AnnaRuntime> | null = null;
let connected: AnnaRuntime | null = null;

export function connectAnna(): Promise<AnnaRuntime> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const mod = (await import(/* @vite-ignore */ SDK_URL)) as {
        AnnaAppRuntime: { connect(): Promise<AnnaRuntime> };
      };
      const runtime = await mod.AnnaAppRuntime.connect();
      connected = runtime;
      return runtime;
    })();
    runtimePromise.catch(() => {
      runtimePromise = null;
    });
  }
  return runtimePromise;
}

/** The connected host runtime, or null when running standalone. */
export function getAnna(): AnnaRuntime | null {
  return connected;
}

export function isRpcError(e: unknown): e is RpcError {
  return Boolean(e) && typeof e === "object" && ("code" in (e as object) || "message" in (e as object));
}

export function rpcCode(e: unknown): string {
  if (!isRpcError(e)) return "";
  const c = e.code;
  return typeof c === "string" ? c : c != null ? String(c) : "";
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  if (isRpcError(e)) return e.message;
  return "Unknown error";
}

/** Flatten an `llm.complete` result's content blocks into plain text. */
export function completionText(res: LlmCompleteResult): string {
  const c = res.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((b) => b.text ?? "").join("");
  return c?.text ?? "";
}
