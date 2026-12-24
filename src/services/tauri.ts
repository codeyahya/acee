// Tauri invoke wrappers and event listeners
// @author cline

import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { AppConfig, FileTreeNode } from '../types';

export { listen };

export async function registerContextMenu(): Promise<void> {
  return invoke<void>('register_context_menu');
}

export async function getLaunchPaths(): Promise<string[]> {
  return invoke<string[]>('get_launch_paths');
}

export async function takePendingLaunchPaths(): Promise<string[]> {
  return invoke<string[]>('take_pending_launch_paths');
}

export async function openDialog(opts?: { multiSelect?: boolean; directory?: boolean }): Promise<string[]> {
  return invoke<string[]>('open_dialog', opts ?? {});
}

export async function readDir(path: string): Promise<FileTreeNode> {
  return invoke<FileTreeNode>('read_dir', { path });
}

export interface FileSearchResults {
  paths: string[];
  truncated: boolean;
}

export interface TextSearchMatch {
  path: string;
  lineNumber: number;
  lineText: string;
}

export interface TextSearchResults {
  matches: TextSearchMatch[];
  truncated: boolean;
}

export async function searchFiles(workspacePath: string, query: string): Promise<FileSearchResults> {
  return invoke<FileSearchResults>('search_files', { workspacePath, query, limit: 100 });
}

export async function searchInFiles(workspacePath: string, query: string): Promise<TextSearchResults> {
  return invoke<TextSearchResults>('search_in_files', { workspacePath, query, limit: 500 });
}

export async function pathIsDirectory(path: string): Promise<boolean> {
  return invoke<boolean>('path_is_directory', { path });
}

export async function readFile(path: string): Promise<{ content: string }> {
  return invoke<{ content: string }>('read_file', { path });
}

export async function readImageData(path: string): Promise<string> {
  return invoke<string>('read_image_data', { path });
}

export async function writeFile(path: string, content: string): Promise<void> {
  return invoke<void>('write_file', { path, content });
}

export async function createFile(path: string): Promise<void> {
  return invoke<void>('create_file', { path });
}

export async function createDir(path: string): Promise<void> {
  return invoke<void>('create_dir', { path });
}

export async function renamePath(oldPath: string, newPath: string): Promise<void> {
  return invoke<void>('rename_path', { oldPath, newPath });
}

export async function copyPath(sourcePath: string, destinationPath: string): Promise<void> {
  return invoke<void>('copy_path', { sourcePath, destinationPath });
}

export async function revealPath(path: string): Promise<void> {
  return invoke<void>('reveal_path', { path });
}

export async function deletePath(path: string, permanent?: boolean): Promise<void> {
  return invoke<void>('delete_path', { path, permanent });
}

export async function watchAdd(path: string): Promise<void> {
  return invoke<void>('watch_add', { path });
}

export async function watchRemove(path: string): Promise<void> {
  return invoke<void>('watch_remove', { path });
}

export async function executeCode(
  filePath: string,
  language: string,
  execId: string
): Promise<string> {
  return invoke<string>('execute_code', { filePath, language, execId });
}

export async function killProcess(execId: string): Promise<void> {
  return invoke<void>('kill_process', { execId });
}

export interface TerminalOutputPayload {
  sessionId: string;
  data: number[];
}

export async function terminalStart(
  sessionId: string,
  workspacePath: string | null,
  columns: number,
  rows: number,
): Promise<string> {
  return invoke<string>('terminal_start', { sessionId, workspacePath, columns, rows });
}

export async function terminalWrite(sessionId: string, data: Uint8Array): Promise<void> {
  return invoke<void>('terminal_write', { sessionId, data: Array.from(data) });
}

export async function terminalResize(sessionId: string, columns: number, rows: number): Promise<void> {
  return invoke<void>('terminal_resize', { sessionId, columns, rows });
}

export async function terminalInterrupt(sessionId: string): Promise<void> {
  return invoke<void>('terminal_interrupt', { sessionId });
}

export async function terminalSetDirectory(sessionId: string, path: string): Promise<void> {
  return invoke<void>('terminal_set_directory', { sessionId, path });
}

export async function terminalRunCode(sessionId: string, filePath: string, language: string): Promise<void> {
  return invoke<void>('terminal_run_code', { sessionId, filePath, language });
}

export async function terminalClose(sessionId: string): Promise<void> {
  return invoke<void>('terminal_close', { sessionId });
}

export async function readConfig(): Promise<Partial<AppConfig> | null> {
  return invoke<Partial<AppConfig> | null>('read_config_cmd');
}

export async function writeConfig(config: AppConfig): Promise<void> {
  return invoke<void>('write_config_cmd', { config });
}

export async function setLastWorkspace(path: string | null): Promise<void> {
  return invoke<void>('set_last_workspace_cmd', { path });
}

export async function getUiSource(componentName: string): Promise<string> {
  return invoke<string>('get_ui_source', { componentName });
}

export async function writeUiSource(componentName: string, source: string): Promise<void> {
  return invoke<void>('write_ui_source', { componentName, source });
}

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export interface LspMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: JsonValue;
  result?: JsonValue;
  error?: { code: number; message: string; data?: JsonValue };
}
export interface LspResponsePayload {
  sessionId: string;
  message: LspMessage;
}
export interface LspErrorPayload {
  sessionId: string;
  message: string;
}
export type LspResponseHandler = (payload: LspResponsePayload) => void;
export type LspErrorHandler = (payload: LspErrorPayload) => void;
export type ExecOutputHandler = (payload: { execId: string; stream: 'stdout' | 'stderr'; line: string; timestamp: number }) => void;
export type ExecExitHandler = (payload: { execId: string; code: number | null; durationMs: number }) => void;
export interface FsFileChangedPayload {
  path: string;
  changeType: string;
  oldPath?: string;
  watchedPath?: string;
}

export type FsFileChangedHandler = (payload: FsFileChangedPayload) => void;
export type FsTreeChangedHandler = (payload: { rootPath: string; changes: any[] }) => void;

export function lspStart(languageId: string, workspacePath: string, sessionId: string): Promise<string> {
  return invoke<string>('lsp_start', { languageId, workspacePath, sessionId });
}

export function lspResolveProjectRoot(
  languageId: string,
  workspacePath: string,
  filePath: string,
): Promise<string> {
  return invoke<string>('lsp_resolve_project_root', { languageId, workspacePath, filePath });
}

export function lspSend(sessionId: string, message: LspMessage): Promise<void> {
  return invoke<void>('lsp_send', { sessionId, message });
}

export function lspStop(sessionId: string): Promise<void> {
  return invoke<void>('lsp_stop', { sessionId });
}

export function onLspResponse(handler: LspResponseHandler): Promise<UnlistenFn> {
  return listen<LspResponsePayload>('ace:lsp-response', (event) => handler(event.payload));
}

export function onLspError(handler: LspErrorHandler): Promise<UnlistenFn> {
  return listen<LspErrorPayload>('ace:lsp-error', (event) => handler(event.payload));
}

export function onExecOutput(handler: ExecOutputHandler): Promise<UnlistenFn> {
  return listen<{ execId: string; stream: 'stdout' | 'stderr'; line: string; timestamp: number }>('ace:exec-output', (event) => handler(event.payload));
}

export function onExecExit(handler: ExecExitHandler): Promise<UnlistenFn> {
  return listen<{ execId: string; code: number | null; durationMs: number }>('ace:exec-exit', (event) => handler(event.payload));
}

export function onTerminalOutput(handler: (payload: TerminalOutputPayload) => void): Promise<UnlistenFn> {
  return listen<TerminalOutputPayload>('ace:terminal-output', (event) => handler(event.payload));
}

export function onTerminalExit(handler: (payload: { sessionId: string; code: number | null }) => void): Promise<UnlistenFn> {
  return listen<{ sessionId: string; code: number | null }>(
    'ace:terminal-exit',
    (event) => handler(event.payload),
  );
}

export function onTerminalError(handler: (payload: { sessionId: string; message: string }) => void): Promise<UnlistenFn> {
  return listen<{ sessionId: string; message: string }>(
    'ace:terminal-error',
    (event) => handler(event.payload),
  );
}

export function onFsFileChanged(handler: FsFileChangedHandler): Promise<UnlistenFn> {
  return listen<FsFileChangedPayload>('ace:fs-file-changed', (event) => handler(event.payload));
}

export function onFsTreeChanged(handler: FsTreeChangedHandler): Promise<UnlistenFn> {
  return listen<{ rootPath: string; changes: any[] }>('ace:fs-tree-changed', (event) => handler(event.payload));
}
