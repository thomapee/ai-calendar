# Architecture

How [product.md](product.md) is built.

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
  shared/        types, zod schemas, the Api interface, palette, path checks (flat files)
    calendar/    pure: dates, weekday names, week math, repeat expansion, 只改這次 / 全部
  main/
    store/       the data file: load, validate, migrate, save, undo history, change events
    courses/     folder names and paths; folders follow the data after every change
    files/       list, copy in, open and trash files in the course folders (not undoable)
    actions/     every change the student or the AI can make, one function each, on the store
    agent/       Pi, API keys, system prompt, 教材 guard, conversation view, app tools, Python env
    browser/     a hidden window that prints HTML to PDF
    tronclass/   encrypted credentials, persistent Electron session + auto-login, REST API & downloads
    ipc/         handlers: renderer arguments checked with zod (here or in the action)
  preload/       exposes one typed `window.api`
  renderer/
    week/        the 週曆: grid, drag-select, move and resize, 行程 editor
    courses/     課程 and 作業 screens
    agent/       chat: replies as Markdown (react-markdown, GFM, KaTeX), steps with diffs
    settings/    類別, week options, AI options
    ui/          shared components and icons
```

Rules that keep it modular:

- Each module has an `index.ts`; other modules import only from it. ESLint
  (`no-restricted-imports` in `eslint.config.mjs`) fails `pnpm check` on an import into another
  module's files. `src/shared/` is a flat set of files imported directly; its `calendar/` is a
  module. Tests may import internals.
- `shared/calendar/` and the renderer's layout helpers are pure and tested with plain values.
- All changes go through `actions/`. The UI and the agent call the same functions, so the agent
  can do exactly what the student can, and every change is undoable the same way.
- The renderer talks to the main process only through `window.api`. The main process answers
  only the main frame of its own window (`registerHandlers`), and loads the Vite dev server only
  when not packaged.
- The window never navigates away from the app (`main/navigation.ts`): a link that would open a
  new window goes to the default browser if it is http(s), and nowhere otherwise. Replies render
  no raw HTML and load no remote images (the CSP blocks them).

## Data

One JSON file, `userData/data.json`: 類別, 行程, 課程, 作業 with 步驟, and settings. Its shape is
`dataSchema` in `src/shared/schema.ts` (the types follow from it). It holds a schema version;
`store/` migrates older versions on load and writes with temp-file-and-rename, retrying when
Windows briefly locks the file. The data is small (hundreds of 行程 per semester), so it lives in
memory and every change saves the whole file. The load schema is deliberately looser than the
input schemas, so an older file never fails to open.

Times are local wall-clock strings (`2026-11-25`, `14:00`): the app runs in one time zone and
Taiwan has no daylight saving, so there is nothing to convert.

**Changes:** `store.change(label, fn)` runs changes one at a time; `fn` gets the data as the
changes before it left it, looks up, checks and edits, and its result is the change's result. A
thrown `ActionError` (「找不到作業」) saves nothing. Actions compute inside `fn`, so a student's
change and the AI's cannot overwrite each other. The actions that rename a folder (課程, 作業)
plan the folder move from `store.data` before the change and re-check it inside `fn`
(「資料剛剛有變動，請再試一次」); the move is undone when the change fails.

**Undo:** `store/` keeps the last 50 states in memory. Every action records one entry, labelled
with what it did (「新增行程：打工」). 復原 and 重做 work for student and AI changes alike.

**Colours** are assigned, not chosen: a new 課程 or 類別 takes the first colour of its kind not
in use from `shared/palette.ts`, cycling when all are used.

## Files

`courses/` turns names into Windows-safe folder names, resolves paths and keeps folders in step
with the data. Actions that name or rename a folder get a small `Disk` (folder names in use, and
the rename itself, done before the data changes so a refusal changes nothing, and renamed back if
the change then fails). A relinked folder outside the 工作資料夾 is never moved. `files/` does the
file work through injected Electron functions (`shell.trashItem`, `shell.openPath`) and checks
every renderer argument and path, so it is tested with plain temp folders. Folder dialogs open in
the main process; the renderer never sends a folder path. The preload adds `pathForFile`
(Electron `webUtils`) for files dropped on the window.

A 工作資料夾, default `文件\AI日曆\`, with one folder per 課程 (`教材\`) and per 作業 (`附件\`,
`產出\`). The data file stores each folder's path, relative to its parent, and the folders follow
the data: after every change, including 復原 and 重做, a changed path is renamed on disk and a
missing one is created; nothing is deleted. File lists are read from the folders. 教材 files get
the Windows read-only attribute when the app adds them and again before every AI run, so files
copied in with File Explorer are locked too.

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
- **The Agent** (`createAgent`) holds the open conversation. The Pi session is built on the first
  send and rebuilt, while idle, when the provider, key, system prompt or 工作資料夾 changes; model and
  思考程度 are applied before every send. Session: cwd = 工作資料夾, tools `read`, `write`, `edit`, `ls`,
  `powershell` (Pi's `bash` needs Git Bash; its `grep` and `find` need ripgrep and fd, which Windows
  lacks, so the 整理檔案 skill sends searches to PowerShell), no extensions, prompt templates or context
  files apart from our own, and no skills but the three bundled in `resources/skills`
  (`additionalSkillPaths`; `noSkills` keeps the student's folders out). Pi lists them in the prompt
  whether or not the student has their own system prompt. One run at a time; a message sent while
  running steers it; steering left over from a stopped run is dropped.
- **Automatic model** (`router.ts`): on Google the model setting `auto` (「自動（建議）」, the default;
  schema version 2 moved the old default `gemini-4-hydrogen` to it once) starts a conversation on
  `gemini-3.5-flash-lite` with thinking low. Before each student message (new or 編輯, never a
  steering one) `route` asks the cheap model, in one call with a 4 s limit, whether the message is
  `simple` or `complex` (attachments are complex without asking). The first `complex`, or any
  failure, moves the session to `gemini-4-hydrogen` with the student's 思考程度, and it stays
  there, also when the conversation is reopened (its recorded model decides the start). What the
  call cost is saved as a Pi `usage` entry beside the branch (not in it, so edits keep their
  versions), which `costOf` adds. A hand-picked model and other providers are untouched.
- **Hard line:** `write` and `edit` are Pi's own tool definitions with our file operations,
  which refuse any path inside a course's 教材 with 「教材不能修改」. The check sees the absolute
  path after Pi has resolved it (`/c/…`, `file:///…`, `~`, relative), compared by real path in
  lower case. PowerShell is not parsed: the read-only attribute and the system prompt cover it.
- **Branches:** 編輯 navigates the tree to the message's parent and prompts again; the old
  branch stays in the file. ‹ › moves to the newest end of a sibling branch. A reopened
  conversation shows its newest branch.
- **File checkpoints** (`checkpoints.ts`): `write`, `edit` and `export_pdf` pass each write
  through `track`, which first keeps the file's bytes (or that it was absent; over 50 MB only
  that it was too large) once per turn, the turn being the branch's newest user entry. Stored in
  `userData/conversations/checkpoints/<session id>/<entry id>/<n>.bin` with a `manifest.json` that
  also holds a SHA-256 of what the AI last wrote. `agentRestoreFiles(entryId)` restores that turn
  and the later ones on the branch to their earliest kept state, skipping files whose hash no
  longer matches and anything in 教材, then drops those snapshots. Past 200 MB per conversation
  the oldest turns' snapshots go. PowerShell and the document scripts are not tracked.
- **To the renderer:** one event channel, `agent:event`: a whole `view` (built from the session
  tree by `view.ts`: user messages, assistant parts, tool steps with their changes, cost over
  all branches) after every message and when a run ends, and `live`, the reply being written,
  at most every 50 ms. Provider errors are shown in Traditional Chinese, chosen by their status.
- **Tests** drive real Pi sessions with pi-ai's faux provider (`test-faux.ts`): scripted text,
  thinking and tool calls, no key, no network.
- **App tools** (`agent/tools/`): `read_calendar`, `read_courses` (a line per course),
  `read_course`, `read_document`, `tronclass_overview`, `tronclass_course`, `tronclass_download`,
  `tronclass_check`,
  and one tool per change (行程, 課程, 作業, 步驟, 安排步驟). `add_event`,
  `delete_event`, `add_course` (with its class times) and `update_course` (adding class times) take
  a batch as one undo entry. Their text is kept short (under 5,500 characters in all, and 1,100
  for the TronClass tools, sent only with a saved account; `tools/size.test.ts`) and a result is cut at 8,000 characters with a note on how to narrow it.
  Parameters are zod schemas sent as plain JSON Schema (`z.toJSONSchema`; Pi validates JSON Schema
  itself, so no `typebox`). Each calls the same `actions/` as the UI through `aiChanges(store)`,
  which labels its undo entry 「AI …」; an `ActionError` reaches the model as its message. Actions
  take `Changes` (the store's `data` and `change`) for this. Tool names map to Chinese labels in
  `APP_TOOL_LABELS` for the chat.
- **Context block** (`context.ts`): each message goes to Pi as `<context>` lines (現在, one line of
  course names and ids, one of 類別, the 作業 or 時段 the panel carries, one `附件：<path>` per attachment)
  before the student's text; the view and titles show only the text. A steering message gets a block
  of its own and names stay on one line, so typed text is never read as context. Context lives in
  the message, not the system prompt, so it never rebuilds the session. 編輯 keeps the old block with
  a fresh 現在.
- **Attachments** (`attachments.ts`): the box sends absolute paths (from `pathForFile`); files
  are referenced where they are, never copied. Pasted data without a path is first saved under
  `userData/conversations/attachments/`. Images small enough also go inline as Pi
  `ImageContent`, resized by Pi; everything else goes by path and the model reads it with its
  tools (the guard still protects 教材). The size limits are constants in `attachments.ts`.
  Thumbnails and missing files are found in the background (`createAttachmentCache`), followed
  by a second `view` event. `agentOpenAttachment` opens only a path its message's block carries;
  programs and scripts are shown in Explorer instead, and UNC paths are refused.
- **Entry points:** the panel carries an `AiContext` (作業, 時段) shown as chips. 「問 AI」 and
  「AI 拆步驟」 on a 作業 start a new conversation with it (the second also sends a request); 「交給
  AI」 in the new-行程 editor carries the selected range. When a run ends the renderer bumps its
  history version, so file lists and forms reload.
- **Python:** a private CPython 3.15 with python-docx, python-pptx, openpyxl, pymupdf, pandas,
  matplotlib and pillow, hash-pinned in `build/python-requirements.txt` and built into
  `build/python` by `pnpm python` (`scripts/fetch-python.mjs`, which also smoke-tests it); the
  installer copies it to `resources\python`. `pythonEnv` puts it first on `PATH` for the AI's
  PowerShell (also as `python3`) and keeps its caches in `userData`; `build/matplotlibrc` sets
  Chinese fonts. No pip ships (`pip` only says so), so nothing else gets installed and a
  student's own Python is never touched.
- **Documents:** `read_document` runs `resources/scripts/read_document.py` with the bundled Python:
  text of PDF, docx, pptx, xlsx, txt and md (the first 20 pages unless `pages` says more), and
  images (resized as attachments are) of PDF pages and slides with little text; it only reads, so
  it works in 教材. Making Word, PowerPoint and Excel files is the 做文件 skill's
  `md_to_docx.py`, `md_to_pptx.py` and `md_to_xlsx.py`.
- **`summarize_files(paths, question)`** (`tools/summarize.ts`): the same extraction, text only
  (20,000 characters per file, 150,000 in all, with a note when cut), then one tool-less call to
  the cheap model (the session's own when the provider is not Google), answering per file in
  about 1,500 tokens. 停止 aborts it through the tool's signal; its cost is saved as a `usage`
  entry like the classifier's.
- **PDF** (`main/browser/`): `export_pdf` prints an HTML file the AI wrote to an A4 PDF inside
  the 工作資料夾, never in a 教材, in a hidden, sandboxed window (no preload, JavaScript off,
  dialogs, permissions, popups and downloads denied). 停止 destroys the window at once.
- **TronClass** (`main/tronclass/`): credentials (HTTPS school origin, username, and password
  encrypted with Electron `safeStorage`, refused when unavailable) live in `userData/tronclass.json`.
  Requests use Electron's dedicated `persist:tronclass` session (`session.fetch`) so cookies persist
  across restarts. On 401/403 or login redirects, a hidden sandboxed `BrowserWindow` (https
  navigation only) signs in. Only schools listed in `shared/tronclass-schools.ts` are auto-filled,
  each along a fixed route: optionally an entry page whose link is followed only within its own
  host (NCUE: Keycloak's 統一身份認證登入 link, past its CAPTCHA form, to the school's NetIQ
  sign-in), then the sign-in host and field selectors. The password is injected only while the
  window is on exactly `https://<host>` (checked before the script is sent and again inside the
  page), into a `type=password` field. A submit that does not sign in within the wait marks the
  password refused, and it is not auto-filled again until the account is saved anew. Any other
  school, 2FA or an unknown page: the window is shown for the student to finish. Signed in
  means `/api/todos` answers JSON (TronClass has no current-user endpoint). There is no
  keep-alive: a request that finds the session gone signs in again. `tronclass_download` writes
  into a course's `教材` (setting read-only) or a 作業's `附件`, with sanitized unique filenames
  and a 200 MB cap. After each sign-in or signed-in probe, the session cookies sent to TronClass
  or the hosts on its sign-in route get a 30-day expiry (TronClass's own is a browser-session cookie).
- **檢查 TronClass** (`tronclass/sync.ts`, `check.ts`): the client's `snapshot` reads
  `/api/my-courses`, then four courses at a time each one's `homework-activities` (submit status
  included), `activities` and bulletins, and `/api/alert/messages`; `parseSnapshot` reads that
  once into typed courses, and `planSync` (pure) turns them, the data and the bookkeeping into one
  store change (none when nothing changes). The check mirrors TronClass: a course or homework with
  no local 課程 or 作業 is created again (in the folder of its name still on disk, when no other
  uses it), and an upload whose file (its name, or that name with
  ` (n)`, at TronClass's size) is not in its folder is fetched again; missing files are found
  first, then downloaded three at a time. Progress (「讀取課程 3/10」, 「下載檔案 23/84」, missing
  files only) goes to the renderer on `tronclass:progress`. `tronclassId` on 課程 and 作業 is the
  link (data v3). What the check wrote is in the data (`tronclassSync`, v4: homework ids with the
  values last written, scheduled course ids, so a 課程 still here does not get deleted class 行程
  back), so 復原 undoes it with the 課程 and 作業; only seen notice ids and sources stay in
  `userData/tronclass-sync.json` (older files' other fields are ignored). Course names drop
  TronClass's semester and number (`1151-國文(一)-00309` → `國文(一)`). TronClass has no class times: for NCUE (`tronclass/ncue.ts`)
  they come from the school's public course query (plain `fetch`, no login), looked up before
  planning, and become weekly 行程 bounded by the semester table kept in that file.
- **繳交到 TronClass** (`tronclass/submit.ts`, IPC and the AI's `tronclass_submit`): names are resolved (realpath) directly inside
  the 作業's 產出, 200 MB each; as nelson.py does, `POST /api/uploads`, a multipart PUT of the file
  to the returned https `upload_url` without the session, `PUT /api/uploads/{id}/uploaded`, then
  `POST` (else `PUT`) `/api/course/activities/{id}/students/{userId}/submission`. The user id
  (guessed: `/api/profile`, else the `/user/index` page) is the one part not taken from nelson.py.
- **Search and links, as in the Gemini app** (`google-tools.ts`, an inline Pi extension): for
  Gemini 3 and later (and Pi's `gemini-*-latest` aliases), `before_provider_request` adds
  Google's built-in `googleSearch` and `urlContext` next to our function tools, with
  `includeServerSideToolInvocations` (Google refuses the mix without it). Google runs the
  searches; Pi drops those server-side parts from the history. Each reply's `groundingMetadata`
  is stored on its message and shown as one 來源 part (links, and Google's search suggestions in
  a sandboxed frame without scripts), also after reopening.
- **Search without billing:** Google's refusal wording is not guessed. When a request that
  carried the tools ends in an error Pi would not retry and its status says it may be the tools
  (400, 403 or 429, not a refused key; `provider-error.ts` reads the status and Google's JSON
  error body from Pi's error text), the error is made to look retryable
  (`originalError` kept), so Pi's own auto-retry sends the turn again without the tools. If that
  works, search stays off for that key until restart and the reply carries a one-line notice;
  otherwise the original error is shown. The system prompt says "when you can search", so the
  retried turn still reads right.

## Packaging

`pnpm package` builds `out/` and runs electron-builder (`electron-builder.yml`): an unsigned,
per-user, one-click NSIS installer for x64, `dist/ai-calendar-setup-<version>.exe`. No admin
rights, no code signing, no auto-update: a new version is installed over the old one.

- **Contents:** `package.json`, `out/` and the runtime `node_modules` in `app.asar`; nothing
  needs unpacking. Only Pi and pi-ai (its model layer, used directly for the retry check and the
  cheap calls) are runtime dependencies: the renderer's packages are bundled by Vite and zod into
  the main bundle, so they are devDependencies; the renderer is minified.
  `build/python` goes beside the asar as `resources\python` (about +50 MB to the installer), and
  `resources/skills` and `resources/scripts` as `resources\skills` and `resources\scripts`.
  Electron comes from `node_modules/electron/dist`. Fuses
  turn off `runAsNode`, `NODE_OPTIONS` and the inspect flags, and load the app only from the asar.
- **Names and folders:** install folder `%LOCALAPPDATA%\Programs\ai-calendar`, exe
  `ai-calendar.exe`, shortcuts AI日曆. `extraMetadata.productName` makes the installed app's
  `userData` `%APPDATA%\AI日曆` and its default 工作資料夾 `文件\AI日曆`; `pnpm dev` keeps
  `%APPDATA%\ai-calendar` and `文件\AI日曆-dev`, so the two never share data. Uninstall keeps both
  data folders and removes the installer's own copy in `%LOCALAPPDATA%\ai-calendar-updater`
  (`build/installer.nsh`).
- **Icon and version info:** electron-builder writes them (`build/icon.ico`, drawn from
  `build/icon.svg`; company name from `author`).
- **Check:** `pnpm package:check` starts the packaged exe with a temporary data folder and checks
  over CDP that the week shows, Pi loads, the bundled Python, skills and `read_document.py` run,
  and the version matches. Run it after every package, above all after updating Pi.
- The student's install guide is [install.zh-TW.md](install.zh-TW.md).

## Lifecycle

`main/index.ts` takes the single-instance lock before the app is ready (a second launch focuses
the window). A failed start shows an error box and exits instead of leaving an invisible
process. Quitting waits briefly for the agent to stop its run and PowerShell (`lifecycle.ts`).
