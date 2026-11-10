# Planner Core Implementation Plan

> **Status:** executed and merged to `main`; kept as a record. The unticked boxes below are not
> open work.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser-usable weekly planner: courses with weekly class sessions, fixed commitments, an inbox of assignments/exams with steps, and drag-to-arrange study blocks with live clash/deadline shading — all stored in local SQLite.

**Architecture:** Next.js server owns a better-sqlite3 database through Drizzle. Domain logic lives in plain TypeScript modules: `src/lib/` (pure, shared with the client: time and slot checks) and `src/server/` (DB, calendar expansion, repositories). Server actions validate with zod and call repositories; the page reads data through an async server component inside `<Suspense>` after `await connection()`. The week grid and inbox are client components using native HTML5 drag and drop.

**Tech Stack:** Next.js 16 (App Router, cacheComponents), React 19, TypeScript strict, Tailwind 4, better-sqlite3 13, drizzle-orm 0.45 + drizzle-kit 0.31, zod 4, ulid 3, date-fns 4 + @date-fns/tz 1, Vitest 5 + Testing Library + fast-check 4, Playwright.

**Spec:** [docs/superpowers/specs/2026-11-04-student-planner-design.md](../specs/2026-11-04-student-planner-design.md) — this plan implements milestones 2 and 3 minus .ics import/export, the 明天 check-in, block resize and class-skip UI (next plan: "planner-intake"). Desktop shell, AI, agent and Google push are later plans.

## Global Constraints

- Package manager pnpm only. New dependencies (this plan adds exactly these): `better-sqlite3`, `drizzle-orm`, `zod`, `ulid`, `date-fns`, `@date-fns/tz`; dev: `drizzle-kit`, `@types/better-sqlite3`, `fast-check`. Approved by the owner with this plan.
- Code, identifiers, comments, commits: English. Every user-visible string: Traditional Chinese (zh-Hant-TW), using the exact copy given in this plan where given.
- Ids are ULIDs (`ulid()`); instants are stored as UTC ISO-8601 strings; durations are integer minutes; local times are `"HH:mm"`; local dates are `"YYYY-MM-DD"`; weekdays are ISO (1 = Monday … 7 = Sunday).
- Time zone: functions take an explicit `tz` argument; the app passes `Intl.DateTimeFormat().resolvedOptions().timeZone` (expected `Asia/Taipei`). Never use the host's implicit local time inside domain code.
- "The AI never places or moves a block" — in this plan there is no AI at all; every block is created by a user action.
- No block can be saved over a clash, after its item's deadline, or outside the study window unless the request carries `confirmed: true` (server-enforced, not only in the UI).
- Next 16: synchronous DB reads in server components must call `await connection()` first and sit inside `<Suspense>`; read `node_modules/next/dist/docs/01-app/03-api-reference/04-functions/connection.md` and `01-app/02-guides/forms.md` before writing the page and actions.
- Conventional Commits; one task = one commit (or more); never `--no-verify`.

## Review Focus

1. Item without a due date dragged onto the week → no deadline shading, drop allowed wherever free; must not throw. (Task 3 and Task 9 tests.)
2. Drop whose block would run past 24:00 → refused with 「時段不能跨過午夜」, nothing saved. (Task 6 and Task 9 tests.)
3. Semester dates not set, or week outside the semester → no class occurrences, banner 「先到設定填寫學期開始與結束日期，課表才會顯示。」 when unset; app still works. (Task 4 and Task 7 tests.)
4. Class session or commitment with end ≤ start → rejected with 「結束時間必須晚於開始時間」. (Task 5 test.)
5. Deleting a course that has sessions and items → its sessions are deleted, its items stay with no course; blocks of those items survive. (Task 5 test.)

---

### Task 1: Database foundation

**Files:**

- Modify: `package.json` (deps, scripts `db:generate`), `pnpm-workspace.yaml` (`allowBuilds`), `.gitignore` (`/.data/`), `next.config.ts` only if the build complains about `better-sqlite3` (it is on Next's default external list)
- Create: `drizzle.config.ts`, `src/server/db/schema.ts`, `src/server/db/client.ts`, `drizzle/` (generated)
- Test: `src/server/db/client.test.ts`

**Interfaces:**

- Produces:
  - `schema` tables (Drizzle `sqliteTable`), column names snake_case in SQL, camelCase in TS:
    - `settings`: `id` integer pk (always 1), `semesterStart` text null, `semesterEnd` text null, `studyWindows` text JSON not null — `Record<"1"|…|"7", {start: string; end: string} | null>`, default every day `{start:"08:00", end:"23:00"}`.
    - `courses`: `id` text pk, `name` text not null, `code` text null, `color` text not null.
    - `classSessions`: `id`, `courseId` → courses (on delete cascade), `weekday` integer, `startTime` text, `endTime` text, `location` text null.
    - `classSkips`: `sessionId` → classSessions (cascade), `date` text; pk (sessionId, date).
    - `commitments`: `id`, `title`, `kind` text enum `job|club|other`, `weekday`, `startTime`, `endTime`.
    - `items`: `id`, `kind` enum `assignment|exam|other`, `title`, `courseId` → courses (on delete set null), `due` text null, `notes` text null, `estimateMinutes` integer null, `status` enum `open|done|dropped` default `open`, `origin` enum `manual|capture|ics|agent` default `manual`, `createdAt` text.
    - `steps`: `id`, `itemId` → items (cascade), `title`, `minutes` integer, `position` integer, `status` enum `todo|done|dropped` default `todo`.
    - `blocks`: `id`, `itemId` → items (cascade), `stepId` → steps (on delete set null), `start` text, `end` text, `status` enum `planned|done|missed|cancelled` default `planned`, `reviewedAt` text null.
    - `meta`: `key` text pk, `value` text — holds `calendar_revision`.
  - `type Db = BetterSQLite3Database<typeof schema>`
  - `openDb(file: string): Db` — opens (`":memory:"` allowed), sets `journal_mode = WAL` (file DBs only) and `foreign_keys = ON`, runs Drizzle migrations from `drizzle/`, inserts the settings row and `calendar_revision = 0` if missing.
  - `getDb(): Db` — process-wide singleton for `process.env.PLANNER_DB_PATH ?? ".data/planner.db"`, creating the parent folder.
  - `bumpRevision(db: Db): number` — increments and returns `calendar_revision`.

- [ ] **Step 1: Add dependencies**

Run: `pnpm add better-sqlite3 drizzle-orm zod ulid date-fns @date-fns/tz` and `pnpm add -D drizzle-kit @types/better-sqlite3 fast-check`.
If pnpm reports ignored build scripts, add `better-sqlite3: true` (and `esbuild: true` if listed) under `allowBuilds` in `pnpm-workspace.yaml` and run `pnpm install` again. Any other package asking for builds: stop and ask.

- [ ] **Step 2: Write the failing test** (`// @vitest-environment node` at the top)

```ts
it("creates the schema with default settings and revision 0", () => {
  const db = openDb(":memory:");
  const s = db.select().from(settings).get();
  expect(s?.id).toBe(1);
  expect(JSON.parse(s!.studyWindows)["1"]).toEqual({
    start: "08:00",
    end: "23:00",
  });
  expect(bumpRevision(db)).toBe(1);
  expect(bumpRevision(db)).toBe(2);
});
it("enforces foreign keys", () => {
  const db = openDb(":memory:");
  expect(() =>
    db
      .insert(classSessions)
      .values({
        id: "x",
        courseId: "missing",
        weekday: 1,
        startTime: "08:10",
        endTime: "10:00",
      })
      .run(),
  ).toThrow();
});
```

- [ ] **Step 3: Run it** — `pnpm exec vitest run src/server/db/client.test.ts` → FAIL (module not found).
- [ ] **Step 4: Implement** `schema.ts`, `client.ts`, `drizzle.config.ts` (dialect `sqlite`, schema path, out `drizzle`), add script `"db:generate": "drizzle-kit generate"`, run `pnpm db:generate` to create the first migration. Migration folder path is resolved from `process.cwd()` (`path.join(process.cwd(), "drizzle")`).
- [ ] **Step 5: Run it** → PASS. Then `pnpm check` → all green.
- [ ] **Step 6: Commit** — `feat: add sqlite database with drizzle schema and migrations`

### Task 2: Time helpers

**Files:** Create `src/lib/time.ts`; Test `src/lib/time.test.ts`

**Interfaces:**

- Produces (pure, client-safe; implement with `TZDate` from `@date-fns/tz` and `date-fns`):
  - `localToUtcMs(date: string, time: string, tz: string): number`
  - `utcMsToLocal(ms: number, tz: string): { date: string; time: string; weekday: number }`
  - `mondayOf(date: string): string` — Monday of the ISO week containing `date`
  - `addDays(date: string, n: number): string`
  - `weekdayOf(date: string): number` (ISO)
  - `todayIn(tz: string, now?: number): string`
  - `semesterWeek(date: string, semesterStart: string | null): number | null` — 1-based; null when unset or before start
  - `formatDue(ms: number, tz: string): string` — `"11/20（五）23:59"` (weekday chars 一二三四五六日, full-width parentheses)

- [ ] **Step 1: Failing tests**

```ts
expect(localToUtcMs("2026-11-20", "23:59", "Asia/Taipei")).toBe(
  Date.UTC(2026, 10, 20, 15, 59),
);
expect(utcMsToLocal(Date.UTC(2026, 10, 15, 16, 30), "Asia/Taipei")).toEqual({
  date: "2026-11-16",
  time: "00:30",
  weekday: 1,
});
expect(mondayOf("2026-11-22")).toBe("2026-11-16");
expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
expect(semesterWeek("2026-11-16", "2026-09-14")).toBe(10);
expect(semesterWeek("2026-09-01", "2026-09-14")).toBeNull();
expect(formatDue(Date.UTC(2026, 10, 20, 15, 59), "Asia/Taipei")).toBe(
  "11/20（五）23:59",
);
```

- [ ] **Step 2: Run** `pnpm exec vitest run src/lib/time.test.ts` → FAIL.
- [ ] **Step 3: Implement** `src/lib/time.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat: add time zone aware date helpers`

### Task 3: Slot checks

**Files:** Create `src/lib/slots.ts`, `src/lib/week-types.ts`; Test `src/lib/slots.test.ts`

**Interfaces:**

- Produces (pure, client-safe; `src/lib/week-types.ts` holds the `WeekEvent` and `WeekData` types defined in Task 4 so client code can import them without server modules):
  - `type Interval = { start: number; end: number }` — epoch ms, end exclusive
  - `type Busy = Interval & { id: string; kind: "class" | "commitment" | "block"; title: string }`
  - `type CheckStatus = "ok" | "after_deadline" | "clash" | "outside_window"`
  - `type Check = { status: CheckStatus; clashes: Busy[] }`
  - `checkCandidate(c: Interval, ctx: { busy: Busy[]; windows: Interval[]; deadline?: number | null; ignoreId?: string }): Check` — priority `after_deadline` (c.end > deadline) > `clash` (overlaps any busy except `ignoreId`; touching edges do not overlap) > `outside_window` (not fully inside one window) > `ok`. `clashes` lists every overlapping busy interval regardless of status.
  - `freeIntervals(range: Interval, busy: Interval[], windows: Interval[], minMinutes?: number /* default 15 */): Interval[]` — windows ∩ range minus busy, dropping pieces shorter than `minMinutes`, sorted, non-overlapping.
  - `describeCheck(check: Check, opts: { tz: string; deadline?: number | null }): string` — uses Task 2 helpers; exact copy:
    - ok → `可以放`
    - after_deadline → `已超過截止（${formatDue(deadline, tz)}）`
    - clash → `會撞到 ${first.title}（${start HH:mm}–${end HH:mm}）` (first clash, local times)
    - outside_window → `不在可讀書時段`
  - `toBusy(events: WeekEvent[]): Busy[]` — every event except blocks with status `done`.

- [ ] **Step 1: Failing tests** — worked examples plus properties with fast-check:

```ts
it("ok when inside window and free", () =>
  expect(
    checkCandidate(iv(19, 20), { busy: [], windows: [iv(8, 23)] }).status,
  ).toBe("ok"));
it("deadline beats clash", () =>
  expect(
    checkCandidate(iv(19, 21), {
      busy: [busy(20, 22)],
      windows: [iv(8, 23)],
      deadline: h(20),
    }).status,
  ).toBe("after_deadline"));
it("touching edges are not a clash", () =>
  expect(
    checkCandidate(iv(10, 11), { busy: [busy(11, 12)], windows: [iv(8, 23)] })
      .status,
  ).toBe("ok"));
it("ignores the block being moved", () =>
  expect(
    checkCandidate(iv(10, 11), {
      busy: [busy(10, 11, "b1")],
      windows: [iv(8, 23)],
      ignoreId: "b1",
    }).status,
  ).toBe("ok"));
it("no deadline means no deadline check", () =>
  expect(
    checkCandidate(iv(22, 23), {
      busy: [],
      windows: [iv(8, 23)],
      deadline: null,
    }).status,
  ).toBe("ok"));
test.prop([arbBusyList, arbRange])(
  "free intervals never overlap busy and stay inside windows",
  (b, r) => {
    /* assert for every free f: no busy overlaps f; f within some window; f.end - f.start >= 15 min */
  },
);
test.prop([arbBusyList, arbRange])(
  "a candidate inside a free interval is ok",
  (b, r) => {
    /* pick free f, candidate = f → status ok */
  },
);
```

(`iv`, `busy`, `h` are local helpers building ms values on a fixed day; arbitraries generate up to 10 busy intervals on one day.)

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat: add slot validation and free interval computation`

### Task 4: Week calendar assembly

**Files:** Create `src/server/calendar/week.ts`; Test `src/server/calendar/week.test.ts`

**Interfaces:**

- Consumes: `Db`, schema (Task 1); time helpers (Task 2); `Interval`, `toBusy` and the `WeekEvent`/`WeekData` types (Task 3, `src/lib/week-types.ts`).
- Produces (types live in `src/lib/week-types.ts`):
  - `type WeekEvent = { id: string; kind: "class" | "commitment" | "block"; title: string; start: number; end: number; color: string | null; itemId?: string; stepId?: string; blockStatus?: "planned" | "done" | "missed"; location?: string | null }` — class ids are `"<sessionId>:<date>"`; commitment ids `"<commitmentId>:<date>"`; cancelled blocks are excluded.
  - `type WeekData = { weekStart: string; days: string[] /* 7 dates */; events: WeekEvent[]; windows: Interval[]; semesterSet: boolean; semesterWeek: number | null }`
  - `getWeek(db: Db, weekStart: string, tz: string): WeekData` — classes only on dates within [semesterStart, semesterEnd] and not in `classSkips`; commitments every week; blocks overlapping the week; one window per day from `studyWindows` (null → none); block title = step title when the block has a step, else item title, prefixed with course name when present (`統計學：找資料`).

- [ ] **Step 1: Failing tests** (seed a DB with one course + Tue/Thu sessions 08:10–10:00, one job commitment Wed 19:00–21:00, semester 2026-09-14 → 2027-01-10, one block):
  - week of `2026-11-16` has 2 class events on 11/17 and 11/19 with correct UTC ms, 1 commitment, 1 block, 7 windows;
  - a `classSkips` row for 11/19 removes that occurrence;
  - week of `2027-01-11` (after semester end) has 0 class events but still has the commitment;
  - with semester unset: `semesterSet === false`, 0 class events, `semesterWeek === null`;
  - `semesterWeek` for week of 11/16 is 10.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat: assemble weekly calendar from sessions, commitments and blocks`

### Task 5: Courses, sessions, commitments, settings

**Files:**

- Create: `src/server/planner/courses.ts`, `src/server/planner/settings.ts`, `src/server/planner/validation.ts`, `src/app/actions/setup.ts`
- Test: `src/server/planner/courses.test.ts`, `src/server/planner/settings.test.ts`

**Interfaces:**

- Consumes: `Db`, `bumpRevision`, schema.
- Produces:
  - `validation.ts`: zod schemas `timeRange` (`{startTime, endTime}` HH:mm, refine end > start with message `結束時間必須晚於開始時間`), `courseInput` (`name` 1–40 chars, `code?`, `color` `#rrggbb`), `sessionInput` (`courseId`, `weekday` 1–7, time range, `location?` ≤ 40), `commitmentInput` (`title` 1–40, `kind`, `weekday`, time range), `settingsInput` (`semesterStart`, `semesterEnd` dates, end after start with message `學期結束日必須晚於開始日`; `studyWindows`).
  - `type ActionResult<T = void> = { ok: true; data: T } | { ok: false; error: string }` (exported from `validation.ts`)
  - Repos (each write bumps the revision): `createCourse(db, input): string`, `deleteCourse(db, id): void`, `addSession(db, input): string`, `deleteSession(db, id): void`, `createCommitment(db, input): string`, `deleteCommitment(db, id): void`, `listCourses(db): Array<Course & { sessions: Session[] }>`, `listCommitments(db)`, `getSettings(db): Settings` (parsed `studyWindows`), `updateSettings(db, input): void`.
  - Server actions (`"use server"`, zod `safeParse` → `ActionResult`, first issue message as `error`, `revalidatePath("/")` on success): `createCourseAction`, `deleteCourseAction`, `addSessionAction`, `deleteSessionAction`, `createCommitmentAction`, `deleteCommitmentAction`, `updateSettingsAction`.

- [ ] **Step 1: Failing tests**
  - `sessionInput.safeParse({…, startTime: "10:00", endTime: "10:00"})` fails with message `結束時間必須晚於開始時間`; same for commitments.
  - Deleting a course with 2 sessions and 1 item: sessions gone, item remains with `courseId === null`, the item's block remains.
  - Each repo write increases `calendar_revision` by exactly 1.
  - `updateSettings` with end before start is rejected by `settingsInput` with `學期結束日必須晚於開始日`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat: add course, session, commitment and settings repositories and actions`

### Task 6: Items, steps and blocks

**Files:**

- Create: `src/server/planner/items.ts`, `src/server/planner/blocks.ts`, `src/app/actions/items.ts`
- Modify: `src/server/planner/validation.ts`
- Test: `src/server/planner/items.test.ts`, `src/server/planner/blocks.test.ts`

**Interfaces:**

- Consumes: Task 1, `checkCandidate`/`describeCheck` (Task 3), `getWeek` (Task 4), `toBusy` (Task 3), `formatDue` and `utcMsToLocal` (Task 2).
- Produces:
  - zod: `itemInput` (`kind`, `title` 1–120, `courseId?`, `due?` ISO, `notes?` ≤ 2000, `estimateMinutes?` 5–6000), `stepInput` (`itemId`, `title` 1–80, `minutes` 5–600), `blockInput` (`itemId`, `stepId?`, `start` ISO, `end` ISO, `confirmed` boolean default false), `moveBlockInput` (`blockId`, `start`, `end`, `confirmed`).
  - Repos: `createItem(db, input): string`, `updateItem(db, id, patch)`, `setItemStatus(db, id, status)`, `addStep(db, input): string`, `setStepStatus(db, id, status)`, `deleteStep(db, id)`, `listInbox(db): InboxItem[]` where `InboxItem = Item & { courseName: string | null; courseColor: string | null; steps: Array<Step & { scheduled: boolean }> }` — open items only, sorted by `due` ascending with null last, then `createdAt`; a step is `scheduled` when it has a block with status `planned` or `done`.
  - `type PlaceResult = { ok: true; data: { blockId: string } } | { ok: false; error: string; needsConfirm?: boolean }`
  - `placeBlock(db, input, tz): PlaceResult` and `moveBlock(db, input, tz): PlaceResult` — reject when end ≤ start or the block crosses local midnight (`時段不能跨過午夜`); build context from `getWeek` of the block's week (`ignoreId` = the moved block), item `due` as deadline; if `checkCandidate` ≠ ok and not `confirmed` → `{ ok: false, needsConfirm: true, error: describeCheck(...) }`; otherwise save and bump revision.
  - `setBlockStatus(db, id, status)`, `deleteBlock(db, id)`.
  - Server actions wrapping each repo (same `ActionResult` / `PlaceResult` shape, `revalidatePath("/")`).
  - Marking every step of an item done does **not** auto-complete the item (explicit action only).

- [ ] **Step 1: Failing tests**
  - `listInbox` order: due 11/18, due 11/20, no due; done/dropped items excluded; step `scheduled` flags.
  - `placeBlock` onto a class without `confirmed` → `needsConfirm: true`, error `會撞到 統計學（10:20–12:10）`, nothing saved; same input with `confirmed: true` → saved.
  - `placeBlock` ending after the item's due → error starts with `已超過截止（`.
  - `placeBlock` 23:30–00:30 local → `{ ok: false, error: "時段不能跨過午夜" }` and no `needsConfirm`.
  - `placeBlock` for an item with `due: null` in free time → ok.
  - `moveBlock` onto its own old position → ok (ignores itself).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat: add items, steps and validated block placement`

### Task 7: Week view (read-only) and navigation

**Files:**

- Modify: `src/app/page.tsx`, `src/app/page.test.tsx`, `e2e/smoke.spec.ts`
- Create: `src/components/planner/planner-data.tsx` (async server component), `src/components/planner/week-grid.tsx` (client), `src/components/planner/grid-geometry.ts`, `src/components/planner/week-nav.tsx`
- Test: `src/components/planner/week-grid.test.tsx`, `src/components/planner/grid-geometry.test.ts`

**Interfaces:**

- Consumes: `getDb`, `getWeek`, `listInbox`, `getSettings`, time helpers.
- Produces:
  - `grid-geometry.ts`: constants `GRID_START_HOUR = 7`, `GRID_END_HOUR = 24`, `SNAP_MINUTES = 15`, `PX_PER_HOUR = 48`; `localMinutesToY(minutesSinceMidnight: number): number` = `(m - GRID_START_HOUR * 60) / 60 * PX_PER_HOUR`; `yToLocalMinutes(y: number): number` — inverse, snapped to `SNAP_MINUTES`, clamped to [07:00, 24:00].
  - `page.tsx`: `export default function Home({ searchParams }: PageProps<"/">)` → `<Suspense fallback={<p>載入中…</p>}><PlannerData searchParams={searchParams} /></Suspense>`.
  - `PlannerData`: `await connection()`; `week` param (`YYYY-MM-DD`, any day → normalised with `mondayOf`; invalid or missing → this week); renders `<WeekNav>`, `<WeekGrid week={WeekData} tz={string} />` and (Task 8) `<Inbox>`.
  - `WeekGrid` props: `{ week: WeekData; tz: string; drag?: DragState | null; onDrop?: … }` (drag props wired in Task 9). Renders 7 day columns headed `一 16` … `日 22`, hour labels 07–23, events as positioned blocks (classes in course colour, commitments neutral, blocks outlined; done blocks show `✓`).
  - `WeekNav`: `第 10 週 · 11/16 – 11/22` (omit `第 N 週 · ` when `semesterWeek` is null), links `上一週` / `本週` / `下一週` using `?week=`.
  - Banner when `!week.semesterSet`: `先到設定填寫學期開始與結束日期，課表才會顯示。` linking to `/settings`.

- [ ] **Step 1: Failing tests**
  - geometry: `yToLocalMinutes(localMinutesToY(19 * 60 + 30)) === 19 * 60 + 30`; `yToLocalMinutes(5)` snaps to a multiple of 15 and is ≥ 420.
  - `WeekGrid` with a fixture `WeekData`: renders 7 column headers, an element with text `統計學` whose `style.top` is `${localMinutesToY(620)}px` (10:20), and the semester banner when `semesterSet` is false.
  - Replace the old `page.test.tsx` heading test with a `WeekNav` test (`第 10 週 · 11/16 – 11/22`, and no week number when null).
  - Update `e2e/smoke.spec.ts`: home page shows `本週` link and html `lang="zh-Hant-TW"`; health check stays.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `pnpm test` → PASS; `pnpm build` → succeeds (no blocking-route error).
- [ ] **Step 5: Commit** — `feat: render the weekly timetable with week navigation`

### Task 8: Setup pages and inbox

**Files:**

- Create: `src/app/settings/page.tsx`, `src/components/setup/settings-form.tsx`, `src/components/setup/course-form.tsx`, `src/components/setup/commitment-form.tsx`, `src/components/planner/inbox.tsx`, `src/components/planner/item-form.tsx`
- Test: `src/components/planner/inbox.test.tsx`, `src/components/setup/course-form.test.tsx`

**Interfaces:**

- Consumes: actions from Tasks 5–6, `listCourses`, `listCommitments`, `getSettings`, `listInbox`.
- Produces:
  - `/settings` (server, Suspense + `connection()`): sections `學期`（開始日、結束日）, `可讀書時段`（per weekday start/end or 不排）, `課程與上課時間` (add course name + colour; add session weekday/start/end/location; delete), `固定行程（打工、社團）` (title, kind 打工/社團/其他, weekday, start, end; delete). Forms use `useActionState`; errors render the action's `error` text next to the form; success clears the form.
  - Weekday labels everywhere: `一 二 三 四 五 六 日`.
  - `Inbox` (client) props `{ items: InboxItem[]; tz: string; onDragStart?: (p: DragPayload) => void }`: heading `待安排`, each item shows course colour chip, title, due as `formatDue` + `還有 N 天` (N = whole days until due, `今天截止` when 0, `已過期` when negative), steps with minutes (scheduled steps dimmed with `已排`), buttons `完成` / `不做了` on the item and `完成` on steps; empty state `待安排是空的。新增一項作業或考試開始吧。`
  - `ItemForm` above the inbox: kind (作業/考試/其他), title, course (select, optional), due date + time (optional), estimate minutes (optional), and per item an `新增步驟` mini-form (title + minutes).
  - `type DragPayload = { itemId: string; stepId?: string; minutes: number; deadline: number | null; title: string }` — minutes = step minutes ?? item estimate ?? 60. Exported from `inbox.tsx`.

- [ ] **Step 1: Failing tests**
  - `Inbox` renders items in the given order, `還有 4 天` for a due 4 days after `now` (inject `now` via prop for tests), `已過期` for past due, empty-state text when no items.
  - Clicking `完成` calls the passed action with the item id (mock the action prop).
  - `CourseForm` shows `結束時間必須晚於開始時間` when the action returns that error.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat: add setup pages, item entry and inbox`

### Task 9: Drag to arrange with live shading

**Files:**

- Create: `src/components/planner/planner-shell.tsx` (client; owns drag state), `src/components/planner/use-drag-shading.ts`
- Modify: `src/components/planner/week-grid.tsx`, `src/components/planner/inbox.tsx`, `src/components/planner/planner-data.tsx`
- Test: `src/components/planner/use-drag-shading.test.ts`, `src/components/planner/planner-shell.test.tsx`

**Interfaces:**

- Consumes: `DragPayload` (Task 8), `checkCandidate`, `describeCheck`, `toBusy` (Task 3), `placeBlockAction`, `moveBlockAction`, `setBlockStatusAction`, `deleteBlockAction`, grid geometry.
- Produces:
  - `shadeDay(day: string, payload: DragPayload, week: WeekData, tz: string): Array<{ startMin: number; status: CheckStatus }>` — one entry per 15-minute start from 07:00 to 24:00 − minutes, status from `checkCandidate` for a block of `payload.minutes` starting there (no `ignoreId` for new blocks; the block id for moves).
  - Native HTML5 drag: inbox items/steps and existing planned blocks are `draggable`; the payload is kept in `PlannerShell` state on `dragstart` (dataTransfer content is unreadable during `dragover`); `dragover` on a day column computes the snapped start and shows a ghost block with the `describeCheck` text; shading colours per status (ok = free tint, clash = warning tint, after_deadline = grey hatch, outside_window = no tint).
  - Drop → `placeBlockAction` / `moveBlockAction` with `confirmed: false`; on `needsConfirm` show an inline bar with the message and buttons `仍要放` (re-submit with `confirmed: true`) / `取消`; on plain error show the message (e.g. `時段不能跨過午夜`).
  - Clicking a planned block opens a small menu: `完成` (status done), `刪除`.

- [ ] **Step 1: Failing tests**
  - `shadeDay` with a class 10:20–12:10 and a 60-minute payload: start 09:30 → `clash`, 12:15 → `ok`; with deadline Wed 23:59 the Thursday entries are all `after_deadline`; with `deadline: null` no entry is `after_deadline`.
  - `PlannerShell` (actions mocked): simulate `dragStart` on a step, `dragOver` + `drop` on a column → `placeBlockAction` called with ISO start/end for the snapped time; when it resolves `{ ok: false, needsConfirm: true, error: "會撞到 統計學（10:20–12:10）" }` the bar shows that text and `仍要放` re-calls with `confirmed: true`.
  - Drop resolving `{ ok: false, error: "時段不能跨過午夜" }` shows the message and no confirm button.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat: drag inbox items onto the week with live slot shading`

### Task 10: End-to-end flow

**Files:**

- Modify: `playwright.config.ts` (webServer `env: { PLANNER_DB_PATH: ".data/e2e.db" }`, `globalSetup`), `.gitignore` (already has `/.data/`)
- Create: `e2e/global-setup.ts` (deletes `.data/e2e.db*`), `e2e/planner.spec.ts`

**Interfaces:**

- Consumes: the whole UI.

- [ ] **Step 1: Write the E2E test** `planner.spec.ts` (uses `page.clock.setFixedTime("2026-11-16T09:00:00+08:00")` before navigation):
  1. `/settings`: set 學期 2026-09-14 → 2027-01-10; add course 統計學 with session 一 10:20–12:10; add commitment 打工 三 19:00–21:00.
  2. `/?week=2026-11-16`: grid shows `統計學` on Monday and `打工` on Wednesday; nav shows `第 10 週`.
  3. Add item 作業「統計學 期中報告」 due 2026-11-20 23:59 with step 「找資料」 60 分.
  4. Drag the step onto Tuesday 19:30 → block `統計學：找資料` appears; inbox step shows `已排`.
  5. Drag another step 「寫大綱」 45 分 onto Monday 10:30 → bar shows `會撞到 統計學（10:20–12:10）`; click `取消` → no block added.
  6. Click the Tuesday block → `完成` → it shows `✓`.
- [ ] **Step 2: Run** `pnpm test:e2e` → PASS (fix any real bug found; do not weaken assertions).
- [ ] **Step 3: Run the full gate** `pnpm check && pnpm build` → green.
- [ ] **Step 4: Commit** — `test: cover the planner flow end to end`

---

## Next plans (not in scope here)

1. **planner-intake**: .ics import (busy/deadline roles, dedupe, refresh), .ics export, 明天 check-in with overdue handling, block resize, class-skip UI.
2. **desktop-shell**: Electron, standalone server in a utility process, token gate, safeStorage, NSIS installer, desktop smoke test.
3. **ai-capture**: AI runtime, capture box (text/screenshot/PDF), split, zh-Hant enforcement, eval script — after the live spike with the owner's API key.
4. **agent**: planner MCP server, previews and apply, model proxy, embedded dsh web, zh-TW language pack, 用 AI 做.
5. **phone-reach**: Google OAuth and one-way calendar push.

### Carry-overs from the planner-core final review

- desktop-shell: require PLANNER_DB_PATH (userData) in the packaged app and fail loudly without it; include `drizzle/**` via outputFileTracingIncludes; exclude `.data/**` from tracing (Turbopack traces the whole project because of mkdirSync in src/server/db/client.ts) and inspect `.next/standalone`; implement DB file backup before migrations and the migration-failure screen (spec §10, ADR 0002); keep getDb on globalThis and close on quit; per-run E2E DB file (globalSetup runs after webServer starts).
- planner-intake: DST-zone tests for time helpers; warn when a due moves earlier than existing blocks; item editing that can clear due/notes/course; events before 07:00 and overlapping events layout; keyboard-accessible block menu; tests for step 完成/不做了 paths, outside-window/bottom-edge/stray drops.
- agent: unify not-found/revision conventions across repos (setup deletes currently return void and bump on missing ids; dangling FKs surface as 儲存失敗); decide whether step/item writes bump the revision; placeBlock/moveBlock should refuse done/dropped items and non-planned blocks; isoInstant round-trip refine (2026-02-30T00:00Z rolls over); find_free_slots consistent with checkCandidate's single-window rule; deterministic event order in get_week; server-side trim and action-layer tests.
