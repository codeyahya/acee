# ACEE — Agent Coordination Protocol

This file is the **single source of truth for multi-agent collaboration**.  
Agents: **Cline**, **Codex**, **Copilot**.  
All agents must read `PROJECT_PLAN.md` **first**, then this file, before writing any code.

---

## 1. Golden Rules

1. **Read `PROJECT_PLAN.md` before every session.** It is the architecture and vision source of truth.
2. **Read `AGENTS.md` before every session.** It tells you what other agents have done and what is in flight.
3. **One agent edits one file at a time.** Do not edit the same file concurrently with another agent.
4. **Claim files before editing.** Append your intent to `STATUS.md` (see section 3) before starting work on a file.
5. **Never delete or overwrite another agent's code without asking.** Refactor only via PR-style discussion in chat or explicit user approval.
6. **Commit prefix with your agent name.** Format: `[cline]`, `[codex]`, or `[copilot]`.
7. **Update `STATUS.md` after every work session.** This is the handoff log.


---

## 2. Module Ownership (Suggested Boundaries)

These are soft boundaries to reduce collisions, not hard restrictions.

| Module | Files | Suggested Primary Agent | Notes |
|---|---|---|---|
| Backend core | `src-tauri/src/main.rs`, `commands.rs`, `config.rs` | Any | Tauri command handlers |
| Execution | `src-tauri/src/executor.rs`, `languages.rs` | Any | Process spawn, streaming, kill |
| FS layer | `src-tauri/src/fs.rs` | Any | Directory walking, read/write |
| Frontend shell | `src/App.tsx`, `src/main.tsx`, `src/types.ts` | Any | App layout, routing |
| Monaco editor | `src/components/Editor.tsx` | Any | Editor wrapper, themes |
| File explorer | `src/components/FileExplorer.tsx` | Any | File tree, open/save |
| Tabs / Ctrl+Tab | `src/components/TabBar.tsx` | Any | Tab cycling, MRU order |
| File search | `src/components/FileSearch.tsx` | Any | Ctrl+P search |
| Terminal | `src/components/Terminal.tsx` | Any | Execution output, stop/kill |
| Settings | `src/components/Settings.tsx` | Any | Theme, font, font size, run commands |
| Customize UI | `src/components/CustomizeUI.tsx` (new) | Any | Exposes TSX source |
| Services | `src/services/tauri.ts`, `src/services/storage.ts` | Any | Invoke wrappers, config persistence |

**If you want to work in a module claimed by another agent, ask in chat first.**

---

## 3. Handoff Log (`STATUS.md`)

Maintain a file at `c:\Users\HP\Documents\Dw\CodeAfter\10_ACE_ENHANCED\acee-app\STATUS.md`.

### Format

```markdown
# ACEE — Agent Status Log

Last updated: 2026-12-14 20:00

## In Progress
- [cline] src-tauri/src/executor.rs — spawning processes, streaming stdout/stderr
- [codex] src/components/TabBar.tsx — Ctrl+Tab cycling logic

## Completed
- [copilot] PROJECT_PLAN.md — initial architecture
- [cline] AGENTS.md — coordination protocol

## Blocked
- none

## Next Steps (suggested)
1. Scaffold Cargo.toml and tauri.conf.json
2. Scaffold package.json and vite.config.ts
3. Implement read_file / write_file Tauri commands
```

### How to update

- Before starting a task: add yourself to **In Progress** with the file path.
- When done: move the entry to **Completed** with a short note.
- If stuck: add to **Blocked** and describe the issue.
- At end of session: append a summary bullet under **Completed** or **Next Steps**.



---

## 4. Git Commit Convention

Every commit message must start with the agent tag:

```
[cline] feat: add execute_code Tauri command with tokio streaming
[codex] fix: Monaco dark theme not applying on load
[copilot] docs: update PROJECT_PLAN.md with Customize UI spec
```

Never push without a tag. If you are not using git yet, still prefix your edit summaries in chat with your agent name.

---

## 5. How Agents Understand Each Other's Code

### Step A: Read the plan
```
1. Read PROJECT_PLAN.md (vision, stack, file structure, Tauri commands, events)
2. Read AGENTS.md (this file — coordination rules)
3. Read STATUS.md (who is working on what, what is done)
```

### Step B: Read the actual diff
Before editing a file another agent touched, read the full file and the most recent git diff:
```powershell
git log --oneline -5
git diff HEAD~1 -- <file>
```

### Step C: Leave breadcrumbs
Add a short comment block at the top of any file you create or significantly modify:

```typescript
/**
 * @file Editor.tsx
 * @author cline
 * @created 2026-12-14
 * @modified 2026-12-14
 * @description Monaco editor wrapper with dirty tracking and language detection.
 * @see PROJECT_PLAN.md section 5.1
 * @dependencies @monaco-editor/react, src/services/tauri.ts
 */
```

This way any agent can see who last touched it and why.

---

## 6. Conflict Resolution

If two agents edit the same file:

1. Stop immediately.
2. Post the conflicting changes in chat.
3. The user (or a designated lead agent) decides which version wins.
4. The losing agent's work is preserved in a branch or backup file (`<name>.backup.<agent>.ts`).

---

## 7. Onboarding Checklist for Any Agent

Before writing code:

- [ ] Read `PROJECT_PLAN.md` fully
- [ ] Read `AGENTS.md` fully
- [ ] Read `STATUS.md` for current state
- [ ] Claim your file(s) in `STATUS.md`
- [ ] Check `git status` for uncommitted changes from other agents
- [ ] Add breadcrumb comment to files you create/modify
- [ ] Update `STATUS.md` when finished

---

## 8. Quick Reference: Key Artifacts

| File | Purpose |
|---|---|
| `PROJECT_PLAN.md` | Architecture, vision, stack, feature specs, milestones |
| `AGENTS.md` | **This file** — coordination rules, ownership, handoff |
| `STATUS.md` | Live log of who is doing what, completed, blocked |
| `src-tauri/src/commands.rs` | Tauri invoke handler definitions |
| `src/services/tauri.ts` | Frontend invoke wrappers + event listeners |
| `src/types.ts` | Shared TypeScript interfaces |

---

**Note to future agents:** If you are Cline, Codex, or Copilot reading this, you are authorized to update `AGENTS.md` and `STATUS.md` as needed, but do not remove another agent's entries without their consent.


---

## 9. LSP Module Ownership

| Module | Files | Suggested Primary Agent | Notes |
|---|---|---|---|
| LSP backend | `src-tauri/src/lsp_manager.rs` | Any | Spawn/kill language server processes, stdio piping |
| LSP commands | `src-tauri/src/commands.rs` (additions) | Any | `lsp_start`, `lsp_send`, `lsp_stop` handlers |
| LSP frontend | `src/services/lsp.ts` | Any | JSON-RPC client over Tauri IPC, Monaco provider registration |
| LSP types | `src/types.ts` (additions) | Any | LSP session, completion, hover, definition interfaces |
| Fonts | `src/assets/fonts.css` (generated) | Any | `@font-face` rules scanned from `assets/fonts/` |
| Fonts config | `src/components/Settings.tsx` (additions) | Any | Font family + font size pickers |

