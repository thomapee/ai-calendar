# Student Planner — MVP design

- Status: approved by owner 2026-11-04
- Date: 2026-11-04
- Working name: 學習排程（暫名）; final zh-TW name TBD by the owner, not blocking
- Related: [ADR 0001](../../adr/0001-web-stack-and-tooling.md),
  [ADR 0002](../../adr/0002-desktop-shell-local-data-and-ai-runtime.md)
- Mockups: three moments of use (private artifact shared with the owner)

## 1. Problem and positioning

Taiwanese university students juggle classes, part-time jobs, club duties, assignments and exams
that reach them through many channels (NTU COOL / Moodle, LINE course groups, in-class
announcements, syllabi). Desk research (2026-11-04) shows they plan short horizons — tomorrow,
or until the next deadline (about 1–2 weeks) — and that plans break constantly. They abandon
planners because entry takes effort, overdue items pile up into guilt or silently vanish, and
AI schedulers (Motion, Reclaim) reshuffle their day without asking.

**Positioning:** _a planner where the student stays in charge and the AI does the tedious
parts._ The AI captures obligations from whatever the student has in front of them, breaks big
work into steps, and answers or acts on requests; the student decides when things happen.

Differentiators:

1. **One inbox for everything, with near-zero entry effort**: NTU COOL / Moodle deadlines arrive
   on their own through the course calendar feed, and a capture box in the app turns a pasted
   LINE message, a screenshot or one typed line into a structured item. (Trial pitch: 「COOL 的
   截止日和 LINE 的訊息進到同一個清單，什麼時候做由你決定。」)
2. **The student places time, with live guidance**: drag items onto the week; code shows free
   time, clashes and the deadline while dragging. Nothing is auto-scheduled.
3. **A real agent that knows your coursework**: 「用 AI 做」 on any assignment opens the
   embedded DeepSeek Harness (dsh) agent already loaded with that assignment (brief, due date,
   steps, course folder), so it can research, draft and produce the report itself. It has a
   Claude-Code-like experience (files, shell, web; subagents are off for the trial, ADR 0008) that also knows the student's
   calendar, and can only change it through previews the student approves.
4. **No guilt pile**: unfinished work returns to the inbox; overdue items are shown once with a
   one-tap choice.

Competitors: Gemini/ChatGPT/NotebookLM do not hold the schedule; Motion/Reclaim auto-place and
lose the student's trust; 準點課表 / UniTable is chat-first and phone-first, without validated
change previews or a real agent.

## 2. Users and phase-1 constraints

- The owner plus a few classmates (closed trial).
- Windows 10/11 desktop app; capture happens in the desktop app. No phone app: the plan reaches the
  phone through the .ics export; a one-way push into Google Calendar comes later (see §4).
- Single user per install, local-first: SQLite file in the app's user-data folder. No accounts.
- Each user supplies their own DeepSeek API key (`deepseek-flash` = DeepSeek-V4.1-Flash-1017).
- All UI copy we write is Traditional Chinese (zh-Hant-TW); times display in the system time zone
  (expected Asia/Taipei) and are stored as UTC instants.

## 3. Moments of use

| Moment             | Trigger                                                              | What happens                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **隨手記** capture | Capture box above the inbox in the main window                       | Paste text, type a line, or drop or paste a screenshot (PDF drop is deferred until it can share the agent's text extractor). One model call returns an item card with editable fields; confirming saves it to the inbox.                                                                                                                                                                                                |
| **自己排** arrange | Main window, whenever the student wants                              | Inbox (待安排) on the left sorted by due date, week view in the centre. Drag an item or one of its steps onto the week; free time, class clashes and after-deadline time are shaded while dragging. Drop creates a study block. 「拆一下」 asks the model for 2–8 steps with minute estimates, shown as a draft to accept.                                                                                              |
| **明天** check-in  | First time the main window is shown each day (no push notifications) | A compact panel: tomorrow's classes and blocks, items due within 3 days, and each block that ended unfinished since the last visit with three buttons: 重排 / 不做了 / 已完成, plus 「全部放回待安排」 for the whole list. Each overdue block is asked about exactly once. 重排 cancels the block and returns its step (or item) to the inbox unscheduled; 不做了 marks the step or item dropped; 已完成 marks it done. |
| **隨時問** agent   | Agent tab, or 「用 AI 做」 on an item                                | The embedded dsh agent. Answers from the student's data, does open-ended work (read course files, search the web, write notes or code in its workspace folder). Calendar changes appear as a 變更預覽 the student applies, adjusts or cancels.                                                                                                                                                                          |

Interaction details (layouts, buttons, panels, shortcuts) are refined during implementation;
these principles are fixed: the AI never places or moves a block by itself; nothing nags (no default
notifications, no growing overdue list); every AI result is either an answer, a draft or a
preview.

## 4. Scope

### In the MVP

- Setup: install, enter API key (encrypted), semester start/end dates, study-hours window.
- Courses and weekly class sessions: manual entry or .ics are the primary path; a timetable screenshot
  imported from settings is an optional helper, always reviewed before saving. Single-occurrence skip.
- Fixed commitments (打工, 社團): weekly recurring personal blocks, manual entry.
- Calendar import: .ics file or subscription URL (e.g. the NTU COOL calendar feed, a Google
  Calendar secret address). Each source has a role chosen when it is added:
  - **busy time**: events become read-only `imported_events`;
  - **deadlines**: each event becomes an inbox item (`origin=ics`, due = event end, or start if
    it has no end), deduplicated by (source, event UID). On refresh, a changed title or time
    updates the item unless the student edited that field; an event that disappears upstream
    flags the item 「來源已移除」 and is never deleted automatically.
    Refreshed on app start, every 6 hours while running, and on demand.
- Items: assignment / exam / other, with optional course, due time, notes, estimate; may start
  vague (no due date) and be completed later. Steps (子任務) with minute estimates.
- Capture box, split (拆一下), week view with drag-to-arrange and live slot shading,
  study blocks (move, resize, delete, mark done), 明天 check-in with overdue handling.
- Agent tab: embedded dsh web UI with the planner tools, zh-TW language pack, first-run
  privacy notice. The app creates the workspace folder itself (§8).
- 「用 AI 做」 on an item: opens a new dsh session whose first message carries the item (title,
  brief/notes, due, steps, course) and points at the course's folder in the workspace
  (`工作區/<課程名稱>/`, created on demand); the agent can tick steps done through the planner
  tool `complete_step`, which only marks progress and never touches blocks. Deliverables are
  files in that folder; the target is the formats students hand in (.docx, .pptx, .pdf, .md).
- Change previews from the agent: diff list (add / move / remove), conflicts flagged,
  apply / adjust / cancel.
- Export: one .ics file with classes, commitments, deadlines and study blocks. Until phone reach
  ships (see Later) this is how the plan gets onto a phone.

### Later

- Phone reach (moved out of the MVP: Google testing-mode refresh tokens expire after 7 days,
  see the AI spike plan; confirmed by the owner 2026-11-10): one-way push of classes,
  commitments, deadlines and study blocks into a dedicated Google Calendar the app creates
  (「學習排程」), via Google OAuth. Pushes after every change; events carry our ids so updates
  and deletions follow. Nothing is read back from Google. The `gcal` module, `gcal_links`
  table and the "Google push fails" row below describe this later work.
- Phase 2: Google Calendar two-way sync, month view, optional reminders/notifications,
  estimates that learn from planned vs actual, group-project milestones.
- Phase 3: phone companion (capture + today view), LMS sync beyond .ics.
- Out of scope: accounts/cloud sync, automatic scheduling, whole-semester planning.

### MVP success criteria

1. Capture accuracy: on a fixed eval set of 30 inputs (20 text: LINE messages and
   announcements; 10 screenshots), ≥ 90% of expected fields are correct. Fields are kind, title,
   course, due and notes; a field counts as correct when it matches the hand-labelled value
   (due compared after resolving relative dates; an absent field is correct only if the label
   is also absent). The report also gives the per-card no-edit rate, the share of cards with
   every field right, which is the number a student feels. Real-input gate: ≥ 85% field
   accuracy and ≥ 70% of cards needing no edit on real inputs. Holdout rules: labels are
   committed before the first run; the run happens once, with the prompt and mapping frozen;
   the holdout is excluded from the default `pnpm eval`.
2. Capture latency: median from submit to card ≤ 4 s for text and ≤ 8 s for screenshots,
   measured separately in the spike.
3. Onboarding: 3 classmates each go from install to a populated week (classes via .ics or manual entry (screenshot import optional),
   a COOL or other deadline feed connected, two items captured, one block dragged) in
   under 10 minutes, unassisted.
4. Safety: no block can be dropped onto a clash or after its deadline without an explicit
   warning, and no preview can be applied while it has an unacknowledged conflict (enforced by
   tests).
5. Agent: on 10 scripted requests with a seeded calendar (e.g. 「今天好累，剩下的移到週末」),
   ≥ 8 produce on the first turn a preview whose change set matches the hand-written expected
   changes.
6. Language: all copy we own is zh-Hant; the dsh language pack covers every string reachable
   in the trial script, checked by a scripted walk-through; capture/split output is
   Traditional Chinese.

## 5. Architecture

```
┌────────────────────────────── Electron app ──────────────────────────────┐
│ main process (desktop/)                                                  │
│  main window, single-instance lock, safeStorage                         │
│  spawns + supervises both children, injects per-launch tokens            │
│     │ utilityProcess                        │ child process (bundled node)│
│     ▼                                       ▼                            │
│ Next.js standalone server              dsh --profile web                 │
│  127.0.0.1:<port>, token-gated          127.0.0.1:<port2>, launch token  │
│  UI + server actions                    dsh web UI (agent tab)           │
│  domain modules + SQLite                built-in tools, sandbox          │
│  planner MCP server (/mcp) ◄──HTTP+Bearer── planner MCP client row       │
│  model proxy (/llm) ◄──HTTP+proxy token── dsh model + search/fetch calls │
│  AI runtime (capture, split) + proxy ──HTTPS + real key──► DeepSeek API  │
│ renderer: main window (our UI) + WebContentsView (dsh UI)                │
└──────────────────────────────────────────────────────────────────────────┘
```

- **Next.js server** runs as a standalone build in an Electron `utilityProcess`, bound to
  127.0.0.1 on a random port; main injects a per-launch token header and `proxy.ts` rejects
  requests without it or with a foreign `Host`. It owns SQLite and is the only writer.
- **dsh** runs as a separate child process using a bundled Node 24 runtime (so the Electron
  RunAsNode fuse stays off), launched from an empty folder under user data with each session's
  cwd set to the workspace folder `文件\學習排程工作區` (ADR 0008 decision 5),
  `DSH_HOME` under the app's user-data folder, `DSH_TELEMETRY_DISABLED=1` in an explicit
  environment, and our profile patch. **dsh never receives the real API key**: its
  `DEEPSEEK_BASE_URL` points at the Next server's local model proxy (`/llm`), and its
  `DEEPSEEK_API_KEY` is a per-launch proxy token that is useless outside this machine and this
  run. The proxy forwards model, search and fetch requests to DeepSeek with the real key and
  records usage. Main reads the
  printed `dsh web:` URL (one-time token) from stdout and loads it in a `WebContentsView` in the
  agent tab.
- **Quick capture and split do not use dsh**: they are single structured model calls from the
  Next server (thin DeepSeek fetch client), for latency and predictability.
- Both children are restarted with backoff if they exit; drafts and previews live in SQLite, so
  nothing is lost.

### Server modules (`src/server/`, no Next.js imports, unit-testable)

| Module     | Responsibility                                                                                                                                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `db`       | Drizzle schema, migrations (with file backup), repositories.                                                                                                                                                                       |
| `calendar` | Expand class sessions and fixed commitments into occurrences; merge with imported events and blocks; .ics import/export.                                                                                                           |
| `slots`    | (Lives in `src/lib/slots.ts`, shared with the client.) Pure functions: free intervals for a range; validate a candidate block (clash, outside study window, after deadline). Used by drag shading, agent tools and preview checks. |
| `ai`       | `AiRuntime` for single calls (`extract`, `split`): thin DeepSeek fetch client: prompts, zod schemas, retries, zh-Hant enforcement (OpenCC s2twp), usage logging.                                                                   |
| `capture`  | (Part of `ai`: `src/server/ai/capture*.ts`.) Turn text / image (PDF deferred) into an item or timetable draft via `ai`; resolve relative dates.                                                                                    |
| `previews` | Store agent change sets with the calendar revision; validate with `slots`; apply in one transaction.                                                                                                                               |
| `mcp`      | Planner MCP server (JSON-RPC over HTTP POST at `/mcp`, hand-rolled, no SSE stream, ADR 0007; Bearer token) exposing the tools in §7.                                                                                               |
| `proxy`    | Local model proxy for dsh: checks the proxy token, swaps in the real key, forwards to DeepSeek (chat, search, fetch), logs usage.                                                                                                  |
| `gcal`     | (Later, not in the MVP.) Google OAuth (tokens in safeStorage via main), dedicated calendar creation, one-way push of changed records.                                                                                              |

## 6. Data model (SQLite via Drizzle)

Ids are ULIDs; instants are UTC ISO-8601; durations are minutes.

- `settings` (singleton): semester start/end, study window per weekday, deadline warning
  margin (default 12 h), when the agent privacy notice was acknowledged. The API key is never
  in the DB.
- `courses` (name, code?, color); `class_sessions` (course, weekday, local start/end, location);
  `class_skips` (session, date).
- `commitments`: title, weekday, local start/end, kind (`job` | `club` | `other`).
- `calendar_sources` (kind `ics_file` | `ics_url`, role `busy` | `deadlines`, label, url?,
  last refreshed) and `imported_events` (source, uid, title, start, end, all-day) — read-only.
- `items`: kind (`assignment` | `exam` | `other`), title, course?, due?, notes?, estimate?,
  status (`open` | `done` | `dropped`), origin (`capture` | `manual` | `ics` | `agent`),
  source + external uid (for `ics`), `edited_fields` (fields the student changed, which
  refreshes leave alone), `source_removed` flag.
- `steps`: item, title, minutes, order, status (`todo` | `done` | `dropped`).
- `gcal_links` (later, with phone reach): our record id ↔ Google event id, last pushed hash.
- `blocks`: item or step, start, end, status (`planned` | `done` | `missed` | `cancelled`),
  `reviewed_at` (set once the 明天 panel has asked about it).
- `drafts`: kind (`item` | `timetable` | `split`), payload JSON, source, status — capture and
  split results awaiting the student's confirmation.
- `previews`: summary, changes JSON, base calendar revision, conflicts JSON, status
  (`pending` | `applied` | `cancelled` | `stale`), created by (agent session id).
- `calendar_revision`: monotonically increasing counter bumped by every write that affects
  blocks, sessions, commitments or imported events.
- `ai_usage`: call kind, tokens (cache hit/miss, output), latency, error.

## 7. Planner tools for the agent (MCP)

Served by the Next server; dsh sees them as `mcp__planner__<name>`. Inputs validated with zod;
times are ISO-8601 with offset.

| Tool                | Purpose                                                                | Effect       |
| ------------------- | ---------------------------------------------------------------------- | ------------ |
| `get_today`         | date, time zone, semester week                                         | read         |
| `get_week`          | classes, commitments, imported events, blocks for a range (≤ 14 days)  | read         |
| `list_inbox`        | open items with steps, filter by course/kind                           | read         |
| `get_item`          | one item with steps and blocks                                         | read         |
| `find_free_slots`   | free intervals of at least N minutes, flagged after an item's deadline | read         |
| `create_item_draft` | new item card for the student to confirm                               | draft        |
| `split_item_draft`  | 2–8 steps with minutes for an item                                     | draft        |
| `complete_step`     | mark a step done (progress only)                                       | progress     |
| `propose_changes`   | add / move / remove blocks; returns preview id and conflicts           | preview only |

There is no apply tool. Applying a preview re-checks the base revision (stale → re-validate and
show the conflicts again) and runs as one transaction.

## 8. Agent (embedded dsh web)

- **Profile patch** (`planner.patch.yml`, read-only in app resources): model `deepseek-flash`;
  DeepSeek Search/Fetch APIs for `web_search`/`web_fetch`; insert `dsh-mcp-client` for the
  planner server (`failOnStartupError: true`); system prompt prefix describing the planner tools
  and the preview rule; plugin manager and account/branding rows disabled. Built-in file,
  shell, skill, todo and plan tools stay on; subagents (and `workflow`, which needs them),
  schedule and the plugin manager are off for the trial (owner decision 2026-11-09, ADR 0008).
- **Sandbox and approvals (Claude Code-like defaults)**: `workspace-write` in the workspace
  folder `文件\學習排程工作區`, which the app creates on first open (the student does not choose
  it); shell commands and writes outside the workspace ask for approval before running;
  **writes inside the workspace run without asking** (owner decision 2026-11-09, ADR 0008), as
  do reads and web search/fetch. The one exception: a write to a file dsh loads as
  instructions or skills (`AGENTS.md`, `CLAUDE.md`, anything under `.dsh` or `.agents`) asks,
  inside the workspace too. Approvals are one-shot (允許一次), except that an ordinary write
  outside the workspace also offers 這次對話都允許 for that one path, in that session. The
  session allow is gated twice: the planner-gate plugin offers it only for that kind of ask,
  and the approval dialog shows the button only for it. It is never offered for commands,
  escalations, the app's own data and code, or files dsh loads.
- **Privacy notice on first open** (zh-Hant): dsh's Windows sandbox restricts writes only; the
  agent can read any file the user can read and can use the network, so content from the web
  could steer it. The API key is not exposed to it (see §5). The student acknowledges before the
  tab opens.
- **Hide dsh's own configuration screens** (model, provider, account, plugin manager) through
  the profile where possible, so settings live only in our UI; the spike confirms which can be
  hidden.
- **zh-TW language pack**: a dsh client plugin registering `zh-TW` with fallback to `zh`,
  translating every namespace visible in the trial screens; untranslated strings fall back to
  Simplified Chinese.
- **Preview card: dropped** (owner decision 2026-11-09, ADR 0008). The main window always
  shows a banner when a new pending preview appears, and that banner is the path to the preview
  panel; dsh folds its tool rows after each turn anyway.
- **Version pinning**: dsh runtime built from a lockfile at a fixed version and shipped
  pre-installed; upgrades only after a smoke suite (boot, tool list contains the planner tools,
  a mock-model turn calling `get_today`, preview round-trip).

## 9. Direct AI calls (capture, split)

- A thin `fetch` client, not the Vercel AI SDK (the SDK rewrites the system prompt, so the
  measured prompt would no longer be the one sent; ADR 0004). Each call is `POST
/chat/completions` on `deepseek-flash` with body `{ model, messages, response_format:
{ type: "json_object" }, thinking: { type: "disabled" } }`. Thinking is disabled: it did not
  improve accuracy and cost about 4x. Output is validated by zod, with one retry that returns the
  validation errors, and a 20 s per-attempt timeout.
- Images (screenshots) go to the model directly as `image_url` data URLs (vision is documented
  for `deepseek-flash`). PDFs are deferred until they can share one text extractor with the
  agent's `extract_text`.
- Every returned string passes OpenCC Simplified→Traditional (Taiwan) conversion (s2twp). The
  zh-Hant check also covers mainland vocabulary, not only characters.
- The model returns date phrases, not dates (`date`, `weekOffset`+`weekday`, `week`+`weekday` or
  `dayOffset`, with an optional `time`). Code resolves them against today and the semester
  start and shows them resolved in the card. Relative phrases from a screenshot are always
  marked 「請確認日期」, decided in code from the phrase type, or the model's `dateUncertain`
  flag, image input only (the flag adds recall; the spike saw no false flags on 180 synthetic
  outputs).
- Date conventions: a date without a time means 23:59 local; a bare 「第 N 週」 means that
  week's Sunday; exams and events are due at their start; a correction replaces the earlier
  date. For a cancelled class the model returns `cancelsClass: true` with the date, and code sets
  the due to that course's session start from the timetable.
- Prompt v3 rules: teacher tips, examples and explanations are not items unless they ask for
  something by a time; if no course is named and more than one fits, course is null; titles
  keep the source language; form hand-ins count as `assignment`; time ranges go into notes.

## 10. Error handling (messages in zh-Hant)

| Situation                                 | Behaviour                                                                                                                   |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| No / invalid API key                      | Capture and agent show a link to settings; everything else works.                                                           |
| Network, timeout, 429, 5xx (direct call)  | Up to 2 retries with backoff, then a retry button; the student's input is kept.                                             |
| Invalid model JSON after retry            | 「AI 回應格式有誤」 with retry; input kept.                                                                                 |
| dsh exits or does not print its URL       | Agent tab shows status and 「重新啟動」; automatic restart with backoff (max 3). Capture, split and arranging keep working. |
| Google push fails / token revoked (later) | Keep local data; mark records unsynced; banner with 「重新連結 Google」; retry later.                                       |
| Stale preview                             | Re-validate against the current calendar; show new conflicts; never apply silently.                                         |
| .ics invalid or URL unreachable           | Keep previous imported events; show the error with the source label.                                                        |
| Migration failure                         | Do not open the main UI; show the error and the DB/backup paths.                                                            |

## 11. Testing

| Layer               | What                                                                                                    | Tooling                        |
| ------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `slots`             | Free-interval and validation properties on random calendars; worked examples.                           | Vitest + fast-check            |
| `calendar`          | Occurrence expansion, skips, semester bounds; .ics round trip with fixtures.                            | Vitest                         |
| `capture`, `ai`     | Prompt → schema with recorded responses; retry paths; date resolution; OpenCC.                          | Vitest + stubbed `fetch`       |
| `previews`, `mcp`   | Tool contracts, stale-revision handling, apply transaction.                                             | Vitest (MCP client in-process) |
| UI                  | Inbox, drag shading messages, 明天 panel, preview panel.                                                | Vitest + Testing Library       |
| Web E2E             | capture → inbox → drag → done; preview apply/cancel (mock model, seeded preview).                       | Playwright (existing setup)    |
| Desktop smoke       | Packaged app starts; Next answers only with token; dsh UI loads; planner tools listed.                  | Playwright `_electron`         |
| dsh contract        | Mock Messages server records dsh's tool list and drives a turn that calls planner tools.                | `pnpm desktop:contract`, local |
| Model eval (manual) | Live key: 30 capture inputs, 20 split inputs, 10 agent requests; accuracy, zh-Hant rate, latency, cost. | `pnpm eval`, not in CI         |

## 12. Delivery milestones

0. **Live spike** (needs the owner's API key): capture accuracy and latency (text and image
   separately), split quality in zh-TW, screenshot timetables, cost per call; dsh web booting on
   Windows with the planner MCP row, the model proxy, workspace sandbox and approval defaults;
   which dsh config screens can be hidden; whether dsh can produce .docx/.pptx deliverables
   (built-in tools or a skill) and what to add if not; opening a session with prefilled context; feasibility of the preview card bridge (the card was later dropped, ADR 0008) and a
   session-scoped allow. Findings → ADR 0004 (capture and split) and ADR 0005 (dsh).
1. **Desktop shell**: Electron, Next standalone in a utility process, token gate, safeStorage,
   unsigned NSIS installer, desktop smoke test.
2. **Data and calendar**: schema, courses/sessions/commitments, items/steps, week view and
   inbox, .ics import (busy and deadline roles) and export.
3. **Arrange**: `slots`, drag-to-arrange with shading, blocks, 明天 panel and overdue handling.
4. **Direct AI**: `AiRuntime`, capture box, split, zh-Hant enforcement.
5. **Planner MCP and previews**: tools, preview panel, apply transaction.
6. **Agent tab**: dsh runtime packaging, model proxy, profile patch, embedding, privacy notice,
   zh-TW language pack, contract test (the preview card was dropped, ADR 0008; the main-window
   banner leads to previews).
7. **Phone reach**: moved out of the MVP (see §4 Later).
8. **Trial**: installer to 3+ classmates, feedback round, product-critic review.

Milestones 1–3 need no API key. 2 and 3's `slots` module can proceed in parallel with 1.

## 13. Open questions (owner)

- Final product name and icon (before the trial).
- Resolved: each classmate uses their own DeepSeek key (ADR 0006); the embedded dsh UI's
  branding row is disabled (ADR 0008). The Google Cloud project question returns with phone
  reach.
