# ADR 0006: Desktop shell implementation

- Status: accepted
- Date: 2026-11-07
- Implements: [ADR 0002](0002-desktop-shell-local-data-and-ai-runtime.md) decisions 1–3 and
  [ADR 0005](0005-dsh-gate-and-desktop-shell.md) decision 1
- Plan: [desktop-shell](../superpowers/plans/2026-11-07-desktop-shell.md)

## Context

The desktop-shell plan wraps the Next.js planner in Electron 45 and ships it to classmates as an
unsigned per-user NSIS installer. This ADR records how the shell keeps the DeepSeek key and the
local server to itself, how it is packaged, and what the first installer measured on the
owner's machine (Windows 11 Home 26200, Defender real-time protection on, Smart App Control
off).

## Decisions

1. **The key travels from main to the server over `parentPort`.** The server is the Next
   standalone build running in an Electron utility process (`utilityProcess.fork`). Main posts
   `{ type: "api-key", key }` after start-up and on every save or clear; `server-entry.cjs`
   keeps it on a global symbol that `getApiKey()` reads before the env fallback. The key is never
   in the server's argv or env (its env is an allow-list), in a log line, in the DB or in an IPC
   reply: the renderer only ever learns `{ set: boolean }`.
2. **`safeStorage` is not a wall against the student's own programs.** On Windows it is DPAPI
   bound to the Windows user, so any program running as that user can decrypt
   `deepseek-key.bin`, and the key is in the main and server processes' memory. It does stop the
   file from being useful when copied off the machine or read by another account. The real
   control is therefore organisational: **each classmate gets their own DeepSeek key, revocable
   on its own**, with a spend limit on the DeepSeek account. The install guide asks students not
   to pass their key on.
3. **The server only answers the window.** It binds `127.0.0.1` on a free port. Every launch
   draws a 32-byte `randomBytes` token, passed to the server in its env and added by main as
   `x-planner-token` to requests for that origin only. The proxy returns 403 unless the token
   matches (`timingSafeEqual` over SHA-256 digests) and `Host` is exactly `127.0.0.1:<port>`,
   which also defeats DNS rebinding. The smoke test checks a bare request, a foreign `Host` with
   the right token, and the right request as a control.
4. **Fuses.** `runAsNode`, `enableNodeOptionsEnvironmentVariable` and
   `enableNodeCliInspectArguments` are off and `onlyLoadAppFromAsar` is on, so the shipped exe
   cannot be turned into a Node runtime or debugged into. Playwright's `_electron.launch` needs
   the Node inspector, so the smoke test runs a temporary copy of `win-unpacked` with only the
   inspect fuse flipped back on, and separately asserts all four fuses on the shipped exe.
5. **Packaging** (`electron-builder.yml`, electron-builder 26.9.1):
   - `app.asar` holds only `package.json`, `desktop/dist/*.js` and `desktop/static/` (26 KB).
     A `beforeBuild` hook that resolves to `false` tells electron-builder that node_modules are
     handled elsewhere, so it neither copies the web app's production dependencies into the
     asar nor rebuilds `better-sqlite3` in the repo for Electron. The smoke test reads the asar
     header and fails if `node_modules` appears.
   - The staged server ships as `resources/server`. electron-builder always drops a top-level
     `node_modules` folder from a copied directory, so the server's `node_modules` is a second
     `extraResources` entry. `better-sqlite3` uses its N-API prebuild, which loads in Electron's
     Node unchanged.
   - `electronDist` reuses the Electron that pnpm installed. `signAndEditExecutable: false`:
     editing the exe's version info needs rcedit from the winCodeSign archive, which holds
     macOS symlinks that 7-Zip cannot create without Windows Developer Mode. The exe therefore
     keeps Electron's icon and version strings (Task Manager shows "Electron"). Turning on
     Developer Mode, or code signing later, lifts this.
   - Names: `productName` 學習排程 (window, shortcuts, installed-apps list and the userData
     folder `%APPDATA%\學習排程`), `extraMetadata.name` `student-planner` (install folder
     `%LOCALAPPDATA%\Programs\student-planner`), `executableName` `student-planner`.
   - The build downloads two helpers from GitHub on first run: `nsis-3.0.4.1` and
     `nsis-resources-3.4.1`.
6. **Native window occlusion is off** (`--disable-features=CalculateNativeWinOcclusion`). Started
   without foreground focus (from another process), the window loaded the page but never
   painted it: `performance.getEntriesByType("paint")` stayed empty and the window stayed white
   until something forced a frame. With the feature off, the same launch paints in about 1.3 s.
7. **Test hooks** are active only with `PLANNER_TEST=1`: `PLANNER_USER_DATA` replaces `userData`
   (before the single-instance lock, which is keyed on it) and main sets
   `globalThis.__plannerTest = { port, serverPid, token }`. Reading it needs the main-process
   inspector, which the shipped exe's fuses switch off.

## Measurements (installer 0.1.0, 2026-11-07)

| What                                       | Result                                            |
| ------------------------------------------ | ------------------------------------------------- |
| Installer                                  | 123,282,960 bytes (117.6 MiB)                     |
| Installed                                  | 387.7 MiB, 1,717 files                            |
| Silent install (`/S`, Defender on)         | 24.9 s                                            |
| First start after install to the week view | 5.4 s (includes the upgrade backup and migration) |
| Later starts to the week view              | 1.3 s                                             |
| RAM, whole process tree (5 processes)      | 507 MB working set, 374 MB private                |

The week view time is from starting the Start menu shortcut until UI Automation finds the
week's 本週 button. The tree is main, GPU, renderer, network service and the planner server
(the largest, 161 MB working set).

## Upgrade result

0.1.0 was installed silently, a course (統計學) and an item (統計學期中報告) were added, and
0.1.1 with a dummy migration (`CREATE INDEX IF NOT EXISTS`) was installed over it with `/S` while
0.1.0 was running:

- the installer stopped all five 0.1.0 processes, server included, and none were left;
- 0.1.1 started with the course and the item, the index existed and four migrations were
  recorded;
- `planner.db.bak-20261107104851` was written and held the item with three migrations;
- the uninstaller removed the app and its shortcuts and kept `%APPDATA%\學習排程`.

The installer also leaves a copy of itself in `%LOCALAPPDATA%\student-planner-updater` (about
118 MB) that the uninstaller keeps; the install guide says how to delete it.

## Consequences

- Classmates see SmartScreen's unknown-publisher warning, and a PC with Smart App Control on
  blocks the app outright; the install guide covers both.
- The installer is about 118 MB; Electron itself is most of it.
- Code signing and auto-update are not planned yet.
