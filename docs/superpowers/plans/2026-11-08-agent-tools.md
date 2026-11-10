# Agent Tools Implementation Plan

> **Status:** executed and merged to `main`; kept as a record. The unticked boxes below are not
> open work.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** give the coming agent a safe way into the planner:

- a planner MCP server with the spec §7 tools;
- change previews that are stored, re-validated, and applied only by the student;
- a preview panel that shows the changes on the week grid.

The plan finishes with the G0 agent test (criterion 5) re-run against these real tools.

**Architecture:**

- **Previews.** A `previews` module (`src/server/previews/`) stores one pending change set at a
  time, with the calendar revision it was based on. It validates the set as a whole and applies
  it in one transaction only after the student acknowledges any conflict.
- **MCP server.** A hand-rolled, stateless MCP Streamable-HTTP endpoint at `POST /mcp` (a Route
  Handler speaking JSON-RPC, the transport dsh's MCP client accepted in both spikes), guarded by
  a per-launch Bearer token.
- **Tool contract.** Tool names, input names and output shapes follow the G0 stub the agent
  scored 30/30 against. Each tool is a pure function over the DB with a zod input schema.
- **Main window.** It polls for a pending preview, shows a banner, and opens the panel. The panel
  draws the changes as ghost blocks on the week grid, with 套用 / 取消.
- **Adjusting a preview.** The student tells the agent in chat; the agent proposes again, and the
  new preview replaces the old one.

dsh itself (runtime, proxy, embedding, approvals, language pack) is the next plan, agent-tab.

**Tech Stack:** Next.js 16 Route Handlers and Server Actions, Drizzle + better-sqlite3, zod 4
(`z.toJSONSchema`), Vitest + Testing Library, Playwright. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-04-student-planner-design.md`. Read:

- §3 (moments of use);
- §4, criteria 4 and 5;
- §6 (`previews`, `calendar_revision`);
- §7 (tools);
- §10 (stale preview);
- §11 (`previews`, `mcp`, web E2E);
- §12, milestone 5.

Decisions: ADR 0004 (G0 method), ADR 0005 (G0 result), ADR 0006 (token gate, desktop env).
Contract reference: the frozen G0 set in `.superpowers/spike/dsh-gate/` (copied into the repo in
Task 3).

## Global Constraints

- **Dependencies.** No new ones. No MCP SDK: the transport is hand-rolled (Task 2).
- **Times.** Tool inputs and outputs are ISO-8601 with an offset (`2026-11-12T14:00:00+08:00`).
  The DB stores UTC ISO strings. Durations are minutes. The time zone is `appTimeZone()`.
- **The agent never changes the calendar.**
  - `propose_changes` only writes a `previews` row.
  - Drafts follow the existing draft rules.
  - `complete_step` only changes a step's status.
  - Only applying a preview bumps `calendar_revision`.
- **Errors in the agent's own input** (malformed or impossible changes) come back as MCP
  `isError` results, and no row is written. **Conflicts with the calendar** are part of a stored
  preview, which the student sees.
- **Conflicts block applying.** A preview with conflicts is never applied unless the student
  acknowledged exactly the conflicts shown (criterion 4, enforced by tests).
- **Stale previews are re-checked.** A preview whose base revision is outdated is re-validated
  first and never applied silently (§10).
- **One pending preview at a time.** A new proposal marks any older pending one `stale`.
- **Validation and copy.** Every MCP input is validated with zod. Tool error text is zh-Hant,
  reusing existing copy where it exists (`找不到這個項目`, `找不到這個時段`).
- **The `/mcp` endpoint.**
  - It exists only when `PLANNER_MCP_TOKEN` is set; otherwise it returns 404. Web dev and e2e are
    unchanged unless a test sets it.
  - It requires `Authorization: Bearer <PLANNER_MCP_TOKEN>`, compared with
    `crypto.timingSafeEqual`.
  - The launch gate exempts `/mcp` from `x-planner-token` but still requires the exact Host.
- **Language.** Student-visible strings are zh-Hant-TW. Code, comments and docs are English.
- **Existing gates stay green unchanged:** `pnpm test`, `pnpm test:e2e`, `pnpm test:desktop`,
  `pnpm eval`.

## Review Focus

1. **The calendar changed after the proposal.** The student drags a block, then applies the
   preview. The apply re-validates, shows the new conflicts or the missing blocks, and changes
   nothing until the student confirms again. Test: Task 1.
2. **One change set whose changes interact.** Examples: move A into B's old slot while B moves
   away; two adds that clash with each other. The set is judged as a whole. Test: Task 1.
3. **The agent retries after seeing conflicts.** Each retry replaces the previous pending
   preview, so the student never faces two overlapping sets. Tests: Task 1 and Task 5.
4. **A malformed or hostile MCP call.** Examples: a wrong token, a batch request, huge arrays, an
   unknown tool, another item's step, a time without an offset, start after end, the same block
   twice. Each gets a clean JSON-RPC or tool error and writes nothing. Tests: Task 2 and Task 4.
5. **The preview touches weeks other than the one on screen.** Opening the panel jumps to the
   first changed week. Ghosts render in every week the student navigates to while the panel is
   open. Test: Task 5.

---

### Task 1: The `previews` table and domain module

**Files:**

- Create: `src/server/previews/previews.ts` and its test,
  `src/server/previews/validation.ts` (zod change-set schema), `src/server/previews/rows.ts` and
  its test, `drizzle/0003_*.sql` (generated)
- Modify: `src/server/db/schema.ts`, `src/lib/slots.ts` and its test (add
  `checkCandidateAll`)

**Interfaces:**

- **Table.** `previews`: `id` (ulid), `summary`, `changes` (JSON), `baseRevision` (int),
  `conflicts` (JSON), `status` (`pending|applied|cancelled|stale`), `createdAt`, `decidedAt`
  (nullable).
- **`type Change`.**
  - `{ op: "add"; itemId: string; stepId?: string; start: string; end: string }`
  - `{ op: "move"; blockId: string; start: string; end: string }`
  - `{ op: "remove"; blockId: string }`
- **`checkCandidateAll(c, ctx)`** in `src/lib/slots.ts`.
  - It takes the same `ctx` as `checkCandidate`, plus `now`.
  - It returns `Reason[]`, where
    `type Reason = { status: "in_the_past" | "after_deadline" | "clash" | "outside_window" |
"crosses_midnight"; message: string; with?: { kind: Busy["kind"]; id: string; title: string } }`.
  - It returns every reason, not only the top one, with one `clash` reason per busy interval hit.
  - Messages are zh-Hant and reuse `describeCheck` wording.
  - `checkCandidate` stays unchanged.
- **`type Conflict = { index: number; reasons: Reason[] }`.** At apply time a change may also get
  `{ status: "missing", message: "這個時段已經不存在" }` (or the item or step equivalent).
- **`class ChangeError extends Error`.** Thrown for the agent's own mistakes; never stored:
  - an unknown item, step or block id;
  - a step that belongs to another item;
  - end ≤ start;
  - the same `blockId` in two changes;
  - moving or removing a block whose status is not `planned`;
  - adding a block to an item that is not open, or to a step that is not `todo`.

  Messages are zh-Hant.

- **`validateChanges(db, changes: Change[], tz: string, now: number): Conflict[]`.**
  - Whole-set check. Busy times are the current calendar, minus the blocks being moved or
    removed, plus every added or moved block from the set (each change is checked against the
    others too).
  - Only changes that have reasons are listed.
- **`createPreview(db, input: { summary: string; changes: Change[] }, tz, now): { previewId: string; conflicts: Conflict[] }`.**
  - It throws `ChangeError` before writing anything.
  - In one transaction it marks every older pending preview `stale` and stores the new one as
    pending, with the current revision.
  - It does not bump the revision.
- **`getPreview(db, id)`** and **`currentPreview(db)`**: the single pending preview, or null.
- **`applyPreview(db, input: { previewId: string; acknowledged: string | null }, tz, now): ApplyResult`.**
  - `type ApplyResult = { ok: true } | { ok: false; error: string; conflicts?: Conflict[]; needsAck?: string }`.
  - It re-validates against the current calendar every time, so a missing target becomes a
    `missing` conflict.
- **`ackToken(conflicts: Conflict[]): string`**: sha256 hex of the canonical JSON; `""` for none.
- **`cancelPreview(db, id, now): ActionResult`.**
- **`previewRows(db, preview, tz): PreviewRow[]`**, where
  `type PreviewRow = { index: number; op: "add" | "move" | "remove"; title: string; fromText?: string; toText?: string; from?: { start: string; end: string }; to?: { start: string; end: string }; reasons: Reason[] }`.
  - `fromText` and `toText` are zh-Hant text like `11/14（六）09:30–10:30`.
  - Labels are `新增`, `移動`, `刪除`.
  - The rows are shared by the panel (Task 5) and the `propose_changes` result (Task 4), which the
    agent-tab preview card renders.
- **Copy.**
  - `ALREADY_DECIDED = "這份變更已經處理過了"`
  - `REPLACED = "這份變更已被新的提議取代"`
  - `CONFLICTS_CHANGED = "行事曆已經變動，請重新確認衝突"`

- [ ] **Step 1: Write failing tests** (in-memory DB, existing test helpers):
  - **`checkCandidateAll`.** A candidate that is both after the deadline and clashing returns
    both reasons. A candidate clashing with two blocks returns two `clash` reasons, each with
    `with`. A candidate starting before `now` returns `in_the_past`. An ok candidate returns `[]`.
  - **`createPreview` storage.** It stores `pending` with `baseRevision` equal to the current
    revision, does not bump the revision, and leaves blocks unchanged. A second `createPreview`
    marks the first `stale` (Review Focus 3).
  - **`createPreview` rejects bad input.** Each `ChangeError` case throws and writes no row,
    including a duplicate `blockId` and moving a `done` block.
  - **Whole-set validation (Review Focus 2).**
    - A swap where A moves into B's slot while B moves to a free slot has no conflict.
    - Two overlapping adds give a `clash` on the later index, with `with` pointing at the earlier
      change.
    - A remove frees its slot for an add in the same set.
  - **Applying.**
    - With no conflicts and `acknowledged: ""`, the blocks are inserted, moved and deleted in one
      transaction, the revision is bumped exactly once, and the status becomes `applied`.
    - With conflicts and `acknowledged: null`, it returns `{ ok:false, needsAck, conflicts }` and
      changes nothing.
    - With the matching token it applies. With a different token it refuses with
      `CONFLICTS_CHANGED`.
  - **Stale (Review Focus 1).**
    - After `createPreview` the student moves a block. Apply re-validates, the conflicts differ,
      so it refuses with the new `needsAck` and changes nothing. Applying with the new token
      succeeds.
    - A target block deleted after proposing gives a `missing` conflict.
  - **Decided and replaced previews.** Apply or cancel on a decided preview returns
    `ALREADY_DECIDED`. On a `stale` one it returns `REPLACED`. Two concurrent applies can't both
    succeed (an atomic `UPDATE … WHERE status='pending'` guard, as `markDraft` does). A failed
    write mid-apply rolls back the whole set.
  - **`previewRows`.** It returns exact zh text for an add, a move and a remove, across a week
    boundary.
- [ ] **Step 2: Run** `pnpm exec vitest run src/server/previews src/lib/slots.test.ts`. Expected:
      FAIL.
- [ ] **Step 3: Implement.**
  - Write the schema, then run `pnpm db:generate` and check the SQL.
  - Then write `slots.ts` `checkCandidateAll`, `validation.ts`, `previews.ts` and `rows.ts`.
  - Load every Monday a change set touches through `getWeek`.
  - Don't copy `validateSlot` from `blocks.ts`; reuse or extract a helper, and say which in the
    report.
  - zod limits: 1–20 changes, a summary of 1–200 characters, ids of 1–40 characters.
- [ ] **Step 4: Run** the tests (PASS) and `pnpm check`.
- [ ] **Step 5: Commit** `feat: store and apply agent change previews`.

### Task 2: The `/mcp` endpoint (transport, token, `get_today`)

Read the Route Handler guide in `node_modules/next/dist/docs/` first. The transport to copy is
`.superpowers/spike/dsh-gate/planner-mcp.mjs`: stateless, JSON responses, no SSE stream.

**Files:**

- Create: `src/server/mcp/protocol.ts` and its test, `src/server/mcp/tools.ts` (registry),
  `src/server/mcp/tools/today.ts` and its test, `src/app/mcp/route.ts`
- Modify: `src/server/http/launch-gate.ts` and its test (`/mcp` exemption),
  `desktop/src/server-env.ts` and its test (pass `PLANNER_MCP_TOKEN`), `desktop/src/server-host.ts`
  (generate a per-launch MCP token, add it to log redaction, expose it on the handle as
  `mcpToken` for the agent plan)

**Interfaces:**

- **`type Tool<I>`**: `{ name: string; description: string; input: z.ZodType<I>; run(db: Db, input: I, ctx: { tz: string; now: number }): unknown }`.
  `run` throws `ToolError(message)` (or `ChangeError`) for expected failures.
- **`handleMcp(body: unknown, deps: { db: Db; tz: string; now: number; tools: Tool<unknown>[] }): object | null`**:
  the JSON-RPC response, or null for a notification (HTTP 202).
- **The route.**
  - `POST /mcp` → 200 JSON. `GET` → 405 with `Allow: POST`. `DELETE` → 200.
  - Token unset → 404. A wrong or missing Bearer → 401.
  - A body over 256 KB → 413.
- **`get_today`** returns the stub's fields from the DB:
  - `date`, `weekday`, `now` (ISO with offset), `timeZone`;
  - `semesterWeek`, plus the semester start and end;
  - today's study window.

  Use the stub's field names.

- [ ] **Step 1: Write failing tests:**
  - **`initialize`** echoes the client's `protocolVersion` (default `2025-06-18`) and returns
    `capabilities: { tools: { listChanged: false } }`, `serverInfo: { name: "planner", version }`,
    and the stub's English `instructions` sentence.
  - **Other methods.**
    - `ping` → `{}`.
    - `tools/list` → every registered tool, with `inputSchema` from `z.toJSONSchema`.
    - An unknown method → `-32601`.
    - Invalid JSON → `-32700`; a non-object → `-32600`; a JSON-RPC batch (array) → `-32600`.
  - **`tools/call` errors.**
    - An unknown tool → `isError: true` with `找不到這個工具`.
    - Invalid arguments → `isError` with the zod messages joined.
    - A `ToolError` or `ChangeError` → `isError` with its message.
    - Any other throw → `isError` with `工具執行失敗`, logged without the arguments.
  - **`tools/call` results** are `{ content: [{ type: "text", text: JSON.stringify(result) }] }`.
  - **The route.** Token unset → 404; wrong Bearer → 401; right Bearer → 200; GET → 405.
  - **The launch gate.** `/mcp` with the right host and no `x-planner-token` is allowed; with a
    wrong host it is denied.
  - **`serverEnv`** includes `PLANNER_MCP_TOKEN` only when it is given.
  - **`get_today`**, with a fixed `now` and a seeded semester, returns the exact fields.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The route reads `process.env.PLANNER_MCP_TOKEN` on every request.
- [ ] **Step 4: Run** the tests, `pnpm check`, `pnpm test:e2e` (8/8), and real `curl` calls
      (`initialize`, `tools/list`, `tools/call get_today`) against `pnpm dev` started with a test
      token. Put the output in the report.
- [ ] **Step 5: Commit** `feat: serve the planner mcp endpoint`.

### Task 3: The G0 contract and the read tools

**Files:**

- Create:
  - `eval/agent/`, holding copies of the frozen G0 set from `.superpowers/spike/dsh-gate/`:
    `seed.json`, `requests.json`, `expected.json`, `check.mjs`, `persona.md`, and the stub as
    `reference-stub.mjs`.
  - `eval/agent/README.md`: provenance, the sha256 values from `FROZEN.md`, and "do not edit".
  - `src/server/mcp/iso.ts` and its test.
  - `src/server/mcp/tools/{week,inbox,item,free-slots}.ts` and their tests.
- Modify: `.prettierignore` / `eslint.config.mjs` only if the copied files need excluding.

**Interfaces:**

- **The contract.** Tool names, input property names and output field names match
  `eval/agent/reference-stub.mjs`, including:
  - `get_week`'s input and its day-grouped output with weekday names;
  - `list_inbox`'s separate planned and done minutes;
  - the stub's estimate field name.

  The data comes from our DB instead of `seed.json`. Where the stub differs from spec §7, the
  stub wins: G0 validated it. List every such difference in the report.

- **`iso.ts`.** `toIso(ms, tz)` returns the `+08:00` form. `parseIso(s)` rejects strings without
  an offset: `時間需包含時區，例如 +08:00`.
- **`get_item`** also returns `notes` and the course name. 「用 AI 做」 builds its first message
  from them.
- **`find_free_slots`.**
  - It never returns time before `now`: it clamps the range start to `now`.
  - It caps the range at 14 days: `查詢範圍最多 14 天`.
  - It flags slots after the item's due when `itemId` is given.
- **Skipped classes** appear with `skipped: true` and are not busy.

- [ ] **Step 1: Copy the G0 set.** Then write failing tests:
  - **Each read tool** returns exactly the expected output for a small seeded week.
  - **Shape parity.** Load `eval/agent/seed.json` into an in-memory DB through a test helper
    (`seedFromG0(db, seed)`, in `src/server/mcp/test-seed.ts`). Each read tool's output for "now"
    has the same top-level keys and field names as `reference-stub.mjs` produces for the same
    call. Import the stub's tool functions directly, if they're importable, or compare against
    captured fixtures.
  - **Ranges.** A range across two weeks. A skipped class. `find_free_slots` with a start in the
    past. More than 14 days. `parseIso` without an offset.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement and register.** Descriptions are English product text. They may follow
      the stub's descriptions, and they say nothing about tests.
- [ ] **Step 4: Run** the tests and `pnpm check`.
- [ ] **Step 5: Commit** `test: add the frozen g0 agent set` and `feat: add the planner read tools`.

### Task 4: Write tools

**Files:**

- Create: `src/server/mcp/tools/{item-draft,split-draft,complete-step,propose}.ts` and their
  tests
- Modify:
  - `src/server/db/schema.ts`: `DraftSource` gains `{ agent: true }`. This is a TS-level type, so
    no migration is needed; confirm with `pnpm db:generate`.
  - The draft card: it shows `來源：隨時問` for an agent source, with no 原文 link.

**Interfaces** (input names follow the stub):

- **`create_item_draft`** creates an `item` draft holding one `ItemCard`, source
  `{ agent: true }`.
  - The course resolves as in `list_inbox`, otherwise null.
  - `needsConfirm` is true when a due date is given.
  - It returns `{ draftId }`.
  - Limits: title 1–120 characters, notes ≤ 2000 characters, estimate 5–1440 minutes.
- **`split_item_draft`** creates a `split` draft through the function the split route uses. A
  pending split draft for the same item is replaced, and the result says so. Limits: 2–8 steps,
  titles 1–80 characters, 5–600 minutes each.
- **`complete_step`** calls `setStepStatus(db, stepId, "done")`. It touches no blocks and returns
  `{ ok: true, stepId }`.
- **`propose_changes`** calls `createPreview` and returns
  `{ previewId, status: "pending", conflicts, rows: previewRows(...) }`.
  - A `ChangeError` becomes `isError`.
  - The description says plainly: it never applies anything; the student reviews it in the
    planner; a new proposal replaces the previous one; if `conflicts` is not empty, propose again
    without them unless a conflict is unavoidable, and then say why.

- [ ] **Step 1: Write failing tests:**
  - Each tool's success path and the resulting DB state.
  - `propose_changes` writes one `previews` row, makes an older pending preview `stale`, leaves
    the revision and blocks unchanged, and returns `rows`.
  - `complete_step` leaves the revision and blocks unchanged.
  - Every `ChangeError` case reaches the agent as `isError`, with no row written.
  - Limits: 21 changes; 9 steps.
  - The draft card renders `來源：隨時問`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement and register.**
- [ ] **Step 4: Run** the tests and `pnpm check`.
- [ ] **Step 5: Commit** `feat: add the planner write tools`.

### Task 5: Preview banner, panel and ghosts

**Files:**

- Create:
  - `src/components/planner/preview-panel.tsx` (client) and its test.
  - `src/components/planner/preview-banner.tsx` (client) and its test.
  - `src/app/actions/previews.ts`: `applyPreviewAction` and `cancelPreviewAction`, validated with
    zod.
  - `src/app/api/previews/current/route.ts`: GET → `{ id: string | null }`, used for polling.
- Modify:
  - `src/components/planner/planner-data.tsx`: load `currentPreview` with its `previewRows` and
    `ackToken`, and read `?preview=<id>`.
  - `src/components/planner/planner-shell.tsx` and `week-grid.tsx`: ghost blocks for the open
    preview.

**Interfaces:**

- **Polling.** The banner polls `/api/previews/current` every 5 s while
  `document.visibilityState === "visible"`, stops while the window is hidden, and calls
  `router.refresh()` when the id changes.
- **Banner.** Copy: `隨時問提出了 {n} 項行事曆變更`. Button: `查看`.
- **Opening the panel.**
  - `查看`, or the URL `/?preview=<id>`, opens the panel. The agent-tab card's
    「在行事曆中查看」 uses this URL.
  - It navigates to the week of the first change.
- **Ghost blocks.** While the panel is open, the week grid draws each change as a ghost, using
  the grid's existing ghost style:
  - adds: a ghost at the new time;
  - moves: a dashed outline at the old time plus a ghost at the new time;
  - removes: the existing block struck through.

  A ghost with reasons is red, and its title shows the first reason. Ghosts appear in whichever
  week is on screen.

- **Panel contents.**
  - The title is the preview's `summary`.
  - It lists the rows (`新增`, `移動`, `刪除`, with the zh time text); each row's reasons appear
    in red.
  - When there are conflicts, `套用` stays disabled until the box `我知道有衝突，仍要套用` is
    ticked.
  - Buttons: `套用`, `取消`. A hint line: `想調整？直接在隨時問告訴它，例如「週六那段不要」。`
  - Errors appear inline.
- **After apply or cancel.** The panel calls `router.refresh()` and closes on success. A
  `needsAck` result re-renders the new conflicts and unticks the box.

- [ ] **Step 1: Write failing tests:**
  - **Banner.** It shows the count, and is hidden when there is no preview. Polling refreshes
    when the id changes (fake timers, fake fetch). It doesn't poll while hidden.
  - **Panel.**
    - `套用` is disabled while conflicts are unacknowledged, and enabled when there are none or
      once they are acknowledged.
    - `套用` sends the token shown.
    - A `needsAck` reply re-renders the new conflicts and unticks the box.
    - `取消` calls cancel.
    - The hint line is present.
  - **Week grid.** It renders an add, a move (old outline plus new ghost) and a remove (struck
    through). A conflicting ghost is red. Navigating to another week still shows that week's
    ghosts (Review Focus 5).
  - **`?preview=<id>`** opens the panel, and the page lands on the first changed week.
  - **Actions.** Invalid input → `輸入無效`. Valid input calls the domain functions.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Server Components by default. `"use client"` only on the banner, the panel, and whatever
    already is client in the grid.
  - Match the existing check-in panel's look.
- [ ] **Step 4: Run** the tests and `pnpm check`, then look at it in the browser pane.
  - Seed a preview with a `curl` call to `/mcp`, with the dev server started with a test
    `PLANNER_MCP_TOKEN`.
  - Check at desktop width and at 375 px, with screenshots in the report.
- [ ] **Step 5: Commit** `feat: review agent previews on the week grid`.

### Task 6: E2E, desktop wiring check and ADR

**Files:**

- Create: `e2e/previews.spec.ts`, `docs/adr/0007-planner-mcp-and-previews.md`
- Modify: `playwright.config.ts` (webServer env `PLANNER_MCP_TOKEN: "e2e-mcp-token"`),
  `e2e-desktop/smoke.spec.ts`

- [ ] **Step 1: Write `previews.spec.ts`.** Seed through `POST /mcp` `propose_changes` with the
      token and a seeded item, then cover:
  1. **No conflicts.** The banner appears. `查看` shows the ghost on the grid. `套用` makes it a
     real block.
  2. **Conflicts.** `套用` stays disabled until the box is ticked, then it applies.
  3. **Stale.** Seed, move the target block with the existing drag, then press `套用`. The new
     conflicts show, and nothing changes until they are acknowledged again.
  4. **Replace.** A second proposal replaces the first, and the banner shows the new count.
  5. **Cancel.** `取消` removes the banner and the ghosts.
  6. **Token.** `/mcp` without the Bearer → 401.
- [ ] **Step 2: Run** `pnpm test:e2e`. Expected: all pass (8 existing plus the new ones).
- [ ] **Step 3: Desktop smoke.**
  - Add an assertion: the packaged server answers `POST /mcp` `initialize` with the MCP token from
    `__plannerTest`, and returns 401 without it.
  - Extend the secret scan to the MCP token.
  - Run `pnpm desktop:package && pnpm test:desktop`.
- [ ] **Step 4: Write ADR 0007**, covering:
  - the hand-rolled stateless MCP transport, and why not the SDK;
  - the token and Host rules;
  - G0-stub parity as the tool contract;
  - whole-set validation, and agent input errors versus calendar conflicts;
  - the acknowledgement token;
  - one pending preview, replaced by the next;
  - "adjust" means asking the agent again;
  - ghosts on the grid;
  - polling, not push.
- [ ] **Step 5: Run** the full gate (`pnpm check`, `pnpm build`, `pnpm test:e2e`,
      `pnpm test:desktop`) and record the output.
- [ ] **Step 6: Commit** `test: cover preview apply and cancel end to end`, then
      `docs: record the planner mcp and preview decisions`.

### Task 7: G0 re-run against the real tools (criterion 5)

This is a live run that uses the owner's key through the spike proxy, with a cap of US$0.50. It
runs outside the repo's test suite.

**Files:**

- Create: `eval/agent/load-seed.mjs`, which writes `eval/agent/seed.json` into a fresh SQLite
  file through the app's `openDb`. Use a tiny entry built with the existing tooling, or run it
  through `pnpm exec tsx` only if tsx is already present; otherwise compile with
  `node --experimental-strip-types`. Also create `eval/agent/README.md` run instructions and
  `docs/adr/0007-…`, where the results are appended.

- [ ] **Step 1: Prepare.**
  1. Start `pnpm build` output (`node .next/standalone/server.js`, or `pnpm start`) with
     `PLANNER_DB_PATH=<the seeded file>` and a test `PLANNER_MCP_TOKEN`.
  2. Fix "now" to 2026-11-12T14:00+08:00 with a test-only env override, `PLANNER_FAKE_NOW`. It is
     honoured only when `NODE_ENV !== "production"` or `PLANNER_EVAL=1`, never in the packaged
     app. Add a unit test that it is ignored without those.
  3. Point the gate spike's harness at it (`.superpowers/spike/dsh-gate/run-g0.mjs`,
     `score-g0.mjs`): dsh `0.2.2-rc.1` by native path, persona from `eval/agent/persona.md`, the
     MCP row with the Bearer header, and the proxy with `CAP_USD=0.50` started only as
     `node --env-file=.env.local <proxy>` (never read or print the key).
- [ ] **Step 2: Run** 10 requests × 3 runs and score with the frozen `check.mjs`, plus the r01
      correction from ADR 0005.
- [ ] **Step 3: Gate.** Pass means at least 8 of 10 requests pass on a majority of runs (frozen or
      corrected). Report per-request results, cost and the language counts as in ADR 0005.
  - If it fails, report which tool shape or message caused each failing run, and **stop**: the
    controller decides before agent-tab.
- [ ] **Step 4:** Append the result to ADR 0007. Commit `docs: record the g0 re-run on the real
planner tools`.

---

## Out of scope (agent-tab plan)

- The dsh runtime and supervisor, the `/llm` proxy, and the agent tab with its privacy notice.
- The persona, approvals (G2) and documents (G3).
- Exfiltration rules (G4).
- The zh-TW pack and s2twp on agent replies (G5).
- Footprint (G6).
- The preview card in dsh (it renders `propose_changes` `rows` and links to `/?preview=<id>`).
- 「用 AI 做」 (built from `get_item`).
