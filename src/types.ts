// Shared TypeScript interfaces for ACE++
// Do not delete the .algo extension config; it is intentional.

export interface FileTreeNode {
  name: string;
  path: string;
  parentPath: string | null;
  type: 'file' | 'directory';
  depth: number;
  children?: FileTreeNode[];
  expanded?: boolean;
  selected?: boolean;
}

export interface OpenFile {
  id: string;
  path: string;
  name: string;
  language: string;
  content: string;
  savedContent: string;
  dirty: boolean;
  cursor: { line: number; column: number };
  scrollTop: number;
  lastAccessed: number;
}

export interface AppConfig {
  theme: 'vs' | 'vs-dark' | 'hc-black' | string;
  fontFamily: string;
  fontSize: number;
  wordWrap: boolean;
  minimap: boolean;
  lineNumbers: boolean;
  tabSize: number;
  autosave: boolean;
  languageCommands: Record<string, string>;
  runtimePaths: Record<string, string>;
  workspaces: {
    lastWorkspace: string | null;
    recent: string[];
    maxRecent: number;
  };
  session: {
    openFiles: string[];
    activeFile: string | null;
    expandedPaths: string[];
    selectedNode: string | null;
  };
  ui: {
    sidebarWidth: number;
    terminalHeight: number;
    showFullPathInTabs: boolean;
  };
}

export interface LspSession {
  id: string;
  languageId: string;
  workspacePath: string;
  serverCommand: string;
}

export interface ExecOutput {
  execId: string;
  stream: 'stdout' | 'stderr';
  line: string;
  timestamp: number;
}

export interface ExecExit {
  execId: string;
  code: number | null;
  durationMs: number;
}

export interface FsFileChanged {
  path: string;
  changeType: 'create' | 'modify' | 'delete' | 'rename';
  oldPath?: string;
}

export interface FsTreeChanged {
  rootPath: string;
  changes: Array<{
    type: 'create' | 'modify' | 'delete' | 'rename';
    path: string;
    oldPath?: string;
  }>;
}

export type LanguageId = string;

export const DEFAULT_CONFIG: AppConfig = {
  theme: 'fleet-dark',
  fontFamily: "'JetBrains Mono NFM', 'Consolas', monospace",
  fontSize: 14,
  wordWrap: true,
  minimap: true,
  lineNumbers: true,
  tabSize: 2,
  autosave: false,
  languageCommands: {
    '.py': 'python "{file}"',
    '.algo': 'algo "{file}"',
    '.js': 'node "{file}"',
    '.ts': 'npx ts-node "{file}"',
    '.rs': 'rustc "{file}" -o "{out}" && "{out}"',
    '.cpp': 'g++ "{file}" -o "{out}" && "{out}"',
    '.go': 'go run "{file}"',
    '.java': 'javac "{file}" && java "{class}"',
    '.cs': 'dotnet run --file "{file}"',
    '.kt': 'kotlinc "{file}" -include-runtime -d "{out}.jar" && java -jar "{out}.jar"',
    '.swift': 'swift "{file}"',
    '.sh': 'bash "{file}"',
    '.ps1': 'powershell -File "{file}"',
    '.html': 'start "" "{file}"',
  },
  runtimePaths: {},
  workspaces: {
    lastWorkspace: null,
    recent: [],
    maxRecent: 10,
  },
  session: {
    openFiles: [],
    activeFile: null,
    expandedPaths: [],
    selectedNode: null,
  },
  ui: {
    sidebarWidth: 280,
    terminalHeight: 200,
    showFullPathInTabs: false,
  },
};

export const LANGUAGE_MAP: Record<string, LanguageId> = {
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.py': 'python',
  '.algo': 'algo',
  '.algoxh': 'algoxh',
  '.rs': 'rust',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.c': 'c',
  '.h': 'cpp',
  '.hpp': 'cpp',
  '.go': 'go',
  '.java': 'java',
  '.cs': 'csharp',
  '.html': 'html',
  '.htm': 'html',
  '.css': 'css',
  '.scss': 'scss',
  '.sass': 'scss',
  '.json': 'json',
  '.md': 'markdown',
  '.xml': 'xml',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.sh': 'shellscript',
  '.bash': 'shellscript',
  '.ps1': 'powershell',
  '.sql': 'sql',
  '.rb': 'ruby',
  '.php': 'php',
  '.swift': 'swift',
  '.kt': 'kotlin',
  '.dart': 'dart',
  '.lua': 'lua',
  '.r': 'r',
  '.vue': 'vue',
};

export function getLanguageId(path: string): LanguageId {
  const ext = path.toLowerCase().substring(path.lastIndexOf('.'));
  if (isImagePath(path)) return 'image';
  return LANGUAGE_MAP[ext] || 'plaintext';
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.avif', '.ico', '.tif', '.tiff']);

export function isImagePath(path: string): boolean {
  const filename = path.split(/[\\/]/).pop() ?? path;
  const extension = filename.includes('.') ? filename.slice(filename.lastIndexOf('.')).toLowerCase() : '';
  return IMAGE_EXTENSIONS.has(extension);
}
