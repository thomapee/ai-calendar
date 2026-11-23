# Installer (plan 4): design and plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One `.exe` a classmate double-clicks to get AI日曆 on Windows 10/11, with its own icon,
no admin rights, data kept across updates and uninstall, and the AI working as it does in
`pnpm dev`.

**Architecture:** electron-builder (already a devDependency) makes an unsigned per-user one-click
NSIS installer from `out/` and the runtime `node_modules` in `app.asar`. An `afterPack` hook writes
the icon and version info into the exe with `resedit` (pure JS), because electron-builder's own
rcedit step fails on this machine. A small CDP script checks the packaged app before release.

**Tech stack:** as before, plus `resedit` as a devDependency (owner approval needed; it is
already in the lockfile as a dependency of electron-builder).

**Spec:** [product.md](../product.md) "Users and constraints" (closed trial, Windows 10/11, each
student's own key) and "Success for the trial". Deleted after the merge; lasting facts go into
product.md and architecture.md.

## Intent

The owner sends classmates `ai-calendar-setup-0.1.0.exe`. A classmate runs it, gets past
SmartScreen with 「其他資訊 → 仍要執行」, and AI日曆 opens a few seconds later from a desktop and
Start menu shortcut with its own icon. They paste a Gemini key in 設定 and everything works.
A later version installs over it and keeps their week, 課程 and conversations; uninstalling
leaves their data and 工作資料夾.

**Success:** the installer built from `main` installs silently, starts, lists real models with a
key, keeps data across an upgrade, and uninstalls without leftovers outside the data folders.

**Non-goals:** code signing; auto-update; a portable build; 32-bit or ARM; macOS.

**Anti-goals:** a UAC prompt; deleting the student's data on uninstall or upgrade; the installed
app sharing data with `pnpm dev`; Pi writing to `~/.pi`.

## What the spike found (2026-11-23)

Spike files: scratchpad `spike4/` (config `builder.yml`, logs, CDP script `cdp.mjs`).

- electron-builder collects pnpm's `node_modules` for Pi correctly; no `asarUnpack` needed
  (Pi's image worker and wasm load from the asar). Installer 131.8 MB, `app.asar` 116.9 MB,
  installed 473 MB. Build about 3 min. Silent install 10 s, uninstall 5 s.
- The packaged app loads Pi: `agentView()` ok, `getAiOptions()` lists 26 Gemini models with a
  key, nothing written to `~/.pi`.
- `signAndEditExecutable: true` fails: the winCodeSign 7z holds macOS symlinks that need
  Developer Mode to extract. `toolsets.winCodeSign: "1.1.0"` does not help on Windows (the Go
  `app-builder rcedit` path still fetches the old archive). Without it the exe keeps Electron's
  icon and version info ("GitHub, Inc.").
- The packaged `package.json` has no `productName`, so `userData` would be `%APPDATA%\ai-calendar`,
  the folder `pnpm dev` uses.
- Pi's `grep` and `find` need ripgrep and fd from `<PI_CODING_AGENT_DIR or ~/.pi/agent>/bin` or
  PATH, else download them; with `PI_OFFLINE=1` they fail at once. Stock Windows has neither, so
  both tools already fail in `pnpm dev` too.
- The installer leaves a copy of itself (131 MB) in `%LOCALAPPDATA%\ai-calendar-updater` that the
  uninstaller keeps.

## Rulings

- **Unsigned.** Removing the SmartScreen warning needs a paid certificate. The guide explains
  「仍要執行」; a PC with Smart App Control on blocks the app, and the guide says so. Cost if
  wrong: a classmate gives up at the warning.
- **No auto-update.** A new version is a new installer run over the old one. Cost if wrong:
  classmates stay on old versions; the version shown in 設定 tells the owner which.
- **Drop Pi's `grep` and `find`** instead of shipping ripgrep and fd (two downloaded binaries).
  The prompt sends searches to PowerShell (`Select-String`, `Get-ChildItem -Recurse`). Cost if
  wrong: slower searches in large folders; shipping the binaries later is additive.
- **Installed and dev data are apart:** the installed app is named AI日曆 (`%APPDATA%\AI日曆`,
  default 工作資料夾 `文件\AI日曆`); `pnpm dev` keeps `%APPDATA%\ai-calendar` and defaults to
  `文件\AI日曆-dev`. Cost if wrong: the owner's dev data does not show in the installed app
  (it can be copied over by hand).
- **Icon and version info via `resedit` in `afterPack`**, not electron-builder's rcedit. Cost if
  wrong: one devDependency to drop once electron-builder fixes its Windows path.

## Global constraints

- pnpm only; ask before any dependency beyond `resedit`.
- Student-facing text in Traditional Chinese; docs and code in English.
- No model API spend in this plan; builds and installs are local.
- Never touch `%APPDATA%\ai-calendar` (the owner's dev data). Installs during testing use a
  `--user-data-dir` in the scratchpad, except the upgrade test, which uses `%APPDATA%\AI日曆` only
  if it does not exist beforehand, and deletes it afterwards.

## Review focus

1. A student who used `pnpm dev`-built data: nothing migrates, nothing breaks.
2. Upgrade while the app is running: the installer closes it and the data survives.
3. Uninstall: app, shortcuts and the updater copy go; `%APPDATA%\AI日曆` and the 工作資料夾 stay.
4. A path with Chinese characters in the user name (`C:\Users\王小明\…`): install and start work.
5. Pi updated later: the CDP check catches a Pi that no longer loads from the asar.

---

### Task 1: App changes for the installed build

**Files:** `src/main/agent/pi.ts`, `src/main/agent/agent.ts`, `src/main/agent/prompt.ts`,
`src/main/index.ts`, `src/shared/api.ts`, `src/preload/`, `src/main/ipc/handlers.ts`,
`src/renderer/src/settings/SettingsScreen.tsx`, their tests.

- [ ] `piEnvironment(agentDir: string)` also sets `PI_CODING_AGENT_DIR = agentDir`; every caller
      (main and tests) passes a folder. Test: after the call, `process.env.PI_CODING_AGENT_DIR`
      equals it.
- [ ] `TOOLS` loses `grep` and `find`. Test: a session's tool names do not include them.
- [ ] `DEFAULT_SYSTEM_PROMPT` 做事的方式 gains 「找檔案用 Get-ChildItem -Recurse，搜尋檔案內容用
      Select-String。」 Test: the prompt contains `Select-String`.
- [ ] Default 工作資料夾: `文件\AI日曆` when `app.isPackaged`, else `文件\AI日曆-dev` (a small
      pure helper `defaultRootName(packaged: boolean)` with a test).
- [ ] `appVersion(): Promise<string>` on the Api (from `app.getVersion()`); 設定 shows
      「AI日曆 0.1.0」 at the bottom. Test in `SettingsScreen.test.tsx`.
- [ ] `pnpm check` green; commit `feat: prepare the app for the installed build`.

### Task 2: Icon

**Files:** create `build/icon.svg`, `build/icon.ico` (16, 24, 32, 48, 64, 128, 256, PNG entries),
`build/icon.png` (256).

- [ ] Design the icon in the app's own palette (ink `#1f2b2e`, paper `#f4f6f3`, today `#e8efe6`):
      a week, readable at 16 px. Render the sizes with a scratch Electron script (offscreen
      `BrowserWindow` + `capturePage`) and pack the ICO by hand (ICO header + PNG entries). Look
      at the 16 and 256 px renders before committing.
- [ ] Commit `build: add the app icon`.

### Task 3: Packaging

**Files:** create `electron-builder.yml`, `build/after-pack.cjs`, `build/installer.nsh`,
`scripts/check-packaged.mjs`; modify `package.json` (scripts, `resedit`), `.gitignore` (`/dist/`
is already there).

- [ ] `electron-builder.yml`: the spike's `builder.yml` with `directories.output: dist`,
      `extraMetadata.productName: AI日曆`, `win.icon: build/icon.ico`,
      `signAndEditExecutable: false`, `afterPack: build/after-pack.cjs`,
      `nsis.include: build/installer.nsh`, `nsis.installerIcon`/`uninstallerIcon` from the ICO,
      Chinese shortcut name AI日曆.
- [ ] `after-pack.cjs`: with `resedit`, set the exe's icon from `build/icon.ico` and its version
      info (ProductName and FileDescription AI日曆, CompanyName AI日曆, FileVersion and
      ProductVersion from `package.json`).
- [ ] `installer.nsh`: `customUnInstall` removes `$LOCALAPPDATA\ai-calendar-updater`.
- [ ] Scripts: `"package": "electron-vite build && electron-builder --win"`,
      `"package:check": "node scripts/check-packaged.mjs"`.
- [ ] `check-packaged.mjs` (Node 24, global `WebSocket`, no dependency): starts
      `dist/win-unpacked/ai-calendar.exe` with a temp `--user-data-dir` and
      `--remote-debugging-port`, then checks over CDP that the week shows, `agentView()` is ok,
      `getAiOptions()` resolves (Pi loaded) and `appVersion()` matches `package.json`; exits
      non-zero on any failure and always kills the app. (The `%APPDATA%\AI日曆` name is checked
      by the install test in Task 4.) Watch
      it fail once against a build with Pi removed from the asar (or a broken import) before
      trusting it.
- [ ] Run `pnpm package` then `pnpm package:check`; check the exe icon and version info
      (`(Get-Item …).VersionInfo`). Commit `build: package the windows installer`.

### Task 4: Install, upgrade, uninstall; docs

- [ ] Silent install (`/S`), start, `package:check`-style probe on the installed exe; add a 行程;
      build 0.1.1 (version bumped only in a scratch copy of the config via `extraMetadata.version`)
      and install it over the running app; the 行程 is still there; uninstall `/S`: app folder,
      shortcuts and `ai-calendar-updater` are gone, `%APPDATA%\AI日曆` stays. Then delete the test
      data (only if this task created it).
- [ ] `docs/architecture.md`: a "Packaging" section (electron-builder, resedit afterPack, names
      and folders, the CDP check, no signing, no auto-update) and the tool list without
      `grep`/`find`.
- [ ] `docs/product.md` "Users and constraints": installed from one unsigned installer, no admin
      rights; updates by installing the new version; uninstall keeps data.
- [ ] `docs/install.zh-TW.md`, for classmates: download and run; SmartScreen (「其他資訊 → 仍要
      執行」); Smart App Control blocks it; getting a Gemini API key in Google AI Studio and
      pasting it in 設定 → AI; updating; uninstalling and where the data stays. README links it
      and lists `pnpm package`.
- [ ] `pnpm check` green; commit `docs: describe packaging and the install guide`.

### Final

- [ ] One whole-branch review (fresh reviewer), fixes with failing tests first.
- [ ] Build the final installer from the branch and hand it to the owner to install themselves.
