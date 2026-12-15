# ACEE — Mini IDE / Code Editor

**Project folder:** `c:\Users\HP\Documents\Dw\CodeAfter\10_ACE_ENHANCED\acee-app`  
**Status:** Greenfield (empty)  
**Target:** Desktop app, fast, lightweight, "almost any language" support.

---

## 1. Vision

A lightweight desktop code editor (mini IDE) built with **Tauri v2 (Rust backend) + React TypeScript (Vite frontend) + Monaco Editor**.

Goals:
- **Almost any language:** Syntax highlighting via Monaco's built-in Monarch grammars (JS, TS, Python, Rust, C++, Go, Java, HTML, CSS, JSON, Markdown, SQL, etc.).
- **File system:** Open folders, browse files, read/write/create/delete.
- **Execute code:** Run source files in their directory, stream stdout/stderr live to a terminal panel, stop/kill long-running processes.
- **Monaco editor interface:** Full VS Code-like editing experience.
- **Desktop app in Rust:** Small installer (~2–6 MB), uses system WebView2 on Windows (no bundled Chromium).
- **Customization:** Themes, fonts, font size, editor theme — persisted to JSON.
- **Performance:** Fast startup, low RAM, responsive UI.

---

## 2. Why This Stack

| Requirement | Tauri + React + Monaco | Pure Rust GUI (Slint/Iced/egui) |
|---|---|---|
| Multi-language syntax highlighting | ✅ 100+ Monarch grammars out of the box | ❌ Must build a text widget + highlighter from scratch |
| File system | ✅ Tauri fs plugin + custom Rust commands | ✅ Native |
| Execute code | ✅ `std::process::Command` + event stream | ✅ Native |
| Monaco editor | ✅ Exact VS Code editing experience | ❌ Not available |
| Themes / fonts / font size | ✅ Monaco CSS API + persisted JSON | ⚠️ Limited text widget styling |
| Lightweight / fast | ✅ WebView2 (pre-installed on Windows) | ✅ Slightly lighter but loses Monaco |

**Decision:** Tauri v2 + React TSX + Vite + `@monaco-editor/react`.

---

## 3. Tech Stack

### Backend (`src-tauri/`)
- **Language:** Rust 1.97.1
- **Framework:** Tauri v2
- **Plugins:** `tauri-plugin-fs`, `tauri-plugin-dialog`
- **Async:** `tokio` (process I/O)
- **Directory walking:** `walkdir`
- **Config/serialization:** `serde`, `serde_json`
- **Errors:** `thiserror`

### Frontend (`src/`)
- **Language:** React + TypeScript (`.tsx`)
- **Build tool:** Vite
- **Editor:** `monaco-editor` + `@monaco-editor/react`
- **Tauri bindings:** `@tauri-apps/api`, `@tauri-apps/tauri`
- **Styling:** CSS modules / plain CSS (Tailwind optional)


---

## 4. Project Structure

```
acee-app/
├── PROJECT_PLAN.md              <- this file (architecture & vision)
├── package.json
├── vite.config.ts
├── tsconfig.json
├── index.html
├── tailwind.config.js           (optional)
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── types.ts
│   ├── services/
│   │   ├── tauri.ts             (invoke wrappers + event listeners)
│   │   └── storage.ts           (config.json persistence)
│   └── components/
│       ├── AppLayout.tsx        (shell: sidebar + editor + terminal + statusbar)
│       ├── Editor.tsx           (Monaco wrapper, dirty tracking, lang detection)
│       ├── FileExplorer.tsx     (recursive file tree, open/rename/delete)
│       ├── FileSearch.tsx       (Ctrl+P fuzzy/file search)
│       ├── TabBar.tsx           (open tabs + Ctrl+Tab cycling)
│       ├── Terminal.tsx         (execution output, stop/kill)
│       ├── StatusBar.tsx        (cursor pos, language, encoding, EOL)
│       └── Settings.tsx         (theme, font, font size, run commands)
├── src-tauri/
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   └── src/
│       ├── main.rs
│       ├── commands.rs          (Tauri invoke handlers)
│       ├── executor.rs          (spawn Command, stream stdout/stderr, kill)
│       ├── config.rs            (load/save config.json)
│       ├── languages.rs         (language → command registry)
│       └── fs.rs                (recursive directory listing)
└── dist/                        (build output, gitignored)
```

---

## 5. Feature Specifications

### 5.1 Editor (Monaco)
- Auto-detect language from file extension.
- Built-in themes: `vs`, `vs-dark`, `hc-black` + one user-definable custom theme.
- Options controllable via Settings: `theme`, `fontFamily`, `fontSize`, `wordWrap`, `minimap`, `lineNumbers`, `tabSize`.
- Dirty tracking (unsaved changes shown in tab/title).
- Multi-tab support; Ctrl+Tab cycles through open files (VS Code-like).

### 5.2 File System
- Open folder workspace (Tauri dialog).
- Recursive file tree in sidebar.
- Read / write / create / delete files and directories.
- Open file → load into Monaco; save → write back via Tauri.

### 5.3 Code Execution (Critical)

**Data flow:**
1. User clicks **Run** (or keyboard shortcut).
2. Frontend invokes Tauri command `execute_code({ filePath, language, execId })`.
3. Rust backend looks up the run-command template for that language.
4. Rust spawns `std::process::Command` in the file's parent directory.
5. `tokio` tasks read `stdout` and `stderr` line-by-line.
6. Each line emitted to frontend via Tauri event `ace:exec-output { execId, stream, line, timestamp }`.
7. Terminal component appends lines (stderr in red).
8. Process exits → event `ace:exec-exit { execId, code, durationMs }`.
9. Frontend shows exit code + duration.

**Language → command registry** (configurable in `config.json`, editable in Settings):

| Extension | Command template |
|---|---|
| `.py` | `python "{file}"` |
| `.js` | `node "{file}"` |
| `.ts` | `npx ts-node "{file}"` |
| `.rs` | `rustc "{file}" -o "{out}" && "{out}"` |
| `.cpp` | `g++ "{file}" -o "{out}" && "{out}"` |
| `.go` | `go run "{file}"` |
| `.java` | `javac "{file}" && java "{class}"` |
| `.sh` | `bash "{file}"` |
| `.ps1` | `powershell -File "{file}"` |
| `.html` | open in default browser |

Placeholders: `{file}` (quoted absolute path), `{out}` (temp binary path), `{class}` (main class name).

**Safety:**
- Execution is opt-only (explicit Run button); no auto-run on file open.
- `{file}` passed as a single argument (not shell-interpolated) → injection-safe.
- First Run shows a one-time consent warning.
- Commands come from an allowlisted registry, never from editor contents.

**Kill:** Frontend holds active `execId`; clicking Stop invokes `kill_process({ execId })` → Rust calls `child.kill()`.

### 5.4 File Search
- `FileSearch.tsx` component (Ctrl+P or search icon).
- Searches filenames within the open workspace (recursive).
- Results list; clicking opens the file in a new tab.

### 5.5 CTRL+TAB File Cycling (VS Code-like)
- `TabBar.tsx` holds open file tabs.
- Pressing `Ctrl+Tab` cycles forward through open tabs; `Ctrl+Shift+Tab` cycles backward.
- Hold Ctrl to show a switcher overlay (optional polish); release to activate.
- Last-used ordering (MRU) — most recently used tab comes first after current.

### 5.6 Customize UI Button
- A visible button labeled **"Customize UI"** in the app (e.g., in Settings or top toolbar).
- When clicked, it exposes the **actual React TSX frontend source code** so the user can read and modify it.
- Implementation options:
  - Read the frontend `.tsx` source files from disk (via Tauri fs) and display them in a read-only Monaco instance inside the app.
  - Provide a "copy to clipboard" action for each component's source.
  - Optionally allow saving edits back to disk (write the modified TSX via Tauri fs), then prompt to reload the window to apply changes.
- Purpose: transparency + user-driven UI iteration without leaving the app.

### 5.7 Configuration (`config.json`)
Stored in Tauri config dir:
```json
{
  "theme": "vs-dark",
  "fontFamily": "Consolas, 'Courier New', monospace",
  "fontSize": 14,
  "wordWrap": true,
  "minimap": true,
  "languageCommands": { ".py": "python \"{file}\"", ... },
  "lastWorkspace": "C:/proj"
}
```
- Hot-reload: settings apply instantly without restart.
- Persisted via `storage.ts` (invoke `read_config` / `write_config`).


---

## 6. Tauri Commands (Backend API)

| Command | Args | Returns | Description |
|---|---|---|---|
| `open_dialog` | — | `string` | Select workspace folder |
| `read_dir` | `{ path }` | file tree | Recursive directory listing |
| `read_file` | `{ path }` | `string` | Read file contents |
| `write_file` | `{ path, content }` | `void` | Save file |
| `create_file` / `create_dir` | `{ path }` | `void` | Create new file/folder |
| `delete_path` | `{ path }` | `void` | Delete file/folder |
| `execute_code` | `{ filePath, language, execId }` | `execId` | Spawn run command |
| `kill_process` | `{ execId }` | `void` | Stop running process |
| `read_config` | — | config JSON | Load settings |
| `write_config` | config JSON | `void` | Save settings |
| `get_ui_source` | `{ componentName }` | `string` | Fetch React TSX source for Customize UI |

---

## 7. Key Frontend-Backend Events

| Event | Direction | Payload | Purpose |
|---|---|---|---|
| `ace:exec-output` | Rust → Frontend | `{ execId, stream, line, timestamp }` | Stream stdout/stderr to terminal |
| `ace:exec-exit` | Rust → Frontend | `{ execId, code, durationMs }` | Process finished |

---

## 8. Build & Run Commands

```powershell
# From acee-app folder
npm install
npm run dev          # or: cargo tauri dev   (dev mode with hot reload)
cargo tauri build    # production installer (MSI/NSIS/exe)
```

---

## 9. Security & Limitations

- **Arbitrary execution:** Code runs on the user's machine via installed interpreters/compilers. Explicit user action required; one-time consent warning on first Run.
- **WebView2:** Requires Windows 10 1803+ / Windows 11 (pre-installed on most systems). No Chromium bundled → small binary.
- **Monaco weight:** ~1–2 MB JS bundle; acceptable for a desktop app.
- **No bundled compilers:** Python, Node, Rust, etc. must be installed separately on the host.

---

## 10. Milestones

1. Scaffold Tauri v2 + React Vite app; empty window.
2. Monaco editor + basic open/save via Tauri.
3. File explorer sidebar + multi-tab support + Ctrl+Tab cycling.
4. File search (Ctrl+P).
5. Code execution (language registry, streaming output, stop/kill).
6. Settings: themes, fonts, font size, editor theme; config persistence.
7. Customize UI button exposing React TSX source.
8. Polish: status bar, dirty indicators, app icon, production build.

---

**Note to future AI agents:** This file is the single source of truth for architecture and vision. All source code under `src/` and `src-tauri/src/` should conform to this plan. Markdown was chosen because it is the most widely readable format for agent context ingestion.


---

## 11. Fonts & Typography

Font files are **not bundled in the repository**. The user will place them manually into:

```
acee-app/
└── src/assets/
    └── fonts/          ← EMPTY initially; user adds .ttf / .otf / .woff2 files here
        ├── Inter-*.ttf (UI display font — added by user)
        └── JetBrainsMonoNerdFontMono-*.ttf (Editor font — added by user)
```

**Implementation plan (Act mode):**
1. Scan `assets/fonts/` at runtime/build time to detect actual file names.
2. Generate `@font-face` CSS rules in `src/assets/fonts.css`:
   - `font-family: 'Inter';` — applied to UI chrome (sidebar, buttons, settings, status bar, terminal frame).
   - `font-family: 'JetBrains Mono NFM';` — applied to Monaco editor `fontFamily` option.
3. Wire fonts into Settings: user-selectable font family dropdown + font size picker, persisted to `config.json`.
4. Fallback: `system-ui` for UI, `monospace` for editor if custom fonts fail to load.

### Font → Element Mapping

| Element | Font | CSS Target |
|---|---|---|
| App shell, sidebar, menus, buttons | Inter | `body`, `.sidebar`, `button`, `.settings-panel` |
| Monaco editor content | JetBrains Mono NFM | `monaco-editor` `fontFamily` option |
| Terminal output text | JetBrains Mono NFM | `.terminal-output` |
| Status bar labels | Inter | `.status-bar` |

---

## 12. LSP Architecture (Language Server Protocol)

Monaco Editor provides **syntax highlighting for ~100+ languages out of the box**, but true **IntelliSense / autocomplete / hover / go-to-definition** requires a Language Server Protocol (LSP) bridge.

Because WebView2 (Tauri's frontend) cannot spawn OS processes directly, **the Rust backend spawns and manages each language server**, and the frontend communicates via Tauri IPC.

### Data Flow

```
Monaco Editor (Frontend)
        │
        │ Tauri command: lsp_send({sessionId, method, params})
        ▼
Tauri Backend (Rust) — LSP Manager
        │ spawns child process, pipes stdin/stdout
        ▼
Language Server Process (stdio)
   (pyright, rust-analyzer, clangd, gopls, jdtls, etc.)
        │
        ▼ (stdout JSON-RPC)
Tauri Event: ace:lsp-response {sessionId, message}
        │
        ▼
Frontend LSP Client → Monaco provider (completion, hover, definition)
```

### Tauri Commands

| Command | Args | Returns | Purpose |
|---|---|---|---|
| `lsp_start` | `{ languageId, workspacePath, sessionId }` | `sessionId` | Spawn the language server for this language |
| `lsp_send` | `{ sessionId, method, params }` | `void` | Forward JSON-RPC request/notification to server |
| `lsp_stop` | `{ sessionId }` | `void` | Kill a specific server process |
| `lsp_stop_all` | — | `void` | Kill all servers on window close |

### Tauri Event

| Event | Direction | Payload | Purpose |
|---|---|---|---|
| `ace:lsp-response` | Rust → Frontend | `{ sessionId, message }` | Stream LSP server JSON-RPC messages to frontend |

### Configured Language Servers

| Language | LSP Server | Install Requirement | Spawn Command |
|---|---|---|---|
| TypeScript / JavaScript | Monaco built-in TS server | None | N/A |
| HTML / CSS / JSON | Monaco built-in | None | N/A |
| Python | Pyright | `npm install --global pyright` | `pyright-langserver --stdio` |
| Rust | `rust-analyzer` | `rustup component add rust-analyzer` | `rust-analyzer` |
| C / C++ | `clangd` | LLVM install | `clangd` |
| Go | `gopls` | `go install golang.org/x/tools/gopls@latest` | `gopls serve` |
| Java | Eclipse JDT Language Server | Install under `%LOCALAPPDATA%/ACEE/servers/jdtls` and provide Java 21+ | `java -jar <launcher> -configuration <config_win> -data <workspace-data>` |

**ACEE does not bundle language servers.** Server startup failures are surfaced in the status bar. C and C++ share a clangd process per workspace; Java uses a dedicated persistent JDT LS data directory per workspace.

### Frontend LSP Client (`src/services/lsp.ts`)

- Translates Monaco editor events → LSP notifications:
  - Model load → `textDocument/didOpen`
  - Content change (debounced 150ms) → `textDocument/didChange`
  - Model close → `textDocument/didClose`
- Registers Monaco providers backed by LSP:
  - `registerCompletionItemProvider` → `textDocument/completion`
  - `registerHoverProvider` → `textDocument/hover`
  - `registerDefinitionProvider` → `textDocument/definition`
  - `registerSignatureHelpProvider` → `textDocument/signatureHelp`
- Translates LSP responses → Monaco API types (`CompletionItem[]`, `Hover`, `Definition[]`).

---

## 13. Updated Milestones

1. Scaffold Tauri v2 + React Vite app; empty window.
2. Create `assets/fonts/` folder (user adds Inter + JetBrains Mono NFM).
3. Implement LSP bridge (`lsp_manager.rs`, `services/lsp.ts`) with day-one language servers.
4. Monaco editor + LSP providers + basic open/save via Tauri.
5. File explorer sidebar + multi-tab support + Ctrl+Tab cycling.
6. File search (Ctrl+P).
7. Code execution (language registry, streaming output, stop/kill).
8. Settings: themes, fonts (Inter / JetBrains Mono NFM), font size, editor theme; config persistence.
9. Customize UI button exposing React TSX source.
10. Polish: status bar, dirty indicators, app icon, production build.


---

## 14. File System & Workspace Model (Updated)

### 14.1 Workspace vs File-Only Mode

ACEE supports two ways to start:

| Mode | How it starts | What's shown |
|---|---|---|
| **Workspace (folder)** | User opens a folder via dialog | Full recursive file tree in sidebar + tabs for open files |
| **File-only** | User opens one or more individual files (no folder) | No file tree; just open tabs for those files. Sidebar can show "No workspace" or recent files |

**Default startup behavior:**
1. If `config.json` has `lastWorkspace` and the path still exists → auto-open that workspace + restore its open files.
2. If `config.json` has `lastOpenedFiles` (individual file paths) and no workspace → open those files in tabs, no tree.
3. If neither exists → show welcome screen with "Open Folder" and "Open File" buttons + recent list.

### 14.2 File Tree Node Structure (Folder Belonging Indication)

Every tree node shows its parent relationship so users know which folder a file/folder belongs to:

```typescript
interface FileTreeNode {
  name: string;
  path: string;
  parentPath: string | null;
  type: 'file' | 'directory';
  depth: number;
  children?: FileTreeNode[];
  expanded: boolean;
  selected: boolean;
}
```

**UI indications of belonging:**
- Tree nodes are indented by `depth` to visually show nesting.
- Each node label can show a tooltip with the full absolute path.
- A breadcrumb bar above the editor shows: `Workspace > folder1 > folder2 > current-file.ext`
- When in file-only mode, tabs show the file path (or truncated path) so users know where each file lives on disk.

### 14.3 File Operations

| Operation | Tauri Command | Rust Action | Notes |
|---|---|---|---|
| Open folder (workspace) | `open_dialog` | OS folder picker | Sets `lastWorkspace`, scans tree |
| Open file(s) | `open_dialog` (multi-select) | OS file picker | Opens files in tabs; no tree required |
| Read directory tree | `read_dir({ path })` | `walkdir` recursive scan | Returns `FileTreeNode[]` |
| Read file | `read_file({ path })` | `std::fs::read_to_string` | Load into Monaco |
| Write file | `write_file({ path, content })` | `std::fs::write` | Save, clear dirty flag |
| Create file | `create_file({ path })` | `std::fs::File::create` | Insert node, refresh parent |
| Create folder | `create_dir({ path })` | `std::fs::create_dir` | Insert node, refresh parent |
| Rename | `rename_path({ oldPath, newPath })` | `std::fs::rename` | Update node path/name; update open tab path if file is open |
| Delete | `delete_path({ path, permanent? })` | `trash::delete` (Recycle Bin) or permanent | Remove node; if file is open in tab, show "file deleted" indicator |



---

## 15. File Watching (External Changes)

ACEE watches the filesystem so that changes made outside the app (another editor, git checkout, build output, etc.) are reflected inside ACEE.

### What is watched

| Watch target | Triggered by |
|---|---|
| **Open files** | External modification → prompt to reload or auto-reload if not dirty; external deletion → show "file deleted on disk" indicator in tab |
| **Workspace root** | File/folder created, renamed, or deleted anywhere under root → refresh affected tree subtree |
| **Recent files** (optional) | External modification of recently-opened files (even if not in a workspace) |

### Backend implementation (`src-tauri/src/fs_watcher.rs`)

- Use the `notify` crate (cross-platform file watching) or Tauri's `fs` plugin event stream.
- Maintain a set of watched paths (open files + workspace root).
- On filesystem event → parse event type (create/modify/remove/rename) → emit Tauri event to frontend.

### Tauri Events (Rust → Frontend)

| Event | Payload | Frontend action |
|---|---|---|
| `ace:fs-file-changed` | `{ path, changeType: 'modify' | 'delete' | 'create' | 'rename', oldPath? }` | If path is an open file: prompt reload / mark deleted. If path is in workspace tree: refresh subtree. |
| `ace:fs-tree-changed` | `{ rootPath, changes: Change[] } | Re-scan affected directory and update tree nodes. |

### Frontend behavior on external change

1. **File modified externally, not dirty in ACEE:** Auto-reload content from disk, show subtle toast "File reloaded from disk".
2. **File modified externally, dirty in ACEE:** Show dialog: "File has been modified externally. Keep your changes or reload from disk?"
3. **File deleted externally:** Tab shows strikethrough or "Deleted" badge; offer to close tab or keep (content remains in memory until closed).
4. **Folder created/deleted/renamed under workspace:** Refresh that branch of the file tree automatically.

---

## 16. Updated Tauri Commands

| Command | Args | Returns | Description |
|---|---|---|---|
| `open_dialog` | `{ multiSelect?: boolean }` | `{ paths: string[] }` | Select folder(s) or file(s) |
| `read_dir` | `{ path }` | `FileTreeNode[]` | Recursive directory listing |
| `read_file` | `{ path }` | `{ content: string }` | Read file contents |
| `write_file` | `{ path, content }` | `void` | Save file |
| `create_file` | `{ path }` | `void` | Create new file |
| `create_dir` | `{ path }` | `void` | Create new folder |
| `rename_path` | `{ oldPath, newPath }` | `void` | Rename file/folder |
| `delete_path` | `{ path, permanent? }` | `void` | Move to Recycle Bin (default) or permanent |
| `watch_add` | `{ path }` | `void` | Start watching a file or directory |
| `watch_remove` | `{ path }` | `void` | Stop watching |
| `execute_code` | `{ filePath, language, execId }` | `execId` | Spawn run command |
| `kill_process` | `{ execId }` | `void` | Stop running process |
| `read_config` | — | config JSON | Load settings |
| `write_config` | config JSON | `void` | Save settings |
| `get_ui_source` | `{ componentName }` | `string` | Fetch React TSX source for Customize UI |

---

## 17. Updated Events

| Event | Direction | Payload | Purpose |
|---|---|---|---|
| `ace:exec-output` | Rust → Frontend | `{ execId, stream, line, timestamp }` | Stream stdout/stderr to terminal |
| `ace:exec-exit` | Rust → Frontend | `{ execId, code, durationMs }` | Process finished |
| `ace:lsp-response` | Rust → Frontend | `{ sessionId, message }` | Stream LSP JSON-RPC messages |
| `ace:fs-file-changed` | Rust → Frontend | `{ path, changeType, oldPath? }` | External file modified/deleted/created |
| `ace:fs-tree-changed` | Rust → Frontend | `{ rootPath, changes }` | Workspace tree structure changed |

---

## 18. Updated Configuration (`config.json`)

```json
{
  "theme": "vs-dark",
  "fontFamily": "Consolas, 'Courier New', monospace",
  "fontSize": 14,
  "wordWrap": true,
  "minimap": true,
  "languageCommands": { ".py": "python \"{file}\"" },
  "workspaces": {
    "lastWorkspace": "C:/proj",
    "recent": ["C:/proj", "D:/code"],
    "maxRecent": 10
  },
  "session": {
    "openFiles": ["C:/proj/src/main.rs", "C:/docs/notes.md"],
    "activeFile": "C:/proj/src/main.rs"
  },
  "ui": {
    "sidebarWidth": 280,
    "terminalHeight": 200,
    "showFullPathInTabs": true
  }
}
```

- `lastWorkspace`: auto-restored folder workspace on startup (optional; may be null if file-only mode).
- `openFiles`: list of absolute paths to restore as tabs (works in both workspace and file-only mode).
- `showFullPathInTabs`: when true, tabs display full path; when false, show basename + hover tooltip.

---

## 19. Updated Milestones

1. Scaffold Tauri v2 + React Vite app; empty window.
2. Create `assets/fonts/` folder (user adds Inter + JetBrains Mono NFM).
3. Implement LSP bridge (`lsp_manager.rs`, `services/lsp.ts`) with day-one language servers.
4. Implement file system core: `open_dialog`, `read_dir`, `read_file`, `write_file`, `create_file`, `create_dir`, `rename_path`, `delete_path` (Recycle Bin).
5. Implement file watching: `watch_add`/`watch_remove` + `notify` crate, `ace:fs-file-changed`/`ace:fs-tree-changed` events.
6. Monaco editor + LSP providers + basic open/save via Tauri.
7. File explorer sidebar + multi-tab support + Ctrl+Tab cycling (workspace + file-only modes).
8. File search (Ctrl+P).
9. Code execution (language registry, streaming output, stop/kill).
10. Settings: themes, fonts (Inter / JetBrains Mono NFM), font size, editor theme; config persistence including workspace/session restore.
11. Customize UI button exposing React TSX source.
12. Polish: status bar, dirty indicators, external-change reload prompts, app icon, production build.

