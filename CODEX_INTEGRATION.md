# Codex App Server integration

## Runtime and version

ACE++ pins the Windows x64 Codex App Server to **0.180.0**, the official
`rust-v0.180.0` release from `openai/codex`. The runtime is not an npm or Node
launcher. The release staging script downloads the official App Server package,
checks its SHA-256 (`08bea6b41148358cae01a29158ad0019dc5423080c972c6ec5a83a259276a9f4`),
and keeps its original package layout:

```text
src-tauri/resources/codex/windows-x64/
├── bin/codex-app-server.exe
├── bin/codex-exec-server.exe
├── codex-path/rg.exe
├── codex-resources/codex-command-runner.exe
├── codex-resources/codex-windows-sandbox-setup.exe
└── codex-package.json
```

The staging step also places the Codex Apache-2.0 license at the package root
and the bundled ripgrep 16.0.0 `COPYING`, MIT license, and Unlicense under
`codex-resources/licenses/ripgrep-16.0.0/`.

Run `npm run codex:prepare` before a local Tauri development or production
build. The GitHub release workflow runs this step before packaging. Tauri maps
the prepared directory to `codex/windows-x64/` in the packaged resource folder.
The backend resolves the production resource through Tauri, supports
`ACE_CODEX_RUNTIME_DIR` as a development override, checks the package metadata
version, and reports a useful missing-runtime error. The prepared binary
directory is ignored by Git; the checksum-pinned script is the source of truth
for restoring it.

## Licensing

The Codex source project identifies its license as Apache-2.0. The staging
script includes the license text from the exact release tag as
`CODEX-OSS-LICENSE.txt`, plus a runtime notice. The bundled ripgrep 16.0.0 is
dual-licensed under MIT or the Unlicense, with both notices included. The
package contains the Codex App Server, execution server, command runner,
Windows sandbox helper, and ripgrep. ACE++ must retain the included upstream
notices in distributions and review dependency metadata for every upstream
package update before changing the pin. See the upstream [Codex repository](https://github.com/openai/codex),
[release 0.180.0](https://github.com/openai/codex/releases/tag/rust-v0.180.0),
and [ripgrep license files](https://github.com/BurntSushi/ripgrep/tree/16.0.0).

## Transport and process lifecycle

The Rust subsystem in `src-tauri/src/codex/` launches one persistent App Server
with `--listen stdio://`. It uses newline-delimited JSON, keeps stdout reserved
for protocol messages, routes stderr as a count-only diagnostic event, tracks
numeric request IDs, forwards notifications and server requests to React, and
times out pending requests. It sends `initialize`, validates the platform
fields returned by 0.180.0, then sends `initialized` before accepting normal
requests. The process is shut down with stdin closure when ACE++ exits.

The frontend currently exposes ChatGPT-managed browser login, account status,
model discovery, thread listing and resumption, workspace-bound thread creation,
turn start and interruption, message deltas, tool activity, and a user decision
dialog for command and file-change approval requests. New work uses the
workspace root as `cwd`, `workspace-write` sandboxing, and `on-request`
approval. Active-file context is only appended when the user checks the
composer option. Codex thread IDs are persisted as small per-workspace UI
metadata; Codex itself remains the history source.

## Usage and conversation navigation

The Codex Home view requests account quota windows with the official
`account/rateLimits/read` App Server method. It displays server-reported
consumption and remaining percentages, window duration, reset time, and plan
information when available. The protocol does not promise a numeric request
count or fixed quota total, so ACE++ does not derive or invent one. Usage
refreshes on demand, after sign-in, on rate-limit update notifications, and
every five minutes while signed in. Failed refreshes retain the last successful
snapshot and label it as cached.

The default warning threshold is 55% consumed and is stored in WebView
localStorage. It only displays a warning and never blocks or interrupts a turn.
Threshold controls are disabled when no actual quota window is available.

Home and Chats are mutually exclusive full-height sections. Home uses native
thread list and full-text search results; full-text search is the App Server's
experimental API in version 0.180.0 and ACE++ explicitly negotiates that
capability while retaining its request allowlist. The server remains the
history authority. Thread list pages can be loaded on demand. Selecting a thread resumes
the native thread and loads its saved turns. New, rename, fork, archive, and
confirmed delete actions use App Server methods. Switching to Home leaves an
active turn running; returning to Chats retains its in-memory display state.

## Development and verification

```powershell
npm run codex:prepare
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
npm run tauri -- dev
```

The runtime can initialize and answer `account/read` without credentials. A
real authenticated turn requires the user to complete the supported ChatGPT
browser flow. Do not treat process startup or an unauthenticated protocol smoke
test as verification of ChatGPT login, model generation, approvals, edits, or
desktop packaging.

## Current boundaries

The first integration pass does not yet implement every App Server feature.
Attachment handling, dedicated diff navigation and review, permission-subset
and MCP elicitation forms, and authenticated desktop acceptance testing remain
to be completed and verified. The current protocol allowlist limits
frontend requests to the account, model, thread, turn, provider-capability, and
configuration methods used by the panel. No API key is collected by ACE++.
