# Rebuild 1: Clean Slate and the 週曆 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the old codebase with a small Electron + React app whose main page is the
週曆 of [product.md](../product.md) §1, without courses or AI yet.

**Architecture:** One Electron process tree built by electron-vite. The main process owns the
data file (`store/`), the pure week logic (`calendar/`) and every change (`actions/`); the
renderer is React and reaches it only through `window.api`.

**Tech Stack:** Electron 45, electron-vite 6, React 19, TypeScript strict, Tailwind CSS 4, zod,
Vitest + Testing Library, ESLint + Prettier, pnpm.

**Spec:** [vision.md](../vision.md), [product.md](../product.md),
[architecture.md](../architecture.md).

**The rebuild is four plans, each ending in working software:**

1. This plan: clean slate, the 週曆, 類別 and week settings, undo.
2. 課程 and 作業: course folders and 教材, 作業 with 步驟, 作業 and 步驟 on the week.
3. AI 代理: Pi in the main process, tools over `actions/`, chat with editable conversations,
   AI from a drag-selected range, model and system prompt settings.
4. Installer: electron-builder config, NSIS build, hand check on a clean machine.

## Global Constraints

- Everything a student reads is Traditional Chinese (zh-Hant-TW), with product.md's terms: 週曆,
  行程, 類別, 時間刻度, 只改這次, 全部, 今天, 復原, 重做, 設定.
- The renderer has no Node access: `contextIsolation: true`, `sandbox: true`,
  `nodeIntegration: false`. Every IPC input is validated with zod in the main process.
- All data changes go through `src/main/actions/`. The renderer never edits data itself.
- Dates are `YYYY-MM-DD`, times `HH:MM`, local wall-clock, no time-zone conversion.
- New dependencies (the owner approves them with this plan): `electron-vite` 6.0.0 (builds main,
  preload and renderer), `vite` 8.3.5 (its peer), `@tailwindcss/vite` 4.3.5 (Tailwind without
  Next), `eslint-plugin-react-hooks` 7 (the hook rules Next's ESLint config provided).
- Removed dependencies: `next`, `eslint-config-next`, `better-sqlite3`, `@types/better-sqlite3`,
  `drizzle-orm`, `drizzle-kit`, `ical.js`, `@date-fns/tz`, `ulid`, `opencc-js` (plan 3 adds it
  back), `@tailwindcss/turbopack`, `@playwright/test`, `fast-check`, `@vitest/coverage-v8`,
  `lefthook`, `@commitlint/cli`, `@commitlint/config-conventional`.
- IDs are `crypto.randomUUID()`.

## Review Focus

1. `data.json` is corrupt or from a newer version: the app keeps the bad file as
   `data.broken-<timestamp>.json`, starts empty and says so once; it never overwrites the only
   copy. (Task 2)
2. A repeating class edited with 只改這次, then the series edited with 全部: the single changed
   week keeps its own change. (Task 3)
3. Three 行程 overlapping on one afternoon: all three are visible side by side, none hidden.
   (Task 6)
4. A drag that ends above where it started, or past the visible hours: still a valid range,
   snapped and clamped. (Task 6)
5. Deleting a 類別 that 行程 use: the 行程 stay, shown as 未分類. (Task 4)

---

## File Structure

```
CLAUDE.md, README.md, package.json, pnpm-workspace.yaml
electron.vite.config.ts, tsconfig.json, tsconfig.node.json, tsconfig.web.json
vitest.config.mts, vitest.setup.ts, eslint.config.mjs
src/shared/types.ts            Data and its parts
src/shared/schema.ts           zod schemas for Data and every action input
src/shared/api.ts              Api interface, CHANNELS
src/main/index.ts              lifecycle, window, wiring
src/main/store/                store.ts (load, save, undo), defaults.ts, migrate.ts, index.ts
src/main/calendar/             dates.ts, repeat.ts, index.ts
src/main/actions/              events.ts, categories.ts, settings.ts, index.ts
src/main/ipc/handlers.ts       createHandlers(deps), registerHandlers
src/preload/index.ts
src/renderer/index.html
src/renderer/src/              main.tsx, App.tsx, app.css, env.d.ts, use-data.ts
src/renderer/src/week/         WeekView.tsx, layout.ts, drag.ts, EventEditor.tsx, WeekHeader.tsx
src/renderer/src/settings/     SettingsScreen.tsx, CategoryList.tsx
src/renderer/src/ui/           small shared components
```

---

### Task 1: Clean slate and empty app

**Files:**

- Delete with `git rm -r` (never `rm -rf`): `src/`, `desktop/`, `e2e/`, `e2e-desktop/`, `eval/`,
  `drizzle/`, `public/`, `drizzle.config.ts`, `next.config.ts`, `next-env.d.ts`,
  `playwright.config.ts`, `playwright.desktop.config.ts`, `vitest.eval.config.mts`,
  `vitest.setup.ts`, `commitlint.config.mjs`, `lefthook.yml`, `electron-builder.yml`,
  `AGENTS.md`, `.env.example`, `docs/adr/`, `docs/glossary.md`, `docs/desktop.md`,
  `docs/trial/`, `.claude/agents/`, `.claude/skills/`, `.claude/hooks/`, `.vscode/`.
- Modify: `.claude/settings.json` (keep only `permissions`, minus the `playwright` entry),
  `.gitignore` and `.prettierignore` (drop Next, Playwright, `.data`, `desktop/*`,
  `.claude/.checks-pending`; add `/out/`, `/dist/`), `pnpm-workspace.yaml` (drop the `next`
  entries in `minimumReleaseAgeExclude`; drop `lefthook`, `sharp`, `unrs-resolver`,
  `better-sqlite3` from `allowBuilds`), `package.json`.
- Create: `CLAUDE.md`, `README.md`, the configs, `src/main/index.ts`, `src/preload/index.ts`,
  `src/renderer/index.html`, `src/renderer/src/{main.tsx,App.tsx,app.css}`,
  `src/renderer/src/App.test.tsx`.

- [ ] **Step 1: Delete** the files above. Ignored leftovers (`.next/`, `coverage/`,
      `test-results/`, `.data/`, `tsconfig.tsbuildinfo`) are removed only if the owner allows.

- [ ] **Step 2: Write `CLAUDE.md`** with exactly:

```markdown
# AI日曆

Windows desktop app for Taiwanese university students: a weekly calendar for classes, clubs,
work and anything else, courses with materials and assignments, and an AI agent that edits files
and runs programs. Electron + React + TypeScript, pnpm only.

- The owner's core needs: `docs/vision.md` (only the owner changes it, by version).
- What it does: `docs/product.md`. How it is built: `docs/architecture.md`.
- Code, comments, commits and docs in English. Everything a student reads, and chat replies to
  the owner, in Traditional Chinese (zh-Hant-TW).
- `pnpm dev` runs the app. `pnpm check` runs typecheck, lint, format check and tests.
- Modules are used only through their `index.ts`. Tests sit next to the code as `*.test.ts(x)`.
- One branch per change, merged into `main`. Ask the owner before adding a dependency.
```

`README.md`: the first paragraph above, then `pnpm install` and `pnpm dev`.

- [ ] **Step 3: Update `package.json`**: `pnpm remove` the removed dependencies, `pnpm add -D`
      the new ones, `main` = `out/main/index.js`, scripts:

```json
{
  "dev": "electron-vite dev",
  "build": "electron-vite build",
  "typecheck": "tsc -p tsconfig.node.json --noEmit && tsc -p tsconfig.web.json --noEmit",
  "lint": "eslint .",
  "format": "prettier --write .",
  "format:check": "prettier --check .",
  "test": "vitest run",
  "check": "pnpm typecheck && pnpm lint && pnpm format:check && pnpm test"
}
```

- [ ] **Step 4: Write the configs.** `electron.vite.config.ts` with the default entries and
      `react()` + `tailwindcss()` for the renderer. `tsconfig.node.json` covers `src/main`,
      `src/preload`, `src/shared` and the config files (Node types); `tsconfig.web.json` covers
      `src/renderer` and `src/shared` (DOM, no Node types); both strict with
      `noUncheckedIndexedAccess`. `vitest.config.mts` with `test.projects`: `main` (node,
      `src/main/**/*.test.ts`) and `renderer` (jsdom, `src/renderer/**/*.test.ts?(x)`, setup
      importing `@testing-library/jest-dom/vitest`), `globals: true`. `eslint.config.mjs`:
      typescript-eslint `recommendedTypeChecked` plus `consistent-type-imports`,
      `no-floating-promises`, `no-misused-promises`, `switch-exhaustiveness-check`; react-hooks
      `recommended`; `eslint-config-prettier` last; ignore `out/**`, `dist/**`, `.superpowers/**`,
      `.claude/worktrees/**`.

- [ ] **Step 5: Write the failing test** `App.test.tsx`: renders `<App />` and expects a heading
      「AI日曆」. Run `pnpm exec vitest run src/renderer/src/App.test.tsx`. Expected: FAIL.

- [ ] **Step 6: Write the minimal app.** `App` renders `<h1>AI日曆</h1>`. `src/main/index.ts`
      takes the single-instance lock and opens one 1200×800 window with the security options above.

- [ ] **Step 7: Verify:** `pnpm install`, `pnpm check` (PASS, 1 test), `pnpm build` (writes
      `out/`), `pnpm dev` shows the heading. `git ls-files | wc -l` is under 40.

- [ ] **Step 8: Commit** `chore: remove the old app and start the rebuild skeleton`.

---

### Task 2: The data store

**Files:**

- Create: `src/shared/types.ts`, `src/shared/schema.ts`, `src/main/store/{store,defaults,migrate,index}.ts`
- Test: `src/main/store/store.test.ts`

**Interfaces:**

- Produces, in `src/shared/types.ts`: `Data` exactly as in architecture.md, with
  `type CalendarEvent = Data["events"][number]`, `type Category = Data["categories"][number]`,
  `type Settings = Data["settings"]`. `schema.ts`: `dataSchema` (zod) matching it.
- Produces, in `store/`:

```ts
export function defaultData(): Data;
export class Store {
  static open(
    file: string,
    now?: () => Date,
  ): Promise<{ store: Store; recovered: string | null }>;
  get data(): Readonly<Data>;
  /** Applies a pure change, saves, records one undo entry, notifies listeners. */
  change(label: string, fn: (draft: Data) => void): Promise<void>;
  undo(): Promise<string | null>; // the label undone, or null
  redo(): Promise<string | null>;
  canUndo(): boolean;
  canRedo(): boolean;
  onChange(cb: (data: Readonly<Data>) => void): () => void;
}
```

`recovered` is the path of a set-aside broken file, else null.

- [ ] **Step 1: Write the failing tests.**

```ts
test("a missing file opens default data with five 類別", async () => {
  const { store, recovered } = await Store.open(file);
  expect(recovered).toBeNull();
  expect(store.data.categories.map((c) => c.name)).toEqual([
    "課程",
    "社團",
    "打工",
    "讀書",
    "其他",
  ]);
  expect(store.data.settings).toMatchObject({
    weekStartsOn: 1,
    dayStart: "08:00",
    dayEnd: "23:00",
    slotMinutes: 30,
  });
});
test("a corrupt or invalid file is set aside, never overwritten", async () => {
  await fs.writeFile(file, "{oops");
  const { store, recovered } = await Store.open(
    file,
    () => new Date("2026-11-21T15:30:00"),
  );
  expect(recovered).toMatch(/data\.broken-20261121-153000\.json$/);
  expect(await fs.readFile(recovered!, "utf8")).toBe("{oops");
  expect(store.data.events).toEqual([]);
});
test("a file with a newer version is set aside too", async () => {});
test("change saves to disk and reopening reads it back", async () => {});
test("undo and redo step through changes and return their labels", async () => {
  const { store } = await Store.open(file);
  await store.change("新增行程：打工", (d) => {
    d.events.push(ev("打工"));
  });
  expect(await store.undo()).toBe("新增行程：打工");
  expect(store.data.events).toEqual([]);
  expect(await store.redo()).toBe("新增行程：打工");
  expect(store.data.events).toHaveLength(1);
});
test("a new change clears redo; history keeps the last 50", async () => {});
test("a change whose result fails the schema throws and leaves data unchanged", async () => {});
```

- [ ] **Step 2: Run** `pnpm exec vitest run src/main/store`. Expected: FAIL.

- [ ] **Step 3: Implement.** `change` runs `fn` on a `structuredClone`, validates with
      `dataSchema`, then saves (temp file + rename) before swapping it in. History holds whole
      `Data` snapshots (the data is small). Default 類別 colors: 課程 `#4f7cff`, 社團 `#a259ff`,
      打工 `#ff8a3d`, 讀書 `#1fb889`, 其他 `#8a94a6`. `ai` defaults to
      `{ provider: "google", model: "gemini-4-hydrogen", systemPrompt: null, thinking: "low" }`,
      `workspaceRoot: null`.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Commit** `feat: add the json data store with undo`.

---

### Task 3: Week logic and repeats

**Files:**

- Create: `src/main/calendar/{dates,repeat,index}.ts`
- Test: `src/main/calendar/dates.test.ts`, `src/main/calendar/repeat.test.ts`

**Interfaces:**

- Produces:

```ts
export function addDays(date: string, n: number): string;
export function weekStart(date: string, weekStartsOn: 0 | 1): string;
export function weekDates(start: string): string[]; // 7 dates
export function toMinutes(time: string): number; // "14:30" -> 870
export function fromMinutes(m: number): string; // 870 -> "14:30"
export type Occurrence = CalendarEvent & { occurrenceDate: string };
export function occurrencesInWeek(
  events: CalendarEvent[],
  start: string,
): Occurrence[];
/** 只改這次: skip the date in the series and return a one-off copy with the patch. */
export function splitOccurrence(
  series: CalendarEvent,
  date: string,
  patch: Partial<CalendarEvent>,
  newId: string,
): { series: CalendarEvent; single: CalendarEvent };
```

- [ ] **Step 1: Write the failing tests.**

```ts
test("weekStart follows the setting", () => {
  expect(weekStart("2026-11-21", 1)).toBe("2026-11-16"); // Saturday -> Monday
  expect(weekStart("2026-11-21", 0)).toBe("2026-11-15");
});
test("a weekly repeat appears every week from its first date until its end date", () => {
  const cls = ev({
    date: "2026-09-08",
    repeat: { until: "2026-12-31", skip: [] },
  }); // Tuesday
  expect(
    occurrencesInWeek([cls], "2026-11-16").map((o) => o.occurrenceDate),
  ).toEqual(["2026-11-17"]);
  expect(occurrencesInWeek([cls], "2026-09-01")).toEqual([]);
  expect(occurrencesInWeek([cls], "2027-01-04")).toEqual([]);
});
test("skipped dates are left out; a one-off shows only on its date", () => {});
test("只改這次 then 全部: the single week keeps its own change", () => {
  const cls = ev({
    id: "s",
    title: "統計學",
    date: "2026-09-08",
    start: "10:00",
    end: "12:00",
    repeat: { until: null, skip: [] },
  });
  const { series, single } = splitOccurrence(
    cls,
    "2026-11-17",
    { start: "13:00", end: "15:00" },
    "x",
  );
  const seriesAll = { ...series, title: "統計學（大教室）" };
  const week = occurrencesInWeek([seriesAll, single], "2026-11-16");
  expect(week).toHaveLength(1);
  expect(week[0]).toMatchObject({
    id: "x",
    title: "統計學",
    start: "13:00",
    repeat: null,
  });
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run src/main/calendar`. Expected: FAIL.

- [ ] **Step 3: Implement** with plain string and `Date.UTC` arithmetic (no local-time `Date`
      parsing, so the machine's zone never matters). The single copy has `repeat: null`.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Commit** `feat: add week math and weekly repeats`.

---

### Task 4: Actions

**Files:**

- Create: `src/main/actions/{events,categories,settings,index}.ts`; add input schemas to
  `src/shared/schema.ts`
- Test: `src/main/actions/events.test.ts`, `src/main/actions/categories.test.ts`

**Interfaces:**

- Consumes: `Store`, `splitOccurrence`.
- Produces (each validates its input, calls `store.change` with a zh-Hant label, throws
  `ActionError` with a student-readable message):

```ts
export type EventInput = Pick<
  CalendarEvent,
  "title" | "categoryId" | "notes" | "date" | "start" | "end"
> & { repeat: { until: string | null } | null };
export type Scope =
  { mode: "single"; occurrenceDate: string } | { mode: "all" };
export function addEvent(store: Store, input: EventInput): Promise<string>; // id
export function updateEvent(
  store: Store,
  id: string,
  patch: Partial<EventInput>,
  scope: Scope,
): Promise<void>;
export function deleteEvent(
  store: Store,
  id: string,
  scope: Scope,
): Promise<void>;
export function addCategory(
  store: Store,
  input: { name: string; color: string },
): Promise<string>;
export function updateCategory(
  store: Store,
  id: string,
  patch: Partial<{ name: string; color: string }>,
): Promise<void>;
export function deleteCategory(store: Store, id: string): Promise<void>;
export function updateSettings(
  store: Store,
  patch: Partial<Omit<Settings, "ai" | "workspaceRoot">>,
): Promise<void>;
export class ActionError extends Error {}
```

- [ ] **Step 1: Write the failing tests.**

```ts
test("addEvent refuses an empty title or an end not after start", async () => {
  await expect(addEvent(store, { ...input, title: " " })).rejects.toThrow(
    "請輸入標題",
  );
  await expect(
    addEvent(store, { ...input, start: "14:00", end: "14:00" }),
  ).rejects.toThrow("結束時間要晚於開始時間");
});
test("addEvent labels the undo entry with the title", async () => {
  await addEvent(store, { ...input, title: "打工" });
  expect(await store.undo()).toBe("新增行程：打工");
});
test("deleteEvent single skips one date; all removes the series", async () => {});
test("updateEvent single on a repeat splits it; on a one-off it edits in place", async () => {});
test("deleteCategory keeps its 行程 with categoryId null", async () => {
  const id = await addCategory(store, { name: "家教", color: "#ff0000" });
  await addEvent(store, { ...input, categoryId: id });
  await deleteCategory(store, id);
  expect(store.data.events[0]!.categoryId).toBeNull();
});
test("updateSettings refuses dayEnd before dayStart", async () => {});
```

- [ ] **Step 2: Run** `pnpm exec vitest run src/main/actions`. Expected: FAIL.

- [ ] **Step 3: Implement.** Labels: 「新增行程：<title>」, 「修改行程：<title>」, 「刪除行程：<title>」,
      「新增類別：<name>」, 「修改類別：<name>」, 「刪除類別：<name>」, 「修改週曆設定」.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Commit** `feat: add calendar actions`.

---

### Task 5: IPC and preload

**Files:**

- Create: `src/shared/api.ts`, `src/main/ipc/handlers.ts`, `src/preload/index.ts`,
  `src/renderer/src/env.d.ts`
- Modify: `src/main/index.ts`
- Test: `src/main/ipc/handlers.test.ts`

**Interfaces:**

- Produces, in `src/shared/api.ts`:

```ts
export type Result<T = void> =
  { ok: true; value: T } | { ok: false; error: string };
export type AppState = {
  data: Data;
  canUndo: boolean;
  canRedo: boolean;
  notice: string | null;
};
export interface Api {
  getState(): Promise<AppState>;
  addEvent(input: EventInput): Promise<Result<string>>;
  updateEvent(
    id: string,
    patch: Partial<EventInput>,
    scope: Scope,
  ): Promise<Result>;
  deleteEvent(id: string, scope: Scope): Promise<Result>;
  addCategory(input: { name: string; color: string }): Promise<Result<string>>;
  updateCategory(
    id: string,
    patch: Partial<{ name: string; color: string }>,
  ): Promise<Result>;
  deleteCategory(id: string): Promise<Result>;
  updateSettings(
    patch: Partial<Omit<Settings, "ai" | "workspaceRoot">>,
  ): Promise<Result>;
  undo(): Promise<Result<string | null>>;
  redo(): Promise<Result<string | null>>;
  onState(cb: (state: AppState) => void): () => void;
}
export const CHANNELS: Record<Exclude<keyof Api, "onState">, string> & {
  state: string;
};
```

`notice` is 「資料檔損毀，已另存為 <file name> 並重新開始」 once after a recovery, else null.

- Produces, in `handlers.ts`: `createHandlers(store: Store, notice: string | null)` returning
  one function per invoke method, and `registerHandlers(ipcMain, handlers)`.

- [ ] **Step 1: Write the failing tests.**

```ts
test("invalid input is refused with 輸入有誤 and changes nothing", async () => {
  const h = createHandlers(store, null);
  expect(await h.addEvent({ title: 42 } as never)).toEqual({
    ok: false,
    error: "輸入有誤",
  });
  expect(store.data.events).toEqual([]);
});
test("an ActionError comes back as its message", async () => {
  expect(await h.addEvent({ ...input, end: "09:00", start: "10:00" })).toEqual({
    ok: false,
    error: "結束時間要晚於開始時間",
  });
});
test("getState reports the recovery notice only once", async () => {});
```

- [ ] **Step 2: Run** `pnpm exec vitest run src/main/ipc`. Expected: FAIL.

- [ ] **Step 3: Implement.** Unknown errors become 「發生錯誤，請再試一次」 and are logged. Wire
      `src/main/index.ts`: open `userData/data.json` with `Store.open`, register handlers, and send
      `AppState` on `CHANNELS.state` after every store change. The preload exposes `window.api`
      with `ipcRenderer.invoke`; `env.d.ts` declares `window.api: Api`.

- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.

- [ ] **Step 5: Commit** `feat: add the ipc layer`.

---

### Task 6: The 週曆

Use the `frontend-design` skill for this task: the 週曆 is the main page and should look
deliberate, calm and readable, not like a default template.

**Files:**

- Create: `src/renderer/src/use-data.ts`, `src/renderer/src/week/{layout,drag}.ts`,
  `WeekView.tsx`, `WeekHeader.tsx`, `EventEditor.tsx`, `src/renderer/src/ui/*`
- Modify: `src/renderer/src/App.tsx`, `App.test.tsx`
- Test: `week/layout.test.ts`, `week/drag.test.ts`, `week/EventEditor.test.tsx`

**Interfaces:**

- Consumes: `Api`, `AppState`, `weekStart`, `weekDates`, `occurrencesInWeek`, `toMinutes`,
  `fromMinutes`. The renderer imports the pure `calendar/` functions through
  `src/shared/calendar.ts`, so move `dates.ts` and `repeat.ts` to `src/shared/calendar/` in this
  task and re-export them from `src/main/calendar/index.ts`.
- Produces:

```ts
// layout.ts: side-by-side columns for overlapping occurrences in one day
export type Placed = {
  occ: Occurrence;
  top: number;
  height: number;
  col: number;
  cols: number;
};
export function layoutDay(
  occs: Occurrence[],
  dayStart: string,
  dayEnd: string,
  pxPerMin: number,
): Placed[];
// drag.ts: pointer positions to a snapped, clamped range
export function rangeFromDrag(
  y1: number,
  y2: number,
  m: {
    dayStart: string;
    dayEnd: string;
    pxPerMin: number;
    slotMinutes: number;
  },
): { start: string; end: string };
```

- [ ] **Step 1: Write the failing tests.**

```ts
test("three overlapping 行程 get three columns; a later one reuses column 0", () => {
  const p = layoutDay(
    [
      o("13:00", "15:00"),
      o("13:30", "14:30"),
      o("14:00", "16:00"),
      o("16:00", "17:00"),
    ],
    "08:00",
    "23:00",
    1,
  );
  expect(p.map((x) => [x.col, x.cols])).toEqual([
    [0, 3],
    [1, 3],
    [2, 3],
    [0, 1],
  ]);
  expect(p[0]).toMatchObject({ top: 300, height: 120 });
});
test("rangeFromDrag snaps, orders and clamps", () => {
  const m = {
    dayStart: "08:00",
    dayEnd: "23:00",
    pxPerMin: 1,
    slotMinutes: 30,
  };
  expect(rangeFromDrag(370, 250, m)).toEqual({ start: "12:00", end: "14:30" }); // upward drag
  expect(rangeFromDrag(-50, 10, m)).toEqual({ start: "08:00", end: "08:30" });
  expect(rangeFromDrag(880, 2000, m)).toEqual({ start: "22:30", end: "23:00" });
  expect(rangeFromDrag(100, 101, m)).toEqual({ start: "09:30", end: "10:00" }); // a click is one slot
});
test("EventEditor on a repeating 行程 asks 只改這次 or 全部 before saving", async () => {});
test("EventEditor shows the api error under the form", async () => {});
```

- [ ] **Step 2: Run** `pnpm exec vitest run src/renderer`. Expected: FAIL.

- [ ] **Step 3: Implement the 週曆** to product.md §1:
  - **WeekHeader**: 上一週, 今天, 下一週, the week's date range, 復原 / 重做 (disabled when not
    possible; their tooltips show the label), 設定. Ctrl+Z and Ctrl+Y do the same.
  - **WeekView**: 7 day columns from `weekStartsOn`, hours `dayStart`–`dayEnd`, grid lines at
    `slotMinutes`, today's column marked, a now-line on today. 行程 are blocks in their 類別
    color showing title and time; 未分類 uses a neutral color.
  - **Creating**: pointer down on empty grid, drag, release → EventEditor opens at the range
    with the title focused. Esc cancels.
  - **Moving and resizing**: drag a block to move it (to another day too), drag its bottom edge
    to resize, both snapped. On a repeating 行程 the drop asks 只改這次 / 全部.
  - **EventEditor**: 標題, 類別 (select, with 未分類), 日期, 開始, 結束, 備註, 每週重複 with an
    optional 結束日期, 儲存, 刪除 (repeating: 只刪這次 / 全部).
  - The `notice` shows once as a dismissible line at the top.
  - `App.test.tsx` becomes: with a fake `window.api`, the week shows 「今天」 and a 行程 title.

- [ ] **Step 4: Run** `pnpm exec vitest run src/renderer`. Expected: PASS.

- [ ] **Step 5: Hand check with `pnpm dev`:** create a 行程 by dragging; drag upward; move one to
      another day; resize; make a weekly class, change one week with 只改這次, then rename the series
      with 全部 and confirm the changed week kept its time; overlap three 行程; undo and redo with
      the keyboard; restart and confirm everything is still there.

- [ ] **Step 6: Commit** `feat: add the weekly calendar`.

---

### Task 7: 設定 (類別 and week options)

**Files:**

- Create: `src/renderer/src/settings/{SettingsScreen,CategoryList}.tsx`
- Modify: `App.tsx` (switch between 週曆 and 設定)
- Test: `settings/CategoryList.test.tsx`

- [ ] **Step 1: Write the failing test**: CategoryList renders the five default 類別; renaming
      one calls `updateCategory`; adding 「家教」 calls `addCategory`; 刪除 calls `deleteCategory`
      and the list says 行程會改為未分類 before it (a one-line note, not a dialog).

- [ ] **Step 2: Run** `pnpm exec vitest run src/renderer/src/settings`. Expected: FAIL.

- [ ] **Step 3: Implement** 設定 with two sections: **類別** (name, color picker, add, delete) and
      **週曆** (每週第一天 週一/週日, 顯示時間 開始/結束, 時間刻度 15/30/60). Changes save at once.
      ← 回到週曆 returns.

- [ ] **Step 4: Run** `pnpm check` and `pnpm build`. Expected: PASS.

- [ ] **Step 5: Commit** `feat: add category and week settings`.

---

### Finish

- [ ] Show the owner the 週曆 (`pnpm dev`, or screenshots) and adjust the look to their notes
      before merging.
- [ ] One whole-branch review by a fresh general-purpose reviewer against this plan and the
      spec; fix what it finds.
- [ ] `pnpm check` and `pnpm build` pass; report the real output.
- [ ] Delete this plan, merge `feat/rebuild` into `main` with `--no-ff`.
