# Distributing Language Servers with ACE++

## Algo LSP integration

ACE++ resolves the existing Algo language server through Tauri `resource_dir()` at
`toolchains/windows-x64/algo/algo-lsp.exe`. It starts the binary with no arguments;
`algo-lsp` attaches its LSP implementation to stdin and stdout. Missing resources produce
an error containing the resolved expected path.

The Rust bridge frames JSON-RPC messages with `Content-Length`, forwards server protocol
messages over `ace:lsp-response`, and sends stderr logs over `ace:lsp-log`. The existing
frontend client sends initialize/initialized, document open/change/close, shutdown, and
exit messages. It maps diagnostics to Monaco markers and exposes completion, hover,
definition, references, and signature help. The language server advertises these
capabilities and performs parsing, semantic analysis, and imported-module resolution.
ACE++ sends absolute file URIs and workspace roots and does not implement its own importer.

This bundled resolver targets Windows x64, matching the supplied executable. The other
language server launch assumptions described below remain unchanged.

## Automatic Algo framework runtime selection

When ACE++ runs an `.algo` document, the Rust executor reads the saved source and uses the
canonical Algo lexer and recovering parser. It uses AST imports when parsing succeeds; if
later syntax errors prevent a usable AST, it reads only the leading top-level `Importer`
declarations from the canonical lexer token stream. Library identity is the exact stem of
an imported `.algoxh` filename, case-insensitively. Comments, string contents, and nested
statements are not treated as imports.

The runtime registry currently maps `A2D` to `a2d.exe`. Every other library, including
Aserve and unknown declarations, uses `algo.exe`. Registry entries identify the canonical
library, exact accepted aliases, executable resource name, and compatibility group. The
selection algorithm allows multiple imports sharing one runtime and errors on distinct
incompatible groups. To register a future runtime, add a registry entry with its exact
library aliases, executable filename, and compatibility group; the executable must also
be supplied in the existing toolchain resource directory.

The source file's parent directory remains the working directory. The A2D runner resolves
the entry file and its relative assets from that directory, while its embedded framework
declaration and native implementation remain provided by the bundled A2D runner.
ACE++ still passes the selected executable and source path through the existing terminal
execution command builder, which quotes paths for the active terminal shell.

For the Algo LSP, the installed server executable's directory is also included as a
generic native declaration import root. The canonical `algo-interpreter/A2D/A2D.algoxh`
file is packaged beside the Algo executables at `toolchains/windows-x64/algo/A2D.algoxh`.
Native declaration imports remain opt-in: the loader reads declarations only when an Algo
document imports them. The interpreter's `.algoxh` parser supplies types, constants,
signatures, source spans, and documentation to semantic analysis and LSP indexing. Imported
declaration files are loaded from disk during document analysis, so a subsequent analysis
after edits sees updated declarations; there is no separate stale A2D symbol cache.

## Goal

ACE++ should provide LSP features to users who download a release without requiring them to install Node.js, Go, Rust, LLVM, Java, or language servers globally. A normal Tauri build packages ACE++; it does not automatically package or install the external language-server processes.

The recommended approach is **install servers on first use**, into ACE++'s per-user application data directory. This keeps the initial application download smaller than bundling every tool and lets ACE++ update server versions independently.

## Current behavior

The LSP bridge and launch configuration are in [`src-tauri/src/lsp_manager.rs`](./src-tauri/src/lsp_manager.rs); the frontend client and providers are in [`src/services/lsp.ts`](./src/services/lsp.ts).

Today, the app assumes that:

- Pyright is globally installed and its launcher is on `PATH`.
- `rust-analyzer` and `gopls` are on `PATH`.
- `clangd` is available on `PATH`, or at `C:\Program Files\LLVM\bin\clangd.exe` on Windows.
- Eclipse JDT LS has already been extracted to `%LOCALAPPDATA%\ACE++\servers\jdtls` on Windows, with Java available on `PATH`.

These are machine-local prerequisites, not files included in a GitHub source repository or ordinary application build. A fresh installation will not have the same tools unless the user installs them manually.

## Recommended design

### 1. Maintain a pinned server catalog

Create a backend-owned catalog keyed by language server, operating system, and CPU architecture. Each entry should define:

- A pinned version and official HTTPS download URL.
- The expected SHA-256 checksum for that exact archive.
- Archive format and executable path relative to the extracted directory.
- Fixed launch arguments and any required runtime.
- Third-party license and notice locations.

Do not accept executable paths, shell commands, URLs, or launch arguments from the frontend or workspace files.

The initially supported platform/architecture matrix should be explicit. For example, start with Windows x64, then add macOS and Linux assets after testing each target. Do not silently fall back to another platform's binary.

### 2. Install on demand

Before starting a server, the Rust backend should ensure its pinned version is installed:

1. Resolve the per-user app data directory using Tauri's app-path API, then use a layout such as `servers/<server>/<version>/`.
   - On Windows, this is typically under `%LOCALAPPDATA%\ACE++`.
   - Use the platform's standard application-data location on macOS and Linux.
2. If a valid installation already exists, use it without network access.
3. Otherwise download the archive over HTTPS to a temporary staging directory.
4. Verify its SHA-256 checksum before extraction.
5. Extract only paths contained within the staging directory; reject path traversal and unexpected links.
6. Verify the expected executable and required files exist, then move the completed version into place atomically.
7. Launch the server by its resolved absolute path, not through `PATH`.

Use an installation lock so two editor windows cannot download or extract the same server simultaneously. Clean up only the specific staging directory for a failed install; preserve completed versions until no process is using them.

### 3. Manage runtimes as well as servers

Installing a language server does not necessarily install its runtime:

| Language | Server | Runtime/distribution work |
|---|---|---|
| Python | Pyright | Pyright needs Node.js. Package its npm distribution locally and provide a compatible Node runtime, or document and enforce another supported runtime strategy. Do not rely on a global npm installation. |
| C / C++ | clangd | Download a compatible LLVM/clangd build for each supported OS and architecture. C and C++ can continue sharing one clangd process per workspace. |
| Rust | rust-analyzer | Provide a pinned rust-analyzer binary for each supported OS and architecture rather than requiring rustup. |
| Go | gopls | Publish or obtain pinned gopls binaries for each supported OS and architecture rather than requiring `go install`. |
| Java | Eclipse JDT Language Server | Install JDT LS and provide a compatible Java 21+ runtime. A full JDK may also be needed to resolve and build users' Java projects. Keep JDT LS data in a separate directory per workspace. |

Prefer a bundled runtime when it provides a predictable experience and its license permits redistribution. Otherwise, detect the user's runtime explicitly, show a clear installation message, and do not claim the server is ready until it starts successfully.

### 4. Integrate with LSP startup and the UI

Keep the existing JSON-RPC transport. Add an `ensure_installed` step before spawning the process, either inside `lsp_start` or as a separate Tauri command. The backend should emit installation progress and errors through Tauri events so the UI can show states such as downloading, verifying, ready, and failed.

If installation fails or the user is offline:

- Keep editing and Monaco syntax highlighting available.
- Show which server could not be installed and why.
- Provide a retry action.
- Never report a server as ready until it has started and completed LSP initialization.

The active server state is displayed through the status bar; continue to surface actionable startup and protocol errors there.

### 5. Updates, security, and licensing

- Update server versions deliberately by changing the catalog and its checksums.
- Verify downloads before extraction; do not execute unverified archives.
- Use bounded download sizes and timeouts, and report network failures clearly.
- Avoid automatic cleanup of versions while a language-server process may still be using them.
- Include each redistributed server and runtime's license/third-party notices in the application distribution.
- Do not download binaries during the developer's build and assume they will exist on other users' machines. Either bundle per-platform assets in each installer or install them on each user's first use.

## Release validation checklist

Test a packaged build in a clean VM or account with no language servers or developer toolchains installed:

- Each supported language can install its server and complete LSP initialization.
- Completion, hover, definition, and diagnostics work for a representative project.
- A second launch reuses installed files without downloading them again.
- Missing network access, a bad checksum, an unsupported platform, and a missing runtime produce clear errors without breaking the editor.
- Two workspaces receive separate language-server state where required, especially JDT LS.
- Installation and launch do not depend on the developer's `PATH`, home directory, or machine-specific paths.

For the existing LSP transport and language table, see the LSP architecture section in [`PROJECT_PLAN.md`](./PROJECT_PLAN.md).
