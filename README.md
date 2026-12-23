# Git worktrees (`@caorenmei/dsh-worktree-mode`)

[![CI](https://github.com/caorenmei/dsh-worktree-mode/actions/workflows/ci.yml/badge.svg)](https://github.com/caorenmei/dsh-worktree-mode/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[简体中文](README.zh-CN.md)

Standard-mode **Local / Worktree** and **base branch** selectors for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), with a **non-skippable branch-name confirmation dialog** and **atomic Git worktree creation** on the first message.

Built in strict TypeScript (separate Host and browser tsconfig programs), shipping ESM Host code with `.d.ts` declarations and a browser `__ModuleLoader__` lazy-CJS bundle. Runtime configuration is validated by a [`@deepseek-ai/schemastery`](https://www.npmjs.com/package/@deepseek-ai/schemastery) `Config` schema so it can be edited from the Plugins page.

## Features

- **No new Agent mode/preset**: the mode dropdown remains the stock preset list (Standard, Chat, etc.); the preset count and entries are unchanged.
- **Working-location and base-branch dropdowns beside the mode chip** (only in **Standard mode** on a **blank new session**):
  1. **`本地 / 工作树` (Local / Worktree)** — defaults to **`本地` (Local)**. Selecting Local never changes branch or directory.
  2. **`基准：<分支>` (`Base: <branch>`)** — **shown only when `工作树` is selected** (hidden in Local mode). This is the **base branch `from`** that the new branch starts from (defaults to the current `HEAD`). Lists current `HEAD`, local branches, remote default branches, and branches grouped by remote, with search and keyboard navigation.
  - Switching to Local hides the base dropdown (the last chosen base selection is remembered in case you switch back to `工作树` in the same session) and **never runs `git checkout`** on your local checkout.
  - When the workspace is **not a Git repository**, the `工作树` option is disabled with an explanation and the base-branch dropdown is hidden. Switching to a non-Standard preset hides the working-location and base-branch dropdowns.
- **Non-skippable first-message branch confirmation**:
  - When `工作树` is selected, the first user message is held in `agent.runMaintenance` **before `turn/start`** (the main conversation model is not called yet). An auxiliary LLM call proposes branch-name candidates.
  - A modal shows clickable candidate suggestions (**`换一批` / Regenerate** supported) and an editable input with live Git branch-name validation.
  - Exactly **two** outcomes — **there is no skip button**:
    - **`确认创建` (Create worktree)**: runs the atomic transaction. The modal stays open during creation and stays open with an inline error after a failure so you can rename and retry; it closes **only** after the atomic transaction commits.
    - **`取消` (Cancel)** (also ×, Esc, or backdrop click): aborts and rolls back any in-flight creation, withdraws **only this held message**, returns its text to the composer draft, and **never writes `turn/start`**. Messages queued by other sources are never swallowed.
  - Never times out into auto-confirmation, and **never silently creates a worktree or runs in the source checkout** — even an unexpected `pre-step` fallback rejects the step and restores the prompt text via the draft channel.
- **Cancellation keeps worktree staging (no extra status bar)**:
  - There is **no status bar above the composer**: the dropdowns themselves show the working location and (in Worktree mode) base branch.
  - After cancel, the session remains worktree-staged on the Host so editing and re-sending the restored draft re-opens the confirmation modal instead of silently running locally.
- **Plan mode compatible (`/plan <prompt>` and Plan mode toggle)**:
  - Supports both `/plan <prompt>` (which submits via `agent.steer` into `inbox.next-step`) and enabling Plan mode via button/toggle before sending the first message. The steered user message is pulled out of `next-step` synchronously and held in `runMaintenance` **before the subsequent `wakeDriver` can write `turn/start`**.
  - Confirming creates the worktree atomically, switches session `workingDirectory`, and releases the held prompt (together with the Plan mode notice) so the first turn runs **inside the new worktree with Plan mode still active**.
  - Cancel restores only the prompt text to the draft (never the auto-narration notice), cleans up leftover switch notices so no phantom turn runs, and keeps worktree staging. Plan mode's own on/off state is left as you selected it.
- **Built-in directory pool + atomic creation + live cwd update**:
  - Uses the official `@deepseek-ai/dsh-experimental-worktree` service (`ctx.worktrees`). Pool directory comes entirely from the built-in `worktree` row's `directory` config (default `.agents/worktrees`), never hardcoded in this plugin.
  - Outer atomic transaction: pre-flight checks that branch and target checkout/registration do not exist (rollback therefore **never deletes pre-existing branches or folders**), per-repository common-dir serialization, execution via `worktrees.create` (branch → checkout → `workingDirectory.set`), and compensating rollback with an independent 30s timeout signal on any failure or cancellation.
  - On success, session live `workingDirectory` projection is updated before the first message is released, so the system prompt and all tool/shell `cwd` run inside the new worktree. `session.header.cwd` metadata intentionally stays at the source workspace, so the sidebar keeps grouping the session under its original project.
- **Worktree icon and hover details in the sidebar**:
  - Shows a non-interactive worktree icon at the end of the sidebar session row (`sidebar.session.row.trailing`) and branch/path info in the row hover card (`sidebar.session.row.hover`).
  - **Aligned local icon on every non-worktree row**: all other (non-worktree) session rows render a matching 13px local folder icon in the exact same trailing position with a muted neutral color (so worktree icons still stand out) and a hover tooltip showing `Local working directory` / `本地工作目录` plus the local path. The worktree and local icons are mutually exclusive so every row is visually aligned; the hover card only gets extra text for worktree rows.
  - Reads only passive session-summary `projectionValues` (`worktree` and `workingDirectory`) via `useSessions` — never `bind` or `retain` sessions — and stays accurate across page refreshes.
- **"Delete worktree" session menu item (also archives the session)**:
  - Registered through the official non-legacy data-driven menu service **`ctx.contextMenus.register({ target: 'session', ... })`** (visible from the sidebar session row `···` menu button and right-click context menu). The item appears **only** when the session's current `workingDirectory` is inside a recorded worktree — the exact same condition as the sidebar worktree icon. Its `resolve` returns synchronously from summary `projectionValues`, so it never consumes the menu's async preparation budget.
  - Clicking `删除工作树` (rendered in danger red with a separator) opens a confirmation prompt showing objective status fields: branch, worktree directory, baseline branch name, and an explicit **merge status** — **`未合并到基线分支`** (with unmerged commit count) when unmerged, **`已合并到基线分支`** when merged, or an unavailable-baseline note when it cannot be determined — plus working-tree cleanliness status. There is no fear-based loss scare copy: it states status facts.
  - Confirming (`删除工作树`) performs, in strict order: stop any active turn cleanly (`agent.cancel` + bounded `whenIdle`), move a live session's `workingDirectory` back to `repositoryRoot` (via official `worktrees.exit` / `workingDirectory.set`), remove the worktree checkout and its git registration (`git worktree remove --force` + `worktree prune`, **never deleting the Git branch**), and then **archive the session** through the official client workspace controller (`archiveSession(sessionId, { stopActivity: true })`).
  - Branch ref and full session history are preserved (history remains viewable in Archived sessions); if the session is later unarchived its working directory is already back at the source checkout. Success shows the native `contextMenus.notify` toast; failure keeps the dialog open with the error inline.

## Compatibility & coexistence

- `engines.dsh`: `^0.3.0-rc.4` (supports prereleases such as `0.3.0-rc.4` through compatible `0.3.x` releases per DSH SemVer rules).
- Requires `git` on `PATH` with `git worktree` support.
- **Third-party `dsh-task-worktree`**:
  - *Standalone installation of this bundle*: if your profile loads `dsh-task-worktree` (for example via an older `my-dsh-plugins`), this bundle's own `cordis.patch.yml` overrides that row with `disabled: true` while this standalone Bundle is enabled. Files in `my-dsh-plugins` are not modified by the standalone plugin itself, and disabling/removing the standalone Bundle restores that override.
  - *Installation through the `my-dsh-plugins` collection (current recommended setup on this machine)*: `my-dsh-plugins` (v0.2.0+) depends on `@caorenmei/dsh-worktree-mode` via `link:../dsh-worktree-mode` and mounts the `worktree` (built-in) and `worktree-mode` rows in its own `cordis.patch.yml`, with `dsh-task-worktree` installed and marked `disabled: true` in the same collection patch. In this mode only the `my-dsh-plugins` Bundle is installed in the profile (never install the standalone Bundle alongside it, to avoid duplicate `worktree` / `worktree-mode` rows). Both `worktree-mode` and `dsh-task-worktree` rows belong to the collection and can be switched on the Plugins page (disable `worktree-mode` before enabling `dsh-task-worktree`); disabling/removing `my-dsh-plugins` stops all of them together.
- **Do not enable alongside official `forge-bundle` or `tool-worktree` bundles**: they also insert the `id: worktree` row (Loader duplicate-row conflict) and/or first-message worktree logic.

## Installation

### 0. Through the `my-dsh-plugins` collection (installed via collection)

This plugin is bundled in [`caorenmei/my-dsh-plugins`](https://github.com/caorenmei/my-dsh-plugins) (`"dependencies": { "@caorenmei/dsh-worktree-mode": "link:../dsh-worktree-mode" }`, rows `worktree` and `worktree-mode` mounted by the collection's `cordis.patch.yml`). To install through the collection:

1. Clone `my-dsh-plugins` and `dsh-worktree-mode` as sibling directories and run `pnpm install` inside `dsh-worktree-mode` (builds `lib/`) and then inside `my-dsh-plugins`.
2. Install **only** `link:<path>/my-dsh-plugins` through Plugins → Add plugin (or `plugin_manager` `install_bundle`).
3. Do **not** also install this package as a standalone Bundle — duplicate `worktree` / `worktree-mode` rows would conflict.

The standalone instructions below apply only when you are **not** installing through `my-dsh-plugins`.

### 1. Local link installation (standalone, development)

Requires Node `^24.22.3 || >=26.13.1` (matching DSH's own Node engine range) and pnpm 11 for building.

```sh
git clone https://github.com/caorenmei/dsh-worktree-mode.git
cd dsh-worktree-mode
pnpm install   # prepare script also runs the build automatically
# or explicitly: pnpm build
```

In DSH **Plugins → Add plugin**, add the local link path to the package root:

```text
link:D:/path/to/dsh-worktree-mode
```

- Keep the linked directory in place: `link:` references this checkout directly.
- Since `lib/` is prebuilt locally before `link:` installation, no build-script approval is needed on `link:` install.

### 2. Install from GitHub

Add the repository in **Plugins → Add plugin** (or via `plugin_manager` `install_bundle`) using the GitHub repository spec (`https://github.com/caorenmei/dsh-worktree-mode` or `github:caorenmei/dsh-worktree-mode`).

- `package.json` declares `prepare` (`npm run build`), which runs `tsdown` during git package installation to generate `lib/`.
- pnpm blocks git dependency build scripts until approved: approve the pending `prepare` build script when prompted in DSH Plugin Manager (or pass `approvedBuilds` in `plugin_manager` after explicitly approving it).
- Package metadata declares `exports["./client"] = "./lib/client.js"` and `dsh.client` for browser discovery, and `dsh.bundle.patch` for the Loader patch layer.

## Configuration

### Plugin row `worktree-mode` (`config`)

Editable in the **Plugins** settings UI (backed by the exported `Config` schema) or in a profile patch override. Note: a non-insert patch override replaces the **entire** `config` object, so include all fields you want to set.

| Field | Type | Default | Description |
|---|---|---|---|
| `candidateCount` | number | `4` | Suggested branch names shown in the modal (clamped to 2–8) |
| `branchPrefix` | string | `''` | Optional prefix for suggested branch names (empty = no prefix) |
| `timeoutMs` | number | `20000` | Per-attempt timeout (ms) for the naming LLM call (clamped to 5,000–90,000) |
| `maxInputChars` | number | `4000` | Maximum characters of the first message passed to the naming model (clamped to 500–32,000) |
| `fetchRemote` | boolean | `false` | Fetch remote-tracking base branch before creating worktree when `from` is under `refs/remotes/` |
| `worktreeInclude` | boolean | `true` | Apply `.worktreeinclude` at the source checkout root after worktree commit: copy matching gitignored local files into the new worktree |
| `provider` / `model` | string | unset | Optional explicit LLM provider/model route for naming; both must be set together. Defaults to session model, then global default model |

### `.worktreeinclude` local-file protocol

Compatible with the cross-tool **`.worktreeinclude`** convention (Claude Code Desktop / paseo / JetBrains / worktrunk ecosystem). Put a committed `.worktreeinclude` file at your **repository root**:

```gitignore
# Local env and certificates to bring into every new worktree
.env
.env.local
certs/
packages/*/config.local.json
!packages/api/config.local.json
```

- **Matching**: uses **gitignore syntax matched by Git itself** (blank lines and `#` comments ignored, UTF-8 BOM and CRLF supported; patterns without a slash match at any depth, leading `/` or inner slashes anchor to repo root, supports `*`, `?`, `[...]`, `**`, trailing `/` directory patterns, and ordered `!` exclusion). **Same parent-directory rule as `.gitignore`**: once a directory pattern like `certs/` matches the directory itself, individual children cannot be negated with `!` — write `certs/*` + `!certs/skip.pem` when you want per-child exclusion.
- **Two conditions required to copy a file**: it must (1) match `.worktreeinclude` rules and (2) be an **untracked, gitignored** file in the source checkout (verified with `git ls-files` + `git check-ignore`). **Tracked files are never copied or overwritten**, and gitignored files you did not list are never copied. Ordinary `node_modules/` contents are skipped unless your rules explicitly reach them.
- **Source & destination**: reads `.worktreeinclude` and sources from the source checkout `repositoryRoot` and copies **file contents** into the new worktree after the atomic transaction commits (after `workingDirectory.set`), so your first turn starts with local `.env` / config files already in place and still ignored by `git status`.
- **Safety & limits**:
  - `.worktreeinclude` must be a regular file (symlinked `.worktreeinclude` is ignored).
  - **Never overwrites** any existing file or symlink in the new worktree; never writes through symlinked destination parent directories; paths cannot escape the repo and `.git` directories are never touched; source symlinks are dereferenced only if their targets stay inside the source checkout and outside any `.git` directory.
  - Batch caps: **at most 1,000 files and 100 MiB total** — exceeding either cap skips the entire batch with a warning.
  - **Worktree creation is never rolled back or blocked by include failures**: the atomic commit already succeeded before copying begins; copy failures or limit skips are only reported via logs and `poll.includes` (per session include report: `copied`, `skippedExisting`, `skippedUnsafe`, `failed`, `limitExceeded`). Set `worktreeInclude: false` in row config to disable.

### Built-in `worktree` row pool and retention

Pool location and archive cleanup belong to `@deepseek-ai/dsh-experimental-worktree` (row id `worktree`), not to this plugin. Override its `config` in profile `cordis.patch.yml` (replacement replaces the whole `config`):

```yaml
- id: worktree
  name: '@deepseek-ai/dsh-experimental-worktree'
  config:
    directory: .agents/worktrees   # relative directory inside the repository (default .agents/worktrees)
    retainOnArchive: false         # false: reclaim clean unreferenced self-created checkouts on archive (branches kept)
```

## Usage notes & limitations

1. **Windows sandbox permissions**: under `workspace-write` ("工作区内修改"), creating and working in a worktree inside the repository pool works directly; however, `git add` / `git commit` inside a worktree writes to the shared `.git` directory (which lies outside the checkout's root in some layouts and is not granted by `sandbox-policy-git` on Windows). This may prompt for approval escalation or require Full access. **This plugin never changes permission settings.**
2. **Clean checkout + `.worktreeinclude`**: new worktrees check out the selected base commit — ordinary uncommitted changes, untracked non-ignored files, unlisted ignored files and submodule initialization are **not** copied over. Only local files explicitly declared in a root `.worktreeinclude` (and matching gitignored) are copied in automatically.
3. **No silent renaming**: if you confirm a branch name that already exists, the pre-flight check fails and keeps the modal open so you can pick another name (no silent `-2` suffix on your confirmed name). Rollback only removes artifacts proven absent before the transaction started.
4. **Non-text / attachment-only first message**: LLM naming is skipped and deterministic fallback candidates are supplied; cancelling restores the text draft only (attachments must be re-added manually).
5. **Persisted staging**: per-session dropdown selection (`env`, `from`, `label`) is saved in browser `localStorage` and re-staged to the Host on load and on `connection/reset` events (only while the session has not started). Draft backups (`localStorage`) for cancelled/aborted messages are cleared only after verified composer restoration.

## Development

- **Toolchain**: Node `^24.22.3 || >=26.13.1` and pnpm `11` (`pnpm-workspace.yaml` uses `nodeLinker: hoisted` and `autoInstallPeers: false`; DSH packages are used type-only via `devDependencies` and are never bundled). The only runtime package dependency is `@deepseek-ai/schemastery` (Host `Config` schema, kept external in `lib/index.js` and resolved locally from this package). DSH runtime compatibility is gated by `engines.dsh` so `link:` installs need no peer resolution.

| Command | What it does |
|---|---|
| `pnpm install` | Installs dependencies and runs `prepare` (builds `lib/`) |
| `pnpm typecheck` | Runs two strict `tsc --noEmit` programs (`tsconfig.json` for Host, `tsconfig.client.json` for browser) so Host/Client `Context` augmentations never mix |
| `pnpm test:unit` | Runs vitest suites (shared pure rules, real-temp-git atomic rollback tests, hold lifecycle, client store & draft recovery) |
| `pnpm build` | Cleans `lib/` via `scripts/clean.mjs` and runs `tsdown` (Host ESM + `.d.ts`, Client CJS `__ModuleLoader__` bundle) |
| `pnpm test` | Full local gate: `typecheck` + `vitest run` + `build` + `scripts/verify-build.mjs` + `scripts/verify-pack.mjs` |
| `node scripts/verify-build.mjs` | Checks artifact files, manifest consistency, `__ModuleLoader__` id, baseline `require()` allowlist, Host ESM import and `Config` defaults |
| `node scripts/verify-pack.mjs` | Runs `npm pack --dry-run` and verifies packed runtime/docs files and exclusion of tests |

### Project layout

```text
src/
  index.ts                    Host entry: name, inject, Config schema, apply
  config.ts                   Config interface, schemastery Config schema, resolveConfig clamps
  shared/                     Pure TS shared by Host and Client (zero node:/Host imports)
  host/                       Atomic transaction, git inspection, LLM candidates, hold state machine, RPC
  client/                     Browser entry, poll store, draft restorer, storage, i18n, React TSX components
scripts/                      clean.mjs, verify-build.mjs, verify-pack.mjs
test/                         vitest suites and real-git harness
tsdown.config.ts              Host ESM + Client lazy-CJS bundle configuration
```

CI (`.github/workflows/ci.yml`) runs typecheck, tests, build, artifact verification, and pack-list verification on every push and pull request.

## License

[MIT](LICENSE)
