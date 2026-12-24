// AppLayout — main shell: sidebar, tabs, editor, terminal, statusbar
// @author cline

// customized from app

import {
  useState,
  useEffect,
  useCallback,
  useRef,
  type CSSProperties,
} from "react";
import FileExplorer from "./FileExplorer";
import TabBar from "./TabBar";
import Editor from "./Editor";
import { isImagePath } from "../types";
import Terminal from "./Terminal";
import StatusBar from "./StatusBar";
import Settings from "./Settings";
import FileSearch from "./FileSearch";
import CustomizeUI from "./CustomizeUI";
import CodexPanel from "./CodexPanel";
import { Bot, FolderTree } from "lucide-react";
import { getThemeColors } from "./Editor";
import {
  deletePath,
  getLaunchPaths,
  onFsFileChanged,
  openDialog,
  pathIsDirectory,
  readFile,
  registerContextMenu,
  renamePath,
  listen,
  setLastWorkspace,
  takePendingLaunchPaths,
  writeFile,
  watchAdd,
  watchRemove,
  type FsFileChangedPayload,
} from "../services/tauri";
import { getLanguageId, type AppConfig, type OpenFile } from "../types";
import {
  getCurrentWindow,
  type CloseRequestedEvent,
} from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { ChevronRight, Download, Play, Settings as SettingsIcon, X } from "lucide-react";
import {
  getLspLanguageId,
  subscribeLspStatus,
  type LspStatus,
} from "../services/lsp";
import logo from "../assets/icons/ACEpp.png";

const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 480;
const MIN_TERMINAL_HEIGHT = 100;
const MAX_TERMINAL_HEIGHT = 800;
const MIN_EDITOR_HEIGHT = 140;
const RECOVERY_STORAGE_PREFIX = "acepp-crash-recovery-v1";

interface RecoveryDraft {
  path: string;
  content: string;
  savedContent: string;
  cursor: OpenFile["cursor"];
  scrollTop: number;
}

function isTitlebarControl(target: EventTarget | null) {
  return (
    target instanceof Element &&
    Boolean(target.closest('button, a, input, select, textarea, [role="menu"]'))
  );
}

function normalizeFsPath(path: string) {
  let portablePath = path.replace(/\\/g, "/");
  if (portablePath.toLowerCase().startsWith("//?/unc/")) {
    portablePath = `//${portablePath.slice(8)}`;
  } else if (portablePath.startsWith("//?/")) {
    portablePath = portablePath.slice(4);
  }
  const normalized = portablePath.replace(/[\\/]+/g, "/");
  const trimmed =
    normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
  return /windows/i.test(window.navigator.userAgent)
    ? trimmed.toLowerCase()
    : trimmed;
}

function isPathWithin(path: string, root: string) {
  const normalizedPath = normalizeFsPath(path);
  const normalizedRoot = normalizeFsPath(root);
  return (
    normalizedPath === normalizedRoot ||
    normalizedPath.startsWith(`${normalizedRoot}/`)
  );
}

function pathsOverlap(left: string, right: string) {
  return isPathWithin(left, right) || isPathWithin(right, left);
}

function parentDirectory(path: string) {
  const parent = path.replace(/[\\/][^\\/]*$/, "");
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}\\`;
  return parent || (path.startsWith("/") ? "/" : path);
}

async function readStableFileContent(path: string) {
  let previousContent: string | null = null;
  let latestContent = "";
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      latestContent = (await readFile(path)).content;
      if (previousContent === latestContent) return latestContent;
      previousContent = latestContent;
      lastError = undefined;
    } catch (error) {
      lastError = error;
    }
    if (attempt < 4)
      await new Promise((resolve) => window.setTimeout(resolve, 70));
  }
  if (lastError !== undefined) throw lastError;
  return latestContent;
}

type LineChange = { start: number; end: number; replacement: string[] };

function findLineChange(base: string[], revised: string[]): LineChange | null {
  if (
    base.length === revised.length &&
    base.every((line, index) => line === revised[index])
  )
    return null;
  let start = 0;
  while (
    start < base.length &&
    start < revised.length &&
    base[start] === revised[start]
  )
    start += 1;
  let baseEnd = base.length;
  let revisedEnd = revised.length;
  while (
    baseEnd > start &&
    revisedEnd > start &&
    base[baseEnd - 1] === revised[revisedEnd - 1]
  ) {
    baseEnd -= 1;
    revisedEnd -= 1;
  }
  return { start, end: baseEnd, replacement: revised.slice(start, revisedEnd) };
}

function mergeExternalChanges(
  baseContent: string,
  localContent: string,
  diskContent: string,
) {
  if (localContent === baseContent)
    return localContent === diskContent ? localContent : diskContent;
  if (diskContent === baseContent || localContent === diskContent)
    return localContent;

  const base = baseContent.split("\n");
  const local = localContent.split("\n");
  const disk = diskContent.split("\n");
  const localChange = findLineChange(base, local);
  const diskChange = findLineChange(base, disk);
  if (!localChange) return diskContent;
  if (!diskChange) return localContent;

  const changes = [localChange, diskChange].sort(
    (left, right) => left.start - right.start || left.end - right.end,
  );
  const [first, second] = changes;
  const samePointInsertions =
    first.start === first.end &&
    second.start === second.end &&
    first.start === second.start;
  if (first.end <= second.start && !samePointInsertions) {
    const merged = [
      ...base.slice(0, first.start),
      ...first.replacement,
      ...base.slice(first.end, second.start),
      ...second.replacement,
      ...base.slice(second.end),
    ];
    return merged.join("\n");
  }

  const conflictStart = Math.min(localChange.start, diskChange.start);
  const conflictEnd = Math.max(localChange.end, diskChange.end);
  return [
    ...base.slice(0, conflictStart),
    "<<<<<<< ACE++ unsaved changes",
    ...localChange.replacement,
    "||||||| original file",
    ...base.slice(conflictStart, conflictEnd),
    "=======",
    ...diskChange.replacement,
    ">>>>>>> changes from disk",
    ...base.slice(conflictEnd),
  ].join("\n");
}

export default function AppLayout({
  config,
  onConfigChange,
}: {
  config: AppConfig;
  onConfigChange: (cfg: AppConfig) => Promise<void>;
}) {
  const isBlankWindow =
    new URLSearchParams(window.location.search).get("aceppBlankWindow") === "1";
  const [workspacePath, setWorkspacePath] = useState<string | null>(() =>
    isBlankWindow ? null : config.workspaces.lastWorkspace,
  );
  const [openFiles, setOpenFiles] = useState<OpenFile[]>([]);
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);
  const [splitFileId, setSplitFileId] = useState<string | null>(null);
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(
    () => new Set(isBlankWindow ? [] : (config.session.expandedPaths ?? [])),
  );
  const [contentChangeVersion, setContentChangeVersion] = useState(0);
  const [filesystemChangeVersion, setFilesystemChangeVersion] = useState(0);
  const [openingOperations, setOpeningOperations] = useState<Set<string>>(
    () => new Set(),
  );
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<string | null>(() =>
    isBlankWindow ? null : (config.session.selectedNode ?? null),
  );
  const [sessionRestored, setSessionRestored] = useState(false);
  const [recoveryDrafts, setRecoveryDrafts] = useState<RecoveryDraft[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchMode, setSearchMode] = useState<"files" | "text">("files");
  const [searchNavigation, setSearchNavigation] = useState<{
    fileId: string;
    lineNumber: number;
    requestId: number;
  } | null>(null);
  const [showCustomize, setShowCustomize] = useState(false);
  const [showExplorer, setShowExplorer] = useState(true);
  const [showCodex, setShowCodex] = useState(false);
  const [showTerminal, setShowTerminal] = useState(false);
  const [lspStatuses, setLspStatuses] = useState<Map<string, LspStatus>>(
    () => new Map(),
  );
  const [runRequest, setRunRequest] = useState(0);
  const [pendingRunFileId, setPendingRunFileId] = useState<string | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(config.ui.sidebarWidth);
  const [terminalHeight, setTerminalHeight] = useState(
    config.ui.terminalHeight,
  );
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const [helpDialog, setHelpDialog] = useState<"shortcuts" | "about" | null>(
    null,
  );
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [closePrompt, setClosePrompt] = useState<{
    files: OpenFile[];
    error: string | null;
    action: "window" | "workspace";
  } | null>(null);
  const openingPaths = useRef(new Set<string>());
  const externalReadVersionsRef = useRef(new Map<string, number>());
  const sessionRestoredRef = useRef(false);
  const launchPathsHandledRef = useRef(false);
  const sessionSaveTimerRef = useRef<number | null>(null);
  const configRef = useRef(config);
  const onConfigChangeRef = useRef(onConfigChange);
  const persistSessionRef = useRef<() => Promise<void>>(async () => {});
  const sidebarWidthRef = useRef(sidebarWidth);
  const terminalHeightRef = useRef(terminalHeight);
  const mainPanelRef = useRef<HTMLElement>(null);
  const titlebarRef = useRef<HTMLElement>(null);
  const titlebarDragStart = useRef<{
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const openFilesRef = useRef(openFiles);
  const lastClosedFilesRef = useRef<OpenFile[]>([]);
  const searchNavigationIdRef = useRef(0);
  const reopeningClosedFilesRef = useRef(false);
  const saveFileRef = useRef<
    (fileId: string, notifyError?: boolean) => Promise<boolean>
  >(() => Promise.resolve(false));
  const closeHandlingRef = useRef(false);
  const recoveryStorageKey = `${RECOVERY_STORAGE_PREFIX}:${getCurrentWindow().label}`;

  const clearRecoveryDrafts = useCallback(() => {
    try { localStorage.removeItem(recoveryStorageKey); } catch (error) { console.error("Could not clear recovery drafts", error); }
    setRecoveryDrafts([]);
  }, [recoveryStorageKey]);

  const installAppUpdate = useCallback(async () => {
    if (!availableUpdate || updateBusy) return;
    setUpdateBusy(true);
    try {
      await availableUpdate.downloadAndInstall();
      await relaunch();
    } catch (error) {
      console.error("Could not install ACE++ update", error);
      setUpdateBusy(false);
    }
  }, [availableUpdate, updateBusy]);

  useEffect(() => {
    let disposed = false;
    void check().then((update) => {
      if (disposed || !update) return;
      setAvailableUpdate(update);
    }).catch((error: unknown) => {
      console.info("ACE++ update check was unavailable", error);
    });
    return () => { disposed = true; };
  }, []);

  const updateOpenFiles = useCallback(
    (update: (files: OpenFile[]) => OpenFile[]) => {
      const updatedFiles = update(openFilesRef.current);
      openFilesRef.current = updatedFiles;
      setOpenFiles(updatedFiles);
    },
    [],
  );

  const recoverDrafts = useCallback(() => {
    const next = [...openFilesRef.current];
    for (const draft of recoveryDrafts) {
      const existing = next.findIndex((file) => file.path === draft.path);
      const recovered: OpenFile = {
        id: existing >= 0 ? next[existing].id : `${draft.path}-recovered-${Date.now()}-${next.length}`,
        path: draft.path,
        name: draft.path.split(/[\\/]/).filter(Boolean).pop() || draft.path,
        language: getLanguageId(draft.path),
        content: draft.content,
        savedContent: draft.savedContent,
        dirty: draft.content !== draft.savedContent,
        cursor: draft.cursor,
        scrollTop: draft.scrollTop,
        lastAccessed: Date.now(),
      };
      if (existing >= 0) next[existing] = recovered;
      else next.push(recovered);
    }
    updateOpenFiles(() => next);
    const first = recoveryDrafts[0];
    if (first) setActiveFileId(next.find((file) => file.path === first.path)?.id ?? null);
    setRecoveryDrafts([]);
  }, [recoveryDrafts, updateOpenFiles]);

  useEffect(() => {
    if (isBlankWindow) return;
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(recoveryStorageKey) ?? "[]");
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((item): item is RecoveryDraft =>
          item && typeof item.path === "string" && typeof item.content === "string" &&
          typeof item.savedContent === "string" && item.content !== item.savedContent &&
          item.cursor && typeof item.cursor.line === "number" && typeof item.cursor.column === "number" &&
          typeof item.scrollTop === "number" && !isImagePath(item.path),
        );
        if (valid.length) setRecoveryDrafts(valid);
      }
    } catch (error) { console.error("Could not read crash recovery drafts", error); }
  }, [isBlankWindow, recoveryStorageKey]);
  const setOpeningOperation = useCallback((key: string, isOpening: boolean) => {
    setOpeningOperations((current) => {
      const next = new Set(current);
      if (isOpening) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const handleWorkspaceLoadingChange = useCallback(
    (path: string, isLoading: boolean) => {
      setOpeningOperation(`folder:${path}`, isLoading);
    },
    [setOpeningOperation],
  );
  const refreshFilesystemAfterTerminalCommand = useCallback(() => {
    window.setTimeout(
      () => setFilesystemChangeVersion((version) => version + 1),
      350,
    );
  }, []);

  const activeFile = openFiles.find((f) => f.id === activeFileId) ?? null;
  const openingOperation = Array.from(openingOperations).slice(-1)[0];
  const openingPath = openingOperation?.slice(openingOperation.indexOf(":") + 1);
  const openingName = openingPath?.split(/[\\/]/).filter(Boolean).pop();
  const activeTabTitle = activeFile
    ? activeFile.path.split(/[\\/]/).filter(Boolean).pop() || activeFile.name
    : null;
  const nativeWindowTitle = activeTabTitle
    ? `${activeTabTitle} - ACE++`
    : "Awesome Code Editor++";
  const splitFile = openFiles.find((f) => f.id === splitFileId) ?? null;
  const themeColors = getThemeColors(config.theme);
  openFilesRef.current = openFiles;
  configRef.current = config;
  onConfigChangeRef.current = onConfigChange;
  useEffect(() => {
    void getCurrentWindow()
      .setTitle(nativeWindowTitle)
      .catch((error) => {
        console.error("Could not update the window title", error);
      });
  }, [nativeWindowTitle]);

  useEffect(() => {
    if (!splitEditorOpen) return;
    const splitFileIsAvailable = openFiles.some(
      (file) => file.id === splitFileId,
    );
    if (splitFileIsAvailable) return;
    const nextSplitFileId =
      openFiles.find((file) => file.id === activeFileId)?.id ??
      openFiles[0]?.id ??
      null;
    if (nextSplitFileId !== splitFileId) setSplitFileId(nextSplitFileId);
  }, [activeFileId, openFiles, splitEditorOpen, splitFileId]);

  persistSessionRef.current = async () => {
    if (!sessionRestoredRef.current) return;
    if (sessionSaveTimerRef.current !== null) {
      window.clearTimeout(sessionSaveTimerRef.current);
      sessionSaveTimerRef.current = null;
    }
    const currentConfig = configRef.current;
    const currentFiles = openFilesRef.current;
    const activePath =
      currentFiles.find((file) => file.id === activeFileId)?.path ?? null;
    await onConfigChangeRef.current({
      ...currentConfig,
      session: {
        ...currentConfig.session,
        openFiles: currentFiles.map((file) => file.path),
        activeFile: activePath,
        expandedPaths: [...expandedPaths],
        selectedNode,
      },
    });
  };

  useEffect(() => {
    let cancelled = false;
    if (isBlankWindow) {
      sessionRestoredRef.current = true;
      setSessionRestored(true);
      return;
    }

    const restoreSafetyTimer = window.setTimeout(() => {
      if (!cancelled && !sessionRestoredRef.current) {
        sessionRestoredRef.current = true;
        setSessionRestored(true);
        window.alert(
          "ACE++ took too long to restore your session and will start with an empty workspace.",
        );
      }
    }, 10000);

    const storedPaths = [...new Set(config.session.openFiles ?? [])];
    void Promise.all(
      storedPaths.map(async (path, index) => {
        try {
          const { content } = isImagePath(path) ? { content: "" } : await readFile(path);
          const file: OpenFile = {
            id: `${path}-${Date.now()}-${index}`,
            path,
            name: path.split(/[\\/]/).filter(Boolean).pop() || path,
            language: getLanguageId(path),
            content,
            savedContent: content,
            dirty: false,
            cursor: { line: 0, column: 0 },
            scrollTop: 0,
            lastAccessed: Date.now(),
          };
          return { file, error: null };
        } catch (error) {
          console.error(`Could not restore ${path}`, error);
          return { file: null, error: `${path}: ${String(error)}` };
        }
      }),
    )
      .then((results) => {
        if (cancelled) return;
        const restoredFiles = results.flatMap((result) =>
          result.file ? [result.file] : [],
        );
        const failures = results.flatMap((result) =>
          result.error ? [result.error] : [],
        );
        updateOpenFiles(() => restoredFiles);
        const active =
          restoredFiles.find(
            (file) => file.path === config.session.activeFile,
          ) ??
          restoredFiles[0] ??
          null;
        setActiveFileId(active?.id ?? null);
        setSelectedNode(active?.path ?? config.session.selectedNode ?? null);
        setExpandedPaths(new Set(config.session.expandedPaths ?? []));
        sessionRestoredRef.current = true;
        setSessionRestored(true);
        if (failures.length > 0) {
          window.alert(
            `Some files from the previous session could not be restored:\n${failures.join("\n")}`,
          );
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.error("Could not restore the previous session", error);
        sessionRestoredRef.current = true;
        setSessionRestored(true);
        window.alert(
          `Could not restore the previous session: ${String(error)}`,
        );
      });

    return () => {
      cancelled = true;
      window.clearTimeout(restoreSafetyTimer);
    };
  }, []);

  useEffect(() => {
    const active = openFilesRef.current.find(
      (file) => file.id === activeFileId,
    );
    if (active) setSelectedNode(active.path);
  }, [activeFileId]);

  const openFilePathsKey = JSON.stringify(openFiles.map((file) => file.path));
  useEffect(() => {
    if (!sessionRestored || isBlankWindow) return;
    if (sessionSaveTimerRef.current !== null) {
      window.clearTimeout(sessionSaveTimerRef.current);
    }
    sessionSaveTimerRef.current = window.setTimeout(() => {
      sessionSaveTimerRef.current = null;
      void persistSessionRef.current().catch((error: unknown) => {
        console.error("Could not persist the current session", error);
        window.alert(`Could not save the current session: ${String(error)}`);
      });
    }, 250);
    return () => {
      if (sessionSaveTimerRef.current !== null) {
        window.clearTimeout(sessionSaveTimerRef.current);
        sessionSaveTimerRef.current = null;
      }
    };
  }, [
    activeFileId,
    expandedPaths,
    isBlankWindow,
    openFilePathsKey,
    selectedNode,
    sessionRestored,
  ]);

  useEffect(() => {
    const persistBeforePageHide = () => {
      void persistSessionRef.current().catch((error: unknown) => {
        console.error(
          "Could not persist the session before page refresh",
          error,
        );
      });
      const drafts = [...recoveryDrafts, ...openFilesRef.current
        .filter((file) => file.dirty && !isImagePath(file.path))
        .map(({ path, content, savedContent, cursor, scrollTop }) => ({ path, content, savedContent, cursor, scrollTop }))];
      try {
        if (drafts.length) localStorage.setItem(recoveryStorageKey, JSON.stringify([...new Map(drafts.map((draft) => [draft.path, draft])).values()]));
        else localStorage.removeItem(recoveryStorageKey);
      } catch (error) { console.error("Could not save crash recovery drafts", error); }
    };
    window.addEventListener("pagehide", persistBeforePageHide);
    return () => window.removeEventListener("pagehide", persistBeforePageHide);
  }, [recoveryStorageKey, recoveryDrafts]);

  useEffect(() => {
    if (!sessionRestored || isBlankWindow) return;
    const timer = window.setTimeout(() => {
      const drafts = [...recoveryDrafts, ...openFiles
        .filter((file) => file.dirty && !isImagePath(file.path))
        .map(({ path, content, savedContent, cursor, scrollTop }) => ({ path, content, savedContent, cursor, scrollTop }))];
      try {
        if (drafts.length) localStorage.setItem(recoveryStorageKey, JSON.stringify([...new Map(drafts.map((draft) => [draft.path, draft])).values()]));
        else localStorage.removeItem(recoveryStorageKey);
      } catch (error) { console.error("Could not save crash recovery drafts", error); }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [openFiles, recoveryDrafts, sessionRestored, isBlankWindow, recoveryStorageKey]);

  useEffect(() => {
    setLspStatuses(new Map());
    if (!workspacePath) return;
    return subscribeLspStatus((status) => {
      if (status.workspacePath === workspacePath) {
        setLspStatuses((statuses) =>
          new Map(statuses).set(status.languageId, status),
        );
      }
    });
  }, [workspacePath]);

  useEffect(() => {
    const root = document.documentElement;
    const previousSurface = root.style.getPropertyValue("--surface");
    const previousForeground = root.style.getPropertyValue("--foreground");
    const previousColorScheme = root.style.colorScheme;
    root.style.setProperty("--surface", themeColors.background);
    root.style.setProperty("--foreground", themeColors.foreground);
    root.style.colorScheme = themeColors.base === "vs" ? "light" : "dark";
    return () => {
      if (previousSurface) root.style.setProperty("--surface", previousSurface);
      else root.style.removeProperty("--surface");
      if (previousForeground)
        root.style.setProperty("--foreground", previousForeground);
      else root.style.removeProperty("--foreground");
      root.style.colorScheme = previousColorScheme;
    };
  }, [themeColors]);

  useEffect(() => {
    sidebarWidthRef.current = config.ui.sidebarWidth;
    setSidebarWidth(config.ui.sidebarWidth);
  }, [config.ui.sidebarWidth]);

  useEffect(() => {
    terminalHeightRef.current = config.ui.terminalHeight;
    setTerminalHeight(config.ui.terminalHeight);
  }, [config.ui.terminalHeight]);

  useEffect(() => {
    const updateMaximized = () => {
      void getCurrentWindow()
        .isMaximized()
        .then((maximized) => {
          setIsMaximized(maximized);
        })
        .catch((error) => console.error("Could not read window state", error));
    };
    updateMaximized();
    const window = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void window
      .onResized(() => updateMaximized())
      .then((stopListening) => {
        if (disposed) stopListening();
        else unlisten = stopListening;
      })
      .catch((error) =>
        console.error("Could not observe window resizing", error),
      );
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    void getCurrentWindow()
      .setShadow(!isMaximized)
      .catch((error) => console.error("Could not update the window shadow", error));
  }, [isMaximized]);

  const handleOpenFile = useCallback(
    async (path: string) => {
      const isAbsolutePath =
        path.startsWith("/") ||
        /^[A-Za-z]:[\\/]/.test(path) ||
        path.startsWith("\\\\");
      const resolvedPath =
        !isAbsolutePath && workspacePath
          ? `${workspacePath.replace(/[\\/]+$/, "")}/${path.replace(/^[\\/]+/, "")}`
          : path;
      const normalizedPath = normalizeFsPath(resolvedPath);
      const existing = openFilesRef.current.find(
        (file) => normalizeFsPath(file.path) === normalizedPath,
      );
      if (existing) {
        setActiveFileId(existing.id);
        return existing.id;
      }
      if (openingPaths.current.has(resolvedPath)) return null;
      openingPaths.current.add(resolvedPath);
      setOpeningOperation(`file:${resolvedPath}`, true);
      const id = `${resolvedPath}-${Date.now()}`;
      try {
        const result = isImagePath(resolvedPath)
          ? { content: "" }
          : await readFile(resolvedPath);
        const newFile: OpenFile = {
          id,
          path: resolvedPath,
          name: resolvedPath.split(/[\\/]/).filter(Boolean).pop() || resolvedPath,
          language: getLanguageId(resolvedPath),
          content: result.content,
          savedContent: result.content,
          dirty: false,
          cursor: { line: 0, column: 0 },
          scrollTop: 0,
          lastAccessed: Date.now(),
        };
        updateOpenFiles((files) => [...files, newFile]);
        setActiveFileId(id);
        return id;
      } catch (error) {
        console.error(`Could not open ${resolvedPath}`, error);
        window.alert(`Could not open file ${resolvedPath}: ${String(error)}`);
        return null;
      } finally {
        openingPaths.current.delete(resolvedPath);
        setOpeningOperation(`file:${resolvedPath}`, false);
      }
    },
    [setOpeningOperation, updateOpenFiles, workspacePath],
  );

  const handleOpenSearchMatch = useCallback(
    async (path: string, lineNumber: number) => {
      const fileId = await handleOpenFile(path);
      if (!fileId) return;
      searchNavigationIdRef.current += 1;
      setSearchNavigation({
        fileId,
        lineNumber,
        requestId: searchNavigationIdRef.current,
      });
    },
    [handleOpenFile],
  );

  const handleContentChange = useCallback(
    (fileId: string, content: string) => {
      if (
        openFilesRef.current.find((file) => file.id === fileId)?.content ===
        content
      )
        return;
      updateOpenFiles((files) =>
        files.map((file) =>
          file.id === fileId
            ? { ...file, content, dirty: content !== file.savedContent }
            : file,
        ),
      );
      setContentChangeVersion((version) => version + 1);
    },
    [updateOpenFiles],
  );

  const handleCursorChange = useCallback(
    (fileId: string, cursor: OpenFile["cursor"]) => {
      updateOpenFiles((files) =>
        files.map((file) => (file.id === fileId ? { ...file, cursor } : file)),
      );
    },
    [updateOpenFiles],
  );

  const handleSaveFile = useCallback(
    async (fileId: string, notifyError = true) => {
      const file = openFilesRef.current.find((item) => item.id === fileId);
      if (!file) return false;
      if (!file.dirty) return true;
      try {
        await writeFile(file.path, file.content);
        updateOpenFiles((files) =>
          files.map((item) =>
            item.id === fileId
              ? {
                  ...item,
                  savedContent: file.content,
                  dirty: item.content !== file.content,
                }
              : item,
          ),
        );
        return true;
      } catch (error) {
        console.error(`Could not save ${file.path}`, error);
        if (notifyError)
          window.alert(`Could not save ${file.name}: ${String(error)}`);
        return false;
      }
    },
    [updateOpenFiles],
  );

  saveFileRef.current = handleSaveFile;

  useEffect(() => {
    if (!config.autosave) return;
    const timers = openFilesRef.current
      .filter((file) => file.dirty)
      .map((file) =>
        window.setTimeout(() => {
          void handleSaveFile(file.id).catch((error: unknown) => {
            console.error(`Autosave failed for ${file.path}`, error);
            window.alert(
              `Autosave failed for ${file.name}: ${String(error)}`,
            );
          });
        }, 700),
      );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [config.autosave, contentChangeVersion, handleSaveFile]);

  const requestWindowClose = useCallback(async () => {
    try {
      await persistSessionRef.current();
    } catch (error) {
      console.error("Could not save the current session before closing", error);
      window.alert(`Could not save the current session: ${String(error)}`);
      return;
    }
    const unsavedFiles = openFilesRef.current.filter((file) => file.dirty);
    if (unsavedFiles.length > 0) {
      setClosePrompt(
        (current) =>
          current ?? { files: unsavedFiles, error: null, action: "window" },
      );
      return;
    }
    try {
      if (workspacePath) await setLastWorkspace(workspacePath);
      await getCurrentWindow().destroy();
    } catch (error) {
      console.error("Could not close the window", error);
      window.alert(`Could not close the window: ${String(error)}`);
    }
  }, [workspacePath]);

  const clearCurrentWorkspace = async () => {
    const currentConfig = configRef.current;
    await onConfigChangeRef.current({
      ...currentConfig,
      workspaces: { ...currentConfig.workspaces, lastWorkspace: null },
      session: {
        ...currentConfig.session,
        openFiles: [],
        activeFile: null,
        expandedPaths: [],
        selectedNode: null,
      },
    });
    await setLastWorkspace(null);
    openFilesRef.current = [];
    lastClosedFilesRef.current = [];
    externalReadVersionsRef.current.clear();
    setOpenFiles([]);
    setActiveFileId(null);
    setWorkspacePath(null);
    setExpandedPaths(new Set());
    setSelectedNode(null);
    setSplitEditorOpen(false);
    setSplitFileId(null);
    setShowTerminal(false);
    setFilesystemChangeVersion((version) => version + 1);
    setClosePrompt(null);
  };

  const requestWorkspaceClose = async () => {
    setOpenMenu(null);
    const unsavedFiles = openFilesRef.current.filter((file) => file.dirty);
    if (unsavedFiles.length > 0) {
      setClosePrompt({ files: unsavedFiles, error: null, action: "workspace" });
      return;
    }
    try {
      await clearCurrentWorkspace();
    } catch (error) {
      console.error("Could not close the current workspace", error);
      window.alert(`Could not close the current workspace: ${String(error)}`);
    }
  };

  const handleWindowCloseRequested = useCallback(
    (event: CloseRequestedEvent) => {
      event.preventDefault();
      void requestWindowClose();
    },
    [requestWindowClose],
  );

  const finishClose = async (saveChanges: boolean) => {
    if (closeHandlingRef.current) return;
    closeHandlingRef.current = true;
    setClosePrompt((current) =>
      current ? { ...current, error: null } : current,
    );
    try {
      if (saveChanges) {
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const dirtyFiles = openFilesRef.current.filter((file) => file.dirty);
          if (dirtyFiles.length === 0) break;
          const saved = await Promise.all(
            dirtyFiles.map((file) => saveFileRef.current(file.id, false)),
          );
          if (saved.some((success) => !success)) {
            setClosePrompt((current) =>
              current
                ? {
                    ...current,
                    files: openFilesRef.current.filter((file) => file.dirty),
                    error:
                      "One or more files could not be saved. Fix the issue and try again, or choose Discard Changes.",
                  }
                : current,
            );
            return;
          }
          await new Promise<void>((resolve) =>
            window.requestAnimationFrame(() => resolve()),
          );
        }
        const remaining = openFilesRef.current.filter((file) => file.dirty);
        if (remaining.length > 0) {
          setClosePrompt((current) =>
            current
              ? {
                  ...current,
                  files: remaining,
                  error:
                    "Some files changed while saving. Try Save & Close again when editing has stopped.",
                }
              : current,
          );
          return;
        }
      }

      if (closePrompt?.action === "workspace") {
        await clearCurrentWorkspace();
      } else {
        await persistSessionRef.current();
        if (workspacePath) await setLastWorkspace(workspacePath);
        await getCurrentWindow().destroy();
      }
    } catch (error) {
      console.error("Could not complete the close action safely", error);
      setClosePrompt((current) =>
        current
          ? {
              ...current,
              error: `Could not complete the close action: ${String(error)}`,
            }
          : current,
      );
    } finally {
      closeHandlingRef.current = false;
    }
  };

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested(handleWindowCloseRequested)
      .then((stopListening) => {
        if (disposed) stopListening();
        else unlisten = stopListening;
      })
      .catch((error) =>
        console.error("Could not listen for window close requests", error),
      );
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [handleWindowCloseRequested]);

  const handleSaveActiveFile = useCallback(() => {
    if (activeFile) void handleSaveFile(activeFile.id);
  }, [activeFile, handleSaveFile]);

  useEffect(() => {
    const saveOnShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        handleSaveActiveFile();
      }
    };
    window.addEventListener("keydown", saveOnShortcut);
    return () => window.removeEventListener("keydown", saveOnShortcut);
  }, [handleSaveActiveFile]);

  const handleOpenWorkspace = useCallback(
    async (path: string) => {
      const recent = [
        path,
        ...config.workspaces.recent.filter((item) => item !== path),
      ].slice(0, config.workspaces.maxRecent);
      try {
        await onConfigChange({
          ...config,
          workspaces: { ...config.workspaces, lastWorkspace: path, recent },
        });
        await setLastWorkspace(path);
        setWorkspacePath(path);
        setSelectedNode(null);
      } catch (error) {
        console.error(`Could not save workspace ${path}`, error);
        window.alert(`Could not open workspace: ${String(error)}`);
      }
    },
    [config, onConfigChange],
  );

  const openRecentWorkspace = useCallback((path: string) => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("aceppBlankWindow", "1");
      url.searchParams.set("aceppWorkspace", path);
      const newWindow = new WebviewWindow(`acepp-${crypto.randomUUID()}`, {
        url: url.toString(),
        title: path.split(/[\\/]/).filter(Boolean).pop() || "ACE++",
        width: 1200,
        height: 800,
        decorations: false,
        resizable: true,
      });
      void newWindow.once("tauri://error", (event) => {
        console.error("Could not open recent workspace", event.payload);
        window.alert(`Could not open workspace: ${String(event.payload)}`);
      });
      setOpenMenu(null);
      setOpenSubmenu(null);
    } catch (error) {
      console.error(`Could not open recent workspace ${path}`, error);
      window.alert(`Could not open workspace: ${String(error)}`);
    }
  }, []);

  useEffect(() => {
    const recentWorkspace = new URLSearchParams(window.location.search).get("aceppWorkspace");
    if (!sessionRestored || !recentWorkspace || launchPathsHandledRef.current) return;
    launchPathsHandledRef.current = true;
    void handleOpenWorkspace(recentWorkspace);
  }, [handleOpenWorkspace, sessionRestored]);

  useEffect(() => {
    const openSearch = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setSearchMode("text");
        setShowSearch(true);
      } else if (event.key.toLowerCase() === "p") {
        event.preventDefault();
        setSearchMode("files");
        setShowSearch(true);
      }
    };
    window.addEventListener("keydown", openSearch);
    return () => window.removeEventListener("keydown", openSearch);
  }, []);

  useEffect(() => {
    if (!openMenu) return;
    const closeMenuOnOutsideClick = (event: PointerEvent) => {
      if (!titlebarRef.current?.contains(event.target as Node))
        setOpenMenu(null);
    };
    const closeMenuOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("pointerdown", closeMenuOnOutsideClick);
    window.addEventListener("keydown", closeMenuOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeMenuOnOutsideClick);
      window.removeEventListener("keydown", closeMenuOnEscape);
    };
  }, [openMenu]);

  const cycleFile = (direction: number) => {
    if (openFiles.length === 0) return;
    const currentIndex = openFiles.findIndex(
      (file) => file.id === activeFileId,
    );
    const nextIndex =
      (currentIndex + direction + openFiles.length) % openFiles.length;
    setActiveFileId(openFiles[nextIndex].id);
  };

  const invokeEditorCommand = (command: string) => {
    window.dispatchEvent(
      new CustomEvent("ace:editor-command", { detail: command }),
    );
    setOpenMenu(null);
  };

  const resizeSidebar = (event: React.PointerEvent<HTMLDivElement>) => {
    const width = Math.min(
      MAX_SIDEBAR_WIDTH,
      Math.max(MIN_SIDEBAR_WIDTH, event.clientX),
    );
    sidebarWidthRef.current = width;
    setSidebarWidth(width);
  };

  const finishSidebarResize = () => {
    const width = sidebarWidthRef.current;
    setOpenMenu(null);
    void onConfigChange({
      ...config,
      ui: { ...config.ui, sidebarWidth: width },
    }).catch((error) => {
      console.error("Could not save sidebar width", error);
      window.alert(`Could not save sidebar width: ${String(error)}`);
    });
  };

  const resizeTerminal = useCallback((clientY: number) => {
    const mainPanel = mainPanelRef.current;
    if (!mainPanel) return;
    const maxHeight = Math.min(
      MAX_TERMINAL_HEIGHT,
      Math.max(
        MIN_TERMINAL_HEIGHT,
        mainPanel.clientHeight - MIN_EDITOR_HEIGHT - 38,
      ),
    );
    const height = Math.min(
      maxHeight,
      Math.max(
        MIN_TERMINAL_HEIGHT,
        mainPanel.getBoundingClientRect().bottom - clientY,
      ),
    );
    terminalHeightRef.current = height;
    setTerminalHeight(height);
  }, []);

  const finishTerminalResize = useCallback(() => {
    const height = terminalHeightRef.current;
    void onConfigChange({
      ...config,
      ui: { ...config.ui, terminalHeight: height },
    }).catch((error) => {
      console.error("Could not save terminal height", error);
      window.alert(`Could not save terminal height: ${String(error)}`);
    });
  }, [config, onConfigChange]);

  const resizeTerminalBy = useCallback(
    (delta: number) => {
      const mainPanel = mainPanelRef.current;
      if (!mainPanel) return;
      const maxHeight = Math.min(
        MAX_TERMINAL_HEIGHT,
        Math.max(
          MIN_TERMINAL_HEIGHT,
          mainPanel.clientHeight - MIN_EDITOR_HEIGHT - 38,
        ),
      );
      const height = Math.min(
        maxHeight,
        Math.max(MIN_TERMINAL_HEIGHT, terminalHeightRef.current + delta),
      );
      terminalHeightRef.current = height;
      setTerminalHeight(height);
      finishTerminalResize();
    },
    [finishTerminalResize],
  );

  const openFilesDialog = () => {
    setSearchMode("files");
    setShowSearch(true);
    setOpenMenu(null);
  };

  const openFindInFiles = () => {
    setSearchMode("text");
    setShowSearch(true);
    setOpenMenu(null);
  };

  const splitActiveFileRight = useCallback(() => {
    if (!activeFileId) return;
    setSplitEditorOpen(true);
    setSplitFileId(activeFileId);
    setOpenMenu(null);
  }, [activeFileId]);

  const closeSplitEditor = useCallback(() => {
    setSplitEditorOpen(false);
    setSplitFileId(null);
    setOpenMenu(null);
  }, []);

  useEffect(() => {
    const handleSplitShortcut = (event: KeyboardEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        !event.altKey ||
        event.key !== "ArrowRight"
      )
        return;
      event.preventDefault();
      splitActiveFileRight();
    };
    document.addEventListener("keydown", handleSplitShortcut, true);
    return () =>
      document.removeEventListener("keydown", handleSplitShortcut, true);
  }, [splitActiveFileRight]);

  const openFilesFromPicker = useCallback(async () => {
    setOpenMenu(null);
    try {
      const paths = await openDialog({ multiSelect: true, directory: false });
      await Promise.all(paths.map((path) => handleOpenFile(path)));
    } catch (error) {
      console.error("Could not open files", error);
      window.alert(`Could not open files: ${String(error)}`);
    }
  }, [handleOpenFile]);

  const openWorkspaceFromPicker = useCallback(async () => {
    setOpenMenu(null);
    try {
      const paths = await openDialog({ multiSelect: false, directory: true });
      if (paths[0]) await handleOpenWorkspace(paths[0]);
    } catch (error) {
      console.error("Could not open a workspace folder", error);
      window.alert(`Could not open folder: ${String(error)}`);
    }
  }, [handleOpenWorkspace]);

  const runActiveFile = useCallback(() => {
    if (!activeFileId) return;
    setShowTerminal(true);
    setRunRequest((request) => request + 1);
    setOpenMenu(null);
  }, [activeFileId]);

  const requestRunFile = useCallback(
    async (path: string) => {
      const fileId = await handleOpenFile(path);
      if (!fileId) return;
      setShowTerminal(true);
      setPendingRunFileId(fileId);
    },
    [handleOpenFile],
  );

  useEffect(() => {
    if (!pendingRunFileId || activeFileId !== pendingRunFileId) return;
    setRunRequest((request) => request + 1);
    setPendingRunFileId(null);
  }, [activeFileId, pendingRunFileId]);

  const handlePathRenamed = useCallback(
    (oldPath: string, newPath: string) => {
      const pathMatches = (path: string) =>
        path === oldPath ||
        path.startsWith(`${oldPath.replace(/[\\/]+$/, "")}\\`) ||
        path.startsWith(`${oldPath.replace(/[\\/]+$/, "")}/`);
      const updatePath = (path: string) =>
        path === oldPath ? newPath : `${newPath}${path.slice(oldPath.length)}`;
      lastClosedFilesRef.current = lastClosedFilesRef.current.map(
        (closedFile) => {
          if (!pathMatches(closedFile.path)) return closedFile;
          const path = updatePath(closedFile.path);
          return {
            ...closedFile,
            path,
            name: path.split(/[\\/]/).filter(Boolean).pop() || closedFile.name,
            language: getLanguageId(path),
          };
        },
      );
      updateOpenFiles((files) =>
        files.map((file) => {
          if (!pathMatches(file.path)) return file;
          const path = updatePath(file.path);
          return {
            ...file,
            path,
            name: path.split(/[\\/]/).filter(Boolean).pop() || file.name,
            language: getLanguageId(path),
          };
        }),
      );
      setSelectedNode((path) =>
        path && pathMatches(path) ? updatePath(path) : path,
      );
    },
    [updateOpenFiles],
  );

  const handlePathDeleted = useCallback(
    (deletedPath: string) => {
      const pathMatches = (path: string) =>
        path === deletedPath ||
        path.startsWith(`${deletedPath.replace(/[\\/]+$/, "")}\\`) ||
        path.startsWith(`${deletedPath.replace(/[\\/]+$/, "")}/`);
      lastClosedFilesRef.current = lastClosedFilesRef.current.filter(
        (file) => !pathMatches(file.path),
      );
      const remaining = openFilesRef.current.filter(
        (file) => !pathMatches(file.path),
      );
      updateOpenFiles(() => remaining);
      if (activeFileId && !remaining.some((file) => file.id === activeFileId)) {
        setActiveFileId(remaining[0]?.id ?? null);
      }
      if (selectedNode && pathMatches(selectedNode)) setSelectedNode(null);
    },
    [activeFileId, selectedNode, updateOpenFiles],
  );

  const getFileActionPath = useCallback(() => {
    const explorerFocused =
      document.activeElement instanceof Element &&
      Boolean(document.activeElement.closest(".sidebar"));
    return explorerFocused
      ? (selectedNode ?? activeFile?.path)
      : (activeFile?.path ?? selectedNode);
  }, [activeFile, selectedNode]);

  const handleRenameSelectedPath = useCallback(async () => {
    const path = getFileActionPath();
    if (!path || path === workspacePath) return;
    const name = path.split(/[\\/]/).filter(Boolean).pop();
    const separator = path.includes("\\") ? "\\" : "/";
    const separatorIndex = path.lastIndexOf(separator);
    const parentPath =
      separatorIndex === 0 ? separator : path.slice(0, separatorIndex);
    if (!name || !parentPath) return;
    const newName = window.prompt("Rename to:", name)?.trim();
    if (!newName || newName === name) return;
    if (/[\\/]/.test(newName)) {
      window.alert("A file name cannot contain path separators.");
      return;
    }

    const newPath = `${parentPath}${separator}${newName}`;
    try {
      await renamePath(path, newPath);
      handlePathRenamed(path, newPath);
      setFilesystemChangeVersion((version) => version + 1);
    } catch (error) {
      console.error(`Could not rename ${path}`, error);
      window.alert(`Could not rename ${name}: ${String(error)}`);
    }
  }, [getFileActionPath, handlePathRenamed, workspacePath]);

  const handleDeleteSelectedPath = useCallback(async () => {
    const path = getFileActionPath();
    if (!path || path === workspacePath) return;
    try {
      const isDirectory = await pathIsDirectory(path);
      const name = path.split(/[\\/]/).filter(Boolean).pop() || path;
      if (
        !window.confirm(
          `Delete ${isDirectory ? "directory" : "file"} "${name}"?`,
        )
      )
        return;
      await deletePath(path);
      handlePathDeleted(path);
      setFilesystemChangeVersion((version) => version + 1);
    } catch (error) {
      console.error(`Could not delete ${path}`, error);
      window.alert(`Could not delete ${path}: ${String(error)}`);
    }
  }, [getFileActionPath, handlePathDeleted, workspacePath]);

  const handleWatchedFileChange = useCallback(
    async (change: FsFileChangedPayload) => {
      if (change.changeType === "rename") {
        if (change.oldPath) handlePathRenamed(change.oldPath, change.path);
      }
      if (change.changeType === "delete") {
        for (const file of openFilesRef.current) {
          if (isPathWithin(file.path, change.path)) {
            externalReadVersionsRef.current.set(
              file.id,
              (externalReadVersionsRef.current.get(file.id) ?? 0) + 1,
            );
          }
        }
        return;
      }

      const changedFiles = openFilesRef.current.filter((file) =>
        file.language !== "image" && (
        change.changeType === "rescan"
          ? isPathWithin(file.path, change.watchedPath ?? change.path)
          : normalizeFsPath(file.path) === normalizeFsPath(change.path)),
      );

      await Promise.all(
        changedFiles.map(async (file) => {
          const requestVersion =
            (externalReadVersionsRef.current.get(file.id) ?? 0) + 1;
          externalReadVersionsRef.current.set(file.id, requestVersion);
          try {
            const content = await readStableFileContent(file.path);
            if (externalReadVersionsRef.current.get(file.id) !== requestVersion)
              return;
            updateOpenFiles((files) =>
              files.map((current) => {
                if (
                  current.id !== file.id ||
                  (current.content === content &&
                    current.savedContent === content)
                ) {
                  return current;
                }
                const mergedContent = mergeExternalChanges(
                  current.savedContent,
                  current.content,
                  content,
                );
                return {
                  ...current,
                  content: mergedContent,
                  savedContent: content,
                  dirty: mergedContent !== content,
                };
              }),
            );
          } catch (error) {
            console.error(
              `Could not sync external changes for ${file.path}`,
              error,
            );
          }
        }),
      );
    },
    [handlePathRenamed, updateOpenFiles],
  );

  const watchRootsKey = JSON.stringify([
    ...new Set([
      ...(workspacePath ? [workspacePath] : []),
      ...openFiles
        .filter(
          (file) => !workspacePath || !isPathWithin(file.path, workspacePath),
        )
        .map((file) => parentDirectory(file.path)),
    ]),
  ]);

  useEffect(() => {
    const watchRoots = JSON.parse(watchRootsKey) as string[];
    if (watchRoots.length === 0) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const registeredRoots: string[] = [];
    let refreshTimer: number | null = null;
    const pendingChanges = new Map<string, FsFileChangedPayload>();

    const flushChanges = () => {
      refreshTimer = null;
      const changes = [...pendingChanges.values()];
      pendingChanges.clear();
      setFilesystemChangeVersion((version) => version + 1);
      changes.forEach((change) => {
        void handleWatchedFileChange(change);
      });
    };

    const startWatching = async () => {
      unlisten = await onFsFileChanged((change) => {
        if (disposed) return;
        const isRelevant = change.watchedPath
          ? watchRoots.some((root) => pathsOverlap(change.watchedPath!, root))
          : watchRoots.some(
              (root) =>
                isPathWithin(change.path, root) ||
                Boolean(change.oldPath && isPathWithin(change.oldPath, root)),
            );
        if (!isRelevant) return;

        const key = [
          normalizeFsPath(change.path),
          change.changeType,
          change.oldPath ? normalizeFsPath(change.oldPath) : "",
        ].join(":");
        pendingChanges.set(key, change);
        if (refreshTimer === null)
          refreshTimer = window.setTimeout(flushChanges, 160);
      });
      if (disposed) {
        unlisten();
        return;
      }

      for (const root of watchRoots) {
        try {
          await watchAdd(root);
        } catch (error) {
          console.error(`Could not watch ${root}`, error);
          continue;
        }
        registeredRoots.push(root);
        if (disposed) {
          await watchRemove(root);
          registeredRoots.pop();
          return;
        }
      }
      registeredRoots.forEach((root) => {
        void handleWatchedFileChange({
          path: root,
          watchedPath: root,
          changeType: "rescan",
        });
      });
    };

    void startWatching().catch(async (error) => {
      const rootsToRemove = registeredRoots.splice(0);
      await Promise.all(
        rootsToRemove.map((root) => watchRemove(root).catch(() => {})),
      );
      if (!disposed)
        console.error(`Could not watch ${watchRoots.join(", ")}`, error);
    });
    return () => {
      disposed = true;
      unlisten?.();
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      pendingChanges.clear();
      void Promise.all(
        registeredRoots.map((root) =>
          watchRemove(root).catch((error) => console.error(error)),
        ),
      );
    };
  }, [watchRootsKey, handleWatchedFileChange]);

  const toggleWindowMaximize = async () => {
    try {
      const currentWindow = getCurrentWindow();
      await currentWindow.toggleMaximize();
      const maximized = await currentWindow.isMaximized();
      setIsMaximized(maximized);
      await currentWindow.setShadow(!maximized);
    } catch (error) {
      console.error("Could not maximize window", error);
    }
  };

  const handleTitlebarPointerDown = (
    event: React.PointerEvent<HTMLElement>,
  ) => {
    if (
      event.button !== 0 ||
      isTitlebarControl(event.target) ||
      event.detail > 1
    ) {
      titlebarDragStart.current = null;
      return;
    }
    titlebarDragStart.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleTitlebarPointerMove = (
    event: React.PointerEvent<HTMLElement>,
  ) => {
    const dragStart = titlebarDragStart.current;
    if (
      !dragStart ||
      dragStart.pointerId !== event.pointerId ||
      (event.buttons & 1) !== 1
    )
      return;
    if (
      Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y) < 5
    )
      return;
    titlebarDragStart.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    void getCurrentWindow()
      .startDragging()
      .catch((error) => {
        console.error("Could not drag the window from the titlebar", error);
      });
  };

  const handleTitlebarDoubleClick = (event: React.MouseEvent<HTMLElement>) => {
    if (isTitlebarControl(event.target)) return;
    titlebarDragStart.current = null;
    void toggleWindowMaximize();
  };

  const handleCloseFile = useCallback(
    (id: string) => {
      const currentFiles = openFilesRef.current;
      const closingIndex = currentFiles.findIndex((file) => file.id === id);
      if (closingIndex < 0) return;
      const closedFile = currentFiles[closingIndex];
      lastClosedFilesRef.current = [
        closedFile,
        ...lastClosedFilesRef.current.filter(
          (file) => file.path !== closedFile.path,
        ),
      ];
      const remaining = currentFiles.filter((file) => file.id !== id);
      updateOpenFiles(() => remaining);
      if (activeFileId === id) {
        const nextIndex = Math.min(closingIndex, remaining.length - 1);
        setActiveFileId(remaining[nextIndex]?.id ?? null);
      }
    },
    [activeFileId, updateOpenFiles],
  );

  const reopenClosedTabs = useCallback(async () => {
    if (
      reopeningClosedFilesRef.current ||
      lastClosedFilesRef.current.length === 0
    )
      return;
    reopeningClosedFilesRef.current = true;
    try {
      const closedFiles = [...lastClosedFilesRef.current];
      const openPaths = new Set(openFilesRef.current.map((file) => file.path));
      const alreadyOpen = closedFiles.filter((file) =>
        openPaths.has(file.path),
      );
      const available = closedFiles.filter(
        (file) =>
          !openPaths.has(file.path) && !openingPaths.current.has(file.path),
      );
      const results = await Promise.all(
        available.map(async (closedFile) => {
          openingPaths.current.add(closedFile.path);
          try {
            const diskFile = closedFile.dirty || isImagePath(closedFile.path)
              ? null
              : await readFile(closedFile.path);
            return {
              closedFile,
              restoredFile: {
                ...closedFile,
                id: `${closedFile.path}-${crypto.randomUUID()}`,
                content: diskFile?.content ?? closedFile.content,
                lastAccessed: Date.now(),
              } satisfies OpenFile,
              error: null,
            };
          } catch (error) {
            console.error(`Could not reopen ${closedFile.path}`, error);
            return { closedFile, restoredFile: null, error };
          } finally {
            openingPaths.current.delete(closedFile.path);
          }
        }),
      );

      const restoredFiles = results.flatMap((result) =>
        result.restoredFile ? [result.restoredFile] : [],
      );
      const consumedIds = new Set([
        ...alreadyOpen.map((file) => file.id),
        ...results
          .filter((result) => result.restoredFile !== null)
          .map((result) => result.closedFile.id),
      ]);
      lastClosedFilesRef.current = lastClosedFilesRef.current.filter(
        (file) => !consumedIds.has(file.id),
      );

      if (restoredFiles.length > 0) {
        updateOpenFiles((files) => {
          const currentPaths = new Set(files.map((file) => file.path));
          return [
            ...files,
            ...restoredFiles.filter((file) => !currentPaths.has(file.path)),
          ];
        });
        setActiveFileId(restoredFiles[0].id);
      } else if (alreadyOpen.length > 0) {
        setActiveFileId(alreadyOpen[0].id);
      }

      const failures = results.filter((result) => result.error);
      if (failures.length > 0) {
        window.alert(
          `Could not reopen some closed tabs:\n${failures.map(({ closedFile, error }) => `${closedFile.name}: ${String(error)}`).join("\n")}`,
        );
      }
    } finally {
      reopeningClosedFilesRef.current = false;
    }
  }, [updateOpenFiles]);

  const openNewWindow = useCallback(() => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("aceppBlankWindow", "1");
      const newWindow = new WebviewWindow(`acepp-${crypto.randomUUID()}`, {
        url: url.toString(),
        title: "Awesome Code Editor++",
        width: 1200,
        height: 800,
        decorations: false,
        resizable: true,
      });
      void newWindow
        .once("tauri://error", (event) => {
          console.error("Could not create a new ACE++ window", event.payload);
          window.alert(`Could not open a new window: ${String(event.payload)}`);
        })
        .catch((error) =>
          console.error("Could not listen for new-window errors", error),
        );
      setOpenMenu(null);
    } catch (error) {
      console.error("Could not open a new ACE++ window", error);
      window.alert(`Could not open a new window: ${String(error)}`);
    }
  }, []);

  const menus: Array<{
    label: string;
    items: Array<{
      label: string;
      shortcut?: string;
      disabled?: boolean;
      action: () => void;
      submenu?: Array<{ label: string; title?: string; disabled?: boolean; action: () => void }>;
    }>;
  }> = [
    {
      label: "File",
      items: [
        {
          label: "New Window",
          shortcut: "Ctrl+Shift+N",
          action: openNewWindow,
        },
        {
          label: "Open File...",
          shortcut: "Ctrl+O",
          action: () => {
            void openFilesFromPicker();
          },
        },
        {
          label: "Open Folder...",
          shortcut: "Ctrl+K",
          action: () => {
            void openWorkspaceFromPicker();
          },
        },
        {
          label: "Open Recent",
          action: () => setOpenSubmenu((current) => current === "Open Recent" ? null : "Open Recent"),
          submenu: config.workspaces.recent.length > 0
            ? config.workspaces.recent.map((path) => ({
                label: path.split(/[\\/]/).filter(Boolean).pop() || path,
                title: path,
                action: () => openRecentWorkspace(path),
              }))
            : [{ label: "No recent folders", disabled: true, action: () => {} }],
        },
        { label: "Quick Open...", shortcut: "Ctrl+P", action: openFilesDialog },
        {
          label: "Save",
          shortcut: "Ctrl+S",
          disabled: !activeFile?.dirty,
          action: () => {
            handleSaveActiveFile();
            setOpenMenu(null);
          },
        },
        {
          label: "Run Active File",
          shortcut: "Ctrl+Alt+N",
          disabled: !activeFile,
          action: runActiveFile,
        },
        {
          label: "Close Active File",
          shortcut: "Ctrl+W",
          disabled: !activeFile,
          action: () => {
            if (activeFileId) handleCloseFile(activeFileId);
            setOpenMenu(null);
          },
        },
        {
          label: "Close Workspace",
          shortcut: "Ctrl+9",
          disabled: !workspacePath && openFiles.length === 0,
          action: () => {
            void requestWorkspaceClose();
          },
        },
      ],
    },
    {
      label: "Edit",
      items: [
        {
          label: "Undo",
          shortcut: "Ctrl+Z",
          action: () => invokeEditorCommand("undo"),
        },
        {
          label: "Redo",
          shortcut: "Ctrl+Y",
          action: () => invokeEditorCommand("redo"),
        },
        {
          label: "Cut",
          shortcut: "Ctrl+X",
          action: () => invokeEditorCommand("editor.action.clipboardCutAction"),
        },
        {
          label: "Copy",
          shortcut: "Ctrl+C",
          action: () =>
            invokeEditorCommand("editor.action.clipboardCopyAction"),
        },
        {
          label: "Paste",
          shortcut: "Ctrl+V",
          action: () =>
            invokeEditorCommand("editor.action.clipboardPasteAction"),
        },
        {
          label: "Find in Files...",
          shortcut: "Ctrl+Shift+F",
          action: openFindInFiles,
        },
      ],
    },
    {
      label: "View",
      items: [
        {
          label: `${showExplorer ? "Hide" : "Show"} Explorer`,
          shortcut: "Ctrl+B",
          action: () => {
            setShowExplorer((visible) => !visible);
            setOpenMenu(null);
          },
        },
        {
          label: `${showTerminal ? "Hide" : "Show"} Terminal`,
          shortcut: "Ctrl+Shift+ù",
          action: () => {
            setShowTerminal((visible) => !visible);
            setOpenMenu(null);
          },
        },
        {
          label: "Split Editor Right",
          shortcut: "Ctrl+Alt+Right",
          disabled: !activeFile,
          action: splitActiveFileRight,
        },
        {
          label: "Close Split Editor",
          disabled: !splitEditorOpen,
          action: closeSplitEditor,
        },
        {
          label: "Settings",
          action: () => {
            setShowSettings(true);
            setOpenMenu(null);
          },
        },
      ],
    },
    {
      label: "Go",
      items: [
        {
          label: "Open Terminal",
          shortcut: "Ctrl+Shift+ù",
          action: () => {
            setShowTerminal(true);
            setOpenMenu(null);
          },
        },
        {
          label: "Customize UI...",
          action: () => {
            setShowCustomize(true);
            setOpenMenu(null);
          },
        },
        {
          label: "Previous Tab",
          shortcut: "Ctrl+Shift+Tab",
          disabled: openFiles.length < 2,
          action: () => {
            cycleFile(-1);
            setOpenMenu(null);
          },
        },
        {
          label: "Next Tab",
          shortcut: "Ctrl+Tab",
          disabled: openFiles.length < 2,
          action: () => {
            cycleFile(1);
            setOpenMenu(null);
          },
        },
        { label: "Quick Open...", shortcut: "Ctrl+P", action: openFilesDialog },
      ],
    },
    {
      label: "Help",
      items: [
        {
          label: "Keyboard Shortcuts",
          action: () => {
            setHelpDialog("shortcuts");
            setOpenMenu(null);
          },
        },
        {
          label: "About ACE++",
          action: () => {
            setHelpDialog("about");
            setOpenMenu(null);
          },
        },
      ],
    },
  ];

  const handleDragOver = useCallback(
    (e: React.DragEvent) => e.preventDefault(),
    [],
  );

  const handleDroppedPaths = useCallback(
    async (paths: string[]) => {
      const uniquePaths = [...new Set(paths)];
      const classified = await Promise.all(
        uniquePaths.map(async (path) => {
          try {
            return {
              path,
              isDirectory: await pathIsDirectory(path),
              error: null,
            };
          } catch (error) {
            return { path, isDirectory: false, error: String(error) };
          }
        }),
      );
      const directories = classified
        .filter((item) => item.isDirectory)
        .map((item) => item.path);
      const files = classified
        .filter((item) => !item.isDirectory && !item.error)
        .map((item) => item.path);
      const failures = classified
        .filter((item) => item.error)
        .map((item) => `${item.path}: ${item.error}`);
      if (directories.length > 0) await handleOpenWorkspace(directories[0]);
      for (const path of files) await handleOpenFile(path);
      if (directories.length > 1) {
        window.alert(
          "Only one workspace can be open at a time. The first dropped folder was opened.",
        );
      }
      if (failures.length > 0) {
        window.alert(
          `Some dropped paths could not be opened:\n${failures.join("\n")}`,
        );
      }
    },
    [handleOpenFile, handleOpenWorkspace],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const paths = Array.from(e.dataTransfer.files)
        .map((file) => (file as File & { path?: string }).path)
        .filter((path): path is string => !!path);
      if (paths.length > 0) void handleDroppedPaths(paths);
    },
    [handleDroppedPaths],
  );

  useEffect(() => {
    void registerContextMenu().catch((error) => {
      console.error("Could not register the Explorer context menu", error);
      window.alert(`Could not add ACE++ to File Explorer: ${String(error)}`);
    });
  }, []);

  useEffect(() => {
    // Restore the saved session first so its async reads cannot replace files
    // passed by Explorer when ACE++ starts.
    if (!sessionRestored) return;
    if (launchPathsHandledRef.current) return;
    let cancelled = false;
    void getLaunchPaths()
      .then((paths) => {
        if (cancelled || launchPathsHandledRef.current) return;
        launchPathsHandledRef.current = true;
        if (paths.length > 0) void handleDroppedPaths(paths);
      })
      .catch((error) => {
        if (cancelled) return;
        console.error("Could not read paths passed to ACE++", error);
        window.alert(`Could not open the selected item: ${String(error)}`);
      });
    return () => {
      cancelled = true;
    };
  }, [handleDroppedPaths, sessionRestored]);

  useEffect(() => {
    if (!sessionRestored) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    const openQueuedPaths = () => {
      void takePendingLaunchPaths()
        .then((paths) => {
          if (!cancelled && paths.length > 0) void handleDroppedPaths(paths);
        })
        .catch((error) =>
          console.error("Could not open files from an Explorer launch", error),
        );
    };

    void listen("ace:launch-paths-pending", openQueuedPaths)
      .then((stopListening) => {
        if (cancelled) stopListening();
        else {
          unlisten = stopListening;
          openQueuedPaths();
        }
      })
      .catch((error) =>
        console.error("Could not listen for Explorer file launches", error),
      );

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [handleDroppedPaths, sessionRestored]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === "drop")
          void handleDroppedPaths(event.payload.paths);
      })
      .then((stopListening) => {
        if (disposed) stopListening();
        else unlisten = stopListening;
      })
      .catch((error) =>
        console.error("Could not listen for dropped files and folders", error),
      );
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [handleDroppedPaths]);

  useEffect(() => {
    const closeActiveTab = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "w")
        return;
      event.preventDefault();
      event.stopPropagation();
      if (activeFileId) handleCloseFile(activeFileId);
    };
    document.addEventListener("keydown", closeActiveTab, true);
    return () => document.removeEventListener("keydown", closeActiveTab, true);
  }, [activeFileId, handleCloseFile]);

  useEffect(() => {
    const reopenClosedTab = (event: KeyboardEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        !event.shiftKey ||
        event.key.toLowerCase() !== "t"
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      void reopenClosedTabs();
    };
    document.addEventListener("keydown", reopenClosedTab, true);
    return () => document.removeEventListener("keydown", reopenClosedTab, true);
  }, [reopenClosedTabs]);

  useEffect(() => {
    const handleIDEKeyboardShortcuts = (event: KeyboardEvent) => {
      const primary = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const matchesTerminalKey =
        key === "ù" || event.key === "%" || event.code === "Semicolon";

      if (primary && event.shiftKey && !event.altKey && key === "n") {
        event.preventDefault();
        event.stopPropagation();
        openNewWindow();
      } else if (primary && !event.shiftKey && !event.altKey && key === "o") {
        event.preventDefault();
        event.stopPropagation();
        void openFilesFromPicker();
      } else if (primary && !event.shiftKey && !event.altKey && key === "k") {
        event.preventDefault();
        event.stopPropagation();
        void openWorkspaceFromPicker();
      } else if (primary && !event.shiftKey && !event.altKey && key === "b") {
        event.preventDefault();
        event.stopPropagation();
        setShowExplorer((visible) => !visible);
      } else if (primary && event.altKey && !event.shiftKey && key === "n") {
        event.preventDefault();
        event.stopPropagation();
        runActiveFile();
      } else if (primary && event.shiftKey && matchesTerminalKey) {
        event.preventDefault();
        event.stopPropagation();
        setShowTerminal((visible) => !visible);
      } else if (event.key === "F2") {
        event.preventDefault();
        event.stopPropagation();
        void handleRenameSelectedPath();
      } else if (event.key === "Delete") {
        const target =
          event.target instanceof HTMLElement ? event.target : null;
        if (
          target?.closest(
            'input, textarea, select, [contenteditable="true"], .monaco-editor',
          )
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        void handleDeleteSelectedPath();
      } else if (event.key === "F5") {
        event.preventDefault();
        runActiveFile();
      } else if (primary && key === "`") {
        event.preventDefault();
        setShowTerminal((visible) => !visible);
      }
    };
    document.addEventListener("keydown", handleIDEKeyboardShortcuts, true);
    return () =>
      document.removeEventListener("keydown", handleIDEKeyboardShortcuts, true);
  }, [
    handleDeleteSelectedPath,
    handleRenameSelectedPath,
    openFilesFromPicker,
    openNewWindow,
    openWorkspaceFromPicker,
    runActiveFile,
  ]);

  if (!sessionRestored) {
    return (
      <div
        className="flex h-full items-center justify-center"
        style={{
          backgroundColor: themeColors.background,
          color: themeColors.foreground,
        }}
      >
        Restoring your previous session...
      </div>
    );
  }

  return (
    <div
      data-theme={config.theme}
      className="app-layout flex h-full flex-col overflow-hidden text-sm"
      onContextMenu={(event) => event.preventDefault()}
      style={
        {
          "--sidebar-width": sidebarWidth + "px",
          "--terminal-height": `${terminalHeight}px`,
          "--surface": themeColors.background,
          "--panel": themeColors.background,
          "--foreground": themeColors.foreground,
          "--accent": themeColors.accent,
          "--muted": `${themeColors.foreground.slice(0, 7)}99`,
          "--selection": themeColors.selection,
          "--hover": `color-mix(in srgb, ${themeColors.foreground} 12%, ${themeColors.background})`,
          backgroundColor: themeColors.background,
          color: themeColors.foreground,
          colorScheme: themeColors.base === "vs" ? "light" : "dark",
        } as CSSProperties
      }
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <header
        className="titlebar"
        ref={titlebarRef}
        onPointerDown={handleTitlebarPointerDown}
        onPointerMove={handleTitlebarPointerMove}
        onPointerUp={() => {
          titlebarDragStart.current = null;
        }}
        onPointerCancel={() => {
          titlebarDragStart.current = null;
        }}
        onDoubleClick={handleTitlebarDoubleClick}
      >
        <nav className="titlebar-menus" aria-label="Application menu">
          <div className="logoImg w-6 h-6 mx-2 flex items-center justify-center">
            <img src={logo} alt="ACE++ Logo" className="logo w-6 h-6" />
          </div>
          {menus.map((menu) => (
            <div className="titlebar-menu" key={menu.label}>
              <button
                type="button"
                className={`titlebar-menu-button ${openMenu === menu.label ? "active" : ""}`}
                aria-haspopup="menu"
                aria-expanded={openMenu === menu.label}
                onClick={() => {
                  setOpenMenu((current) => current === menu.label ? null : menu.label);
                  setOpenSubmenu(null);
                }}
              >
                {menu.label}
              </button>
              {openMenu === menu.label && (
                <div className="menu-dropdown" role="menu">
                  {menu.items.map((item) => (
                    <div
                      className="menu-entry"
                      key={item.label}
                      onMouseEnter={() => item.submenu && setOpenSubmenu(item.label)}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        aria-haspopup={item.submenu ? "menu" : undefined}
                        aria-expanded={item.submenu ? openSubmenu === item.label : undefined}
                        disabled={item.disabled}
                        onClick={() => {
                          if (item.submenu) item.action();
                          else {
                            item.action();
                            setOpenSubmenu(null);
                          }
                        }}
                      >
                        <span>{item.label}</span>
                        {item.shortcut && <span className="menu-shortcut">{item.shortcut}</span>}
                        {item.submenu && <ChevronRight size={14} aria-hidden="true" />}
                      </button>
                      {item.submenu && openSubmenu === item.label && (
                        <div className="menu-submenu" role="menu" aria-label={item.label}>
                          {item.submenu.map((child, index) => (
                            <button
                              type="button"
                              role="menuitem"
                              key={`${child.label}-${index}`}
                              title={child.title}
                              disabled={child.disabled}
                              onClick={child.action}
                            >
                              <span>{child.label}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
          {availableUpdate && <button type="button" className="update-button" onClick={() => void installAppUpdate()} disabled={updateBusy}>
            <Download size={14} aria-hidden="true" />{updateBusy ? "Installing…" : `Update v${availableUpdate.version}`}
          </button>}
        </nav>
        <div className="titlebar-title">
          {activeFile?.name ?? "Awesome Code Editor++"}
        </div>
        <div className="titlebar-actions">
          <button
            type="button"
            className={`titlebar-codex icon-button ${showCodex ? "active" : ""}`}
            aria-label="Codex Agent"
            title="Open Codex Agent"
            onClick={() => { setShowCodex(true); setShowExplorer(false); }}
          ><Bot size={17} aria-hidden="true" /></button>
          <button
            type="button"
            className={`titlebar-explorer icon-button ${showExplorer ? "active" : ""}`}
            aria-label="File Explorer"
            title="Open File Explorer"
            onClick={() => { setShowExplorer(true); setShowCodex(false); }}
          ><FolderTree size={16} aria-hidden="true" /></button>
          <button
            type="button"
            className="titlebar-run icon-button"
            aria-label="Run active file"
            title={
              activeFile
                ? `Run ${activeFile.name} (F5)`
                : "No active file to run"
            }
            disabled={!activeFile}
            onClick={runActiveFile}
          >
            <Play size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="titlebar-settings icon-button"
            aria-label="Settings"
            title="Settings"
            onClick={() => {
              setShowSettings(true);
              setOpenMenu(null);
            }}
          >
            <SettingsIcon size={16} strokeWidth={1.7} aria-hidden="true" />
            <svg
              viewBox="0 0 16 16"
              aria-hidden="true"
              style={{ display: "none" }}
            >
              <path d="M6.7 1.8h2.6l.4 1.5c.4.1.8.3 1.1.5l1.4-.7 1.3 2.2-1.1 1c.1.4.1.9 0 1.3l1.1 1-1.3 2.2-1.4-.7c-.3.2-.7.4-1.1.5l-.4 1.5H6.7l-.4-1.5c-.4-.1-.8-.3-1.1-.5l-1.4.7-1.3-2.2 1.1-1c-.1-.4-.1-.9 0-1.3l-1.1-1 1.3-2.2 1.4.7c.3-.2.7-.4 1.1-.5z" />
              <circle cx="8" cy="7" r="2" />
            </svg>
          </button>
        </div>
        <div className="window-controls">
          <button
            type="button"
            className="icon-button window-minimize"
            aria-label="Minimize"
            title="Minimize"
            onClick={() => {
              void getCurrentWindow()
                .minimize()
                .catch((error) => console.error(error));
            }}
          ></button>
          <button
            type="button"
            className="icon-button window-maximize"
            aria-label={isMaximized ? "Restore" : "Maximize"}
            title={isMaximized ? "Restore" : "Maximize"}
            onClick={() => void toggleWindowMaximize()}
          ></button>
          <button
            type="button"
            className="window-close icon-button"
            aria-label="Close"
            title="Close"
            onClick={() => {
              void requestWindowClose();
            }}
          ></button>
        </div>
      </header>

      <div
        className="app-body"
        style={{ backgroundColor: themeColors.background, "--sidebar-width": `${showCodex ? Math.max(sidebarWidth, 360) : sidebarWidth}px` } as CSSProperties}
      >
        {(showExplorer || showCodex) && (
          <>
            <aside
              className={`sidebar ${showCodex ? "codex-sidebar" : ""}`}
              style={{ backgroundColor: themeColors.background }}
            >
              <div className="sidebar-content">
                {showCodex ? <CodexPanel
                  workspacePath={workspacePath}
                  activeFilePath={activeFile?.path ?? null}
                  onOpenFile={(path) => { void handleOpenFile(path); }}
                  onClose={() => { setShowCodex(false); setShowExplorer(true); }}
                /> : <FileExplorer
                  workspacePath={workspacePath}
                  refreshVersion={filesystemChangeVersion}
                  selectedNode={selectedNode}
                  onNodeSelect={setSelectedNode}
                  expandedPaths={expandedPaths}
                  onExpandedPathsChange={setExpandedPaths}
                  onOpenFile={handleOpenFile}
                  onRunFile={(path) => {
                    void requestRunFile(path);
                  }}
                  onPathRenamed={handlePathRenamed}
                  onPathDeleted={handlePathDeleted}
                  onLoadingChange={handleWorkspaceLoadingChange}
                />}
              </div>
            </aside>
            <div
              className="sidebar-resizer"
              role="separator"
              aria-label={showCodex ? "Resize Codex panel" : "Resize file explorer"}
              aria-orientation="vertical"
              aria-valuemin={MIN_SIDEBAR_WIDTH}
              aria-valuemax={MAX_SIDEBAR_WIDTH}
              aria-valuenow={sidebarWidth}
              tabIndex={0}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                resizeSidebar(event);
              }}
              onPointerMove={(event) => {
                if (event.buttons === 1) resizeSidebar(event);
              }}
              onPointerUp={finishSidebarResize}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
                  return;
                event.preventDefault();
                const delta = event.key === "ArrowLeft" ? -10 : 10;
                const width = Math.min(
                  MAX_SIDEBAR_WIDTH,
                  Math.max(MIN_SIDEBAR_WIDTH, sidebarWidthRef.current + delta),
                );
                sidebarWidthRef.current = width;
                setSidebarWidth(width);
                void onConfigChange({
                  ...config,
                  ui: { ...config.ui, sidebarWidth: width },
                }).catch((error) => {
                  console.error("Could not save sidebar width", error);
                  window.alert(
                    `Could not save sidebar width: ${String(error)}`,
                  );
                });
              }}
            />
          </>
        )}

        <main
          className="main-panel"
          ref={mainPanelRef}
          style={{ backgroundColor: themeColors.background }}
        >
          {openFiles.length === 0 ? (
            <div className="welcome-screen">
              <h1>Awesome Code Editor++</h1>
              <p>Open a folder or file to start editing.</p>
              <button className="btn primary" onClick={openFilesDialog}>
                Open File / Folder
              </button>
            </div>
          ) : (
            <>
              <TabBar
                openFiles={openFiles}
                activeFileId={activeFileId}
                onTabClick={handleOpenFile}
                onTabClose={handleCloseFile}
              />
              <div
                className={`editor-workspace${splitEditorOpen ? " split" : ""}`}
              >
                <div className="editor-split-pane">
                  <Editor
                    file={activeFile}
                    workspacePath={workspacePath}
                    config={config}
                    searchNavigation={searchNavigation}
                    onContentChange={handleContentChange}
                    onCursorChange={handleCursorChange}
                  />
                </div>
                {splitEditorOpen && (
                  <>
                    <div className="editor-split-divider" aria-hidden="true" />
                    <div className="editor-split-pane">
                      <div className="editor-split-toolbar">
                        <select
                          aria-label="File in the right editor group"
                          value={splitFile?.id ?? ""}
                          onChange={(event) =>
                            setSplitFileId(event.target.value || null)
                          }
                        >
                          {!splitFile && (
                            <option value="">Select a file</option>
                          )}
                          {openFiles.map((file) => (
                            <option
                              key={file.id}
                              value={file.id}
                              title={file.path}
                            >
                              {file.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="editor-split-close"
                          title="Close split editor"
                          aria-label="Close split editor"
                          onClick={closeSplitEditor}
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      </div>
                      {splitFile ? (
                        <Editor
                          file={splitFile}
                          workspacePath={workspacePath}
                          config={config}
                          searchNavigation={searchNavigation}
                          manageLspDocument={splitFile.id !== activeFileId}
                          isolatedModel={splitFile.id === activeFileId}
                          onContentChange={handleContentChange}
                          onCursorChange={handleCursorChange}
                        />
                      ) : (
                        <div className="editor-split-empty">
                          Open another file to show it in this group.
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
          {showTerminal && (
            <div
              className="terminal-resizer"
              role="separator"
              aria-label="Resize terminal panel"
              aria-orientation="horizontal"
              aria-valuemin={MIN_TERMINAL_HEIGHT}
              aria-valuemax={MAX_TERMINAL_HEIGHT}
              aria-valuenow={terminalHeight}
              tabIndex={0}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                resizeTerminal(event.clientY);
              }}
              onPointerMove={(event) => {
                if (event.buttons === 1) resizeTerminal(event.clientY);
              }}
              onPointerUp={finishTerminalResize}
              onPointerCancel={finishTerminalResize}
              onKeyDown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown")
                  return;
                event.preventDefault();
                resizeTerminalBy(event.key === "ArrowUp" ? 10 : -10);
              }}
            />
          )}
          <Terminal
            file={activeFile}
            runRequest={runRequest}
            hidden={!showTerminal}
            workspacePath={workspacePath}
            config={config}
            colors={themeColors}
            onSaveFile={handleSaveFile}
            onFilesystemChange={refreshFilesystemAfterTerminalCommand}
            onClose={() => setShowTerminal(false)}
          />
          {openingOperations.size > 0 && (
            <div className="opening-overlay" role="status" aria-live="polite">
              <span className="opening-spinner" aria-hidden="true" />
              <span>Opening {openingName || "item"}...</span>
            </div>
          )}
        </main>
      </div>

      <StatusBar
        activeFile={activeFile}
        config={config}
        lspStatus={
          activeFile && workspacePath
            ? (lspStatuses.get(getLspLanguageId(activeFile.language) ?? "") ??
              null)
            : null
        }
      />

      {recoveryDrafts.length > 0 && (
        <div className="dialog-backdrop" role="presentation">
          <section className="help-dialog unsaved-dialog" role="alertdialog" aria-modal="true" aria-labelledby="recovery-dialog-title">
            <h2 id="recovery-dialog-title">Recover unsaved work?</h2>
            <p>ACE++ found {recoveryDrafts.length} unsaved {recoveryDrafts.length === 1 ? "file" : "files"} from the previous session.</p>
            <ul className="unsaved-file-list">
              {recoveryDrafts.map((draft) => <li key={draft.path} title={draft.path}>{draft.path.split(/[\\/]/).filter(Boolean).pop() || draft.path}</li>)}
            </ul>
            <div className="unsaved-dialog-actions">
              <button className="btn danger" onClick={clearRecoveryDrafts}>Discard Recovery</button>
              <button className="btn primary" onClick={recoverDrafts}>Recover Files</button>
            </div>
          </section>
        </div>
      )}

      {closePrompt && (
        <div className="dialog-backdrop" role="presentation">
          <section
            className="help-dialog unsaved-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="unsaved-dialog-title"
          >
            <h2 id="unsaved-dialog-title">Unsaved changes</h2>
            <p>
              {closePrompt.action === "workspace"
                ? "Your changes have not been saved. Save them before closing the current workspace, or discard them and close."
                : "Your changes have not been saved. Save them before closing ACE++, or discard them and close."}
            </p>
            <ul className="unsaved-file-list">
              {closePrompt.files.map((file) => (
                <li key={file.id} title={file.path}>
                  {file.name}
                </li>
              ))}
            </ul>
            {closePrompt.error && (
              <p className="unsaved-error" role="alert">
                {closePrompt.error}
              </p>
            )}
            <div className="unsaved-dialog-actions">
              <button
                className="btn"
                disabled={closeHandlingRef.current}
                onClick={() => setClosePrompt(null)}
              >
                Cancel
              </button>
              <button
                className="btn danger"
                disabled={closeHandlingRef.current}
                onClick={() => void finishClose(false)}
              >
                {closePrompt.action === "workspace"
                  ? "Discard & Close Workspace"
                  : "Discard Changes"}
              </button>
              <button
                className="btn primary"
                disabled={closeHandlingRef.current}
                onClick={() => void finishClose(true)}
              >
                {closePrompt.action === "workspace"
                  ? "Save All & Close Workspace"
                  : "Save & Close"}
              </button>
            </div>
          </section>
        </div>
      )}

      {showSettings && (
        <Settings
          config={config}
          onChange={onConfigChange}
          onClose={() => setShowSettings(false)}
        />
      )}
      {showSearch && (
        <FileSearch
          workspacePath={workspacePath}
          onOpenWorkspace={handleOpenWorkspace}
          onOpenFile={(path) => {
            void handleOpenFile(path);
          }}
          onOpenMatch={(path, lineNumber) => {
            void handleOpenSearchMatch(path, lineNumber);
          }}
          initialMode={searchMode}
          onClose={() => setShowSearch(false)}
        />
      )}
      {showCustomize && <CustomizeUI onClose={() => setShowCustomize(false)} />}
      {helpDialog && (
        <div className="dialog-backdrop" onClick={() => setHelpDialog(null)}>
          <section
            className="help-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="help-dialog-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="help-dialog-title">
              {helpDialog === "about" ? "About ACE++" : "Keyboard Shortcuts"}
            </h2>
            {helpDialog === "about" ? (
              <p>
                ACE++ is a lightweight desktop code editor. It is designed to be
                fast and efficient, with a focus on providing a great user
                experience. Compared to ACE, it offers a more modern look and
                feel, as well as a wider range of features.
              </p>
            ) : (
              <dl className="shortcut-list">
                <dt>Ctrl+O</dt>
                <dd>Open file(s)</dd>
                <dt>Ctrl+K</dt>
                <dd>Open folder</dd>
                <dt>Ctrl+P</dt>
                <dd>Quick Open</dd>
                <dt>Ctrl+Shift+F</dt>
                <dd>Search across files</dd>
                <dt>Ctrl+Shift+N</dt>
                <dd>New window</dd>
                <dt>Ctrl+S</dt>
                <dd>Save active file</dd>
                <dt>Ctrl+Alt+N</dt>
                <dd>Run active file</dd>
                <dt>Ctrl+Tab</dt>
                <dd>Next open file</dd>
                <dt>Ctrl+Shift+Tab</dt>
                <dd>Previous open file</dd>
                <dt>Ctrl+Shift+T</dt>
                <dd>Reopen recently closed tabs</dd>
                <dt>Ctrl+Shift+ù</dt>
                <dd>Toggle terminal</dd>
                <dt>Ctrl+Alt+Right</dt>
                <dd>Split active file to the right</dd>
                <dt>F2</dt>
                <dd>Rename selected file</dd>
                <dt>Del</dt>
                <dd>Delete selected file</dd>
                <dt>F5</dt>
                <dd>Run active file</dd>
              </dl>
            )}
            <button className="btn" onClick={() => setHelpDialog(null)}>
              Close
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
