// @author codex
// @description Typed Tauri IPC and events for ACE++'s Codex subsystem.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";

export type CodexJson =
  | null
  | boolean
  | number
  | string
  | CodexJson[]
  | { [key: string]: CodexJson };
export interface CodexMessage {
  id?: number | string;
  method?: string;
  params?: CodexJson;
  result?: CodexJson;
  error?: CodexJson;
}

export const codexStatus = () =>
  invoke<{ version: string; connected: boolean }>("codex_status");
export const codexRequest = (method: string, params?: CodexJson) =>
  invoke<CodexJson>("codex_request", { method, params });
export const codexRespond = (
  id: number | string,
  result?: CodexJson,
  error?: CodexJson,
) => invoke<void>("codex_respond", { id, result, error });
export const openCodexAuthUrl = (url: string) =>
  invoke<void>("open_codex_auth_url", { url });
export const openCodexUrl = (url: string) => openUrl(url);

export const onCodexMessage = (
  handler: (message: CodexMessage) => void,
): Promise<UnlistenFn> =>
  listen<CodexMessage>("ace:codex-message", (event) => handler(event.payload));
export const onCodexStatus = (
  handler: (status: { message?: string }, connected: boolean | null) => void,
): Promise<UnlistenFn> =>
  Promise.all([
    listen<{ message?: string }>("ace:codex-connected", (event) =>
      handler(event.payload, true),
    ),
    listen<{ message?: string }>("ace:codex-disconnected", (event) =>
      handler(event.payload, false),
    ),
    listen<{ message?: string }>("ace:codex-error", (event) =>
      handler(event.payload, null),
    ),
  ]).then((unlisteners) => () => unlisteners.forEach((unlisten) => unlisten()));
