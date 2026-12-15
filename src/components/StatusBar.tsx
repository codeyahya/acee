/** @file StatusBar.tsx — compact VS Code inspired editor status bar. */
import type { OpenFile, AppConfig } from '../types';
import { getLspServerName, type LspStatus } from '../services/lsp';

interface StatusBarProps {
  activeFile: OpenFile | null;
  config: AppConfig;
  lspStatus: LspStatus | null;
}

export default function StatusBar({ activeFile, config, lspStatus }: StatusBarProps) {
  return (
    <div className="status-bar flex items-center justify-between px-3">
      <div className="flex items-center gap-3 capitalize">
        <span>Awesome Code Editor Enhanced</span>
        <span>{activeFile?.language ?? 'Ready'}</span>
        {activeFile && <span>UTF-8</span>}
      </div>
      <div className="flex items-center gap-3">
        {lspStatus && lspStatus.state !== 'stopped' && (
          <span title={lspStatus.message} aria-live="polite">
            {getLspServerName(lspStatus.languageId)}: {lspStatus.state}
          </span>
        )}
        {activeFile && <span>{activeFile.dirty ? 'Unsaved changes' : 'Saved'}</span>}
        <span>Spaces: {config.tabSize}</span>
      </div>
    </div>
  );
}
