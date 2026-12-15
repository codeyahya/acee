/** @file FileExplorer.tsx — recursive workspace tree backed by Tauri filesystem commands. */
import { useCallback, useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { ChevronDown, ChevronRight, FilePlus, Folder, FolderOpen, FolderPlus, RefreshCw } from 'lucide-react';
import FileTypeIcon from './FileTypeIcon';
import {
  copyPath,
  createDir,
  createFile,
  deletePath,
  openDialog,
  readDir,
  renamePath,
  revealPath,
} from '../services/tauri';
import type { FileTreeNode } from '../types';

interface FileExplorerProps {
  workspacePath: string | null;
  selectedNode: string | null;
  onNodeSelect: (path: string | null) => void;
  expandedPaths: Set<string>;
  onExpandedPathsChange: Dispatch<SetStateAction<Set<string>>>;
  onOpenFile: (path: string) => void;
  onRunFile?: (path: string) => void;
  onPathRenamed?: (oldPath: string, newPath: string) => void;
  onPathDeleted?: (path: string) => void;
  onLoadingChange?: (path: string, isLoading: boolean) => void;
  refreshVersion: number;
}

interface ContextMenuState {
  x: number;
  y: number;
  node: FileTreeNode | null;
}

interface ExplorerClipboard {
  path: string;
  isCut: boolean;
}

function childPath(parentPath: string, name: string) {
  const separator = parentPath.includes('\\') ? '\\' : '/';
  return `${parentPath.replace(/[\\/]+$/, '')}${separator}${name}`;
}

async function copyToClipboard(value: string) {
  if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable.');
  await navigator.clipboard.writeText(value);
}

export default function FileExplorer({
  workspacePath,
  selectedNode,
  onNodeSelect,
  expandedPaths,
  onExpandedPathsChange,
  onOpenFile,
  onRunFile,
  onPathRenamed,
  onPathDeleted,
  onLoadingChange,
  refreshVersion,
}: FileExplorerProps) {
  const [localTree, setLocalTree] = useState<FileTreeNode[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [clipboard, setClipboard] = useState<ExplorerClipboard | null>(null);
  const refreshRequest = useRef(0);
  const loadedWorkspacePath = useRef<string | null>(null);
  const selectedNodeRef = useRef<HTMLDivElement | null>(null);

  const refreshTree = useCallback(async () => {
    const requestId = ++refreshRequest.current;
    if (!workspacePath) {
      loadedWorkspacePath.current = null;
      setLocalTree([]);
      onExpandedPathsChange(new Set());
      setLoadError(null);
      return;
    }
    const isInitialWorkspaceLoad = loadedWorkspacePath.current !== workspacePath;
    if (isInitialWorkspaceLoad) onLoadingChange?.(workspacePath, true);
    try {
      const root = await readDir(workspacePath);
      if (requestId !== refreshRequest.current) return;
      loadedWorkspacePath.current = workspacePath;
      setLocalTree([root]);
      setLoadError(null);
      onExpandedPathsChange((current) => new Set(current).add(root.path));
    } catch (error) {
      if (requestId !== refreshRequest.current) return;
      setLocalTree([]);
      setLoadError(String(error));
      console.error(`Failed to read workspace ${workspacePath}`, error);
    } finally {
      if (isInitialWorkspaceLoad) onLoadingChange?.(workspacePath, false);
    }
  }, [onExpandedPathsChange, onLoadingChange, workspacePath]);

  useEffect(() => { void refreshTree(); }, [refreshTree, refreshVersion]);

  useEffect(() => {
    if (!selectedNode) return;
    const foldersToExpand = new Set<string>();
    const containsSelectedNode = (node: FileTreeNode): boolean => {
      if (node.path === selectedNode) return true;
      if (node.type !== 'directory' || !node.children) return false;
      const containsSelection = node.children.some(containsSelectedNode);
      if (containsSelection) foldersToExpand.add(node.path);
      return containsSelection;
    };
    const found = localTree.some(containsSelectedNode);
    if (!found || foldersToExpand.size === 0) return;
    onExpandedPathsChange((current) => {
      const next = new Set(current);
      foldersToExpand.forEach((path) => next.add(path));
      return next.size === current.size ? current : next;
    });
  }, [localTree, onExpandedPathsChange, selectedNode]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      selectedNodeRef.current?.scrollIntoView({
        behavior: 'instant',
        block: 'nearest',
        inline: 'nearest',
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [expandedPaths, localTree, selectedNode]);

  const handleImportExisting = useCallback(async (kind: 'file' | 'folder', destinationDirectory: string) => {
    try {
      const sources = await openDialog({
        multiSelect: kind === 'file',
        directory: kind === 'folder',
      });
      const failures: string[] = [];
      for (const source of sources) {
        const name = source.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
        if (!name) {
          failures.push(`${source}: could not determine the item name`);
          continue;
        }
        try {
          await copyPath(source, childPath(destinationDirectory, name));
        } catch (error) {
          failures.push(`${source}: ${String(error)}`);
        }
      }
      if (sources.length > 0) {
        onExpandedPathsChange((current) => new Set(current).add(destinationDirectory));
        await refreshTree();
      }
      if (failures.length > 0) {
        window.alert(`Some items could not be added:\n${failures.join('\n')}`);
      }
    } catch (error) {
      window.alert(`Could not add existing items: ${String(error)}`);
    }
  }, [onExpandedPathsChange, refreshTree]);

  useEffect(() => {
    if (!contextMenu) return;
    const closeOnPointerDown = () => setContextMenu(null);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('pointerdown', closeOnPointerDown);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('pointerdown', closeOnPointerDown);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [contextMenu]);

  const showContextMenu = (event: React.MouseEvent, node: FileTreeNode | null) => {
    event.preventDefault();
    event.stopPropagation();
    if (node) onNodeSelect(node.path);
    const width = 240;
    const height = 470;
    setContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
      node,
    });
  };

  const handleCreateFile = useCallback(async (parentPath: string) => {
    const name = window.prompt('File name:');
    if (!name?.trim()) return;
    const path = childPath(parentPath, name.trim());
    try {
      await createFile(path);
      onExpandedPathsChange((current) => new Set(current).add(parentPath));
      await refreshTree();
      onOpenFile(path);
    } catch (error) {
      window.alert(`Could not create file: ${String(error)}`);
    }
  }, [onExpandedPathsChange, onOpenFile, refreshTree]);

  const handleCreateDirectory = useCallback(async (parentPath: string) => {
    const name = window.prompt('Folder name:');
    if (!name?.trim()) return;
    try {
      const path = childPath(parentPath, name.trim());
      await createDir(path);
      onExpandedPathsChange((current) => new Set(current).add(parentPath).add(path));
      await refreshTree();
    } catch (error) {
      window.alert(`Could not create folder: ${String(error)}`);
    }
  }, [onExpandedPathsChange, refreshTree]);

  const handleDelete = useCallback(async (node: FileTreeNode) => {
    if (!window.confirm(`Delete ${node.type} "${node.name}"?`)) return;
    try {
      await deletePath(node.path);
      onPathDeleted?.(node.path);
      if (selectedNode === node.path) onNodeSelect(null);
      await refreshTree();
    } catch (error) {
      window.alert(`Could not delete ${node.name}: ${String(error)}`);
    }
  }, [onNodeSelect, onPathDeleted, refreshTree, selectedNode]);

  const handleRename = useCallback(async (node: FileTreeNode) => {
    const name = window.prompt('Rename to:', node.name);
    if (!name?.trim() || !node.parentPath) return;
    const newPath = childPath(node.parentPath, name.trim());
    try {
      await renamePath(node.path, newPath);
      onPathRenamed?.(node.path, newPath);
      if (selectedNode === node.path) onNodeSelect(newPath);
      await refreshTree();
    } catch (error) {
      window.alert(`Could not rename ${node.name}: ${String(error)}`);
    }
  }, [onNodeSelect, onPathRenamed, refreshTree, selectedNode]);

  const handlePaste = useCallback(async (targetPath: string) => {
    if (!clipboard) return;
    const destinationDirectory = contextMenu?.node?.type === 'directory'
      ? contextMenu.node.path
      : contextMenu?.node?.parentPath ?? workspacePath;
    if (!destinationDirectory) return;
    const originalName = clipboard.path.split(/[\\/]/).filter(Boolean).pop() || clipboard.path;
    let destinationPath = childPath(destinationDirectory, originalName);
    try {
      if (clipboard.isCut) {
        if (destinationPath === clipboard.path) return;
        await renamePath(clipboard.path, destinationPath);
        onPathRenamed?.(clipboard.path, destinationPath);
        setClipboard(null);
      } else {
        const copyName = window.prompt('Copy as:', `copy of ${originalName}`);
        if (!copyName?.trim()) return;
        destinationPath = childPath(destinationDirectory, copyName.trim());
        await copyPath(clipboard.path, destinationPath);
      }
      onExpandedPathsChange((current) => new Set(current).add(destinationDirectory));
      await refreshTree();
    } catch (error) {
      window.alert(`Could not paste into ${targetPath}: ${String(error)}`);
    }
  }, [clipboard, contextMenu, onExpandedPathsChange, onPathRenamed, refreshTree, workspacePath]);

  const toggleDirectory = (node: FileTreeNode) => {
    onNodeSelect(node.path);
    onExpandedPathsChange((current) => {
      const next = new Set(current);
      if (next.has(node.path)) next.delete(node.path);
      else next.add(node.path);
      return next;
    });
  };

  const renderNode = (node: FileTreeNode): ReactNode => {
    const isDirectory = node.type === 'directory';
    const isExpanded = expandedPaths.has(node.path);
    const isSelected = selectedNode === node.path;
    return (
      <div key={node.path}>
        <div
          ref={isSelected ? selectedNodeRef : undefined}
          className={`explorer-node group flex h-7 cursor-pointer items-center gap-1 rounded-sm pr-2 ${isSelected ? 'selected' : ''}`}
          style={{ paddingLeft: 8 + node.depth * 14 }}
          role="treeitem"
          aria-expanded={isDirectory ? isExpanded : undefined}
          aria-selected={isSelected}
          tabIndex={0}
          title={node.path}
          onContextMenu={(event) => showContextMenu(event, node)}
          onClick={() => isDirectory ? toggleDirectory(node) : (onNodeSelect(node.path), onOpenFile(node.path))}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              if (isDirectory) toggleDirectory(node);
              else { onNodeSelect(node.path); onOpenFile(node.path); }
            }
          }}
        >
          <span className="icon-container grid w-4 shrink-0 place-items-center text-[var(--muted)]">
            {isDirectory && (isExpanded
              ? <ChevronDown size={12} strokeWidth={1.8} aria-hidden="true" />
              : <ChevronRight size={12} strokeWidth={1.8} aria-hidden="true" />)}
          </span>
          <span className="icon-container grid w-4 shrink-0 place-items-center">
            {isDirectory
              ? (isExpanded
                ? <FolderOpen size={14} strokeWidth={1.7} aria-hidden="true" />
                : <Folder size={14} strokeWidth={1.7} aria-hidden="true" />)
              : <FileTypeIcon path={node.path} />}
          </span>
          <span className="min-w-0 flex-1 truncate">{node.name || node.path}</span>
          {isDirectory && (
            <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex" onClick={(event) => event.stopPropagation()}>
              <button className="explorer-action icon-button rounded px-1 text-xs" title="New file" onClick={() => void handleCreateFile(node.path)}><FilePlus size={14} strokeWidth={1.8} aria-hidden="true" /></button>
              <button className="explorer-action icon-button rounded px-1 text-xs" title="New folder" onClick={() => void handleCreateDirectory(node.path)}><FolderPlus size={14} strokeWidth={1.8} aria-hidden="true" /></button>
            </span>
          )}
        </div>
        {isDirectory && isExpanded && node.children && node.children.length > 0 && (
          <div role="group">{node.children.map(renderNode)}</div>
        )}
      </div>
    );
  };

  if (!workspacePath) {
    return <div className="p-5 text-center text-xs text-[var(--muted)]">Open a folder to browse its files.</div>;
  }

  const contextNode = contextMenu?.node ?? null;
  const contextIsDirectory = contextNode?.type === 'directory';
  const parentPath = contextIsDirectory
    ? contextNode?.path
    : contextNode?.parentPath ?? workspacePath;
  const isWorkspaceRoot = contextNode?.path === workspacePath;

  return (
    <section className="flex h-full min-h-0 flex-col" aria-label="Explorer">
      <div className="flex items-center justify-between pl-3 pr-1 py-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
        <span>Explorer</span>
        <span className="flex gap-1">
          <button className="explorer-action icon-button rounded px-1.5 py-1" title="New file in workspace" onClick={() => void handleCreateFile(workspacePath)}><FilePlus size={14} strokeWidth={1.8} aria-hidden="true" /></button>
          <button className="explorer-action icon-button rounded px-1.5 py-1" title="New folder in workspace" onClick={() => void handleCreateDirectory(workspacePath)}><FolderPlus size={14} strokeWidth={1.8} aria-hidden="true" /></button>
          <button className="explorer-action icon-button rounded px-0.5 py-1" title="Refresh explorer" onClick={() => void refreshTree()}><RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" /></button>
        </span>
      </div>
      {loadError ? (
        <div className="m-2 rounded p-2 text-xs text-red-300">
          Could not load workspace: {loadError}
        </div>
      ) : (
        <div
          className="min-h-0 flex-1 overflow-auto py-1"
          role="tree"
          onContextMenu={(event) => showContextMenu(event, null)}
        >
          {localTree.map(renderNode)}
        </div>
      )}
      {contextMenu && (
        <div
          className="explorer-context-menu"
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          {contextNode && (
            <div className="explorer-context-menu-group" role="group">
              {!contextIsDirectory && (
                <>
                  <button role="menuitem" onClick={() => { onOpenFile(contextNode.path); setContextMenu(null); }}>Open</button>
                  <button role="menuitem" onClick={() => { onRunFile?.(contextNode.path); setContextMenu(null); }}>Run Code</button>
                </>
              )}
              <button role="menuitem" onClick={() => { void revealPath(contextNode.path).catch((error) => window.alert(`Could not reveal path: ${String(error)}`)); setContextMenu(null); }}>Reveal in File Explorer</button>
            </div>
          )}
          {parentPath && (
            <div className="explorer-context-menu-group" role="group">
              <button role="menuitem" onClick={() => { void handleCreateFile(parentPath); setContextMenu(null); }}>New File...</button>
              <button role="menuitem" onClick={() => { void handleCreateDirectory(parentPath); setContextMenu(null); }}>New Folder...</button>
              <button role="menuitem" onClick={() => { void handleImportExisting('file', parentPath); setContextMenu(null); }}>Add Existing Files...</button>
              <button role="menuitem" onClick={() => { void handleImportExisting('folder', parentPath); setContextMenu(null); }}>Add Existing Folder...</button>
            </div>
          )}
          {(contextNode || (clipboard && parentPath)) && (
            <div className="explorer-context-menu-group" role="group">
              {contextNode && (
                <button role="menuitem" onClick={() => { void copyToClipboard(contextNode.path).catch((error) => window.alert(`Could not copy path: ${String(error)}`)); setContextMenu(null); }}>Copy Path</button>
              )}
              {contextNode && !isWorkspaceRoot && (
                <>
                  <button role="menuitem" onClick={() => { setClipboard({ path: contextNode.path, isCut: true }); setContextMenu(null); }}>Cut</button>
                  <button role="menuitem" onClick={() => { setClipboard({ path: contextNode.path, isCut: false }); setContextMenu(null); }}>Copy</button>
                  {contextNode.parentPath && (
                    <button role="menuitem" onClick={() => { void handleRename(contextNode); setContextMenu(null); }}>Rename...</button>
                  )}
                </>
              )}
              {clipboard && parentPath && (
                <button role="menuitem" onClick={() => { void handlePaste(parentPath); setContextMenu(null); }}>Paste</button>
              )}
            </div>
          )}
          {contextNode && !isWorkspaceRoot && (
            <div className="explorer-context-menu-group" role="group">
              <button role="menuitem" className="danger" onClick={() => { void handleDelete(contextNode); setContextMenu(null); }}>Delete</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
