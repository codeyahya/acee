import { useEffect, useState } from 'react';
import { openDialog, searchFiles, searchInFiles, type TextSearchMatch } from '../services/tauri';

type SearchMode = 'files' | 'text';

interface FileSearchProps {
  workspacePath: string | null;
  initialMode: SearchMode;
  onOpenWorkspace: (path: string) => void;
  onOpenFile: (path: string) => void;
  onOpenMatch: (path: string, lineNumber: number) => void;
  onClose: () => void;
}

function relativePath(path: string, root: string) {
  const normalizedPath = path.replace(/[\\/]+/g, '/');
  const normalizedRoot = root.replace(/[\\/]+/g, '/').replace(/\/+$/, '');
  if (normalizedPath.toLowerCase().startsWith(`${normalizedRoot.toLowerCase()}/`)) {
    return normalizedPath.slice(normalizedRoot.length + 1);
  }
  return path;
}

export default function FileSearch({
  workspacePath,
  initialMode,
  onOpenWorkspace,
  onOpenFile,
  onOpenMatch,
  onClose,
}: FileSearchProps) {
  const [mode, setMode] = useState<SearchMode>(initialMode);
  const [query, setQuery] = useState('');
  const [filePaths, setFilePaths] = useState<string[]>([]);
  const [matches, setMatches] = useState<TextSearchMatch[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [truncated, setTruncated] = useState(false);

  useEffect(() => { setMode(initialMode); }, [initialMode]);

  useEffect(() => {
    const normalizedQuery = query.trim();
    let disposed = false;
    if (!workspacePath || !normalizedQuery) {
      setFilePaths([]);
      setMatches([]);
      setLoadError(null);
      setSearching(false);
      setTruncated(false);
      return () => { disposed = true; };
    }

    setFilePaths([]);
    setMatches([]);
    setLoadError(null);
    setSearching(true);
    setTruncated(false);
    const timer = window.setTimeout(() => {
      const request = mode === 'files'
        ? searchFiles(workspacePath, normalizedQuery).then((result) => {
          if (disposed) return;
          setFilePaths(result.paths);
          setTruncated(result.truncated);
        })
        : searchInFiles(workspacePath, normalizedQuery).then((result) => {
          if (disposed) return;
          setMatches(result.matches);
          setTruncated(result.truncated);
        });
      void request.catch((error: unknown) => {
        if (!disposed) setLoadError(String(error));
      }).finally(() => {
        if (!disposed) setSearching(false);
      });
    }, 180);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [mode, query, workspacePath]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const handleOpenFolder = async () => {
    try {
      const paths = await openDialog({ multiSelect: false, directory: true });
      if (paths.length > 0) {
        onOpenWorkspace(paths[0]);
        onClose();
      }
    } catch (error) {
      setLoadError(`Could not open folder: ${String(error)}`);
    }
  };

  const handleOpenFile = async () => {
    try {
      const paths = await openDialog({ multiSelect: true });
      if (paths.length > 0) {
        paths.forEach(onOpenFile);
        onClose();
      }
    } catch (error) {
      setLoadError(`Could not open file: ${String(error)}`);
    }
  };

  const searchMessage = loadError
    ? `Search failed: ${loadError}`
    : searching
      ? 'Searching...'
      : !workspacePath
        ? 'Open a folder to search its files.'
        : !query.trim()
          ? mode === 'files' ? 'Type to find a file by name.' : 'Type to find text in workspace files.'
          : mode === 'files'
            ? filePaths.length === 0 ? 'No matching files.' : `${filePaths.length} matching files${truncated ? ' (result limit reached)' : ''}`
            : matches.length === 0 ? 'No matching lines.' : `${matches.length} matching lines${truncated ? ' (result limit reached)' : ''}`;

  return (
    <div
      className="file-search-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="file-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="file-search-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="file-search-header">
          <h2 id="file-search-title">{mode === 'files' ? 'Quick Open' : 'Find in Files'}</h2>
          <button type="button" className="file-search-close" aria-label="Close search" onClick={onClose}>×</button>
        </header>
        <div className="file-search-tabs" role="tablist" aria-label="Search type">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'files'}
            className={mode === 'files' ? 'active' : ''}
            onClick={() => setMode('files')}
          >
            Files <span>Ctrl+P</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'text'}
            className={mode === 'text' ? 'active' : ''}
            onClick={() => setMode('text')}
          >
            Text <span>Ctrl+Shift+F</span>
          </button>
        </div>
        <input
          className="file-search-input"
          type="text"
          placeholder={mode === 'files' ? 'Search file names...' : 'Search text across workspace...'}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoFocus
        />
        <div className="file-search-results" role="list">
          {mode === 'files' ? filePaths.map((path) => (
            <button
              type="button"
              key={path}
              className="file-search-result"
              title={path}
              onClick={() => { onOpenFile(path); onClose(); }}
            >
              <span className="file-search-path">{relativePath(path, workspacePath ?? '')}</span>
            </button>
          )) : matches.map((match) => (
            <button
              type="button"
              key={`${match.path}:${match.lineNumber}`}
              className="file-search-match"
              title={`${match.path}:${match.lineNumber}`}
              onClick={() => { onOpenMatch(match.path, match.lineNumber); onClose(); }}
            >
              <span className="file-search-match-location">
                {relativePath(match.path, workspacePath ?? '')}:{match.lineNumber}
              </span>
              <code>{match.lineText}</code>
            </button>
          ))}
        </div>
        <footer className="file-search-footer">
          <span className="file-search-message" role="status">{searchMessage}</span>
          {mode === 'files' && (
            <div className="file-search-actions">
              <button type="button" className="btn" onClick={() => void handleOpenFolder()}>Open Folder</button>
              <button type="button" className="btn" onClick={() => void handleOpenFile()}>Open File(s)</button>
            </div>
          )}
        </footer>
      </section>
    </div>
  );
}
