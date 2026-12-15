// TabBar.tsx — VS Code-like tab cycling with Ctrl+Tab
// @author cline

import { useEffect, useCallback, useRef } from 'react';
import { X } from 'lucide-react';
import FileTypeIcon from './FileTypeIcon';
import type { OpenFile } from '../types';

interface TabBarProps {
  openFiles: OpenFile[];
  activeFileId: string | null;
  onTabClick: (path: string) => void;
  onTabClose: (id: string) => void;
}

export default function TabBar({
  openFiles,
  activeFileId,
  onTabClick,
  onTabClose,
}: TabBarProps) {
  const activeTabRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    activeTabRef.current?.scrollIntoView({
      behavior: 'instant',
      block: 'nearest',
      inline: 'nearest',
    });
  }, [activeFileId]);

  const cycleTab = useCallback((dir: number) => {
    if (openFiles.length === 0) return;
    const idx = openFiles.findIndex((f) => f.id === activeFileId);
    const next = (idx + dir + openFiles.length) % openFiles.length;
    onTabClick(openFiles[next].path);
  }, [openFiles, activeFileId, onTabClick]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key !== 'Tab') return;
      event.preventDefault();
      cycleTab(event.shiftKey ? -1 : 1);
    };
    document.addEventListener('keydown', handleKey, true);
    return () => document.removeEventListener('keydown', handleKey, true);
  }, [cycleTab]);

  return (
    <div className="tab-bar" role="tablist" aria-label="Open files">
      {openFiles.map((f) => (
        <div
          key={f.id}
          ref={f.id === activeFileId ? activeTabRef : undefined}
          className={`tab ${f.id === activeFileId ? 'active' : ''} ${f.dirty ? 'dirty' : ''}`}
          role="tab"
          aria-selected={f.id === activeFileId}
          onClick={() => onTabClick(f.path)}
          onMouseDown={(event) => {
            if (event.button === 1) event.preventDefault();
          }}
          onAuxClick={(event) => {
            if (event.button !== 1) return;
            event.preventDefault();
            event.stopPropagation();
            onTabClose(f.id);
          }}
          title={f.path}
        >
          <FileTypeIcon path={f.path} className="tab-icon" />
          <span className="tab-name">{f.path.split(/[\\/]/).filter(Boolean).pop() || f.name}</span>
          <button type="button" className="tab-close icon-button" aria-label={`Close ${f.name}`} onClick={(ev) => {
            ev.stopPropagation();
            onTabClose(f.id);
          }}>
            <X size={13} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
