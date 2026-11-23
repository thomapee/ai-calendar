# Architecture

How [product.md](product.md) is built. This is a rebuild: the old code (Next.js server, SQLite,
Gemini CLI over ACP, MCP endpoint, .ics, evals) is removed, and the few pieces worth keeping are
ported.

## Stack

- Electron 45: one process tree. Only the main process touches files, data and the network.
- React 19, TypeScript strict, Tailwind CSS 4 in the renderer, built with electron-vite.
- The agent: **Pi** (`@earendil-works/pi-coding-agent`, MIT), embedded in the main process.
- Vitest + Testing Library, ESLint + Prettier, electron-builder (NSIS). pnpm.
- No calendar, date or state-management library: the week grid and date helpers are small and
  ours, which keeps every part adjustable.

Why Electron: Pi needs Node, and Electron's main process is Node, so the agent adds no extra
process. Measured 2026-11-21: a bare Electron 45 window uses about 146 MB private memory; Pi
adds about 110 MB while working. Tauri would need a separate Node process for Pi.

## Modules

```
src/
  shared/        types, zod schemas and the Api interface used across IPC
  main/
    store/       the data file: load, validate, migrate, save, undo history, change events
    calendar/    pure: week math, repeat expansion, 只改這次 / 全部 edits
    courses/     folder names and paths; folders follow the data after every change
    files/       list, copy in, open and trash files in the course folders (not undoable)
    actions/     every change the student or the AI can make, one function each, on the store
    agent/       Pi loading, API keys, system prompt, 教材 guard, conversation view, the Agent,
                 app tools, bundled Python's environment
    browser/     hidden windows: HTML to PDF, reading web pages
    ipc/         handlers; every input validated with zod
  preload/       exposes one typed `window.api`
  renderer/
    week/        the 週曆: grid, drag-select, move and resize, 行程 editor
    courses/     課程 and 作業 screens
    agent/       chat: streamed replies as Markdown (react-markdown, GFM, KaTeX), folded steps
                 with diffs, stop, steer, edit-and-branch
    settings/    類別, week options, AI options
    ui/          shared components
```

Rules that keep it modular:

- Each module has an `index.ts`; other modules import only from it.
- `calendar/` and the renderer's layout helpers are pure and tested with plain values.
- All changes go through `actions/`. The UI and the agent call the same functions, so the agent
  can do exactly what the student can, and every change is undoable the same way.
- The renderer talks to the main process only through `window.api`.
- The window never navigates away from the app (`main/navigation.ts`): a link that would open a
  new window goes to the default browser if it is http(s), and nowhere otherwise. Replies render
  no raw HTML and load no remote images (the CSP blocks them).

## Data

One JSON file, `userData/data.json`, validated with zod on load and written with
temp-file-and-rename. It holds a schema version, and `store/` migrates older versions on load.
The data is small (hundreds of 行程 per semester), so it lives in memory and every change saves
the whole file.

```ts
type Data = {
  version: 1;
  categories: { id: string; name: string; color: string }[];
  events: {
    id: string;
    title: string;
    categoryId: string | null;
    notes: string;
    date: string;
    start: string;
    end: string; // "2026-11-25", "14:00", "16:00"
    repeat: { until: string | null; skip: string[] } | null; // weekly
    courseId: string | null;
    assignmentId: string | null;
    stepId: string | null;
  }[];
  courses: { id: string; name: string; color: string; folder: string }[];
  assignments: {
    id: string;
    courseId: string;
    title: string;
    due: string | null; // "2026-11-28T23:59"
    description: string;
    status: "未完成" | "已繳交";
    folder: string;
    steps: {
      id: string;
      title: string;
      minutes: number | null;
      done: boolean;
    }[];
  }[];
  settings: {
    weekStartsOn: 0 | 1;
    dayStart: string;
    dayEnd: string;
    slotMinutes: 15 | 30 | 60;
    ai: {
      provider: string;
      model: string;
      systemPrompt: string | null;
      thinking: string;
    };
    workspaceRoot: string | null;
  };
};
```

Times are local wall-clock strings: the app runs in one time zone and Taiwan has no daylight
saving, so there is nothing to convert.

**Undo:** `store/` keeps the last 50 states in memory. Every action records one entry, labelled
with what it did (「新增行程：打工」). 復原 and 重做 work for student and AI changes alike.

## Files

`courses/` turns names into Windows-safe folder names, resolves paths and keeps folders in step
with the data. Actions that name or rename a folder get a small `Disk` (folder names in use, and
the rename itself, done before the data changes so a refusal changes nothing). `files/` does the
file work through injected Electron functions (`shell.trashItem`, `shell.openPath`) and checks
every renderer argument and path, so it is tested with plain temp folders. Folder dialogs open in
the main process; the renderer never sends a folder path. The preload adds `pathForFile`
(Electron `webUtils`) for files dropped on the window.

A 工作資料夾, default `文件\AI日曆\`, with one folder per 課程 (`教材\`) and per 作業 (`附件\`,
`產出\`). The data file stores each folder's path, relative to its parent, and the folders follow
the data: after every change, including 復原 and 重做, a changed path is renamed on disk and a
missing one is created; nothing is deleted. File lists are read from the folders. 教材 files get
the Windows read-only attribute.

## The agent

`main/agent/` embeds Pi (`@earendil-works/pi-coding-agent`, pinned to 1.6.0; Pi moves fast).

- **Loading:** Pi is ESM-only; `loadPi()` is the one dynamic `import()`, which the CommonJS
  main bundle keeps native. `piEnvironment(agentDir)` sets `PI_CODING_AGENT_DIR` (to
  `userData\pi`), `PI_OFFLINE`, `PI_TELEMETRY=0` and `PI_SKIP_VERSION_CHECK` first: no
  telemetry, update check, package install or catalog refresh (the built-in catalog has the
  models). Nothing is read from or written to `~/.pi`.
- **Folders** (all in `userData`): `pi/` for Pi's own files, `conversations/` for Pi session
  files (`.jsonl`), `keys.json` for API keys, each encrypted with Electron `safeStorage`. Without
  safeStorage a key is refused, never stored in plain text. The renderer only learns `hasKey`.
- **The Agent** (`createAgent`) holds the open conversation. The Pi session is built on the
  first send and rebuilt, while idle, when the provider, key, system prompt or 工作資料夾
  changes; model and 思考程度 are applied before every send. Session: cwd = 工作資料夾, tools
  `read`, `write`, `edit`, `ls`, `powershell` (Pi's `bash` needs Git Bash; its `grep` and `find`
  need ripgrep and fd, which Windows lacks, so the prompt sends searches to PowerShell), no
  extensions, skills, prompt templates or context files apart from our own. One run at a time;
  a message sent while running steers it; steering left over from a stopped run is dropped.
- **Hard line:** `write` and `edit` are Pi's own tool definitions with our file operations,
  which refuse any path inside a course's 教材 with 「教材不能修改」. The check sees the absolute
  path after Pi has resolved it (`/c/…`, `file:///…`, `~`, relative), compared by real path in
  lower case. PowerShell is not parsed: the read-only attribute and the system prompt cover it.
- **Branches:** 編輯 navigates the tree to the message's parent and prompts again; the old
  branch stays in the file. ‹ › moves to the newest end of a sibling branch. A reopened
  conversation shows its newest branch.
- **To the renderer:** one event channel, `agent:event`: a whole `view` (built from the session
  tree by `view.ts`: user messages, assistant parts, tool steps with their changes, cost over
  all branches) after every message and when a run ends, and `live`, the reply being written,
  at most every 50 ms. Provider errors are shown in Traditional Chinese.
- **Tests** drive real Pi sessions with pi-ai's faux provider (`test-faux.ts`): scripted text,
  thinking and tool calls, no key, no network.
- **App tools** (`agent/tools/`): `read_calendar`, `read_courses`, and one tool per change
  (行程, 課程, 上課時間, 作業, 步驟, 安排步驟). Parameters are zod schemas sent as plain JSON
  Schema (`z.toJSONSchema`; Pi validates JSON Schema itself, so no `typebox`). Each calls the same
  `actions/` as the UI through `aiChanges(store)`, which labels its undo entry 「AI …」; an
  `ActionError` reaches the model as its message. Actions take `Changes` (the store's `data` and
  `change`) for this. Tool names map to Chinese labels in `APP_TOOL_LABELS` for the chat.
- **Context block:** every message the student sends goes to Pi as `<context>` lines (現在, and
  the 作業 or 時段 the panel carries) followed by their text (`context.ts`). The view and titles
  show only the text; 編輯 keeps the old block with a fresh 現在; steering sends the text alone.
  Context lives in the message, not the system prompt, so it never rebuilds the session.
- **Entry points:** the panel carries an `AiContext` (作業, 時段) shown as chips. 「問 AI」 and
  「AI 拆步驟」 on a 作業 start a new conversation with it (the second also sends a request); 「交給
  AI」 in the new-行程 editor carries the selected range. When a run ends the renderer bumps its
  history version, so file lists and forms reload.

- **Python:** a private CPython 3.15 (python.org embeddable zip) with python-docx, python-pptx,
  openpyxl, pymupdf, pandas, matplotlib and pillow, hash-pinned in
  `build/python-requirements.txt`. `pnpm python` (`scripts/fetch-python.mjs`) builds
  `build/python.tmp` with a host Python's pip, strips it, smoke-imports it (and checks a script
  can import a sibling module), then renames it to `build/python` and writes `.stamp` (a hash
  of the version, SHA, requirements and written files; `--if-missing` rebuilds when it differs).
  A failed build leaves no `build/python`. The installer copies it to `resources\python`.
  `sitecustomize.py` puts the script's folder on `sys.path` (the embeddable `._pth` file would
  not). When the folder has `python.exe` and `.stamp`, `pythonEnv` puts it first on `PATH` for the AI's
  PowerShell (also as `python3`, ahead of the Store alias) and keeps `.pyc` and matplotlib caches
  in `userData`; `build/matplotlibrc` sets Chinese fonts. No pip ships: `pip.cmd` and
  `pip3.cmd` only say so (in Chinese), so a student's own pip never runs. The system prompt says what Python offers, or that it is missing.
- **Browser tools** (`main/browser/`): hidden, sandboxed windows without preload, with dialogs, permissions,
  popups and downloads denied. One in-memory session each (`pdf-export`, `page-reader`),
  configured once; the reader session is emptied before every read and reads are queued. Every
  script run in a page has a 10 s timeout, and the tool's abort signal destroys the window
  (「已停止」). `export_pdf`
  prints an HTML file the AI wrote (JavaScript off) to an A4 PDF inside the 工作資料夾, never in
  a 教材. `read_webpage` loads an http(s) page with JavaScript on and returns its text (40,000
  characters at most, 30 s).
- **Search:** `web_search` calls Gemini 3.8 Flash with Google Search grounding using the saved
  Google key and returns the answer with numbered sources. Google grounds Gemini 3+ only for keys
  with billing (5,000 searches a month free, then US$14 per 1,000); a free key gets an error the
  AI works around by reading pages. Gemini 2.5 Flash is closed to new keys.
  It is offered only while a Google key is saved; the session is rebuilt when that changes.

## Packaging

`pnpm package` builds `out/` and runs electron-builder (`electron-builder.yml`): an unsigned,
per-user, one-click NSIS installer for x64, `dist/ai-calendar-setup-<version>.exe`. No admin
rights, no code signing, no auto-update: a new version is installed over the old one.

- **Contents:** `package.json`, `out/` and the runtime `node_modules` (Pi and its providers) in
  `app.asar`; nothing needs unpacking. `build/python` goes beside it as `resources\python`
  (about +50 MB to the installer). Electron comes from `node_modules/electron/dist`. Fuses
  turn off `runAsNode`, `NODE_OPTIONS` and the inspect flags, and load the app only from the asar.
- **Names and folders:** install folder `%LOCALAPPDATA%\Programs\ai-calendar`, exe
  `ai-calendar.exe`, shortcuts AI日曆. `extraMetadata.productName` makes the installed app's
  `userData` `%APPDATA%\AI日曆` and its default 工作資料夾 `文件\AI日曆`; `pnpm dev` keeps
  `%APPDATA%\ai-calendar` and `文件\AI日曆-dev`, so the two never share data. Uninstall keeps both
  data folders and removes the installer's own copy in `%LOCALAPPDATA%\ai-calendar-updater`
  (`build/installer.nsh`).
- **Icon and version info:** electron-builder's own exe editing needs the winCodeSign archive,
  whose macOS symlinks do not extract without Developer Mode, so it is off and
  `build/after-pack.cjs` writes the icon (`build/icon.ico`, drawn from `build/icon.svg`) and
  version info with `resedit` instead.
- **Check:** `pnpm package:check` starts the packaged exe with a temporary data folder and checks
  over CDP that the week shows, Pi loads and the version matches. Run it after every package,
  above all after updating Pi.
- The student's install guide is [install.zh-TW.md](install.zh-TW.md).

## Worth reusing from the old code

The old code lives only in git history (`git show 2c09be3:<path>`):

- `desktop/src/key-check.ts`: the Gemini key check.

Old data in `%APPDATA%\AI日曆` is not migrated.

## Repository

- Kept: TypeScript strict, ESLint, Prettier, Vitest, `pnpm check`.
- Removed: Next.js, SQLite and Drizzle, Playwright and both e2e suites, eval suites, lefthook,
  commitlint, the `.claude` hooks, agents and skills, ADRs, the glossary, `docs/trial`,
  `docs/desktop.md`.
- `CLAUDE.md` is about 10 lines.
