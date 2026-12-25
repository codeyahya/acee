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

2. Implement "Open with ACE++" for multiple selected files at once.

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




## Completed (Codex)
- Expanded the Monaco theme picker with fourteen additional selectable palettes; Settings reads theme IDs directly from the editor registry, and Monaco sidebar colors match each editor background.



## Completed (Codex)
- Added theme-specific Monaco token rules so selectable themes change syntax highlighting colors as well as editor and shell colors.

## Completed (Codex)
- Bundled the user's installed Fleet Dark, Sphere, Minimal Kiwi Clean, and Void theme definitions and mapped their VS Code colors, token palettes, and terminal palettes to Monaco; included source attribution and licenses.


## Completed (Codex)
- Added middle-click tab closing and kept active tab and Explorer selection pink across all editor themes.


## Completed (Codex)
- Prevented the browser's middle-button auto-scroll from starting on tabs while preserving middle-click close.


## Completed (Codex)
- Moved all newly added palettes to the top of Settings, with Fleet Dark first.


## Completed (Codex)
- Refined the fixed pink accent to a deeper ACE++ logo-inspired shade and tuned primary button and selected-file fills against the active theme surface.


## Completed (Codex)
- Lightened the pink accent to #e83e8c; existing theme-aware fills update from the same accent.


## Completed (Codex)
- Set primary buttons to font weight 600.


## Completed (Codex)
- Added image files as regular editor tabs with an in-app zoom/fit/pan viewer, dimensions, and binary-safe loading for Windows Explorer Open with ACE++ paths.


## Completed (Codex)
- Changed the app shell to fill its 100%-height root instead of independently using 100vh, avoiding fractional viewport gaps at maximized window bounds.


## Completed (Codex)
- Changed the Explorer context-menu group separators to a very light `--prPink` blend and made Fleet Dark the frontend and Rust fallback theme.

## In Progress
- [codex] src/components/FileTypeIcon.tsx and src/index.css � show image file icons and pink keyboard focus outlines.

## Completed (Codex)
- Added the FileImage icon for image files in the Explorer and changed keyboard-visible button focus outlines to --prPink.

## Completed (Codex)
- Added default Run Code commands and LSP server launch mappings for C#, Kotlin, and Swift.
- [codex] src-tauri/src/commands.rs — hid Windows console windows during automatic PATH lookup and update on app startup

- [codex] src-tauri/src/main.rs, commands.rs, Cargo.toml, src/components/AppLayout.tsx, src/services/tauri.ts — route Explorer multi-select launches into the focused ACE++ window

## Completed (Codex)
- Updated Explorer multi-file Open with ACE++ to pass all selected paths in one launch, forward them to the focused ACE++ window, and create a main window if none is open.

- [codex] commands.rs, main.rs, tauri.conf.json, windows installer hooks — migrate Explorer registration and clean ACE++ entries on uninstall

## Completed (Codex)
- Added NSIS and MSI lifecycle hooks to remove obsolete ACEE menu entries while registering the new ACE++ multi-select command on install/update, and clean registered menu keys, the ACE CLI shim, and its PATH entry during uninstall.

- [codex] Removed cleanup for the obsolete ACEE registry name; cleanup now targets only ACE++ entries that the app actually registers.

- [codex] src-tauri/src/main.rs and src/components/AppLayout.tsx — fix Explorer path routing for zero, one, and multiple ACE++ windows; add launch routing tests

## Completed (Codex)
- Fixed Explorer file routing: the sole open ACE++ window receives the launch; zero-window and multi-window cases create one appropriately labeled window. Added a short argument coalescing window for Explorer launches and sequential tab opening so multi-select remains stable.

## In Progress
- [codex] src-tauri/src/main.rs and commands.rs � repair Explorer command path forwarding for single and multiple selected files


## Completed (Codex)
- Updated the Explorer file verb to forward the full selection and made startup/second-instance argument parsing identify and skip the executable instead of blindly dropping the first argument. Added single- and multi-file argument tests.


## Completed (Codex)
- Replaced the file verb's unsupported multi-argument placeholder with the documented %1 filename parameter and Document selection model. Explorer launches each selected file through the single-instance receiver, which batches them into the chosen ACE++ window. Built and installed NSIS 0.1.3, verified updated registry values, and launched single/multiple file cases into the active window.


## In Progress
- [codex] src/components/FileTypeIcon.tsx, package.json, package-lock.json � replace programming language brace icons with white Simple Icons while retaining fallback


## Completed (Codex)
- Installed simple-icons and mapped supported programming languages to white SVG brand marks in Explorer and tabs. Unmapped languages retain the existing braces icon; images and other files keep their existing icons.


## In Progress
- [codex] src/types.ts and src/components/Editor.tsx � restore Monaco JavaScript/TypeScript IntelliSense for JSX and TSX files


## Completed (Codex)
- Mapped JSX and TSX to Monaco's built-in JavaScript and TypeScript language IDs and enabled JSX parsing in both Monaco language services so their native IntelliSense workers activate.


## In Progress
- [codex] src/components/FileTypeIcon.tsx, package.json, package-lock.json � replace Simple Icons with full-color Devicons React SVG components


## Completed (Codex)
- Replaced simple-icons with devicons-react 1.5.0 and mapped programming languages to full-color Original Devicon SVG components. Kept braces as fallback for languages without a Devicon.


## In Progress
- [codex] src/components/FileTypeIcon.tsx, package.json, package-lock.json � restore Simple Icons cleanly and remove broken Devicons imports


## Completed (Codex)
- Removed broken Devicons React imports and duplicate icon implementation, restored the Simple Icons mapping and dependency, and confirmed 
pm run build passes.


## In Progress
- [codex] src-tauri/src/executor.rs � add terminal run-command handling for Kotlin, Swift, and C#


## Completed (Codex)
- Added Kotlin compile-and-run, Swift direct execution, and C# dotnet run branches to the terminal's active executor command builder.


## In Progress
- [codex] src/components/FileTypeIcon.tsx � use the Sharp icon for C# files


## In Progress (Codex App Server)
- [codex] Codex App Server integration — pinned official runtime, resource setup, Rust JSONL client, native panel, and integration documentation.


## In Progress (Codex Usage and Conversation UX)
- [codex] Add authoritative App Server quota windows, a configurable warning threshold, and Home/Chats navigation with native thread search and management.
- [codex] Release build and protocol smoke checks pass; end-to-end desktop interaction remains to be manually verified.

## Completed (Codex)
- Removed the external A2D.algoxh resource entry; the existing resources/toolchains mapping includes the local copy.
