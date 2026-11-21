# Architecture

How the product in [product.md](product.md) is built. This is a rebuild: the calendar-era code
(Next.js server, SQLite, Gemini CLI over ACP, MCP endpoint, planner, .ics, evals) is removed, and
the few pieces worth keeping are ported.

## Core decision: the folder is the source of truth

Everything the student owns is a file in the 工作資料夾. The app keeps no database. What it
needs to remember lives in files next to the data (作業說明.md, transcription headers, the hidden
conversation file), so copying the folder is a full backup and deleting the app loses nothing.
Settings outside the folder (its location and the API key) live in Electron's `userData`.

## Stack

- Electron: main process, preload, renderer. Only the main process touches files and the
  network.
- React 19, TypeScript strict, Tailwind CSS 4 in the renderer, built with electron-vite.
- The agent runs on Pi (see below). Transcription calls Gemini directly through the official
  `@google/genai` SDK. One model constant: `gemini-4-hydrogen`.
- Vitest for tests, ESLint and Prettier for style. electron-builder makes the NSIS installer.
- pnpm.

Dependencies still to approve with the owner before they are added: `electron-vite`,
`@earendil-works/pi-coding-agent`, `@google/genai`, a .docx-to-Markdown reader, a zip reader for .pptx and .xlsx, and a .docx
writer. The plan names each and why. `better-sqlite3`, Drizzle, Next.js, `ical.js` and the date
libraries go away.

## Modules

```
src/
  main/
    workspace/   folder layout, paths, scanning, watching, reconciling 教材MD with 教材
    transcribe/  one converter per format -> Markdown; the Gemini page transcriber
    assignment/  作業說明.md read/write, 產出 versioning
    agent/       Pi session setup, system prompt, our tools and write guards, event bridge
    write/       Markdown -> .docx, plain file writes
    ipc/         IPC handlers; every input validated with zod
    settings/    工作資料夾 location; API key in Electron safeStorage
  preload/       exposes one typed `window.api`, nothing else
  renderer/      React screens (首頁, 課程, 作業, 設定) and components; no Node access
  shared/        types and zod schemas used across the IPC boundary
```

Rules that keep it modular:

- Each module has an `index.ts`; other modules import only from it.
- `transcribe/` converters, `write/` and the layout and front-matter parsers are pure (input in,
  data out) and tested with small fixture files.
- The renderer talks to the main process only through `window.api`.
- An agent tool is a thin adapter over `workspace/`, `assignment/` or `write/`; it holds no logic
  of its own.

## Workspace

- `workspace/layout.ts` is the single definition of the folder names (`教材`, `教材MD`, `作業`,
  `附件`, `產出`, `舊版`, `作業說明.md`). Nothing else spells them.
- A full scan runs at startup and when the window regains focus; `fs.watch` (recursive, which
  works on Windows) pushes changes in between. The renderer gets a fresh tree over IPC after each
  change.
- Originals in 教材 get the Windows read-only attribute when first seen.
- Removing anything from the app uses `shell.trashItem` (Recycle Bin).
- Writes into the folder go through temp-file-and-rename, so a crash never leaves half a file.

## Transcription

- Each transcription starts with a small header recording the source's relative path, size and
  SHA-256, and the converter version.
- Reconcile, after every scan: for each original without a matching transcription, look for an
  orphan transcription with the same hash (the original was moved or renamed) and move it;
  otherwise queue a conversion. Orphans left with no original are deleted, since they are
  derived data.
- Conversions run one at a time in a queue in the main process, with their state reported to the
  renderer. A failure is stored as a small `.failed` note next to where the transcription would
  go, so the state survives restarts.
- DOCX, PPTX, XLSX: code converters that walk the document structure (headings, lists, tables;
  slides in order with their notes; sheets as tables).
- PDF and images: Gemini, a few pages per request, with a fixed prompt asking for a complete
  same-structure Markdown transcription with page markers and one-line figure descriptions. The
  output passes through the OpenCC Taiwan converter only for text the model wrote itself
  (figure descriptions), never for transcribed text.
- First task of the plan: transcribe one real 20–30 page PDF and report the cost and quality to
  the owner before the PDF path is built out.

## The agent

The agent harness is **Pi** (`@earendil-works/pi-coding-agent`, MIT), embedded in the Electron
main process through its SDK (`createAgentSession`). Pi supplies the loop, streaming events,
steering while running, abort, context compaction and session persistence. We supply the model,
the tool set, the system prompt and the UI.

Spike, 2026-11-21 (Pi 1.6.0, `google/gemini-4-hydrogen`, thinking `low`): in one prompt it read a
transcription, computed mean and sample standard deviation with PowerShell, wrote a Markdown
answer citing pages, then edited it. All correct; 21 s, US$0.03, Node RSS 112 MB.

- **Built-in tools:** `read`, `write`, `edit`, `ls`, `grep`, `find`, `powershell`. Pi's `bash`
  tool is left out because it needs Git Bash, which classmates do not have.
- **Our tools**, registered as an inline Pi extension, each a thin adapter: `read_material(path,
from, to)` reads a transcription by page or slide range; `view_file(path, pages)` sends original
  PDF pages or an image to Gemini; `export_docx(md_path)` turns a Markdown file in 產出 into
  .docx (with images it references, such as charts).
- **Working directory:** the 工作資料夾. Sessions are created with an in-memory
  `SettingsManager`, so nothing is read from or written to `~/.pi`.
- **The two hard lines**, enforced in a Pi extension hook before each `write` and `edit` call:
  paths under 教材 or 教材MD are refused; a path under 產出 that exists is copied to 舊版 first.
  Commands are not filtered; the read-only attribute on originals is the backstop for PowerShell.
- **Sessions:** Pi's JSONL session file, kept in the 作業 folder's hidden `.對話` subfolder.
- **UI:** the renderer receives Pi's events over IPC and renders text, folded tool steps (with a
  diff for `edit`), a to-do list and 停止 / steering input.
- All model text shown to the student goes through the OpenCC Taiwan converter (`opencc-js`).

Pi moves fast (renamed package, frequent releases): pin an exact version and upgrade on purpose.

## Ported from the old code

- `desktop/src/key-store.ts` and `key-check.ts`: key storage and the key check.
- The Gemini error classification in `src/server/ai/gemini-errors.ts`.
- The OpenCC wrapper in `src/server/ai/zh.ts`.
- The chat UI in `src/components/agent/agent-chat.tsx`, as a reference for the new chat.
- electron-builder configuration, trimmed.

Everything else is deleted. Old calendar data in `%APPDATA%\AI日曆` is not migrated.

## Distribution

Unsigned NSIS installer, handed to trial classmates directly. They get a SmartScreen warning
once. There is no auto-update: a fix means a new installer. The API key is stored per Windows
user with safeStorage, so it survives reinstalls.

## Repository

- Kept: TypeScript strict, ESLint, Prettier, Vitest, `pnpm check`.
- Removed: Next.js, Playwright and both e2e suites, eval suites, lefthook, commitlint, the
  `.claude` hooks, agents and skills, ADRs, the glossary, `docs/trial`, `docs/desktop.md`.
- `CLAUDE.md` shrinks to about 15 lines: what the project is, the commands, the language rule,
  and "branch per change, merge to main".
