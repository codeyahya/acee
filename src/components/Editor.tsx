/** @file Editor.tsx — Monaco editor and ACE++ editor theme registry. */
import { useCallback, useEffect, useRef } from 'react';
import MonacoEditor, { loader, type OnMount } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
import type { AppConfig, OpenFile } from '../types';
import {
  getLspClient as getClient,
  getLspLanguageId,
  getLspServerName,
  resolveLspProjectRoot,
  type LspClient,
} from '../services/lsp';

window.MonacoEnvironment = {
  getWorker(_moduleId: string, label: string) {
    if (label === 'json') return new jsonWorker();
    if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
    if (label === 'typescript' || label === 'javascript') return new tsWorker();
    return new editorWorker();
  },
};
loader.config({ monaco });

const EDITOR_COMMANDS = new Set([
  'undo',
  'redo',
  'editor.action.clipboardCutAction',
  'editor.action.clipboardCopyAction',
  'editor.action.clipboardPasteAction',
]);

interface EditorProps {
  file: OpenFile | null;
  workspacePath: string | null;
  config: AppConfig;
  searchNavigation: { fileId: string; lineNumber: number; requestId: number } | null;
  manageLspDocument?: boolean;
  isolatedModel?: boolean;
  onContentChange: (fileId: string, content: string) => void;
  onCursorChange: (fileId: string, cursor: OpenFile['cursor']) => void;
}

const THEMES: Record<string, { base: 'vs' | 'vs-dark' | 'hc-black'; background: string; foreground: string; accent: string; panel: string; selection: string }> = {
  'vs-dark': { base: 'vs-dark', background: '#0f0f0f', foreground: '#d4d4d4', accent: '#007acc', panel: '#191919', selection: '#264f78' },
  'vs': { base: 'vs', background: '#ffffff', foreground: '#333333', accent: '#0066b8', panel: '#f3f3f3', selection: '#add6ff' },
  'hc-black': { base: 'hc-black', background: '#000000', foreground: '#ffffff', accent: '#f38518', panel: '#000000', selection: '#f38518' },
  'quiet-light': { base: 'vs', background: '#f5f5f5', foreground: '#333333', accent: '#4876d6', panel: '#eeeeee', selection: '#cce5ff' },
  'monokai': { base: 'vs-dark', background: '#272822', foreground: '#f8f8f2', accent: '#a6e22e', panel: '#1e1f1c', selection: '#49483e' },
  'dracula': { base: 'vs-dark', background: '#282a36', foreground: '#f8f8f2', accent: '#bd93f9', panel: '#21222c', selection: '#44475a' },
  'github-dark': { base: 'vs-dark', background: '#0d1117', foreground: '#e6edf3', accent: '#2f81f7', panel: '#161b22', selection: '#264f78' },
  'github-light': { base: 'vs', background: '#ffffff', foreground: '#1f2328', accent: '#0969da', panel: '#f6f8fa', selection: '#ddf4ff' },
  'solarized-dark': { base: 'vs-dark', background: '#002b36', foreground: '#839496', accent: '#268bd2', panel: '#073642', selection: '#214b55' },
  'solarized-light': { base: 'vs', background: '#fdf6e3', foreground: '#657b83', accent: '#268bd2', panel: '#eee8d5', selection: '#eee8d5' },
  'one-dark-pro': { base: 'vs-dark', background: '#282c34', foreground: '#abb2bf', accent: '#61afef', panel: '#21252b', selection: '#3e4451' },
  'nord': { base: 'vs-dark', background: '#2e3440', foreground: '#d8dee9', accent: '#88c0d0', panel: '#272c36', selection: '#434c5e' },
  'tokyo-night': { base: 'vs-dark', background: '#1a1b26', foreground: '#c0caf5', accent: '#7aa2f7', panel: '#16161e', selection: '#283457' },
  'ayu-dark': { base: 'vs-dark', background: '#0b0e14', foreground: '#bfbdb6', accent: '#e6b450', panel: '#0f131a', selection: '#1c2734' },
};

export const editorThemeIds = Object.keys(THEMES);

export function getThemeColors(theme: string) {
  return THEMES[theme] ?? THEMES['vs-dark'];
}

let activeLspWorkspace: string | null = null;
let lspProvidersRegistered = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asLspRange(value: unknown): monaco.IRange | null {
  if (!isRecord(value) || !isRecord(value.start) || !isRecord(value.end)) return null;
  const { start, end } = value;
  if (
    typeof start.line !== 'number'
    || typeof start.character !== 'number'
    || typeof end.line !== 'number'
    || typeof end.character !== 'number'
  ) return null;
  return {
    startLineNumber: start.line + 1,
    startColumn: start.character + 1,
    endLineNumber: end.line + 1,
    endColumn: end.character + 1,
  };
}

function getLspDocumentUri(model: monaco.editor.ITextModel) {
  return monaco.Uri.file(model.uri.fsPath).toString();
}

function markdownStrings(value: unknown): monaco.IMarkdownString[] {
  if (typeof value === 'string') return [{ value }];
  if (Array.isArray(value)) return value.flatMap(markdownStrings);
  if (!isRecord(value)) return [];
  if (typeof value.value === 'string' && typeof value.language === 'string') {
    return [{ value: `\`\`\`${value.language}\n${value.value}\n\`\`\`` }];
  }
  return typeof value.value === 'string' ? [{ value: value.value }] : [];
}

async function getClientForLanguage(languageId: string, filePath: string): Promise<LspClient | null> {
  const workspacePath = activeLspWorkspace;
  if (!workspacePath) return null;
  if (!getLspLanguageId(languageId)) return null;
  const projectRootPath = await resolveLspProjectRoot(languageId, workspacePath, filePath);
  return getClient(
    languageId,
    workspacePath,
    monaco.Uri.file(projectRootPath).toString(),
    projectRootPath,
  );
}

function registerLspProviders() {
  if (lspProvidersRegistered) return;
  lspProvidersRegistered = true;

  const completionProvider: monaco.languages.CompletionItemProvider = {
    triggerCharacters: ['.'],
    async provideCompletionItems(model, position, context, token) {
      const client = await getClientForLanguage(model.getLanguageId(), model.uri.fsPath);
      if (!client) return { suggestions: [] };
      try {
        const response = await client.request('textDocument/completion', {
          textDocument: { uri: getLspDocumentUri(model) },
          position: { line: position.lineNumber - 1, character: position.column - 1 },
          context: {
            triggerKind: context.triggerKind + 1,
            ...(context.triggerCharacter ? { triggerCharacter: context.triggerCharacter } : {}),
          },
        });
        if (token.isCancellationRequested) return { suggestions: [] };
        const responseRecord = isRecord(response) ? response : null;
        const items = Array.isArray(responseRecord?.items) ? responseRecord.items : Array.isArray(response) ? response : [];
        const word = model.getWordUntilPosition(position);
        const defaultRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        const kindMap: monaco.languages.CompletionItemKind[] = [
          monaco.languages.CompletionItemKind.Text,
          monaco.languages.CompletionItemKind.Method,
          monaco.languages.CompletionItemKind.Function,
          monaco.languages.CompletionItemKind.Constructor,
          monaco.languages.CompletionItemKind.Field,
          monaco.languages.CompletionItemKind.Variable,
          monaco.languages.CompletionItemKind.Class,
          monaco.languages.CompletionItemKind.Interface,
          monaco.languages.CompletionItemKind.Module,
          monaco.languages.CompletionItemKind.Property,
          monaco.languages.CompletionItemKind.Unit,
          monaco.languages.CompletionItemKind.Value,
          monaco.languages.CompletionItemKind.Enum,
          monaco.languages.CompletionItemKind.Keyword,
          monaco.languages.CompletionItemKind.Snippet,
          monaco.languages.CompletionItemKind.Color,
          monaco.languages.CompletionItemKind.File,
          monaco.languages.CompletionItemKind.Reference,
          monaco.languages.CompletionItemKind.Folder,
          monaco.languages.CompletionItemKind.EnumMember,
          monaco.languages.CompletionItemKind.Constant,
          monaco.languages.CompletionItemKind.Struct,
          monaco.languages.CompletionItemKind.Event,
          monaco.languages.CompletionItemKind.Operator,
          monaco.languages.CompletionItemKind.TypeParameter,
        ];
        const suggestions = items.flatMap((entry) => {
          if (!isRecord(entry) || typeof entry.label !== 'string') return [];
          const edit = isRecord(entry.textEdit) ? entry.textEdit : null;
          const editRange = asLspRange(edit?.range ?? edit?.replace ?? edit?.insert);
          const kind = typeof entry.kind === 'number' ? kindMap[entry.kind - 1] : undefined;
          const documentation = markdownStrings(entry.documentation).map(({ value }) => value).join('\n\n');
          const insertText = typeof edit?.newText === 'string'
            ? edit.newText
            : typeof entry.insertText === 'string'
              ? entry.insertText
              : entry.label;
          return [{
            label: entry.label,
            kind: kind ?? monaco.languages.CompletionItemKind.Text,
            detail: typeof entry.detail === 'string' ? entry.detail : undefined,
            documentation: documentation || undefined,
            sortText: typeof entry.sortText === 'string' ? entry.sortText : undefined,
            filterText: typeof entry.filterText === 'string' ? entry.filterText : undefined,
            insertText,
            range: editRange ?? defaultRange,
          }];
        });
        return {
          suggestions,
          incomplete: responseRecord?.isIncomplete === true,
        };
      } catch (error) {
        console.error(`${getLspServerName(model.getLanguageId())} completion request failed`, error);
        return { suggestions: [] };
      }
    },
  };

  const hoverProvider: monaco.languages.HoverProvider = {
    async provideHover(model, position, token) {
      const client = await getClientForLanguage(model.getLanguageId(), model.uri.fsPath);
      if (!client) return null;
      try {
        const response = await client.request('textDocument/hover', {
          textDocument: { uri: getLspDocumentUri(model) },
          position: { line: position.lineNumber - 1, character: position.column - 1 },
        });
        if (token.isCancellationRequested || !isRecord(response)) return null;
        const contents = markdownStrings(response.contents);
        if (!contents.length) return null;
        const range = asLspRange(response.range);
        return { contents, ...(range ? { range } : {}) };
      } catch (error) {
        console.error(`${getLspServerName(model.getLanguageId())} hover request failed`, error);
        return null;
      }
    },
  };

  const definitionProvider: monaco.languages.DefinitionProvider = {
    async provideDefinition(model, position, token) {
      const client = await getClientForLanguage(model.getLanguageId(), model.uri.fsPath);
      if (!client) return null;
      try {
        const response = await client.request('textDocument/definition', {
          textDocument: { uri: getLspDocumentUri(model) },
          position: { line: position.lineNumber - 1, character: position.column - 1 },
        });
        if (token.isCancellationRequested) return null;
        const locations = Array.isArray(response) ? response : response ? [response] : [];
        return locations.flatMap((location) => {
          if (!isRecord(location)) return [];
          const uri = typeof location.uri === 'string'
            ? location.uri
            : typeof location.targetUri === 'string'
              ? location.targetUri
              : null;
          const range = asLspRange(location.range ?? location.targetSelectionRange ?? location.targetRange);
          if (!uri || !range) return [];
          return [{ uri: monaco.Uri.parse(uri), range }];
        });
      } catch (error) {
        console.error(`${getLspServerName(model.getLanguageId())} definition request failed`, error);
        return null;
      }
    },
  };

  const languages = ['python', 'c', 'cpp', 'rust', 'go', 'java'];
  const registeredLanguages = new Set(monaco.languages.getLanguages().map(({ id }) => id));
  for (const language of languages) {
    if (!registeredLanguages.has(language)) monaco.languages.register({ id: language });
    monaco.languages.registerCompletionItemProvider(language, completionProvider);
    monaco.languages.registerHoverProvider(language, hoverProvider);
    monaco.languages.registerDefinitionProvider(language, definitionProvider);
  }
}

export default function Editor({
  file,
  workspacePath,
  config,
  searchNavigation,
  manageLspDocument = true,
  isolatedModel = false,
  onContentChange,
  onCursorChange,
}: EditorProps) {
  const callbacks = useRef({ fileId: file?.id, onContentChange, onCursorChange });
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const searchNavigationRef = useRef(searchNavigation);
  const appliedSearchNavigationRef = useRef<number | null>(null);
  const editorModelUri = file
    ? monaco.Uri.file(file.path).with({ query: isolatedModel ? 'acepp-split-right' : '' }).toString()
    : null;
  callbacks.current = { fileId: file?.id, onContentChange, onCursorChange };
  searchNavigationRef.current = searchNavigation;
  activeLspWorkspace = workspacePath;

  const navigateToSearchMatch = useCallback((
    editor: monaco.editor.IStandaloneCodeEditor | null = editorRef.current,
  ) => {
    const request = searchNavigationRef.current;
    if (!editor || !file || !request || request.fileId !== file.id
      || appliedSearchNavigationRef.current === request.requestId) return false;
    const model = editor.getModel();
    if (!model || model.uri.toString() !== editorModelUri) return false;
    const lineNumber = Math.min(Math.max(1, request.lineNumber), model.getLineCount());
    editor.setPosition({ lineNumber, column: 1 });
    editor.revealLineInCenter(lineNumber);
    editor.focus();
    appliedSearchNavigationRef.current = request.requestId;
    return true;
  }, [editorModelUri, file?.id, file?.path]);

  useEffect(() => {
    if (!searchNavigation || searchNavigation.fileId !== file?.id) return;
    let frameId = 0;
    let attempts = 0;
    const navigate = () => {
      if (navigateToSearchMatch() || attempts >= 10) return;
      attempts += 1;
      frameId = window.requestAnimationFrame(navigate);
    };
    frameId = window.requestAnimationFrame(navigate);
    return () => window.cancelAnimationFrame(frameId);
  }, [file?.id, navigateToSearchMatch, searchNavigation]);

  useEffect(() => {
    let disposed = false;
    void document.fonts.load(`${config.fontSize}px ${config.fontFamily}`).then(() => {
      if (disposed) return;
      monaco.editor.remeasureFonts();
      editorRef.current?.layout();
    });
    return () => { disposed = true; };
  }, [config.fontFamily, config.fontSize]);

  useEffect(() => {
    const handleEditorCommand = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return;
      if (EDITOR_COMMANDS.has(event.detail)) editorRef.current?.trigger('menu', event.detail, null);
    };
    window.addEventListener('ace:editor-command', handleEditorCommand);
    return () => window.removeEventListener('ace:editor-command', handleEditorCommand);
  }, []);

  useEffect(() => {
    if (!manageLspDocument || !file || !getLspLanguageId(file.language) || !workspacePath) return;
    const uri = monaco.Uri.file(file.path).toString();
    let disposed = false;
    let client: LspClient | null = null;
    let unsubscribe = () => {};
    void (async () => {
      client = await getClientForLanguage(file.language, file.path);
      if (disposed || !client) return;
      unsubscribe = client.subscribeDiagnostics((params) => {
        if (params.uri !== uri || !Array.isArray(params.diagnostics)) return;
        const models = monaco.editor.getModels().filter((model) => getLspDocumentUri(model) === uri);
        if (models.length === 0) return;
        const markers: monaco.editor.IMarkerData[] = params.diagnostics.flatMap((entry) => {
          if (!isRecord(entry)) return [];
          const range = asLspRange(entry.range);
          if (!range) return [];
          const serverName = getLspServerName(file.language);
          const severity = entry.severity === 1
            ? monaco.MarkerSeverity.Error
            : entry.severity === 2
              ? monaco.MarkerSeverity.Warning
              : entry.severity === 4
                ? monaco.MarkerSeverity.Hint
                : monaco.MarkerSeverity.Info;
          return [{
            ...range,
            severity,
            message: typeof entry.message === 'string' ? entry.message : `${serverName} diagnostic`,
            source: typeof entry.source === 'string' ? entry.source : serverName,
            code: typeof entry.code === 'string' || typeof entry.code === 'number' ? String(entry.code) : undefined,
          }];
        });
        models.forEach((model) => monaco.editor.setModelMarkers(model, 'acepp-lsp', markers));
      });
      await client.openDocument(uri, file.content, file.language);
    })().catch((error: unknown) => {
      if (!disposed) client?.reportError(String(error));
      console.error(`Could not open document in ${getLspServerName(file.language)}`, error);
    });

    return () => {
      disposed = true;
      unsubscribe();
      if (client) {
        void client.closeDocument(uri).catch((error: unknown) => {
          client?.reportError(String(error));
          console.error(`Could not close document in ${getLspServerName(file.language)}`, error);
        });
      }
      monaco.editor.getModels()
        .filter((model) => getLspDocumentUri(model) === uri)
        .forEach((model) => monaco.editor.setModelMarkers(model, 'acepp-lsp', []));
    };
  }, [file?.path, file?.language, manageLspDocument, workspacePath]);

  useEffect(() => {
    if (!manageLspDocument || !file || !getLspLanguageId(file.language) || !workspacePath) return;
    const uri = monaco.Uri.file(file.path).toString();
    let disposed = false;
    let client: LspClient | null = null;
    const timer = window.setTimeout(() => {
      void getClientForLanguage(file.language, file.path).then((resolvedClient) => {
        client = resolvedClient;
        if (disposed || !client) return;
        return client.changeDocument(uri, file.content);
      }).catch((error: unknown) => {
        client?.reportError(String(error));
        console.error(`Could not sync document with ${getLspServerName(file.language)}`, error);
      });
    }, 80);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [file?.path, file?.language, file?.content, manageLspDocument, workspacePath]);

  const onMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    registerLspProviders();
    for (const [name, colors] of Object.entries(THEMES)) {
      monaco.editor.defineTheme(name, {
        base: colors.base,
        inherit: true,
        rules: [],
        colors: {
          'editor.background': colors.background,
          'editor.foreground': colors.foreground,
          'editorCursor.foreground': colors.accent,
          'editor.selectionBackground': colors.selection,
          'editor.lineHighlightBorder': `${colors.foreground}33`,
          'editorLineNumber.foreground': colors.foreground + '80',
          'editorLineNumber.activeForeground': colors.foreground,
          'editorWidget.background': colors.panel,
          'sideBar.background': colors.panel,
          'activityBar.background': colors.panel,
          'tab.activeBackground': colors.background,
          'focusBorder': colors.accent,
        },
      });
    }
    monaco.editor.setTheme(config.theme);
    editor.onDidChangeCursorPosition(({ position }) => {
      const current = callbacks.current;
      if (current.fileId) {
        current.onCursorChange(current.fileId, {
          line: position.lineNumber - 1,
          column: position.column - 1,
        });
      }
    });
    navigateToSearchMatch(editor);
    editor.focus();
  }, [config.theme, navigateToSearchMatch]);

  useEffect(() => {
    if (editorRef.current) monaco.editor.setTheme(config.theme);
  }, [config.theme]);

  return (
    <div className="editor-container min-h-0 flex-1 overflow-hidden">
      {file ? (
        <MonacoEditor
          path={editorModelUri ?? undefined}
          language={file.language}
          value={file.content}
          saveViewState
          theme={config.theme}
          onMount={onMount}
          onChange={(value) => onContentChange(file.id, value ?? '')}
          options={{
            automaticLayout: true,
            fontFamily: config.fontFamily,
            fontSize: config.fontSize,
            fontLigatures: false,
            wordWrap: config.wordWrap ? 'on' : 'off',
            minimap: { enabled: config.minimap },
            lineNumbers: config.lineNumbers ? 'on' : 'off',
            tabSize: config.tabSize,
            scrollBeyondLastLine: false,
            padding: { top: 12 },
          }}
        />
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-[var(--muted)]">Open a file to start editing</div>
      )}
    </div>
  );
}
