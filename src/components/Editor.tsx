/** @file Editor.tsx — Monaco editor and ACE++ editor theme registry. */
import { useCallback, useEffect, useRef } from "react";
import MonacoEditor, { loader, type OnMount } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import jsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import cssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import tsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";
import type { AppConfig, OpenFile } from "../types";
import vscodeThemesJson from "../themes/vscode-themes.json";
import oneDarkProJson from "../themes/one-dark-pro.json";
import ImageViewer from "./ImageViewer";
import {
  getLspClient as getClient,
  getLspLanguageId,
  getLspServerName,
  resolveLspProjectRoot,
  type LspClient,
} from "../services/lsp";

window.MonacoEnvironment = {
  getWorker(_moduleId: string, label: string) {
    if (label === "json") return new jsonWorker();
    if (label === "css" || label === "scss" || label === "less")
      return new cssWorker();
    if (label === "html" || label === "handlebars" || label === "razor")
      return new htmlWorker();
    if (label === "typescript" || label === "javascript") return new tsWorker();
    return new editorWorker();
  },
};
loader.config({ monaco });

const jsxEmit = monaco.languages.typescript.JsxEmit.ReactJSX;
const typescriptDefaults = monaco.languages.typescript.typescriptDefaults;
typescriptDefaults.setCompilerOptions({
  ...typescriptDefaults.getCompilerOptions(),
  allowNonTsExtensions: true,
  jsx: jsxEmit,
});

const javascriptDefaults = monaco.languages.typescript.javascriptDefaults;
javascriptDefaults.setCompilerOptions({
  ...javascriptDefaults.getCompilerOptions(),
  allowNonTsExtensions: true,
  jsx: jsxEmit,
});

const EDITOR_COMMANDS = new Set([
  "undo",
  "redo",
  "editor.action.clipboardCutAction",
  "editor.action.clipboardCopyAction",
  "editor.action.clipboardPasteAction",
]);

interface EditorProps {
  file: OpenFile | null;
  workspacePath: string | null;
  config: AppConfig;
  searchNavigation: {
    fileId: string;
    lineNumber: number;
    requestId: number;
  } | null;
  manageLspDocument?: boolean;
  isolatedModel?: boolean;
  onContentChange: (fileId: string, content: string) => void;
  onCursorChange: (fileId: string, cursor: OpenFile["cursor"]) => void;
}

const THEMES: Record<
  string,
  {
    base: "vs" | "vs-dark" | "hc-black";
    background: string;
    foreground: string;
    accent: string;
    panel: string;
    selection: string;
  }
> = {
  "vs-dark": {
    base: "vs-dark",
    background: "#0f0f0f",
    foreground: "#d4d4d4",
    accent: "#007acc",
    panel: "#191919",
    selection: "#264f78",
  },
  vs: {
    base: "vs",
    background: "#ffffff",
    foreground: "#333333",
    accent: "#0066b8",
    panel: "#f3f3f3",
    selection: "#add6ff",
  },
  "hc-black": {
    base: "hc-black",
    background: "#000000",
    foreground: "#ffffff",
    accent: "#f38518",
    panel: "#000000",
    selection: "#f38518",
  },
  "quiet-light": {
    base: "vs",
    background: "#f5f5f5",
    foreground: "#333333",
    accent: "#4876d6",
    panel: "#eeeeee",
    selection: "#cce5ff",
  },
  monokai: {
    base: "vs-dark",
    background: "#272822",
    foreground: "#f8f8f2",
    accent: "#a6e22e",
    panel: "#1e1f1c",
    selection: "#49483e",
  },
  dracula: {
    base: "vs-dark",
    background: "#282a36",
    foreground: "#f8f8f2",
    accent: "#bd93f9",
    panel: "#21222c",
    selection: "#44475a",
  },
  "github-dark": {
    base: "vs-dark",
    background: "#0d1117",
    foreground: "#e6edf3",
    accent: "#2f81f7",
    panel: "#161b22",
    selection: "#264f78",
  },
  "github-light": {
    base: "vs",
    background: "#ffffff",
    foreground: "#1f2328",
    accent: "#0969da",
    panel: "#f6f8fa",
    selection: "#ddf4ff",
  },
  "solarized-dark": {
    base: "vs-dark",
    background: "#002b36",
    foreground: "#839496",
    accent: "#268bd2",
    panel: "#073642",
    selection: "#214b55",
  },
  "solarized-light": {
    base: "vs",
    background: "#fdf6e3",
    foreground: "#657b83",
    accent: "#268bd2",
    panel: "#eee8d5",
    selection: "#eee8d5",
  },
  nord: {
    base: "vs-dark",
    background: "#2e3440",
    foreground: "#d8dee9",
    accent: "#88c0d0",
    panel: "#272c36",
    selection: "#434c5e",
  },
  "tokyo-night": {
    base: "vs-dark",
    background: "#1a1b26",
    foreground: "#c0caf5",
    accent: "#7aa2f7",
    panel: "#16161e",
    selection: "#283457",
  },
  "ayu-dark": {
    base: "vs-dark",
    background: "#0b0e14",
    foreground: "#bfbdb6",
    accent: "#e6b450",
    panel: "#0f131a",
    selection: "#1c2734",
  },
  "catppuccin-mocha": {
    base: "vs-dark",
    background: "#1e1e2e",
    foreground: "#cdd6f4",
    accent: "#cba6f7",
    panel: "#1e1e2e",
    selection: "#45475a",
  },
  "catppuccin-latte": {
    base: "vs",
    background: "#eff1f5",
    foreground: "#4c4f69",
    accent: "#8839ef",
    panel: "#eff1f5",
    selection: "#ccd0da",
  },
  "gruvbox-dark": {
    base: "vs-dark",
    background: "#282828",
    foreground: "#ebdbb2",
    accent: "#fe8019",
    panel: "#282828",
    selection: "#504945",
  },
  "gruvbox-light": {
    base: "vs",
    background: "#fbf1c7",
    foreground: "#3c3836",
    accent: "#d65d0e",
    panel: "#fbf1c7",
    selection: "#ebdbb2",
  },
  "material-theme": {
    base: "vs-dark",
    background: "#263238",
    foreground: "#eeffff",
    accent: "#80cbc4",
    panel: "#263238",
    selection: "#35434a",
  },
  "material-palenight": {
    base: "vs-dark",
    background: "#292d3e",
    foreground: "#a6accd",
    accent: "#c792ea",
    panel: "#292d3e",
    selection: "#3c435e",
  },
  "night-owl": {
    base: "vs-dark",
    background: "#011627",
    foreground: "#d6deeb",
    accent: "#82aaff",
    panel: "#011627",
    selection: "#1d3b53",
  },
  cobalt2: {
    base: "vs-dark",
    background: "#193549",
    foreground: "#ffffff",
    accent: "#ffc600",
    panel: "#193549",
    selection: "#0050a4",
  },
  andromeda: {
    base: "vs-dark",
    background: "#23262e",
    foreground: "#e6e6e6",
    accent: "#00e8c6",
    panel: "#23262e",
    selection: "#41455a",
  },
  "synthwave-84": {
    base: "vs-dark",
    background: "#262335",
    foreground: "#ffffff",
    accent: "#ff7edb",
    panel: "#262335",
    selection: "#463465",
  },
  "everforest-dark": {
    base: "vs-dark",
    background: "#2d353b",
    foreground: "#d3c6aa",
    accent: "#a7c080",
    panel: "#2d353b",
    selection: "#475258",
  },
  "everforest-light": {
    base: "vs",
    background: "#fdf6e3",
    foreground: "#5c6a72",
    accent: "#8da101",
    panel: "#fdf6e3",
    selection: "#e6e2cc",
  },
  panda: {
    base: "vs-dark",
    background: "#292a2b",
    foreground: "#e6e6e6",
    accent: "#ffb86c",
    panel: "#292a2b",
    selection: "#454647",
  },
};

interface ImportedVsCodeTheme {
  name: string;
  type: "dark" | "light" | "hc";
  colors: Record<string, string>;
  tokenColors: Array<{
    scope?: string | string[];
    settings?: { foreground?: string; background?: string; fontStyle?: string };
  }>;
  semanticTokenColors: Record<string, unknown>;
}

interface TerminalAnsiColors {
  black?: string;
  red?: string;
  green?: string;
  yellow?: string;
  blue?: string;
  magenta?: string;
  cyan?: string;
  white?: string;
  brightBlack?: string;
  brightRed?: string;
  brightGreen?: string;
  brightYellow?: string;
  brightBlue?: string;
  brightMagenta?: string;
  brightCyan?: string;
  brightWhite?: string;
}

const IMPORTED_THEMES = {
  ...(vscodeThemesJson as Record<string, ImportedVsCodeTheme>),
  "one-dark-pro": oneDarkProJson as ImportedVsCodeTheme,
};
type ThemeColors = (typeof THEMES)[string] & { ansi?: TerminalAnsiColors };
const ANSI_COLOR_KEYS: Record<keyof TerminalAnsiColors, string> = {
  black: "terminal.ansiBlack",
  red: "terminal.ansiRed",
  green: "terminal.ansiGreen",
  yellow: "terminal.ansiYellow",
  blue: "terminal.ansiBlue",
  magenta: "terminal.ansiMagenta",
  cyan: "terminal.ansiCyan",
  white: "terminal.ansiWhite",
  brightBlack: "terminal.ansiBrightBlack",
  brightRed: "terminal.ansiBrightRed",
  brightGreen: "terminal.ansiBrightGreen",
  brightYellow: "terminal.ansiBrightYellow",
  brightBlue: "terminal.ansiBrightBlue",
  brightMagenta: "terminal.ansiBrightMagenta",
  brightCyan: "terminal.ansiBrightCyan",
  brightWhite: "terminal.ansiBrightWhite",
};
const importedThemeColors: Record<string, ThemeColors> = Object.fromEntries(
  Object.entries(IMPORTED_THEMES).map(([id, theme]) => {
    const colors = theme.colors;
    const background = colors["editor.background"] ?? "#1e1e1e";
    const foreground = colors["editor.foreground"] ?? "#d4d4d4";
    const accent =
      [
        colors["activityBar.activeBorder"],
        colors["tab.activeBorderTop"],
        colors.focusBorder,
        colors["editorCursor.foreground"],
        colors["textLink.foreground"],
      ].find((color) => color && !/^#[\da-f]{6}00$/i.test(color)) ?? foreground;
    return [
      id,
      {
        base: theme.type === "light" ? "vs" : "vs-dark",
        background,
        foreground,
        accent:
          id === "fleet-dark"
            ? "#e83e8c"
            : id === "sphere"
              ? "#F8C762"
              : id === "one-dark-pro"
                ? "#e06c75"
                : accent,
        panel: background,
        selection: colors["editor.selectionBackground"] ?? `${foreground}33`,
        ansi: Object.fromEntries(
          Object.entries(ANSI_COLOR_KEYS).flatMap(([name, colorId]) =>
            colors[colorId] ? [[name, colors[colorId]]] : [],
          ),
        ),
      },
    ];
  }),
);

export const editorThemeIds = [
  ...Object.keys(THEMES),
  ...Object.keys(IMPORTED_THEMES),
];

export function getThemeColors(theme: string) {
  return importedThemeColors[theme] ?? THEMES[theme] ?? THEMES["vs-dark"];
}

function rotateAccent(accent: string, hueOffset: number, isLight: boolean) {
  const red = parseInt(accent.slice(1, 3), 16) / 255;
  const green = parseInt(accent.slice(3, 5), 16) / 255;
  const blue = parseInt(accent.slice(5, 7), 16) / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  let hue = 0;
  if (delta) {
    if (max === red) hue = ((green - blue) / delta) % 6;
    else if (max === green) hue = (blue - red) / delta + 2;
    else hue = (red - green) / delta + 4;
  }
  hue = (hue * 60 + hueOffset + 360) % 360;
  const saturation = max === 0 ? 0 : delta / max;
  const lightness = isLight ? 0.38 : 0.72;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const section = hue / 60;
  const second = chroma * (1 - Math.abs((section % 2) - 1));
  const [r, g, b] =
    section < 1
      ? [chroma, second, 0]
      : section < 2
        ? [second, chroma, 0]
        : section < 3
          ? [0, chroma, second]
          : section < 4
            ? [0, second, chroma]
            : section < 5
              ? [second, 0, chroma]
              : [chroma, 0, second];
  const match = lightness - chroma / 2;
  return `#${[r, g, b]
    .map((channel) =>
      Math.round((channel + match) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function getSyntaxRules(theme: (typeof THEMES)[string]) {
  const isLight = theme.base === "vs";
  const accentAt = (hue: number) => rotateAccent(theme.accent, hue, isLight);
  return [
    {
      token: "comment",
      foreground: `${theme.foreground}99`,
      fontStyle: "italic",
    },
    { token: "keyword", foreground: theme.accent },
    { token: "string", foreground: accentAt(72) },
    { token: "number", foreground: accentAt(144) },
    { token: "type", foreground: accentAt(216) },
    { token: "type.identifier", foreground: accentAt(216) },
    { token: "function", foreground: accentAt(288) },
    { token: "identifier", foreground: theme.foreground },
    { token: "variable", foreground: accentAt(324) },
    { token: "constant", foreground: accentAt(144) },
    { token: "regexp", foreground: accentAt(72) },
    { token: "tag", foreground: theme.accent },
    { token: "attribute.name", foreground: accentAt(288) },
    { token: "operator", foreground: accentAt(180) },
    { token: "delimiter", foreground: `${theme.foreground}cc` },
  ];
}

function toMonacoToken(scope: string): string | null {
  const tokenScope = scope.toLowerCase();
  if (tokenScope.includes("comment")) return "comment";
  if (tokenScope.includes("property-name")) return "string.key";
  if (tokenScope.includes("string")) return "string";
  if (tokenScope.includes("constant.numeric")) return "number";
  if (
    tokenScope.includes("constant.language") ||
    tokenScope.includes("constant.character")
  )
    return "constant";
  if (
    tokenScope.includes("keyword.operator") ||
    tokenScope.includes("punctuation.operator")
  )
    return "operator";
  if (tokenScope.includes("keyword") || tokenScope.includes("storage.modifier"))
    return "keyword";
  if (
    tokenScope.includes("storage.type") ||
    tokenScope.includes("entity.name.type") ||
    tokenScope.includes("support.type")
  )
    return "type.identifier";
  if (
    tokenScope.includes("entity.name.function") ||
    tokenScope.includes("support.function") ||
    tokenScope.includes("meta.function-call")
  )
    return "function";
  if (
    tokenScope.includes("variable") ||
    tokenScope.includes("entity.name.variable")
  )
    return "identifier";
  if (
    tokenScope.includes("entity.name.tag") ||
    tokenScope.includes("entity.name.selector")
  )
    return "tag";
  if (
    tokenScope.includes("attribute-name") ||
    tokenScope.includes("entity.other.attribute")
  )
    return "attribute.name";
  if (tokenScope.includes("punctuation") || tokenScope.includes("delimiter"))
    return "delimiter";
  if (tokenScope.includes("operator")) return "operator";
  if (tokenScope.includes("invalid")) return "invalid";
  return null;
}

function normalWeight(fontStyle?: string) {
  return fontStyle
    ?.split(/\s+/)
    .filter((style) => style && style !== "bold")
    .join(" ");
}

function getImportedSyntaxRules(
  theme: ImportedVsCodeTheme,
): monaco.editor.ITokenThemeRule[] {
  const rulesByToken = new Map<
    string,
    { rule: monaco.editor.ITokenThemeRule; specificity: number }
  >();
  for (const sourceRule of theme.tokenColors) {
    const settings = sourceRule.settings;
    if (!settings) continue;
    const scopes = Array.isArray(sourceRule.scope)
      ? sourceRule.scope
      : typeof sourceRule.scope === "string"
        ? sourceRule.scope.split(",").map((scope) => scope.trim())
        : [];
    for (const scopeSelector of scopes) {
      const scope = scopeSelector.split(/\s+/).at(-1) ?? scopeSelector;
      const token = toMonacoToken(scope);
      if (
        !token ||
        (!settings.foreground && !settings.background && !settings.fontStyle)
      )
        continue;
      const fontStyle = normalWeight(settings.fontStyle);
      const specificity = scope.length;
      const current = rulesByToken.get(token);
      if (current && current.specificity < specificity) continue;
      rulesByToken.set(token, {
        specificity,
        rule: {
          token,
          ...(settings.foreground
            ? { foreground: settings.foreground.replace(/^#/, "") }
            : {}),
          ...(settings.background
            ? { background: settings.background.replace(/^#/, "") }
            : {}),
          ...(fontStyle
            ? { fontStyle }
            : settings.fontStyle !== undefined
              ? { fontStyle: "" }
              : {}),
        },
      });
    }
  }
  for (const [semanticToken, semanticSettings] of Object.entries(
    theme.semanticTokenColors,
  )) {
    const settings =
      typeof semanticSettings === "string"
        ? { foreground: semanticSettings }
        : typeof semanticSettings === "object" && semanticSettings !== null
          ? (semanticSettings as { foreground?: string; fontStyle?: string })
          : null;
    if (!settings) continue;
    const token =
      semanticToken === "enumMember" || semanticToken.endsWith(".constant")
        ? "constant"
        : semanticToken.includes("function") || semanticToken === "method"
          ? "function"
          : semanticToken.includes("type") ||
              semanticToken === "class" ||
              semanticToken === "interface"
            ? "type.identifier"
            : semanticToken.includes("variable") ||
                semanticToken.includes("property") ||
                semanticToken.includes("parameter")
              ? "identifier"
              : null;
    if (!token || (!settings.foreground && !settings.fontStyle)) continue;
    const fontStyle = normalWeight(settings.fontStyle);
    rulesByToken.set(token, {
      specificity: Number.MAX_SAFE_INTEGER,
      rule: {
        token,
        ...(settings.foreground
          ? { foreground: settings.foreground.replace(/^#/, "") }
          : {}),
        ...(fontStyle
          ? { fontStyle }
          : settings.fontStyle !== undefined
            ? { fontStyle: "" }
            : {}),
      },
    });
  }
  for (const token of [
    "keyword",
    "keyword.control",
    "function",
    "identifier",
    "type.identifier",
    "variable",
    "constant",
  ]) {
    const existing = rulesByToken.get(token);
    rulesByToken.set(token, {
      specificity: Number.MAX_SAFE_INTEGER,
      rule: { ...existing?.rule, token, fontStyle: "" },
    });
  }
  return [...rulesByToken.values()].map(({ rule }) => rule);
}

let activeLspWorkspace: string | null = null;
let lspProvidersRegistered = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asLspRange(value: unknown): monaco.IRange | null {
  if (!isRecord(value) || !isRecord(value.start) || !isRecord(value.end))
    return null;
  const { start, end } = value;
  if (
    typeof start.line !== "number" ||
    typeof start.character !== "number" ||
    typeof end.line !== "number" ||
    typeof end.character !== "number"
  )
    return null;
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
  if (typeof value === "string") return [{ value }];
  if (Array.isArray(value)) return value.flatMap(markdownStrings);
  if (!isRecord(value)) return [];
  if (typeof value.value === "string" && typeof value.language === "string") {
    return [{ value: `\`\`\`${value.language}\n${value.value}\n\`\`\`` }];
  }
  return typeof value.value === "string" ? [{ value: value.value }] : [];
}

async function getClientForLanguage(
  languageId: string,
  filePath: string,
): Promise<LspClient | null> {
  const workspacePath = activeLspWorkspace;
  if (!workspacePath) return null;
  if (!getLspLanguageId(languageId)) return null;
  const projectRootPath = await resolveLspProjectRoot(
    languageId,
    workspacePath,
    filePath,
  );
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
    triggerCharacters: ["."],
    async provideCompletionItems(model, position, context, token) {
      const client = await getClientForLanguage(
        model.getLanguageId(),
        model.uri.fsPath,
      );
      if (!client) return { suggestions: [] };
      try {
        const response = await client.request("textDocument/completion", {
          textDocument: { uri: getLspDocumentUri(model) },
          position: {
            line: position.lineNumber - 1,
            character: position.column - 1,
          },
          context: {
            triggerKind: context.triggerKind + 1,
            ...(context.triggerCharacter
              ? { triggerCharacter: context.triggerCharacter }
              : {}),
          },
        });
        if (token.isCancellationRequested) return { suggestions: [] };
        const responseRecord = isRecord(response) ? response : null;
        const items = Array.isArray(responseRecord?.items)
          ? responseRecord.items
          : Array.isArray(response)
            ? response
            : [];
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
          if (!isRecord(entry) || typeof entry.label !== "string") return [];
          const edit = isRecord(entry.textEdit) ? entry.textEdit : null;
          const editRange = asLspRange(
            edit?.range ?? edit?.replace ?? edit?.insert,
          );
          const kind =
            typeof entry.kind === "number"
              ? kindMap[entry.kind - 1]
              : undefined;
          const documentation = markdownStrings(entry.documentation)
            .map(({ value }) => value)
            .join("\n\n");
          const insertText =
            typeof edit?.newText === "string"
              ? edit.newText
              : typeof entry.insertText === "string"
                ? entry.insertText
                : entry.label;
          return [
            {
              label: entry.label,
              kind: kind ?? monaco.languages.CompletionItemKind.Text,
              detail:
                typeof entry.detail === "string" ? entry.detail : undefined,
              documentation: documentation || undefined,
              sortText:
                typeof entry.sortText === "string" ? entry.sortText : undefined,
              filterText:
                typeof entry.filterText === "string"
                  ? entry.filterText
                  : undefined,
              insertText,
              range: editRange ?? defaultRange,
            },
          ];
        });
        return {
          suggestions,
          incomplete: responseRecord?.isIncomplete === true,
        };
      } catch (error) {
        console.error(
          `${getLspServerName(model.getLanguageId())} completion request failed`,
          error,
        );
        return { suggestions: [] };
      }
    },
  };

  const hoverProvider: monaco.languages.HoverProvider = {
    async provideHover(model, position, token) {
      const client = await getClientForLanguage(
        model.getLanguageId(),
        model.uri.fsPath,
      );
      if (!client) return null;
      try {
        const response = await client.request("textDocument/hover", {
          textDocument: { uri: getLspDocumentUri(model) },
          position: {
            line: position.lineNumber - 1,
            character: position.column - 1,
          },
        });
        if (token.isCancellationRequested || !isRecord(response)) return null;
        const contents = markdownStrings(response.contents);
        if (!contents.length) return null;
        const range = asLspRange(response.range);
        return { contents, ...(range ? { range } : {}) };
      } catch (error) {
        console.error(
          `${getLspServerName(model.getLanguageId())} hover request failed`,
          error,
        );
        return null;
      }
    },
  };

  const definitionProvider: monaco.languages.DefinitionProvider = {
    async provideDefinition(model, position, token) {
      const client = await getClientForLanguage(
        model.getLanguageId(),
        model.uri.fsPath,
      );
      if (!client) return null;
      try {
        const response = await client.request("textDocument/definition", {
          textDocument: { uri: getLspDocumentUri(model) },
          position: {
            line: position.lineNumber - 1,
            character: position.column - 1,
          },
        });
        if (token.isCancellationRequested) return null;
        const locations = Array.isArray(response)
          ? response
          : response
            ? [response]
            : [];
        return locations.flatMap((location) => {
          if (!isRecord(location)) return [];
          const uri =
            typeof location.uri === "string"
              ? location.uri
              : typeof location.targetUri === "string"
                ? location.targetUri
                : null;
          const range = asLspRange(
            location.range ??
              location.targetSelectionRange ??
              location.targetRange,
          );
          if (!uri || !range) return [];
          return [{ uri: monaco.Uri.parse(uri), range }];
        });
      } catch (error) {
        console.error(
          `${getLspServerName(model.getLanguageId())} definition request failed`,
          error,
        );
        return null;
      }
    },
  };

  const referencesProvider: monaco.languages.ReferenceProvider = {
    async provideReferences(model, position, context, token) {
      const client = await getClientForLanguage(
        model.getLanguageId(),
        model.uri.fsPath,
      );
      if (!client) return [];
      try {
        const response = await client.request("textDocument/references", {
          textDocument: { uri: getLspDocumentUri(model) },
          position: {
            line: position.lineNumber - 1,
            character: position.column - 1,
          },
          context: { includeDeclaration: context.includeDeclaration },
        });
        if (token.isCancellationRequested || !Array.isArray(response))
          return [];
        return response.flatMap((entry) => {
          if (!isRecord(entry) || typeof entry.uri !== "string") return [];
          const range = asLspRange(entry.range);
          return range ? [{ uri: monaco.Uri.parse(entry.uri), range }] : [];
        });
      } catch (error) {
        console.error("LSP references request failed", error);
        return [];
      }
    },
  };

  const signatureHelpProvider: monaco.languages.SignatureHelpProvider = {
    signatureHelpTriggerCharacters: ["(", ","],
    async provideSignatureHelp(model, position, token) {
      const client = await getClientForLanguage(
        model.getLanguageId(),
        model.uri.fsPath,
      );
      if (!client) return null;
      try {
        const response = await client.request("textDocument/signatureHelp", {
          textDocument: { uri: getLspDocumentUri(model) },
          position: {
            line: position.lineNumber - 1,
            character: position.column - 1,
          },
          context: { triggerKind: 1 },
        });
        if (
          token.isCancellationRequested ||
          !isRecord(response) ||
          !Array.isArray(response.signatures)
        )
          return null;
        return {
          value: {
            signatures: response.signatures,
            activeSignature: response.activeSignature,
            activeParameter: response.activeParameter,
          },
          dispose() {},
        } as unknown as monaco.languages.SignatureHelpResult;
      } catch (error) {
        console.error("LSP signature help request failed", error);
        return null;
      }
    },
  };

  const languages = [
    "algo",
    "python",
    "c",
    "cpp",
    "rust",
    "go",
    "java",
    "csharp",
    "kotlin",
    "ruby",
    "swift",
  ];
  const registeredLanguages = new Set(
    monaco.languages.getLanguages().map(({ id }) => id),
  );
  if (!registeredLanguages.has("algo"))
    monaco.languages.register({ id: "algo", extensions: [".algo"] });
  if (!registeredLanguages.has("algoxh"))
    monaco.languages.register({ id: "algoxh", extensions: [".algoxh"] });
  monaco.languages.setMonarchTokensProvider("algo", {
    ignoreCase: true,
    keywords: [
      "ALGORITHME",
      "TYPES",
      "VARIABLES",
      "DEBUT",
      "FIN",
      "SI",
      "ALORS",
      "SINON",
      "FINSI",
      "POUR",
      "FAIRE",
      "FINPOUR",
      "TANTQUE",
      "FINTANTQUE",
      "REPETER",
      "JUSQUA",
      "JUSQU'A",
      "ECRIRE",
      "LIRE",
      "DIV",
      "MOD",
      "ET",
      "OU",
      "NON",
      "STRUCT",
      "FINSTRUCT",
      "OUVRIR",
      "FERMER",
      "EOF",
      "LIRE_LIGNE",
      "PROCEDURE",
      "FONCTION",
      "FINPROCEDURE",
      "FINFONCTION",
      "VAR",
      "CONSTANTES",
      "SELON",
      "FINSELON",
      "IMPORTER",
      "ESSAYER",
      "ATTRAPER",
      "FINALEMENT",
      "FINESSAYER",
    ],
    typeKeywords: [
      "ENTIER",
      "REEL",
      "CHAINE",
      "BOOLEEN",
      "CARACTERE",
      "FICHIER",
      "BINAIRE",
      "TABLEAU",
    ],
    builtins: [
      "ABS",
      "RACINE",
      "ARRONDI",
      "ENTIER",
      "CONVCH",
      "PUISSANCE",
      "FRAC",
      "SIGNE",
      "TAILLE",
      "SOMME",
      "MOYENNE",
      "MINIMUM",
      "MAXIMUM",
      "INVERSER",
      "TRIER",
      "ASC",
      "ASCII",
      "CAR",
      "SUCC",
      "PRED",
    ],
    tokenizer: {
      root: [
        [/^\s*Importer\b/, "keyword", "@import"],
        [/#.*$/, "comment"],
        [/[ \t\r\n]+/, "white"],
        [
          /[A-Za-z_][\w']*/,
          {
            cases: {
              "@typeKeywords": "type",
              "@keywords": "keyword",
              "@builtins": "function",
              "VRAI|FAUX": "constant",
              "@default": "identifier",
            },
          },
        ],
        [/\d+(\.\d+)?([eE][+-]?\d+)?/, "number"],
        [/'([^'\\]|\\.)*'/, "string"],
        [/["`]([^"`\\]|\\.)*["`]/, "string"],
        [/==|#|<=|>=|<>|[+*/=<>-]/, "operator"],
        [/[:,;()\[\].]/, "delimiter"],
      ],
      import: [
        [/\s+/, "white"],
        [/["'][^"']+["']/, "string", "@pop"],
        [/$/, "", "@pop"],
      ],
    },
  });
  monaco.languages.setMonarchTokensProvider("algoxh", {
    keywords: ["library", "type", "const", "function", "procedure"],
    typeKeywords: [
      "boolean",
      "integer",
      "float",
      "double",
      "string",
      "character",
      "void",
    ],
    tokenizer: {
      root: [
        [/\/\/\/.*$/, "comment.doc"],
        [/\/\/.*$/, "comment"],
        [
          /[A-Za-z_]\w*/,
          {
            cases: {
              "@typeKeywords": "type",
              "@keywords": "keyword",
              "@default": "identifier",
            },
          },
        ],
        [/\d+(\.\d+)?/, "number"],
        [/'([^'\\]|\\.)*'/, "string"],
        [/["`]([^"`\\]|\\.)*["`]/, "string"],
        [/[{}()[\],:;]/, "delimiter"],
        [/[:=<>+*\/-]/, "operator"],
      ],
    },
  });
  for (const language of languages) {
    if (!registeredLanguages.has(language))
      monaco.languages.register({ id: language });
    monaco.languages.registerCompletionItemProvider(
      language,
      completionProvider,
    );
    monaco.languages.registerHoverProvider(language, hoverProvider);
    monaco.languages.registerDefinitionProvider(language, definitionProvider);
    monaco.languages.registerReferenceProvider(language, referencesProvider);
    monaco.languages.registerSignatureHelpProvider(
      language,
      signatureHelpProvider,
    );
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
  const callbacks = useRef({
    fileId: file?.id,
    onContentChange,
    onCursorChange,
  });
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const searchNavigationRef = useRef(searchNavigation);
  const appliedSearchNavigationRef = useRef<number | null>(null);
  const editorModelUri = file
    ? monaco.Uri.file(file.path)
        .with({ query: isolatedModel ? "acepp-split-right" : "" })
        .toString()
    : null;
  callbacks.current = { fileId: file?.id, onContentChange, onCursorChange };
  searchNavigationRef.current = searchNavigation;
  activeLspWorkspace = workspacePath;

  const navigateToSearchMatch = useCallback(
    (
      editor: monaco.editor.IStandaloneCodeEditor | null = editorRef.current,
    ) => {
      const request = searchNavigationRef.current;
      if (
        !editor ||
        !file ||
        !request ||
        request.fileId !== file.id ||
        appliedSearchNavigationRef.current === request.requestId
      )
        return false;
      const model = editor.getModel();
      if (!model || model.uri.toString() !== editorModelUri) return false;
      const lineNumber = Math.min(
        Math.max(1, request.lineNumber),
        model.getLineCount(),
      );
      editor.setPosition({ lineNumber, column: 1 });
      editor.revealLineInCenter(lineNumber);
      editor.focus();
      appliedSearchNavigationRef.current = request.requestId;
      return true;
    },
    [editorModelUri, file?.id, file?.path],
  );

  useEffect(() => {
    if (!file?.id) return;
    const frameId = window.requestAnimationFrame(() => {
      editorRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [file?.id]);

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
    void document.fonts
      .load(`${config.fontSize}px ${config.fontFamily}`)
      .then(() => {
        if (disposed) return;
        monaco.editor.remeasureFonts();
        editorRef.current?.layout();
      });
    return () => {
      disposed = true;
    };
  }, [config.fontFamily, config.fontSize]);

  useEffect(() => {
    const handleEditorCommand = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "string")
        return;
      if (EDITOR_COMMANDS.has(event.detail))
        editorRef.current?.trigger("menu", event.detail, null);
    };
    window.addEventListener("ace:editor-command", handleEditorCommand);
    return () =>
      window.removeEventListener("ace:editor-command", handleEditorCommand);
  }, []);

  useEffect(() => {
    if (
      !manageLspDocument ||
      !file ||
      !getLspLanguageId(file.language) ||
      !workspacePath
    )
      return;
    const uri = monaco.Uri.file(file.path).toString();
    let disposed = false;
    let client: LspClient | null = null;
    let unsubscribe = () => {};
    void (async () => {
      client = await getClientForLanguage(file.language, file.path);
      if (disposed || !client) return;
      unsubscribe = client.subscribeDiagnostics((params) => {
        if (params.uri !== uri || !Array.isArray(params.diagnostics)) return;
        const models = monaco.editor
          .getModels()
          .filter((model) => getLspDocumentUri(model) === uri);
        if (models.length === 0) return;
        const markers: monaco.editor.IMarkerData[] = params.diagnostics.flatMap(
          (entry) => {
            if (!isRecord(entry)) return [];
            const range = asLspRange(entry.range);
            if (!range) return [];
            const serverName = getLspServerName(file.language);
            const severity =
              entry.severity === 1
                ? monaco.MarkerSeverity.Error
                : entry.severity === 2
                  ? monaco.MarkerSeverity.Warning
                  : entry.severity === 4
                    ? monaco.MarkerSeverity.Hint
                    : monaco.MarkerSeverity.Info;
            return [
              {
                ...range,
                severity,
                message:
                  typeof entry.message === "string"
                    ? entry.message
                    : `${serverName} diagnostic`,
                source:
                  typeof entry.source === "string" ? entry.source : serverName,
                code:
                  typeof entry.code === "string" ||
                  typeof entry.code === "number"
                    ? String(entry.code)
                    : undefined,
              },
            ];
          },
        );
        models.forEach((model) =>
          monaco.editor.setModelMarkers(model, "acepp-lsp", markers),
        );
      });
      await client.openDocument(uri, file.content, file.language);
    })().catch((error: unknown) => {
      if (!disposed) client?.reportError(String(error));
      console.error(
        `Could not open document in ${getLspServerName(file.language)}`,
        error,
      );
    });

    return () => {
      disposed = true;
      unsubscribe();
      if (client) {
        void client.closeDocument(uri).catch((error: unknown) => {
          client?.reportError(String(error));
          console.error(
            `Could not close document in ${getLspServerName(file.language)}`,
            error,
          );
        });
      }
      monaco.editor
        .getModels()
        .filter((model) => getLspDocumentUri(model) === uri)
        .forEach((model) =>
          monaco.editor.setModelMarkers(model, "acepp-lsp", []),
        );
    };
  }, [file?.path, file?.language, manageLspDocument, workspacePath]);

  useEffect(() => {
    if (
      !manageLspDocument ||
      !file ||
      !getLspLanguageId(file.language) ||
      !workspacePath
    )
      return;
    const uri = monaco.Uri.file(file.path).toString();
    let disposed = false;
    let client: LspClient | null = null;
    const timer = window.setTimeout(() => {
      void getClientForLanguage(file.language, file.path)
        .then((resolvedClient) => {
          client = resolvedClient;
          if (disposed || !client) return;
          return client.changeDocument(uri, file.content);
        })
        .catch((error: unknown) => {
          client?.reportError(String(error));
          console.error(
            `Could not sync document with ${getLspServerName(file.language)}`,
            error,
          );
        });
    }, 80);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [
    file?.path,
    file?.language,
    file?.content,
    manageLspDocument,
    workspacePath,
  ]);

  const onMount: OnMount = useCallback(
    (editor, monaco) => {
      editorRef.current = editor;
      registerLspProviders();
      for (const [name, colors] of Object.entries(THEMES)) {
        monaco.editor.defineTheme(name, {
          base: colors.base,
          inherit: true,
          rules: getSyntaxRules(colors),
          colors: {
            "editor.background": colors.background,
            "editor.foreground": colors.foreground,
            "editorCursor.foreground": colors.accent,
            "editor.selectionBackground": colors.selection,
            "editor.lineHighlightBorder": `${colors.foreground}33`,
            "editorLineNumber.foreground": colors.foreground + "80",
            "editorLineNumber.activeForeground": colors.foreground,
            "editorWidget.background": colors.panel,
            "sideBar.background": colors.background,
            "sideBar.foreground": colors.foreground,
            "activityBar.background": colors.background,
            "tab.activeBackground": colors.background,
            focusBorder: colors.accent,
          },
        });
      }
      for (const [name, theme] of Object.entries(IMPORTED_THEMES)) {
        const colors = importedThemeColors[name];
        monaco.editor.defineTheme(name, {
          base: colors.base,
          inherit: true,
          rules: getImportedSyntaxRules(theme),
          colors: {
            ...theme.colors,
            "editor.background": colors.background,
            "editor.foreground": colors.foreground,
            "sideBar.background": colors.background,
            "sideBar.foreground": colors.foreground,
            "activityBar.background": colors.background,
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
    },
    [config.theme, navigateToSearchMatch],
  );

  useEffect(() => {
    if (editorRef.current) monaco.editor.setTheme(config.theme);
  }, [config.theme]);

  return (
    <div className="editor-container min-h-0 flex-1 overflow-hidden">
      {file ? (
        file.language === "image" ? (
          <ImageViewer file={file} />
        ) : (
          <MonacoEditor
            path={editorModelUri ?? undefined}
            language={file.language}
            value={file.content}
            saveViewState
            theme={config.theme}
            onMount={onMount}
            onChange={(value) => onContentChange(file.id, value ?? "")}
            options={{
              automaticLayout: true,
              fontFamily: config.fontFamily,
              fontSize: config.fontSize,
              fontWeight: "400",
              fontLigatures: false,
              wordWrap: config.wordWrap ? "on" : "off",
              minimap: { enabled: config.minimap },
              lineNumbers: config.lineNumbers ? "on" : "off",
              tabSize: config.tabSize,
              scrollBeyondLastLine: false,
              padding: { top: 12 },
            }}
          />
        )
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-[var(--muted)]">
          Open a file to start editing
        </div>
      )}
    </div>
  );
}
