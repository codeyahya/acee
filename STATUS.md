# ACE++ — Agent Status Log

Last updated: 2026-12-15

## Completed
- [copilot] PROJECT_PLAN.md — initial architecture + Fonts & LSP sections
- [cline] AGENTS.md — coordination protocol + LSP module ownership
- [cline] STATUS.md — initializing handoff log
- [cline] assets/fonts/ — created (empty; user adds Inter + JetBrains Mono NFM)
- [cline] package.json, vite.config.ts, tsconfig.json, index.html — frontend scaffolding
- [cline] src-tauri/Cargo.toml, tauri.conf.json, src/main.rs — backend scaffolding
- [cline] npm install — completed successfully (node_modules present)
- [cline] PROJECT_PLAN.md — updated with File System & Workspace Model, File Watching, updated Tauri commands/events/config/milestones
- [cline] src/types.ts, tauri.ts, storage.ts — core services
- [cline] src/main.tsx, src/App.tsx — entry + root
- [cline] src/index.css — global styles
- [cline] src/components/AppLayout, Editor, TabBar, FileExplorer, Terminal, StatusBar — layout shell
- [cline] src/components/Settings, FileSearch, CustomizeUI — feature components

## In Progress
- [cline] Backend Rust implementation (commands.rs, executor.rs, fs.rs, fs_watcher.rs, lsp_manager.rs, config.rs, languages.rs)

## Completed (Codex)
- Tailwind CSS configured; 14 VS Code-inspired Monaco themes added; placeholder replaced with Monaco editor.
- Frontend TypeScript errors fixed; production build succeeds.
- Tauri CLI, build script/config, and Windows icon assets set up.
- Tauri v2 backend compile errors fixed across command handlers, file dialogs, process state, event emission, watcher state, and LSP state; `cargo check` succeeds and `npm run tauri -- dev` launches the desktop process.
- Monaco is wired to persistent per-file models with content/cursor updates, dirty tabs, and Ctrl+S/file save.
- Explorer now handles the recursive root-node response from `read_dir`, expands directories, and refreshes after filesystem changes.
- `npm run build` succeeds after editor and explorer changes.

## Completed (Copilot)
- Fixed config IPC command names and camelCase serialization, connected file dialogs and workspace search to app state, bundled Monaco and its workers locally, loaded bundled fonts, and added Run/Stop terminal controls with responsive process cleanup.
- Verified with `npm run build`, `cargo check`, and a successful `npm run tauri -- dev` launch.
- Added a frameless VS Code-style titlebar, bounded resizable Explorer, reliable tab cycling and overflow handling, hidden-by-default terminal with menu controls, darkened colors, and Monaco font remeasurement; fixed Windows Python selection and Rust executable output naming.
- Verified with `npm run build`, `cargo check`, and Python/Rust command smoke tests.
- Added Explorer context actions (including recursive copy, rename, delete, reveal, and code execution), native file/folder drop handling, explicit Ctrl+P Open actions, Ctrl+W tab closing, and a pink active-tab top accent with other borders removed.
- Added editable development TSX source with Vite HMR, a Go-menu Customize UI page, and user settings persisted to `settings.json` with migration from `config.json` and configurable runtime executable paths.
- Verified the latest work with `npm run build`, `cargo check`, and `cargo test` (4 tests passed).
- Reworked custom titlebar movement to start native dragging after a real pointer drag, wired double-click maximize/restore across the draggable titlebar area, and enabled Tauri's start-dragging permission.
- Added debounced autosave and an unsaved-changes close guard, made the application shell follow each Monaco theme's background/foreground colors, and limited visible borders to the Monaco editor frame.

## Next Steps (suggested)
1. Implement JSON-RPC forwarding and response events for the LSP bridge.

## Blocked
- none

## Completed (Codex)
- Fixed startup ordering for Windows Explorer “Open with ACE++” launches: external paths are now processed after saved-session restoration, preventing the session restore from overwriting files opened from Explorer.
- Added the existing Windows ICO asset to Tauri's bundle icon configuration so MSI/NSIS bundling can locate an `.ico` file.
- Added a simple GitHub README with Windows setup, build commands, and current LSP installation steps.
- Set Windows child process flags to hide console windows for LSP servers, code execution commands, and registry registration.
- Implemented real-time synchronization for open files in workspaces and standalone files. Stable disk reads update Monaco automatically; non-overlapping local edits are merged, and overlapping edits are preserved with conflict markers. Frontend production build and Rust cargo check pass.
- Fixed Windows watcher event filtering to remove the `\\?\` long-path prefix before comparing OS event paths with open tab paths; frontend build and Rust check pass.
- Added Git ignore rules for Node, Vite, Rust/Tauri build output, generated schemas, local environment files, run outputs, logs, and OS/IDE metadata.
- Configured the native Windows window title to show the active tab name followed by `- ACE++`, with Tauri's `allow-set-title` permission; kept the custom title bar unchanged.
- Added a File menu command to close the current workspace and open files without quitting ACE++; unsaved files can be saved, discarded, or kept open, and the cleared session will not restore on next launch.
- Added Ctrl+B to toggle the Explorer and displayed the shortcut in the View menu.
- Added File > Open Recent with a folder submenu; selecting a folder opens it in a separate ACE++ window. TypeScript check passes.
- Renamed product branding, package identifiers, and the logo asset to ACE++; settings and Java language server paths migrate from the previous app data folder.
- Updated the bundled Windows app icon from `src/assets/icons/ACEpp.png` and registered it on the ACE++ File Explorer menu; added a loading spinner while files and initial workspace trees open.
- Disabled Chromium's native right-click menu across the app while preserving the custom Explorer context menu.

