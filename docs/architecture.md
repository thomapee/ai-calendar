# AI日曆: architecture

How the product in [product.md](product.md) is built today. Terms follow
[glossary.md](glossary.md); desktop build and run details are in [desktop.md](desktop.md).

```
Electron main (desktop/): window, safeStorage, per-launch tokens, supervises both children,
 │  ACP client of the agent: permission decisions in code, the conversation, IPC snapshots
 ├─ utilityProcess: Next.js standalone server on 127.0.0.1:<port>, launch-token gate
 │    UI, server actions, route handlers; SQLite (the only writer)
 │    /mcp planner tools  ◄── Bearer token ─── Gemini CLI
 │    /llm model proxy    ◄── proxy token ──── Gemini CLI
 │    capture, split ── real key ────────────► Gemini API (OpenAI-compatible)
 │    /llm ── real key ──────────────────────► Gemini API (native, gemini-4-hydrogen only)
 └─ child process (bundled Node 24): Gemini CLI 0.68.0 --acp, stdio JSON-RPC with main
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
  Gemini API proxy; `agent/`: the 交給 AI 代理 prompt and the change stamp the window polls.
- `src/server/http/`: launch-token gate, capped body reads, same-origin check; `clock.ts`: the
  server "now", pinned by `PLANNER_FAKE_NOW` for evals outside production.
- `src/app/`: `/` (日曆), `/settings` (設定), `/agent` (AI 代理), `actions/`, `api/` (capture,
  split, export, draft source, agent stamp, health), `mcp/` and `llm/` route handlers.
- `src/components/`: `planner/` (grid, 待安排, 丟給 AI, 草稿, 明天, 日曆變更), `setup/` and
  `settings/` (設定 forms), `agent/` (agent pane, chat, entries, ask and save card, privacy notice, 交給 AI 代理
  button); `src/lib/agent-labels.ts` holds every string the chat shows for main's codes and
  `src/lib/zh-guard.ts` converts mainland wording in agent replies.
- `desktop/src/`: main, preload, server host and env allow-list, key store and key check, launch
  guard, log, navigation, workspace, and `agent-runtime.ts`, which wires the agent together.
- `desktop/src/gemini/` (no `electron` import, so scripts and Vitest load it): paths, launch
  (args and env allow-list), home (locked settings), ACP connection, supervisor, kill, the
  conversation and its snapshot types, permissions with its path targets and shell rules,
  display escaping, quarantine and IPC input checks.
- `desktop/resources/agent/`: the persona and the admin policy (`policy/planner.toml`);
  `desktop/gemini-runtime/`: the pinned Gemini CLI manifest and lockfile; `desktop/scripts/`:
  staging (server, Gemini CLI, Node), the mock Gemini API and the ACP contract.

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
key with 400: 401, or a 400 or 403 with an API-key message (`API key not valid`,
`API_KEY_INVALID`), is 金鑰無效 (any other 403, such as a region or model not enabled, is a final
unavailable, and the key check on save keeps the key); 402, a per-day quota, used-up prepaid
credit or a `limit: 0` quota is 額度已用完 and is not retried; an image or base64 message on a
call with a screenshot is 圖片無法讀取; a per-minute 429 retries after Google's suggested delay
(at most 10 s), 5xx after 1 s and 3 s; a retry pause ends when the budget runs out; any other
status is final. Only the status and Google's message are logged.

設定 checks a key before storing it with one 1-token `gemini-4-hydrogen` call (the agent's model) from the desktop shell
(`desktop/src/key-check.ts`): a rejected key is refused, a key without paid credit is kept with a
warning, and an unreachable Google keeps the key unchecked. 設定 also shows this month's estimated
spend from `ai_usage` (`src/lib/ai-cost.ts`: Hydrogen for capture, split and the agent,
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

## Agent runtime

AI 代理 is Gemini CLI 0.68.0 (`@google/gemini-cli`; only `bundle/` and `package.json` ship,
about 96 MB) on the bundled Node 24, driven by Electron main over ACP (stdio JSON-RPC). The
decisions are [ADR 0001](adr/0001-google-gemini-runtime.md) and
[ADR 0002](adr/0002-agent-shell-rules.md).

- **Launch.** `<node.exe> <gemini.js> --acp --model gemini-4-hydrogen --allowed-mcp-server-names
planner --admin-policy <policyDir> --include-directories <桌面>,<文件>,<下載>`; never an
  approval mode, a sandbox or fake responses. The process cwd and every session's cwd are the
  工作區's native real path. The env is an allow-list of Windows names plus `GEMINI_CLI_HOME`
  (`<userData>\gemini`), `GEMINI_CLI_NO_RELAUNCH`, `GEMINI_SYSTEM_MD` (the persona),
  `GEMINI_CLI_SYSTEM_SETTINGS_PATH`, a system-defaults path that never exists, and `TEMP` =
  `TMP` = `<userData>\tmp`. PATH folders holding `pwsh.exe` are dropped, so commands run in
  Windows PowerShell 5.1.
- **Settings and policy.** Before every spawn `writeGeminiHome` rewrites the system-scope
  settings (usage statistics, telemetry, auto-update, checkpointing, folder trust, "always
  allow", the interactive shell, IDE mode, subagents, skills and hooks off; `invoke_agent`,
  `activate_skill` and `enter_plan_mode` excluded; local `.env` ignored) and clears extensions,
  commands, skills, agents, policies, hooks and `GEMINI.md` from the Gemini home. The admin
  policy (`desktop/resources/agent/policy/planner.toml`) allows the planner MCP tools, asks for
  `write_file`, `replace`, `run_shell_command` and `web_fetch`, and denies the three excluded
  tools, so no user or workspace policy can loosen them.
- **Key and proxy.** Gemini CLI holds only the per-launch proxy token, sent in ACP
  `authenticate` (method `gateway`, base URL `<origin>/llm`). `src/server/proxy/llm-proxy.ts`
  accepts it only as `x-goog-api-key`, passes only `v1beta/models/gemini-4-hydrogen:` +
  `streamGenerateContent`, `generateContent` or `countTokens`, swaps in the real key, forwards
  only `content-type`, `accept` and `alt=sse`, and logs usage to `ai_usage`. A bad key, used-up
  credit or no key become 400 `PLANNER_BAD_KEY`, `PLANNER_NO_CREDIT` or `PLANNER_NO_KEY`, and
  after 3 upstream 503s within 60 s it answers `PLANNER_UNAVAILABLE` for 30 s, so Gemini CLI
  fails at once instead of retrying for minutes.
- **Supervisor.** Gemini CLI starts when the AI 代理 tab opens after the privacy notice and a key
  is set. Ready = `initialize` (protocol 1, `agentInfo.version` 0.68.0), then `authenticate`,
  within 30 s. An exit restarts it with backoff, at most 3 times; a wrong version fails at once.
  The child is always killed as a tree (`taskkill /T /F`); its PID file lets the next launch
  kill a stale tree, but only if that PID's image is our `node.exe`.
- **Conversation.** Main holds the conversation (`conversation.ts`) and creates the session on
  the first message, with the planner MCP server and its Bearer header. ACP updates become
  entries (the student's text, streamed replies, tool rows by kind, asks, notices, errors) and
  the turn's phase; thoughts are never stored. The renderer draws throttled snapshots
  (`planner:agent:snapshot`) and calls `open`, `restart`, `new`, `send`, `cancel` and `answer`,
  each behind the trusted-origin check. Leaving the tab does not stop a turn.
- **Permissions.** Every `session/request_permission` is decided in code (`decidePermission`,
  ADR 0002): allow, refuse with a reason code shown under the tool row, or ask in the chat with
  the ask card (commands) or the save card (writes to 桌面, 文件 or 下載). A reply picks the
  `allow_once` or `reject_once` option, never "always".
- **Quarantine.** A `.gemini` entry in the 工作區 (folder, file, junction or symlink, any case)
  is moved as itself, never followed, to `<userData>\quarantine\<stamp>-<n>\` before every
  spawn and every new session, because its settings can run code. The student sees a notice; a
  move that fails stops the agent with `quarantine_failed`.
- **Contract.** `pnpm desktop:gemini-contract` runs the staged Gemini CLI against the mock
  Gemini API (`desktop/scripts/mock-gemini-agent.mjs`) and checks the 12 behaviours we rely on
  (ready time and version, request shape, permission fixtures, Chinese output, cancel, tree
  kill, home isolation, private fetches, the error marker, included folders, built-in
  read-only commands). Re-run it on every Gemini CLI upgrade.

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
- **OpenCC s2twp on every capture and split string; agent replies through `zh-guard`**, which
  converts a clause only when character-level conversion changes it and leaves code spans:
  Simplified characters leak occasionally, and replies carry paths and commands.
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
- **Agent runtime: Gemini CLI 0.68.0 over ACP, pinned and upgraded deliberately, with our own
  zh-Hant chat; main is the ACP client and holds the conversation** (ADR 0001): a small runtime
  that starts in about a second, whose every edit, command and fetch reaches our code.
- **Permissions decided in code: 工作區 writes and read-only commands run unasked; writes to
  桌面, 文件 or 下載 and other commands ask, phrased as the outcome; agent config files, app
  data and code, installs, system changes, download-and-run and wide recursive deletes are
  refused** (ADR 0002): students judge outcomes, not PowerShell.
- **The workspace `.gemini` is quarantined before every launch and session; the Gemini home and
  settings are rewritten before every launch**: their settings can run code.
- **Gemini CLI fetches pages itself and refuses private hosts (contract C9)**: the agent must not
  reach the planner's endpoints or the LAN.
- **The agent starts only when its tab opens**: no cost for students who never use it.
- **Fuses off, remote debugging refused; unsigned NSIS installer, no auto-update**: the exe
  cannot become a Node runtime or be driven over CDP; acceptable for a closed trial.

New significant decisions go in `docs/adr/NNNN-title.md`, numbered from 0001.
