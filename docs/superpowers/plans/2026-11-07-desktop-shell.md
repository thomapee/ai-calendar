# Desktop Shell Implementation Plan

> **Status:** executed and merged to `main`; kept as a record. The unticked boxes below are not
> open work.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ship the planner and capture as an installable Windows app that classmates can install
for "trial 0":

- an Electron window over a token-gated local Next server;
- the API key in `safeStorage`;
- a database backup before each migration;
- an unsigned NSIS installer with a tested upgrade path and an install guide.

**Architecture:** Electron's main process (`desktop/`) owns the window and the encrypted key. It
runs the Next standalone server in a `utilityProcess` on `127.0.0.1:<random port>` and injects a
per-launch token header into every request from our window. The key reaches the server over the
utility process's `parentPort`, never through HTTP or the environment.

The dsh agent (runtime, supervisor, `/llm` proxy, agent tab) is **not** in this plan. It moves
to the agent plan (see "Handed to the agent plan"), so this installer stays small and can reach
classmates now.

**Tech Stack:** Electron 45, electron-builder 26 (NSIS, unsigned), Next.js 16 standalone output,
better-sqlite3 13 (N-API 10 prebuilds, so no rebuild for Electron), TypeScript compiled with
`tsc` (no bundler), Vitest, Playwright `_electron`.

**Spec:** `docs/superpowers/specs/2026-11-04-student-planner-design.md`. Read §5 (architecture,
the Next half), §10 (migration failure), §11 (desktop smoke) and §12 milestone 1.

Decisions: ADR 0002 (shell, key, standalone) and ADR 0005 (Electron confirmed).

## Global Constraints

- **Package manager:** pnpm only. This plan approves these new dependencies and no others:
  - **`electron`:** exact, the newest `45.x` the pnpm release-age policy accepts. Fall back to
    an older 45.x before asking.
  - **`electron-builder`:** exact `26.x`.
- **Language:** code, comments, commits and docs are in English. Every string a student can see
  is zh-Hant-TW.
- **The DeepSeek key** never appears in any of these:
  - argv, environment variables, logs, the DB, or any file other than the `safeStorage` blob;
  - a value returned to the renderer.

  Never read `.env*`.

- **Network:** all servers bind `127.0.0.1` only.
- **Tokens:** `crypto.randomBytes(32)` as base64url, regenerated every launch, compared with
  `crypto.timingSafeEqual`. The window sends its token in the `x-planner-token` header.
- **Existing workflows** (the web dev server, `pnpm test`, `pnpm test:e2e` and `pnpm eval`) keep
  working unchanged. Every desktop-only behaviour is off unless its env var is set.
- **Electron fuses:** `runAsNode: false`, `enableNodeOptionsEnvironmentVariable: false`,
  `enableNodeCliInspectArguments: false`, `onlyLoadAppFromAsar: true`.
- **Platform:** Windows x64 only. Building needs Windows Developer Mode, because standalone
  output uses symlinks.
- **Desktop code** under `desktop/src/`:
  - pure modules import nothing from `electron`, and their Vitest tests run under Node;
  - Electron glue is covered by the desktop smoke test.

## Review Focus

1. **The key leaks somewhere.** Nothing in the server's argv or env, a log line or a
   renderer-visible return value may contain it. Tests: Task 3 (env contract), Task 5
   (preload API returns no key) and Task 6 (smoke scans the logs).
2. **Another local program or web page calls our server.** A missing token, the wrong token or a
   foreign `Host` (DNS rebinding) gets 403 and does no work. Tests: Task 2 and the Task 6 smoke.
3. **The app is opened twice.** The second launch focuses the first window and starts no second
   server. Test: Task 6 smoke.
4. **The app quits, or an installer upgrades it while it runs.** No server process is left
   running, and the data survives with a backup. Tests: Task 6 smoke (PID gone) and the Task 6
   upgrade check.
5. **The Windows user name is non-ASCII** (e.g. `C:\Users\王小明`). The DB, the backup and the
   key file all work under that `userData`. Tests: Task 4 (`startupErrorUrl` paths) and the
   Task 6 smoke (`userData` under a `中文` temp path).

---

### Task 1: Desktop scaffold and secure window

**Files:**

- Create: `desktop/tsconfig.json`, `desktop/src/main.ts`, `desktop/src/navigation.ts`,
  `desktop/src/navigation.test.ts`
- Modify: `package.json` (deps; scripts `desktop:build`, `desktop:dev`), `vitest.config.mts`
  (include `desktop/src/**/*.test.ts`, with `// @vitest-environment node` in those files),
  `tsconfig.json` (exclude `desktop`, which has its own config), `eslint.config.mjs` (lint
  `desktop/src`), `pnpm-workspace.yaml` (`allowBuilds: electron: true`), `.gitignore`
  (`desktop/dist`, `desktop/build`, `desktop/release`)

**Interfaces:**

- Produces: `isAllowedNavigation(url: string, appOrigin: string): boolean`;
  `externalLinkTarget(url: string): string | null` (http/https only, otherwise `null`). Also
  `desktop/dist/main.js` (ESM, from `tsc -p desktop`).

- [ ] **Step 1:** Add `electron` and `electron-builder` as exact devDependencies (Global
      Constraints). Record the versions in the task report.
- [ ] **Step 2: Write failing tests** in `navigation.test.ts`:
  - `isAllowedNavigation("http://127.0.0.1:5123/settings", "http://127.0.0.1:5123")` → true.
  - The same path on port 5124 → false.
  - `"file:///C:/x"` → false.
  - `"http://localhost:5123/"` against the 127.0.0.1 origin → false.
  - `externalLinkTarget("https://cool.ntu.edu.tw/x")` returns the URL.
  - `externalLinkTarget("javascript:alert(1)")`, `"file:///C:/"` and `"ms-settings:"` → null.
- [ ] **Step 3: Run** `pnpm exec vitest run desktop/src/navigation.test.ts`. Expected: FAIL
      (module missing).
- [ ] **Step 4: Implement `navigation.ts`.** `main.ts` does the following:
  - takes the single-instance lock; a second instance focuses the existing window and exits;
  - creates one `BrowserWindow` titled `學習排程`, 1280×800, with `contextIsolation: true`,
    `sandbox: true`, `nodeIntegration: false` and the preload from Task 5 (an empty preload
    for now);
  - denies `window.open` (opens allowed external links with `shell.openExternal`) and blocks
    `will-navigate` to disallowed URLs;
  - in this task, loads `process.env.PLANNER_DEV_URL` (a running `pnpm dev`).

  Scripts:
  - `desktop:build` = `tsc -p desktop`;
  - `desktop:dev` = `pnpm desktop:build && electron desktop/dist/main.js`.

- [ ] **Step 5: Run** the test (PASS) and `pnpm check` (green). Manual: with `pnpm dev`
      running, `PLANNER_DEV_URL=http://localhost:3000 pnpm desktop:dev` opens the planner in
      its own window.
- [ ] **Step 6: Commit** `feat: add the electron shell with a locked-down window`.

### Task 2: Launch-token gate (`src/proxy.ts`)

Read `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md` first.
Without a `matcher`, Proxy runs on every request, including static files. That is intended
here.

**Files:**

- Create: `src/server/http/launch-gate.ts`, `src/server/http/launch-gate.test.ts`,
  `src/proxy.ts`

**Interfaces:**

- Produces: `checkLaunch(req: { pathname: string; host: string | null; token: string | null },
env: { PLANNER_LAUNCH_TOKEN?: string; PORT?: string }): "allow" | "deny"`. The agent plan
  will add exemptions for `/llm/` and `/mcp`, which check their own tokens.

- [ ] **Step 1: Write failing tests:**
  - With no `PLANNER_LAUNCH_TOKEN`, any request is allowed (web dev and e2e stay unchanged).
  - With token `T` and `PORT=5123`:
    - the right token and host `127.0.0.1:5123` → allow;
    - a missing token → deny;
    - a token of the wrong length or value → deny (no throw from `timingSafeEqual` on a
      length mismatch);
    - host `localhost:5123` → deny;
    - host `evil.test:5123` → deny;
    - host `null` → deny;
    - `/_next/static/x.js` with no token → deny (static files are gated too).
- [ ] **Step 2: Run** `pnpm exec vitest run src/server/http/launch-gate.test.ts`. Expected:
      FAIL.
- [ ] **Step 3: Implement** `launch-gate.ts` and `src/proxy.ts`. `proxy.ts` calls
      `checkLaunch`, returns `new Response(null, { status: 403 })` on deny, and otherwise
      `NextResponse.next()`.
- [ ] **Step 4: Run** the tests (PASS), `pnpm check`, then `pnpm test:e2e` (8/8, which shows
      the gate is inert without the env var).
- [ ] **Step 5: Commit** `feat: gate the server behind a per-launch token`.

### Task 3: Next standalone in a utility process

Read `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/output.md`
(standalone omits `public` and `.next/static`; Windows symlinks).

**Files:**

- Create: `desktop/scripts/stage-server.mjs`, `desktop/server-entry.cjs`,
  `desktop/src/server-host.ts`, `desktop/src/readiness.ts`, `desktop/src/readiness.test.ts`,
  `desktop/src/server-env.ts`, `desktop/src/server-env.test.ts`
- Modify: `next.config.ts` (`output: "standalone"`), `desktop/src/main.ts`, `package.json`
  (script `desktop:stage-server`)

**Interfaces:**

- Produces:
  - `backoffMs(attempt: number): number` → `1000, 3000, 9000` for attempts 1–3. Callers
    stop after 3.
  - `waitForHealth(opts: { url: string; token: string; timeoutMs: number; fetchImpl:
typeof fetch; intervalMs?: number }): Promise<boolean>`, which polls `GET {url}/api/health`
    with `x-planner-token`.
  - `startServer(): Promise<{ origin: string; token: string; port: number;
post(msg: ServerMessage): void; stop(): Promise<void> }>`, where
    `type ServerMessage = { type: "api-key"; key: string | null }`.
  - `serverEnv(o: { port: number; token: string; dbPath: string; baseEnv: NodeJS.ProcessEnv }):
Record<string, string>`: `PORT`, `HOSTNAME=127.0.0.1`, `NODE_ENV=production`,
    `PLANNER_LAUNCH_TOKEN`, `PLANNER_DB_PATH=<userData>/planner.db`, plus only `SystemRoot`,
    `windir`, `TEMP`, `TMP`, `PATH` from `baseEnv`.

- [ ] **Step 1: Write failing tests:**
  - `serverEnv` with a `baseEnv` holding `DEEPSEEK_API_KEY=real`, `DEEPSEEK_BASE_URL` and
    `ELECTRON_RUN_AS_NODE=1` returns none of them, and returns exactly the listed keys.
  - `backoffMs` values.
  - `waitForHealth`:
    - resolves `true` once a stub fetch answers 200 on its third call;
    - sends the token header;
    - resolves `false` at timeout;
    - treats a 503 as not ready.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **`stage-server.mjs`:** copies `.next/standalone`, `.next/static` → `.next/static`,
    `public` and `drizzle` into `desktop/build/server/`. If symlink creation fails, it stops
    with an English message naming Developer Mode.
  - **`server-entry.cjs`** (copied next to `server.js`):
    1. registers `process.parentPort.on("message", …)`, which stores `api-key` messages via
       `globalThis[Symbol.for("planner.apiKey")]`;
    2. then `require("./server.js")`.
  - **`server-host.ts`:**
    1. picks a free port (`net` listen on 0, then close);
    2. forks `server-entry.cjs` with `cwd` = the server dir (the migrations folder resolves
       from `process.cwd()`) and the env contract;
    3. waits for health for up to 30 s;
    4. restarts on unexpected exit with `backoffMs`, at most 3 times;
    5. `stop()` kills it.
  - **`main.ts`:**
    - when `app.isPackaged` or `PLANNER_DESKTOP_PROD=1`, starts the server and loads its
      origin;
    - adds `x-planner-token` with `session.defaultSession.webRequest.onBeforeSendHeaders`,
      only for that origin;
    - otherwise keeps `PLANNER_DEV_URL`.
- [ ] **Step 4: Run** the tests (PASS) and `pnpm check`. Manual:
      `pnpm build && pnpm desktop:stage-server && PLANNER_DESKTOP_PROD=1 pnpm desktop:dev`
      shows the planner. Check these with real output:
  - `curl http://127.0.0.1:<port>/` without the header → 403;
  - capture shows the no-key copy (the key arrives in Task 5).
- [ ] **Step 5: Commit** `feat: run the next standalone server in a utility process`.

### Task 4: Migration backup and failure screen

Spec §10: on a migration failure, do not open the main UI; show the error and the DB and backup
paths. ADR 0002: back up the file before each migration.

**Files:**

- Modify: `src/server/db/client.ts`, `src/server/db/client.test.ts`,
  `src/app/api/health/route.ts`, `desktop/src/server-host.ts`, `desktop/src/main.ts`
- Create: `desktop/static/startup-error.html`, `desktop/src/startup-error.ts`,
  `desktop/src/startup-error.test.ts`

**Interfaces:**

- Produces:
  - `class MigrationError extends Error { dbPath: string; backupPath: string | null }`, thrown
    by `openDb`.
  - `pendingMigrations(sqlite, migrationsDir): number`, which compares the journal with
    `__drizzle_migrations`.
  - Health returns `503 { status: "migration_failed", dbPath, backupPath, message }` when
    `getDb()` throws a `MigrationError`.
  - `startupErrorUrl(htmlPath: string, info: { dbPath: string; backupPath: string | null;
message: string }): string`, a `file:` URL with the values in the query string.
    The page sets them with `textContent`.

- [ ] **Step 1: Write failing tests:**
  - `openDb` on an existing file with a pending migration writes
    `planner.db.bak-<yyyyMMddHHmmss>` before migrating (made with `VACUUM INTO`), and the
    backup opens with the old schema.
  - A fresh file and an up-to-date file write no backup.
  - A migration that throws becomes a `MigrationError` carrying both paths, and leaves the
    original file openable.
  - `startupErrorUrl` encodes `C:\Users\王小明\…` paths losslessly.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The health route calls `getDb()` inside a try.
  - `server-host` passes the 503 body up, and `main.ts` loads `startup-error.html` instead of
    the app.
  - Copy on the page: title `資料庫更新失敗`; body
    `學習排程無法更新你的資料庫，為了保護資料，主畫面暫時不會開啟。`; labels
    `資料庫位置` and `備份位置`; button `關閉`.
- [ ] **Step 4: Run** the tests and `pnpm check`.
- [ ] **Step 5: Commit** `feat: back up the database before migrating and stop on failure`.

### Task 5: The API key in safeStorage

**Files:**

- Create: `src/server/ai/api-key.ts`, `src/server/ai/api-key.test.ts`,
  `desktop/src/key-store.ts`, `desktop/src/key-format.ts`, `desktop/src/key-format.test.ts`,
  `desktop/src/preload.ts`, `src/components/settings/api-key-form.tsx`,
  `src/components/settings/api-key-form.test.tsx`, `src/lib/desktop-bridge.ts`
- Modify: `src/server/ai/deepseek.ts` (`hasApiKey` and `callJson` read `getApiKey()`),
  `desktop/server-entry.cjs`, `desktop/src/main.ts`, `src/app/settings/page.tsx`

**Interfaces:**

- Consumes: `startServer().post({ type: "api-key", key })` (Task 3).
- Produces:
  - `getApiKey(env = process.env): string`: the runtime key from
    `globalThis[Symbol.for("planner.apiKey")]` if it is a non-empty string, else
    `env.DEEPSEEK_API_KEY`, else `""`; always trimmed.
  - `checkKeyFormat(raw: string): { ok: true; key: string } | { ok: false; error: string }`,
    which trims and requires 20–200 printable ASCII characters with no spaces. Error copy:
    `金鑰格式不正確`.
  - `window.planner` (preload, `contextBridge`), typed in `src/lib/desktop-bridge.ts`:
    `{ isDesktop: true; apiKey: { status(): Promise<{ set: boolean }>; save(key: string):
Promise<{ ok: true } | { ok: false; error: string }>; clear(): Promise<void> } }`.
    No method ever returns the key.
  - Main IPC handlers check `event.senderFrame.url` against the server origin.
  - `key-store.ts`:
    - `load(): Promise<string | null>`, `save(key): Promise<void>`, `clear(): Promise<void>`;
    - uses `safeStorage.encryptString`/`decryptString`'s async forms in Electron 45 (check the
      installed typings) with `<userData>/deepseek-key.bin`, written atomically;
    - when `safeStorage.isEncryptionAvailable()` is false, `save` fails with
      `這台電腦無法安全儲存金鑰`.

- [ ] **Step 1: Write failing tests:**
  - `getApiKey`: the runtime value wins over env; whitespace-only runtime falls back to env;
    neither → `""`.
  - `deepseek.test.ts` gains: with a runtime key set and no env key, `callJson` sends
    `Bearer <runtime key>`.
  - `checkKeyFormat`: a 35-character `sk-…` value is ok; a value with a space, 10 characters,
    or 201 characters fails with `金鑰格式不正確`.
  - `api-key-form`:
    - without `window.planner` it shows `API 金鑰只能在桌面版設定`;
    - with a fake bridge, status `false` shows `尚未設定`;
    - saving calls `save` with the typed value, clears the input and shows `已設定`;
    - a `{ ok: false }` result shows its error;
    - `移除金鑰` calls `clear`;
    - the input is `type="password"` with `autocomplete="off"`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Form label `DeepSeek API 金鑰`, buttons `儲存` and `移除金鑰`.
  - Main loads the key at startup and posts it right after the fork, and again after save or
    clear.
  - Then `router.refresh()` in the form so the server-rendered no-key notices update.
- [ ] **Step 4: Run** the tests and `pnpm check`. Manual in the packaged-style run (Task 3
      manual command):
  - save the owner's key through the form; capture succeeds;
  - restart; capture still succeeds;
  - `deepseek-key.bin` is not readable text.
- [ ] **Step 5: Commit** `feat: store the deepseek key with safestorage`.

### Task 6: Installer, upgrade check, install guide and desktop smoke test

**Files:**

- Create: `electron-builder.yml`, `playwright.desktop.config.ts`, `e2e-desktop/smoke.spec.ts`,
  `docs/trial/install-guide.zh-TW.md`, `docs/adr/0006-desktop-shell-implementation.md`
- Modify:
  - `package.json` (scripts `desktop:package`, `test:desktop`);
  - `desktop/src/main.ts` (the test hooks below);
  - `src/app/settings/page.tsx` (version line);
  - `CLAUDE.md` (Commands: the desktop scripts and the Developer Mode note)

**Interfaces:**

- Consumes: everything above.
- Produces:
  - `pnpm desktop:package`:
    `pnpm build && pnpm desktop:stage-server && pnpm desktop:build && electron-builder --win nsis`.
    Output goes to `desktop/release/`.
  - Test hooks, active only when `PLANNER_TEST=1`:
    - `PLANNER_USER_DATA` overrides `userData`;
    - main sets `globalThis.__plannerTest = { port, serverPid }`.
  - Settings shows `版本 <version>` from `package.json`. The server reads it at build time; no
    IPC is needed.

- [ ] **Step 1: Write `electron-builder.yml`.**
  - `appId: tw.studentplanner.app`, `productName: 學習排程`,
    `artifactName: student-planner-setup-${version}.exe`.
  - NSIS: per-user, one-click, unsigned.
  - Main code goes in asar. `extraResources`: `desktop/build/server` → `server`.
  - `electronFuses` as in Global Constraints.
  - Main resolves resources from `process.resourcesPath` when packaged.
- [ ] **Step 2: Write `smoke.spec.ts`.** It launches the unpacked exe with `_electron.launch`
      and a temp `PLANNER_USER_DATA` under a path containing `中文`, then asserts:
  1. The window title is `學習排程`, the week view renders, and settings shows `版本`.
  2. A `fetch(http://127.0.0.1:<port>/)` from the test process with no header gets 403. So
     does one with a foreign `Host` header.
  3. A second launched instance exits on its own within 10 s, and the window count stays 1.
  4. A test key saved through the settings form survives a relaunch: the form shows `已設定`.
     No log line under `PLANNER_USER_DATA` and nothing in the captured stdout or stderr
     contains the key or the launch token.
  5. After `app.close()`, `serverPid` is no longer running (checked with `tasklist`).
- [ ] **Step 3: Run** `pnpm desktop:package`, then `pnpm test:desktop`. Expected: every smoke
      assertion passes.
- [ ] **Step 4: Clean install and upgrade check** (manual, with screenshots and numbers in the
      report).
  1. Run `student-planner-setup-0.1.0.exe /S` with Defender on, and time the install.
  2. Launch the app from the Start menu and add a course and an item.
  3. Build `0.1.1` with a dummy migration (a no-op `CREATE INDEX IF NOT EXISTS`). Install it
     over 0.1.0 **while 0.1.0 is running**, then check that:
     - the installer closes or replaces the running app;
     - the data is still there;
     - a `planner.db.bak-*` file was written;
     - no old server process is left.
  4. Record the installer size, the installed size, RAM (the whole tree) and the cold start to
     the week view.
  5. Uninstall, and confirm the data folder in `userData` is kept (NSIS default).
  6. Revert the dummy migration (it is never committed).
- [ ] **Step 5: Write `docs/trial/install-guide.zh-TW.md`.** It is a one-page zh-Hant guide
      for classmates:
  - download and run the installer;
  - SmartScreen「Windows 已保護您的電腦」→「其他資訊」→「仍要執行」;
  - if Smart App Control blocks the app, how to check its state and turn it off in
    Windows 安全性 → 應用程式與瀏覽器控制, and that turning it off cannot be undone without
    resetting Windows on older builds;
  - pasting the API key in 設定;
  - where the data lives, and how to uninstall.
- [ ] **Step 6: Write ADR 0006.** Record:
  - the key travels from main to the server over `parentPort`;
  - `safeStorage` on Windows does not protect against other programs running as the same
    user, so the real control is a revocable key per classmate;
  - the token gate and fuses;
  - the measured footprint;
  - the upgrade result.

  Update the Commands section of `CLAUDE.md`.

- [ ] **Step 7: Run** the full gate (`pnpm check`, `pnpm build`, `pnpm test:e2e`,
      `pnpm test:desktop`) and record the output.
- [ ] **Step 8: Commit** `feat: package the windows installer with a desktop smoke test`, then
      `docs: add the trial install guide and desktop shell decisions`.

---

## Handed to the agent plan

These were drafted here and moved out, because the agent tab cannot go to classmates before
G2, the planner tools and the zh-TW pack exist. The product-critic review of 2026-11-07
recommended the split.

- **The dsh runtime:**
  - a hoisted pnpm install of `@deepseek-ai/dsh` `0.2.2-rc.1` outside the root workspace;
  - Node 24.20.0 checked against `SHASUMS256.txt`;
  - a stage-time check of the longest path and the file count under the install folder.
- **The supervisor:**
  - the ADR 0005 native-realpath launch;
  - an explicit env holding only the proxy token;
  - a `dsh web:` URL parse;
  - backoff 1/3/9 s with at most 3 restarts;
  - `taskkill /T`;
  - a 180 s first-boot timeout that shows the elapsed time;
  - an idempotent `settings/mutate` after ready.
- **The `/llm` proxy:**
  - proxy-token check;
  - path allowlist `anthropic/` and `v1/`;
  - key swap;
  - strip `dsh_session_log` and `dsh_plugin_packages`;
  - 20 MB cap;
  - streamed passthrough with usage tee (`ai_usage.kind` `agent`);
  - 402 mapped to `DeepSeek 帳戶餘額不足`.
- **The profile overlay:**
  - derived from `.superpowers/spike/dsh-gate/evidence/dump-0.2.2-rc.1.yml` and committed;
  - session log off, the telemetry row, `welcomeNoticeVersion`, the hidden rows;
  - the **`read-only` preset** until G2 is met.
- **The agent tab:**
  - lazy dsh start, in a `WebContentsView` limited to dsh's origin;
  - restart UI;
  - the privacy notice, with the line `你的 API 金鑰不會直接交給它` (safeStorage scope);
  - `settings.agentNoticeAckAt`;
  - the workspace `文件\學習排程工作區` with a project-root marker.
- **The rest:** planner MCP tools, the persona, approvals (G2), the zh-TW pack, s2twp on
  replies, the preview card, prefilled sessions, and G3–G6.

Not planned yet: auto-update, code signing, and a per-day spend cap in the proxy.
