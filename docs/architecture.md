# AI日曆: architecture

How the product in [product.md](product.md) is built today. Terms follow
[glossary.md](glossary.md); desktop build and run details are in [desktop.md](desktop.md).

```
Electron main (desktop/): window, safeStorage, per-launch tokens, supervises both children
 ├─ utilityProcess: Next.js standalone server on 127.0.0.1:<port>, launch-token gate
 │    UI, server actions, route handlers; SQLite (the only writer)
 │    /mcp planner tools  ◄── Bearer token ─── agent runtime
 │    /llm model proxy    ◄── proxy token ──── agent runtime
 │    capture, split ── real key ────────────► Gemini API (OpenAI-compatible)
 │    /llm ── real key ──────────────────────► DeepSeek API (fails with a Gemini key; being replaced)
 └─ child process (bundled Node 24): agent runtime (dsh), its web UI in a WebContentsView
```

## Layers

| Layer             | Rule                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `src/lib/`        | Pure, client-safe logic shared by server and UI. No Node, database or Next imports.          |
| `src/server/`     | Server-only domain code. No Next imports, so it is unit-testable in plain Vitest.            |
| `src/app/`        | Routes, layouts, server actions and route handlers. Thin: validate input, call `src/server`. |
| `src/components/` | UI. Server Components by default; `"use client"` only where interaction needs it.            |
| `desktop/`        | Electron shell, staging and packaging scripts, agent runtime resources.                      |
| `drizzle/`        | SQLite migrations, applied at server start.                                                  |
| `eval/`           | Fixed inputs and labels for the live AI evals ([eval/README.md](../eval/README.md)).         |

## Module map

- `src/lib/`: `slots.ts` (free intervals, placement checks for drag shading, tools and
  日曆變更), `capture-dates.ts` (date phrases to instants), `desktop-bridge.ts` (the
  `window.planner` type; nothing returns the key), time, import limits, colours, shared messages.
- `src/server/db/`: Drizzle schema and client (WAL, migrations with file backup, revision).
- `src/server/planner/`: 事項, 步驟, 時段, 課程, settings, 草稿 and the 明天 check-in; `blocks.ts`
  holds the placement rules shared with the 日曆變更 path.
- `src/server/calendar/week.ts`: one week's events: 上課時間, 固定行程, imported events, 時段.
- `src/server/ics/`: .ics parse, subscription fetch, source refresh, export and line writing.
- `src/server/ai/`: the direct model client (`client.ts`) and its error classifier
  (`gemini-errors.ts`), capture, split, OpenCC (`zh.ts`), the API key holder and the eval scorer.
- `src/server/previews/`: 日曆變更 validation, storage, apply, panel rows and grid ghosts.
- `src/server/mcp/`: the JSON-RPC protocol and one file per planner tool; `proxy/`: the agent's
  model proxy; `agent/`: the 交給 AI 代理 prompt and the change stamp the window polls.
- `src/server/http/`: launch-token gate, capped body reads, same-origin check; `clock.ts`: the
  server "now", pinned by `PLANNER_FAKE_NOW` for evals outside production.
- `src/app/`: `/` (日曆), `/settings` (設定), `/agent` (AI 代理), `actions/`, `api/` (capture,
  split, export, draft source, agent stamp, health), `mcp/` and `llm/` route handlers.
- `src/components/`: `planner/` (grid, 待安排, 丟給 AI, 草稿, 明天, 日曆變更), `setup/` and
  `settings/` (設定 forms), `agent/` (agent pane, privacy notice, 交給 AI 代理 button).
- `desktop/src/`: main, preload, server host and env allow-list, key store, launch guard, log,
  navigation, agent supervisor, view, prefill and approval host; `desktop/src/dsh/` launches dsh.
- `desktop/resources/dsh/`: dsh overlay, home seed, persona, zh-TW pack, `planner-gate` and
  `planner-ui`; `desktop/scripts/`: staging, the dsh internals check and contract, generators.

## Data model

SQLite via Drizzle (`src/server/db/schema.ts`). Ids are ULIDs, instants UTC ISO-8601, durations
minutes.

| Table              | Role                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| `settings`         | Singleton: optional semester dates, 可安排時間 per weekday, when the agent privacy notice was read.     |
| `courses`          | 課程: name, code, colour.                                                                               |
| `class_sessions`   | 上課時間: course, weekday, local start and end, location.                                               |
| `class_skips`      | 停課: one session on one date.                                                                          |
| `commitments`      | 固定行程: title, kind (`job`, `club`, `other`), weekday, local times.                                   |
| `calendar_sources` | 外部行事曆: file or URL, role `busy` or `deadlines`, last refresh and error.                            |
| `imported_events`  | Read-only busy events of a `busy` source, keyed by source and event key.                                |
| `items`            | 事項: kind, title, course, due, notes, estimate, status, origin, source link, `edited_fields`, removed. |
| `steps`            | 步驟: item, title, minutes, position, status, last status change.                                       |
| `blocks`           | 時段: item, optional step, start, end, status, when 明天 asked about it.                                |
| `drafts`           | 草稿 awaiting the student: kind `item`, `timetable` or `split`, payload, source input.                  |
| `previews`         | 日曆變更: summary, changes, base revision, conflicts, status, decided time.                             |
| `ai_usage`         | One row per model call: kind, tokens, latency, attempts, error.                                         |
| `meta`             | Key-value; holds the calendar revision.                                                                 |

The calendar revision is bumped by every write that affects 時段, 上課時間, 固定行程 or imported
events; 草稿, 步驟 progress and new previews do not bump it. The API key is never stored here.

## Direct AI calls

Capture (丟給 AI, 從課表截圖匯入) and split (拆成步驟) are single structured calls from the Next
server, not agent turns. `src/server/ai/client.ts` is a thin `fetch` client on Gemini's
OpenAI-compatible endpoint (`https://generativelanguage.googleapis.com/v1beta/openai`, overridden
by `GEMINI_BASE_URL` in tests and e2e): `POST /chat/completions` on `gemini-4-hydrogen` (a pinned
id) with `reasoning_effort: "low"` and `response_format: json_object`; screenshots go inline as
`image_url` data URLs. Output is validated by zod with one retry that returns the validation
errors, a 30 s timeout per attempt inside a 45 s budget, then OpenCC s2twp over every string.
Usage goes to `ai_usage` (cached tokens from `prompt_tokens_details.cached_tokens`). Route
handlers under `src/app/api/` run them, guarded by the same-origin check.

Errors are classified from the response body (`gemini-errors.ts`), because Gemini answers a bad
key with 400: an API-key message, 401 or 403 is 金鑰無效; 402, a per-day quota, used-up prepaid
credit or a `limit: 0` quota is 額度已用完 and is not retried; an image or base64 message on a
call with a screenshot is 圖片無法讀取; a per-minute 429 retries after Google's suggested delay
(at most 10 s), 5xx after 1 s and 3 s; a retry pause ends when the budget runs out; any other
status is final. Only the status and Google's message are logged.

設定 checks a key before storing it with one 1-token `gemini-4-neon` call from the desktop shell
(`desktop/src/key-check.ts`): a rejected key is refused, a key without paid credit is kept with a
warning, and an unreachable Google keeps the key unchecked. 設定 also shows this month's estimated
spend from `ai_usage` (`src/lib/ai-cost.ts`: Hydrogen for capture and split, Neon for the agent,
US$1 = NT$32).

## Planner MCP endpoint and previews

- **Endpoint.** `POST /mcp` (`src/app/mcp/route.ts`) answers JSON-RPC `initialize`, `ping`,
  `tools/list` and `tools/call` as plain request and response, with no SSE stream and no session.
  It exists only when `PLANNER_MCP_TOKEN` is set, needs `Authorization: Bearer`, compared in
  constant time, caps bodies at 256 KiB, and serves only Host `127.0.0.1:<port>`. Input schemas
  in `tools/list` are derived from each tool's zod schema.
- **Tools.** `get_today`, `get_week` (≤ 14 days), `list_inbox`, `get_item`, `find_free_slots`
  (read); `create_item_draft`, `split_item_draft` (草稿); `complete_step` (progress);
  `propose_changes` (日曆變更). There is no apply tool. Errors are zh-Hant.
- **Proposals and apply.** 1–20 changes (`add`, `move`, `remove`), validated as a set; an agent
  mistake returns a `ChangeError` naming the change. Apply recomputes conflicts, needs the sha256
  of the conflicts the student saw, and runs in one transaction that bumps the revision once.
- **Window refresh.** The window polls `/api/agent/stamp` every 5 s while visible and refreshes
  when a pending preview, a pending 草稿 or a 步驟 status changes.

## Desktop shell

- **Processes.** Electron 45 main starts the Next standalone server with `utilityProcess.fork`
  (`desktop/server-entry.cjs`) on `127.0.0.1` and a free port, with an allow-listed env.
- **Launch-token gate.** Each launch draws a 32-byte token. Main adds `x-planner-token` to
  requests for that origin only; `src/proxy.ts` returns 403 unless the token matches (constant time
  over SHA-256 digests) and `Host` is exactly `127.0.0.1:<port>`. An unset token turns the gate
  off for web dev and tests; an empty one denies everything.
- **API key.** The student's Gemini API key, stored with `safeStorage` (DPAPI) in userData
  (`gemini-key.bin`; a leftover `deepseek-key.bin` is removed on load), posted to the server over
  `parentPort` after start and on every save or clear. Never in argv, env, logs, the database or
  an IPC reply; the renderer learns only `{ set }`.
- **Hardening.** Fuses `runAsNode`, `enableNodeOptionsEnvironmentVariable` and
  `enableNodeCliInspectArguments` off, `onlyLoadAppFromAsar` on; remote-debugging switches make
  main exit; test hooks need `PLANNER_TEST=1` and an active inspector; no application menu;
  native window occlusion off (it left the first paint white).
- **Diagnostics.** Main and server output go to `<userData>/logs/main.log`, secrets redacted.
- **Packaging.** electron-builder 26, unsigned per-user NSIS installer. `app.asar` holds only the
  compiled shell and static error page; the staged server, its `node_modules` and the agent
  runtime ship as `extraResources`. `better-sqlite3` uses its N-API prebuild unchanged. Staging
  copies real files, so no Developer Mode is needed; the exe keeps Electron's version info.

## Agent runtime (today; being replaced by Gemini CLI)

- **dsh** (`@deepseek-ai/dsh`, pinned `0.2.2-rc.1`) runs `--profile web` as a child of main on
  its own bundled Node 24, launched by native real paths from an empty folder under userData
  (it loads `<cwd>\.env`), each session's cwd set to the 工作區. It starts when the AI 代理 tab
  first opens and restarts with backoff, at most 3 times.
- **Model proxy.** dsh's `DEEPSEEK_BASE_URL` is `/llm` and its key is a per-launch proxy token;
  `src/server/proxy/llm-proxy.ts` swaps in the real key, forwards model, search and fetch calls,
  strips the session log and plugin inventory, refuses private-address fetches and logs usage.
- **planner-gate** (host plugin) is the only approval enforcer and answers dsh's approval
  requests through main's approval host, failing closed. It also blocks private-address fetches
  by DNS and converts replies with s2twp. It must say hello with the launch nonce before main
  shows the view.
- **planner-ui** (client plugin): the zh-TW language pack, 交給 AI 代理 prefill and branding.
- **Profile.** A read-only overlay (`planner.patch.yml`: planner MCP row, plugins, disabled
  configuration and telemetry rows, persona, no subagents) plus a first-run home seed for the
  settings a student may change. `pnpm desktop:internals` re-checks every dsh internal we rely
  on (`desktop/resources/dsh/INTERNALS.md`) after an upgrade.
- **Isolation.** The view runs in the `persist:dsh` partition with no preload.

## Decisions in force

- **Node 24, pnpm 12, Next.js 16 App Router with Cache Components, TypeScript strict with
  `noUncheckedIndexedAccess`, Tailwind CSS 4**: one codebase for UI, actions and route handlers;
  pnpm's build-script allowlist and release-age policy guard the supply chain.
- **ESLint type-checked plus Prettier, Vitest with Testing Library, Playwright, lefthook with
  commitlint**: type-aware rules Biome lacks; `pnpm check` is also the Claude Stop hook, so
  every gate agrees.
- **Electron, with Next standalone in a utility process behind a per-launch token and exact
  Host**: no Rust shell or Node sidecar (Tauri); static export drops server actions; the gate
  keeps other local programs and DNS rebinding out.
- **SQLite (better-sqlite3 + Drizzle) in userData, migrations with a backup**: single user, local.
- **Key in `safeStorage`, handed over `parentPort`; each student brings their own revocable key
  with a spend limit**: DPAPI does not protect the key from same-user programs.
- **The agent never holds the real key; its model traffic goes through `/llm` with a per-launch
  token**: an agent that runs code must not be able to leak it.
- **Capture and split are direct calls on a thin `fetch` client, not an AI SDK**: latency, and the
  SDK rewrote the system prompt that was measured. They run on `gemini-4-hydrogen` over Gemini's
  OpenAI-compatible endpoint, errors mapped from the body ([ADR 0001](adr/0001-google-gemini-runtime.md)).
- **The model returns date phrases; code resolves them and decides 「請確認日期」**: the model
  anchors relative dates and flags its own uncertainty unreliably.
- **OpenCC s2twp on every returned string, agent replies included**: Simplified characters leak
  occasionally.
- **The student places time; the agent only drafts and proposes; there is no apply tool**: the
  owner ruling, enforced by the tool set.
- **ical.js, window today − 7 to + 180 days, a per-file expansion budget**: RRULE and time zones
  handled, pathological feeds bounded.
- **Event keys are the UID or `uid#original-start`; export UIDs are stable per occurrence**: a
  moved occurrence or a re-import updates instead of duplicating.
- **Imports never delete 事項 or overwrite `edited_fields`; subscription URLs stay in
  plaintext**: the student's edits win, and the URLs never leave the machine.
- **An agent tool that adds or refreshes calendar sources needs an SSRF guard first** (refuse
  loopback, link-local, private and the app's port; resolve first; re-check each redirect): such
  a URL could come from a page the agent read.
- **Hand-rolled stateless MCP at `POST /mcp`**: no dependency for four methods; move to the SDK
  if streaming or server requests are needed.
- **Tool outputs are frozen by `g0-parity.test.ts` against `eval/agent`**: criterion 5 was
  measured on them, so a shape change needs a new run.
- **Agent input errors reject the set; calendar conflicts are stored and shown**: the agent fixes
  its own mistakes, the student judges real conflicts.
- **The acknowledgement is bound to the conflicts shown and re-checked at apply**: a moved
  calendar is never applied blind.
- **One pending 日曆變更; adjusting means asking again**: no second editor duplicating the grid.
- **Polling every 5 s, not push; `complete_step` does not bump the revision**: rare proposals
  need no long-lived connection, and progress does not change busy time.
- **The agent view has its own session partition; its fetches to loopback, private, link-local
  and CGNAT addresses are refused**: it must not reach the planner's cookies, endpoints or LAN.
- **Writes to files the agent loads as instructions always ask; app data and code are
  protected**: a silent write there would steer every later session.
- **The agent starts only when its tab opens**: no cost for students who never use it.
- **Fuses off, remote debugging refused; unsigned NSIS installer, no auto-update**: the exe
  cannot become a Node runtime or be driven over CDP; acceptable for a closed trial.
- **Agent runtime: dsh today, moving to Gemini CLI** (our own loop on `@google/genai` if a spike
  gate fails): see [product.md](product.md#next).

New significant decisions go in `docs/adr/NNNN-title.md`, numbered from 0001.
