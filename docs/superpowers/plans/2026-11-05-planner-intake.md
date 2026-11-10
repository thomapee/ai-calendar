# Planner Intake Implementation Plan

> **Status:** executed and merged to `main`; kept as a record. The unticked boxes below are not
> open work.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Obligations arrive without typing and the plan stays honest: import existing calendars (.ics file or subscription URL, e.g. the NTU COOL feed) as busy time or as deadlines, export the plan as .ics, a 明天 check-in that resolves overdue blocks once, block resize, single-class skips, item editing, and the carry-overs from the planner-core review.

**Architecture:** A pure ICS layer (`src/server/ics/parse.ts` on `ical.js`, `src/server/ics/write.ts` hand-written RFC 5545 output) feeds a sources repository that applies a refresh in one transaction: busy sources replace their `imported_events`, deadline sources upsert items keyed by (source, event key) and never delete. `getWeek` adds imported events, so slot checks and drag shading treat them as busy without new code paths. The check-in is a server query plus resolve actions; the UI is a panel in `PlannerShell`. Export is a dynamic route handler.

**Tech Stack:** as planner-core, plus `ical.js` 2.x (MPL-2.0, used unmodified).

**Spec:** [docs/superpowers/specs/2026-11-04-student-planner-design.md](../specs/2026-11-04-student-planner-design.md) — §3 (明天 check-in), §4 (calendar import roles, export, block move/resize, single-occurrence skip), §6 (`calendar_sources`, `imported_events`, item `source` / `edited_fields` / `source_removed`), §10 (import errors). Carry-overs: the "planner-intake" line in [planner-core's Next plans](2026-11-04-planner-core.md#next-plans-not-in-scope-here).

## Global Constraints

- Everything in planner-core's Global Constraints still binds (pnpm only; English code, zh-Hant-TW UI copy; ULIDs; UTC ISO instants with explicit offset; explicit `tz`; Next 16 `connection()` + `<Suspense>`; Conventional Commits; never `--no-verify`).
- New dependency (only this one): `ical.js`. Approved with this plan.
- Imported events are read-only. Deadline sources never delete items: an event that disappears upstream sets `sourceRemoved` (UI 「來源已移除」).
- A refresh never overwrites a field the student edited (`editedFields`).
- Server-enforced placement rule is unchanged: resize goes through `moveBlock` (same gate, same `confirmed` flow).
- Nothing nags: the 明天 panel opens automatically only on the first visit of a local day; each overdue block is asked about exactly once.
- Subscription fetch: `http`, `https` or `webcal` (rewritten to `https`) only; 15 s timeout; 5 MB cap. Uploaded files: 5 MB cap.
- Automatic refresh: URL sources older than 6 h are refreshed when the planner opens and every 6 h while it stays open, plus 立即更新 on demand (deliberate deviation from the spec's "on app start", which in a browser would refetch on every page load).
- Import window: occurrences from today − 7 days to today + 180 days (local); at most 500 occurrences per recurring event.
- Reuse planner-core's conventions: repos take `db` (and `tz` / `now` where time matters) and return `ActionResult` for writes that can miss; actions go through `run`/`runAction` in `src/app/actions/run.ts`; one revision bump per successful write.

## Review Focus

1. A subscription URL that times out, returns HTML or is not a calendar → previous imported events and items are kept, the source shows `lastError` (e.g. 「無法讀取行事曆：連線逾時」); nothing partial is saved. (Task 4 test.)
2. An .ics with a recurring weekly event and a VTIMEZONE (Google Calendar export) → occurrences land at the right Taipei local times, including events defined in another zone. (Task 2 test.)
3. All-day imported events (holidays, 期中考週 markers) → shown in the day header strip, never counted as busy, never block a drop. (Task 5 test.)
4. The same COOL deadline refreshed twice, then the student edits its title, then upstream changes title and due → one item, title kept, due updated with a warning if planned blocks now end after it. (Task 4 and Task 7 tests.)
5. Student away for a week → 明天 lists every overdue block once; 「全部放回待安排」 clears them in one click; closing the panel without answering marks the rest `missed` and they are not asked again. (Task 8 test.)

---

### Task 1: Schema for sources, imported events and item provenance

**Files:**

- Modify: `src/server/db/schema.ts`, `drizzle/` (generated migration), `src/lib/week-types.ts`, `src/lib/slots.ts`
- Test: `src/server/db/client.test.ts`, `src/lib/slots.test.ts`

**Interfaces:**

- Produces:
  - `calendarSources`: `id`, `label` text not null, `kind` enum `ics_file|ics_url`, `role` enum `busy|deadlines`, `url` text null, `lastRefreshed` text null, `lastError` text null, `createdAt` text not null.
  - `importedEvents`: `id`, `sourceId` → calendarSources (cascade), `eventKey` text not null, `title`, `start`, `end` text not null, `allDay` integer boolean not null default false; unique (`sourceId`, `eventKey`).
  - `items` gains `sourceId` → calendarSources (on delete set null), `eventKey` text null, `editedFields` text JSON not null default `"[]"`, `sourceRemoved` integer boolean not null default false; unique (`sourceId`, `eventKey`).
  - `WeekEvent.kind` gains `"imported"`; `WeekEvent` gains optional `allDay?: boolean`. `Busy.kind` gains `"imported"`.
  - `toBusy` keeps imported events except `allDay` ones.
- Consumes: planner-core schema.

- [ ] **Step 1: Failing tests** — `openDb(":memory:")` then: inserting two `importedEvents` with the same (sourceId, eventKey) throws; deleting a source cascades its imported events and sets `items.sourceId` null; a new item has `editedFields === "[]"` and `sourceRemoved === false`. `toBusy` drops an `allDay` imported event and keeps a timed one.
- [ ] **Step 2: Run** → FAIL. **Step 3:** edit schema, `pnpm db:generate` (new migration file, never edit 0000), update types. **Step 4: Run** → PASS; `pnpm check`.
- [ ] **Step 5: Commit** — `feat: add calendar sources, imported events and item provenance`

### Task 2: ICS parsing

**Files:** Create `src/server/ics/parse.ts`; Test `src/server/ics/parse.test.ts`, fixtures `src/server/ics/fixtures/*.ics`; Modify `src/lib/time.test.ts`

**Interfaces:**

- Produces:
  - `type ParsedEvent = { key: string; uid: string; title: string; start: number; end: number; allDay: boolean }` — `key` = `uid` for single events, `` `${uid}#${new Date(occurrenceStart).toISOString()}` `` for recurrence occurrences (incl. RECURRENCE-ID overrides); `title` = SUMMARY trimmed, `（無標題）` when empty; no DTEND/DURATION → `end = start` (all-day: end = next local midnight).
  - `parseIcs(text: string, range: { from: number; to: number }, tz: string): ParsedEvent[]` — throws `IcsError` with message `不是有效的行事曆檔案` on unparseable input or no VCALENDAR; expands RRULE/RDATE/EXDATE within range with `ical.js` (cap 500 per event); skips `STATUS:CANCELLED`; resolves VTIMEZONE and UTC times; floating times are read in `tz`.
  - `class IcsError extends Error`.
- [ ] **Step 1: Failing tests** with fixtures:
  - `google-weekly.ics`: weekly RRULE in `Asia/Taipei` with one EXDATE → occurrences in range at 10:20 local, the excluded date absent, keys unique.
  - `other-zone.ics`: event in `America/Los_Angeles` → correct UTC ms.
  - `cool-deadlines.ics` (Canvas-style: `DTSTART;VALUE=DATE` all-day and timed due events) → `allDay` flags and times right.
  - garbage text → `IcsError('不是有效的行事曆檔案')`.
  - `time.test.ts` carry-over: `utcMsToLocal(localToUtcMs(d, t, "America/New_York"), "America/New_York")` round-trips on both sides of the 2026-11-01 DST change.
- [ ] **Step 2: Run** → FAIL. **Step 3:** `pnpm add ical.js`; implement. **Step 4: Run** → PASS; `pnpm check`.
- [ ] **Step 5: Commit** — `feat: parse ics calendars with recurrence and time zones`

### Task 3: ICS export

**Files:** Create `src/server/ics/write.ts`, `src/server/ics/export.ts`, `src/app/api/export/route.ts`; Test `src/server/ics/write.test.ts`, `src/server/ics/export.test.ts`

**Interfaces:**

- Produces:
  - `type ExportEvent = { uid: string; title: string; start: number; end: number; description?: string }`
  - `buildIcs(events: ExportEvent[], now: number): string` — `VCALENDAR` with `PRODID:-//student-planner//zh-TW`, `VERSION:2.0`, `X-WR-CALNAME:學習排程`; each VEVENT has `UID`, `DTSTAMP` (now), `DTSTART`/`DTEND` in UTC (`YYYYMMDDTHHMMSSZ`), `SUMMARY`; TEXT escaped (`\\`, `\;`, `\,`, newline → `\n`); lines folded at 75 octets (UTF-8 aware, continuation starts with a space); CRLF line endings.
  - `collectExport(db: Db, tz: string, now: number): ExportEvent[]` — class occurrences within the semester (skips excluded) `class-<sessionId>-<date>@student-planner`; commitments from today − 7 to today + 180 days `commit-<id>-<date>@student-planner`; open items with a due `due-<itemId>@student-planner` titled `截止：<title>`, start = end = due; planned and done blocks `block-<id>@student-planner` titled like the week grid. Imported events are not exported.
  - `GET /api/export` → `200 text/calendar; charset=utf-8`, `Content-Disposition: attachment; filename="study-planner.ics"`, body `buildIcs(collectExport(getDb(), appTimeZone(), Date.now()), Date.now())`; `await connection()` first.
- [ ] **Step 1: Failing tests** — escaping and folding of a 100-char Chinese summary (every physical line ≤ 75 octets, unfolding restores it); CRLF; `collectExport` UIDs stable across two calls and the round trip `parseIcs(buildIcs(...))` returns the same titles and instants.
- [ ] **Step 2–4:** RED → implement → GREEN; `pnpm check`, `pnpm build`.
- [ ] **Step 5: Commit** — `feat: export the plan as an ics calendar`

### Task 4: Calendar sources and refresh

**Files:** Create `src/server/ics/sources.ts`, `src/server/ics/fetch.ts`, `src/app/actions/calendar.ts`; Modify `src/server/planner/validation.ts`; Test `src/server/ics/sources.test.ts`, `src/server/ics/fetch.test.ts`

**Interfaces:**

- Consumes: `parseIcs`, `IcsError` (Task 2); schema (Task 1); `createItem` conventions; `bumpRevision`.
- Produces:
  - zod `sourceInput`: `label` 1–40 (`名稱需為 1–40 個字`), `role` `busy|deadlines` (`類型不正確`), exactly one of `url` (http/https/webcal, `網址格式不正確`) or `fileText` (≤ 5 MB, `檔案太大（上限 5 MB）`).
  - `fetchIcs(url: string, fetchImpl = fetch): Promise<string>` — webcal → https; 15 s `AbortSignal.timeout`; reads at most 5 MB; non-2xx → `IcsError('無法讀取行事曆：伺服器回應 <status>')`; timeout → `IcsError('無法讀取行事曆：連線逾時')`.
  - `type RefreshSummary = { added: number; updated: number; removed: number; warnings: string[] }`
  - `applyIcs(db, sourceId, text, tz, now): RefreshSummary` — one transaction, one revision bump:
    - `busy`: delete the source's `importedEvents`, insert parsed events in range.
    - `deadlines`: for each parsed event upsert an item by (sourceId, key): new → `kind: "assignment"`, `origin: "ics"`, `title`, `due` = end (all-day: local 23:59 of the start date); existing → update `title`/`due` unless listed in `editedFields`, clear `sourceRemoved`; when the new due is earlier than the end of any planned block of that item, add warning `「<title>」的截止時間提前到 <formatDue>，有已排時段在截止之後`. Items of this source whose key is absent from the parse (and whose due ≥ range.from) get `sourceRemoved = true`. Never deletes items.
  - `addSource(db, input, tz, now, fetchImpl?)`: creates the source, then refreshes it (file: applies `fileText`).
  - `refreshSource(db, id, tz, now, fetchImpl?): Promise<ActionResult<RefreshSummary>>` — on any `IcsError` or parse failure: set `lastError`, keep data, return `{ ok: false, error }`; on success: `lastRefreshed = now`, `lastError = null`. File sources cannot refresh (`檔案匯入的行事曆請重新上傳`); `reuploadSource(db, id, fileText, tz, now)` applies a new file.
  - `refreshStaleSources(db, tz, now, fetchImpl?)` — every `ics_url` source with `lastRefreshed` null or older than 6 h; returns the number refreshed.
  - `listSources(db)`, `deleteSource(db, id): ActionResult` (cascade; items keep, `sourceId` null).
  - Actions (`run`-based, revalidate `/` and `/settings`): `addSourceAction`, `refreshSourceAction`, `reuploadSourceAction`, `deleteSourceAction`, `refreshStaleSourcesAction` (returns `{ refreshed: number }`).
- [ ] **Step 1: Failing tests** (fake `fetchImpl`, `openDb(":memory:")`, tz `Asia/Taipei`):
  - busy refresh twice → no duplicates; second payload without an event removes it.
  - deadlines refresh twice → one item; edit title via `updateItem` (records `editedFields`, Task 7 — until then set `editedFields` directly in the test) → upstream title change ignored, due change applied; earlier due with a planned block after it → warning text; event gone → `sourceRemoved` true, item kept.
  - fetch timeout / 500 / HTML body → `{ ok: false }`, `lastError` set, previous imported events and items unchanged, revision unchanged.
  - `webcal://` rewritten; 6 MB body rejected.
- [ ] **Step 2–4:** RED → implement → GREEN; `pnpm check`.
- [ ] **Step 5: Commit** — `feat: import calendar sources as busy time or deadlines`

### Task 5: Imported events in the week and grid layout

**Files:** Modify `src/server/calendar/week.ts`, `src/components/planner/week-grid.tsx`, `src/components/planner/grid-geometry.ts`; Test `src/server/calendar/week.test.ts`, `src/components/planner/grid-geometry.test.ts`, `src/components/planner/week-grid.test.tsx`

**Interfaces:**

- Consumes: Task 1 types and tables.
- Produces:
  - `getWeek` includes imported events overlapping the week: `kind: "imported"`, `id` = imported event id, `title`, `allDay`; events sorted by start, then end (deterministic order — agent carry-over).
  - `layoutDay(events: WeekEvent[]): Array<{ event: WeekEvent; col: number; cols: number }>` in `grid-geometry.ts` — greedy interval-graph columns per overlap cluster (pure).
  - Grid: timed events placed by `layoutDay` (width `1/cols`, left `col/cols`); imported events hatched with label `（匯入）` in their accessible name; all-day imported events in a strip under the day header (not in the time grid); an event that starts before 07:00 is drawn clamped to the top of the grid and its label shows its real time range.
- [ ] **Step 1: Failing tests** — `getWeek` returns an imported timed event and an all-day one with `allDay: true`; `toBusy(getWeek(...).events)` excludes the all-day one; `checkCandidate` reports `clash` with the imported title; `layoutDay` gives two overlapping events `cols: 2` with cols 0 and 1, and a third non-overlapping event `cols: 1`; grid renders the all-day title in the header strip.
- [ ] **Step 2–4:** RED → implement → GREEN; `pnpm check`.
- [ ] **Step 5: Commit** — `feat: show imported events and lay out overlapping events`

### Task 6: Calendar sources UI and auto refresh

**Files:** Create `src/components/setup/calendar-sources.tsx`; Modify `src/app/settings/page.tsx`, `src/components/planner/planner-shell.tsx`, `src/components/planner/week-nav.tsx`; Test `src/components/setup/calendar-sources.test.tsx`, `src/components/planner/planner-shell.test.tsx`

**Interfaces:**

- Consumes: Task 4 actions and `listSources`; Task 3 route.
- Produces:
  - `/settings` section `匯入行事曆`: each source shows label, role (`佔用時間` / `截止日`), `上次更新：<M/D HH:mm>` or `尚未更新`, `lastError` in a warning style; buttons `立即更新` (URL sources) / `重新上傳` (file sources), `移除` with inline confirm `確定移除「<label>」？匯入的截止日會保留。`; add form: 名稱, 類型 (佔用時間 / 截止日), 來源 (網址 / 檔案), URL input or file input (`.ics`), submit `匯入`; after a refresh show `新增 N、更新 N、移除 N` and each warning.
  - Help text under the URL field: `例如 NTU COOL 的行事曆訂閱網址，或 Google 日曆的「iCal 格式的私人網址」。`
  - `PlannerShell`: on mount and every 6 h while open, call `refreshStaleSourcesAction()`; when `refreshed > 0`, `router.refresh()`. Failures are silent here (the settings page shows `lastError`).
  - `WeekNav` gains a link `匯出 .ics` to `/api/export` (`download` attribute).
- [ ] **Step 1: Failing tests** (actions mocked): add form with URL calls `addSourceAction({ label, role: "deadlines", url })`; a file input passes its text as `fileText`; remove asks first; error and summary text render; `PlannerShell` calls `refreshStaleSourcesAction` once on mount.
- [ ] **Step 2–4:** RED → implement → GREEN; `pnpm check`, `pnpm build`.
- [ ] **Step 5: Commit** — `feat: manage imported calendars and export from the app`

### Task 7: Item editing

**Files:** Modify `src/server/planner/items.ts`, `src/server/planner/validation.ts`, `src/app/actions/items.ts`, `src/components/planner/inbox.tsx`; Create `src/components/planner/item-edit.tsx`; Test `src/server/planner/items.test.ts`, `src/components/planner/item-edit.test.tsx`, `src/components/planner/inbox.test.tsx`

**Interfaces:**

- Produces:
  - `updateItem` patch accepts `null` for `due`, `notes`, `courseId`, `estimateMinutes` (clears them); returns `ActionResult<{ warning?: string }>`; adds each changed field name to `editedFields` (deduplicated) for items with `origin: "ics"`; when the new due is earlier than the end of a planned block of the item, warning `有 N 個已排時段在新的截止時間之後`.
  - `ItemEdit` (client): inline form opened by `編輯` on an inbox item — 類型, 名稱, 課程 (含「無」), 截止日期＋時間 (清除 → 無截止), 預估分鐘, 備註; `儲存` / `取消`; shows the action's error or warning. Items with `sourceRemoved` show the chip `來源已移除`.
  - Carry-over tests: step `完成` and `不做了` buttons call `setStepStatusAction` with `done` / `dropped`; a failing action shows its error.
- [ ] **Step 1: Failing tests** — clearing due/notes/course/estimate; `editedFields` recorded only for ics items; warning count; UI save and clear paths; `來源已移除` chip.
- [ ] **Step 2–4:** RED → implement → GREEN; `pnpm check`.
- [ ] **Step 5: Commit** — `feat: edit and clear item fields with provenance tracking`

### Task 8: 明天 check-in (server)

**Files:** Create `src/server/planner/checkin.ts`, `src/app/actions/checkin.ts`; Modify `src/server/planner/validation.ts`; Test `src/server/planner/checkin.test.ts`

**Interfaces:**

- Consumes: `getWeek`, `listInbox`, `setItemStatus`, `setStepStatus`, `todayIn`, `addDays`, `mondayOf`.
- Produces:
  - `type OverdueBlock = { blockId: string; title: string; start: number; end: number; itemId: string; stepId: string | null }`
  - `type Checkin = { today: string; tomorrow: string; autoOpen: boolean; tomorrowEvents: WeekEvent[]; dueSoon: InboxItem[]; overdue: OverdueBlock[] }`
  - `getCheckin(db, tz, now): Checkin` — `autoOpen` = meta `last_checkin_date` ≠ today; `tomorrowEvents` = events of `getWeek(mondayOf(tomorrow))` on tomorrow's local date (all kinds, sorted); `dueSoon` = open items with due ≥ now and local due date ≤ today + 3; `overdue` = blocks with status `planned`, end < now, `reviewedAt` null, ordered by start, titled like the grid.
  - `resolveOverdue(db, blockId, action: "reschedule" | "drop" | "done", now): ActionResult` — one transaction, one bump, sets `reviewedAt = now`: reschedule → block `cancelled`; drop → block `cancelled` and its step `dropped` (or, without a step, the item `dropped` via the same rule as `setItemStatus`); done → block `done` and its step `done` (or the item `done`). Not overdue / already reviewed → `{ ok: false, error: "這個時段已處理過" }`.
  - `rescheduleAllOverdue(db, now): number` — every overdue block → `cancelled`, reviewed.
  - `closeCheckin(db, today, now)` — meta `last_checkin_date = today`; every remaining overdue block → `missed`, reviewed (so it is never asked again).
  - Actions: `resolveOverdueAction`, `rescheduleAllOverdueAction`, `closeCheckinAction`.
- [ ] **Step 1: Failing tests** — fixed `now` and tz: `autoOpen` true then false after `closeCheckin`; a block ending 1 min before now is overdue, one ending after now is not; each resolve action's effects (block status, step/item status, inbox reappearance via `listInbox` scheduled flag), second resolve → `這個時段已處理過`; `rescheduleAllOverdue` count; `closeCheckin` marks remaining `missed` and they no longer appear; `dueSoon` boundaries (today, today + 3, past due excluded).
- [ ] **Step 2–4:** RED → implement → GREEN; `pnpm check`.
- [ ] **Step 5: Commit** — `feat: add the tomorrow check-in with overdue resolution`

### Task 9: 明天 panel

**Files:** Create `src/components/planner/checkin-panel.tsx`; Modify `src/components/planner/planner-data.tsx`, `src/components/planner/planner-shell.tsx`, `src/components/planner/week-nav.tsx`; Test `src/components/planner/checkin-panel.test.tsx`

**Interfaces:**

- Consumes: `getCheckin` (server, in `PlannerData`), Task 8 actions.
- Produces:
  - `CheckinPanel` props `{ checkin: Checkin; tz: string; onClose: () => void }` — heading `明天 <M/D>（<週>）`; sections `明天的安排` (time + title list, or `明天沒有安排。`), `三天內截止` (title + `formatDue`), `沒做完的時段` (title + local time range, buttons `重排` / `不做了` / `已完成`, plus `全部放回待安排` when there are any); footer `知道了` → `closeCheckinAction` then `onClose`. A dialog (`role="dialog"`, `aria-labelledby` the heading, focus moves into it, Escape = 知道了).
  - `PlannerShell` opens the panel when `checkin.autoOpen`; `WeekNav` gains a button `明天` (with the overdue count when > 0, e.g. `明天 · 2`) that opens it any time.
- [ ] **Step 1: Failing tests** (actions mocked): renders the three sections; `重排` calls `resolveOverdueAction({ blockId, action: "reschedule" })` and removes the row; `全部放回待安排` calls the bulk action; `知道了` and Escape call `closeCheckinAction`; empty states.
- [ ] **Step 2–4:** RED → implement → GREEN; `pnpm check`, `pnpm build`.
- [ ] **Step 5: Commit** — `feat: show the tomorrow panel with one-time overdue handling`

### Task 10: Block resize, class skips and an accessible event menu

**Files:** Modify `src/components/planner/week-grid.tsx`, `src/components/planner/planner-shell.tsx`, `src/server/planner/courses.ts`, `src/app/actions/setup.ts`, `src/components/setup/course-form.tsx`, `src/components/planner/use-drag-shading.ts`; Test `src/components/planner/planner-shell.test.tsx`, `src/server/planner/courses.test.ts`, `src/components/planner/use-drag-shading.test.ts`

**Interfaces:**

- Produces:
  - Resize: a bottom-edge handle on planned blocks; dragging it snaps to 15 min (minimum 15 min, maximum end 24:00) and on release calls `moveBlockAction({ blockId, start, end, confirmed: false })` with the original start; the same confirm bar handles `needsConfirm`. The event menu also offers `延長 15 分` / `縮短 15 分` (same action).
  - Event menu, keyboard reachable: planned blocks and class occurrences are `role="button"`, `tabIndex={0}`, open on click / Enter / Space, close on Escape or outside click, focus the first menu item; blocks: `完成`, `延長 15 分`, `縮短 15 分`, `刪除`; class occurrences: `這次停課`.
  - `addClassSkip(db, sessionId, date)`, `removeClassSkip(db, sessionId, date)` (both bump; missing session → `找不到這堂課`), actions `addClassSkipAction`, `removeClassSkipAction`; /settings lists each session's skips as `11/20（五）停課` with `恢復`.
  - Carry-over tests: a drop ending past 24:00 shows `時段不能跨過午夜` from the server; a drop with no drag state is ignored; `shadeDay` marks outside-window starts `outside_window`.
- [ ] **Step 1: Failing tests** — resize to 90 min calls `moveBlockAction` with the original start and new end; `延長 15 分` from the menu; menu opens with Enter and closes with Escape; `這次停課` calls `addClassSkipAction({ sessionId, date })`; skip repo tests (idempotent add, missing session); the three carry-over cases.
- [ ] **Step 2–4:** RED → implement → GREEN; `pnpm check`.
- [ ] **Step 5: Commit** — `feat: resize blocks, skip single classes and make event menus keyboard accessible`

### Task 11: End-to-end intake flow

**Files:** Create `e2e/intake.spec.ts`, `e2e/fixtures/busy.ics`, `e2e/fixtures/deadlines.ics`

**Interfaces:**

- Consumes: the whole UI. Fixtures dated in the week of 2026-11-16 (Asia/Taipei).

- [ ] **Step 1: Write the E2E test** (fresh DB per run as in planner-core; `?week=2026-11-16`):
  1. /settings: set semester 2026-09-14 → 2027-01-10; add course 統計學 with session 一 10:20–12:10.
  2. 匯入行事曆: add file source 「社團」 as 佔用時間 with `busy.ics` (Wed 18:00–20:00 「幹部會議」 + an all-day 「校慶」 on Fri) → summary shows `新增 2`.
  3. Add file source 「COOL」 as 截止日 with `deadlines.ics` (「統計學 作業三」 due Thu 23:59) → home inbox lists it.
  4. Home week: 「幹部會議」 on Wednesday (hatched), 「校慶」 in Friday's header strip.
  5. Drag 「統計學 作業三」 onto Wednesday 18:30 → bar `會撞到 幹部會議（18:00–20:00）` → 取消.
  6. Drag it onto Friday 10:00 → block appears (all-day 校慶 does not block).
  7. `匯出 .ics` responds with `text/calendar` containing `BEGIN:VCALENDAR` and the block's title.
  8. Open `明天`, click `知道了` → panel closes.
- [ ] **Step 2: Run** `pnpm test:e2e` → PASS (fix real bugs found, never weaken assertions).
- [ ] **Step 3: Full gate** `pnpm check && pnpm build` → green.
- [ ] **Step 4: Commit** — `test: cover calendar import, export and the tomorrow panel end to end`

---

## Next plans (not in scope here)

1. **desktop-shell** (carry-overs in planner-core's plan apply).
2. **ai-capture** — after the live spike with the owner's API key.
3. **agent** (carry-overs in planner-core's plan apply).
4. **phone-reach**.
