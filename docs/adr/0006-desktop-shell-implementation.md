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
   which also defeats DNS rebinding. Only an unset `PLANNER_LAUNCH_TOKEN` turns the gate off
   (web dev and tests); an empty one denies everything. The smoke test checks a bare request, a
   foreign `Host` with the right token, and the right request as a control.
4. **Fuses and debugging switches.** `runAsNode`, `enableNodeOptionsEnvironmentVariable` and
   `enableNodeCliInspectArguments` are off and `onlyLoadAppFromAsar` is on, so the shipped exe
   cannot be used as a Node runtime, cannot load code from outside `app.asar`, and ignores the
   Node inspector flags. The fuses do not cover Chromium's own switches: the installed 0.1.0
   accepted `--remote-debugging-port` and could be driven over CDP. Main therefore exits with
   code 1 at startup when `remote-debugging-port` or `remote-debugging-pipe` is present and the
   Node inspector is not active (`launch-guard.ts`). Whatever a same-user process can still do
   (read memory, inject into the process, decrypt the key file) stays inside the same-user
   threat model of decision 2. Playwright's `_electron.launch` needs the Node inspector, so the
   smoke test runs a temporary copy of `win-unpacked` with only the inspect fuse flipped back
   on; it separately asserts all four fuses on the shipped exe and that the shipped exe started
   with `--remote-debugging-port=0` exits on its own.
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
7. **Test hooks** need `PLANNER_TEST=1` and an active Node inspector (`inspector.url()`), so
   they are dead in the shipped exe and only the smoke test's fuse-flipped copy can turn them
   on. Then `PLANNER_USER_DATA` replaces `userData` (before the single-instance lock, which is
   keyed on it) and main sets `globalThis.__plannerTest = { port, serverPid, token }`, read
   through the inspector. The smoke test scans the captured stdout and stderr for the key and
   the tokens, but capture starts when `_electron.launch` resolves, so lines logged before that
   are not scanned.
8. **Diagnostics log.** A packaged app's console output goes nowhere, so main appends its own
   console output (`[main]`) and the server's stdout and stderr (`[server]`, forked with
   `stdio: "pipe"`) to `<userData>/logs/main.log` (`%APPDATA%\學習排程\logs`), one
   ISO-timestamped line each. A log over 5 MB at startup is renamed to `main.log.1`. Every line has the launch
   token and the key (once loaded or saved) replaced with `[redacted]`, as defence in depth
   behind not logging them at all. Both startup error dialogs and the install guide name the
   folder. The smoke test asserts the log exists with lines from both processes and scans it with
   the rest of `userData`.
9. **No application menu** (`Menu.setApplicationMenu(null)`). Electron's default menu is English
   and offers Reload and the developer tools. Copy and paste in text fields still work on
   Windows without it. The smoke test asserts the menu is null.

## Measurements (2026-11-07)

| What                                                          | Result                             |
| ------------------------------------------------------------- | ---------------------------------- |
| Installer                                                     | 123,283,508 bytes (117.6 MiB)      |
| Installed                                                     | 387.7 MiB, 1,717 files             |
| Silent install (`/S`, Defender on)                            | 24.9 s                             |
| 0.1.1 first start after upgrade (includes backup + migration) | 5.4 s                              |
| Later starts of 0.1.1 to the week view                        | 1.3 s                              |
| RAM, whole process tree (5 processes)                         | 507 MB working set, 374 MB private |

A clean 0.1.0 cold start was not measured: that build's window stayed white (decision 6).
The installed size, install time, start times and RAM were measured on the builds before the
menu and debugging-switch changes; the installer grew by 548 bytes with them.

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
- The installer is about 118 MB; Electron itself is most of it. (Before dsh shipped in it: with
  dsh it is 283 MB and 1.08 GB installed, see ADR 0008 G6.)
- Code signing and auto-update are not planned yet.
