# Courses and Assignments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 課程 with class times and 教材, 作業 with 附件, 步驟 and 產出, all kept in visible folders
under the 工作資料夾, unfinished 作業 on the week, and 步驟 dragged onto the week.

**Architecture:** New actions in `main/actions/` change data.json through the store as before. A
new `main/courses/` module owns folder names and paths, keeps folders in step with the data after
every change (undo included), and does file operations through injected Electron functions. The
renderer gets a 課程 page, an 作業 panel on the week, and a 工作資料夾 setting.

**Tech Stack:** Electron 45, React 19, TypeScript strict, Tailwind 4, zod 4, Vitest 5 + Testing
Library. No new dependencies.

**Spec:** `docs/plans/2026-11-21-courses-design.md` (approved), within `docs/product.md` §2.

## Global Constraints

- No new dependencies. Electron's `shell`, `dialog`, `app` and `webUtils` cover files.
- Every student-facing string is Traditional Chinese; code, comments and commits English.
- Modules are imported only through their `index.ts`. Tests sit next to the code.
- Every data change goes through `actions/` and `store.change`, one undo entry with a 繁體中文
  label. File operations never enter the undo history.
- The app never deletes a folder and never changes a file inside `教材`; removing a file uses
  the Recycle Bin.
- `pnpm check` green at the end of every task; commit per task on `feat/courses`.

## Review Focus

1. Names with `<>:"/\|?*`, trailing dots or spaces, reserved names (`CON`, `com1.txt`), or two
   names that clean to the same folder: valid, distinct folders (Task 1).
2. 復原 / 重做 after add, rename and delete of a 課程 or 作業: folders renamed back or found
   again, never deleted, files untouched (Task 4).
3. Folders changed outside the app: files dropped in via File Explorer appear; a moved folder
   shows 找不到資料夾 instead of an error or a silent empty list (Tasks 5, 8).
4. Adding a file whose name exists, adding a folder, trashing a read-only 教材, a name with `..`
   or a separator sent from the renderer: copy as `名稱 (2)`, no overwrite, no prompt, refusal
   (Task 5).
5. A 步驟 dropped at 23:30 with a 2-hour estimate, one with no estimate, a 截止 given as a date
   only, a 作業 marked 已繳交: cut at 23:59, 1 hour, 23:59, marker and panel entry gone
   (Tasks 3, 10).

---

### Task 1: Folder names and paths

**Files:**

- Create: `src/main/courses/names.ts`, `src/main/courses/paths.ts`, `src/main/courses/index.ts`
- Test: `src/main/courses/names.test.ts`, `src/main/courses/paths.test.ts`

**Interfaces:**

- Produces:
  - `folderName(name: string): string`: replaces `<>:"/\|?*` and control characters with `_`,
    strips trailing dots and spaces, appends `_` to a reserved device name (`CON`, `PRN`, `AUX`,
    `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`, also before an extension), `_` when nothing is left.
  - `uniqueName(base: string, taken: readonly string[]): string`: `base`, or `base (2)`,
    `base (3)`…, compared case-insensitively.
  - `type FolderKind = "課程" | "作業" | FileKind`, `type FileKind = "教材" | "附件" | "產出"`
    (exported from `src/shared/types.ts`, since the renderer uses them).
  - `workspaceRoot(data: Readonly<Data>, defaultRoot: string): string`.
  - `courseDir(root: string, course: Course): string` = `path.resolve(root, course.folder)`.
  - `assignmentDir(root: string, course: Course, a: Assignment): string`.
  - `folderOf(data, defaultRoot, kind: FolderKind, id: string): string | null`: course id for
    課程 and 教材, assignment id for 作業, 附件, 產出; null for an unknown id (callers turn it into
    their own error, so `courses/` does not import `actions/`, which imports `courses/`).

- [ ] **Step 1: Write the failing tests**
  - `folderName`: `"微積分"` → `"微積分"`; `"a/b:c?"` → `"a_b_c_"`; `"報告. "` → `"報告"`;
    `"CON"` → `"CON_"`; `"com1.txt"` → `"com1_.txt"`; `"..."` → `"_"`.
  - `uniqueName("微積分", ["微積分", "微積分 (2)"])` → `"微積分 (3)"`; `uniqueName("Calc",
["calc"])` → `"Calc (2)"`; `uniqueName("x", [])` → `"x"`.
  - `folderOf`: 教材 of a course with folder `"微積分"` under root `R` → `R\微積分\教材`; 產出 of
    an assignment with folder `"作業\期中報告"` → `R\微積分\作業\期中報告\產出`; an absolute
    course folder ignores the root; an unknown id → null; `workspaceRoot` returns
    `settings.workspaceRoot` when set, else the default.
- [ ] **Step 2: Run** `pnpm vitest run src/main/courses` — Expected: FAIL, modules missing.
- [ ] **Step 3: Implement** the functions above (`path` from `node:path`).
- [ ] **Step 4: Run** `pnpm vitest run src/main/courses` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add course folder names and paths`.

### Task 2: 課程 and class-time actions

**Files:**

- Create: `src/main/actions/courses.ts`; Test: `src/main/actions/courses.test.ts`
- Modify: `src/shared/schema.ts`, `src/main/actions/index.ts`

**Interfaces:**

- Consumes: `folderName`, `uniqueName` (Task 1).
- Produces (each `(store: Store, …)`):
  - `addCourse(store, {name: string; color?: string}): Promise<string>`: folder =
    `uniqueName(folderName(name), relative folders of the other courses)`; color defaults to the
    first default 類別 color no course uses yet, cycling. Label `新增課程：<name>`.
  - `updateCourse(store, id, {name?, color?})`: a new name gives a new folder by the same rule,
    unless the folder is absolute (relinked). Label `修改課程：<name>`.
  - `deleteCourse(store, id)`: removes the course, its 作業, and every 行程 with its `courseId`.
    Label `刪除課程：<name>`.
  - `addClassTime(store, courseId, {date, start, end}): Promise<string>`: a weekly 行程 with no end
    date, title = course name, `courseId`, category = the one named 課程 if it exists else null.
    Label `新增上課時間：<name>`.
  - Schemas `courseInputSchema`, `coursePatchSchema` (color `#rrggbb`), `classTimeInputSchema`.
  - Messages: 請輸入課程名稱, 已有同名課程, 找不到這個課程, 結束時間要晚於開始時間.

- [ ] **Step 1: Write the failing tests** (with `openTempStore`)
  - adding `"微積分"` twice → second throws 已有同名課程; `"a/b"` then `"a_b"` → folders `"a_b"`
    and `"a_b (2)"`; empty name → 請輸入課程名稱.
  - renaming `"微積分"` to `"微積分二"` → folder `"微積分二"`; a course with an absolute folder
    keeps it on rename.
  - deleting a course removes its 作業, its class 行程 and its step 行程, leaves other 行程, and
    one `undo()` brings all of them back.
  - `addClassTime` → a 行程 with `repeat {until: null, skip: []}`, the 課程 category id, the
    course name; `end <= start` → 結束時間要晚於開始時間.
- [ ] **Step 2: Run** `pnpm vitest run src/main/actions/courses.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** in `courses.ts`, following the shape of `categories.ts`.
- [ ] **Step 4: Run** the same — Expected: PASS; then `pnpm vitest run src/main` all PASS.
- [ ] **Step 5: Commit** `feat: add course actions`.

### Task 3: 作業, 步驟 and folder actions

**Files:**

- Create: `src/main/actions/assignments.ts`, `src/main/actions/workspace.ts`
- Test: `src/main/actions/assignments.test.ts`, `src/main/actions/workspace.test.ts`
- Modify: `src/shared/schema.ts`, `src/main/actions/index.ts`

**Interfaces:**

- Produces:
  - `addAssignment(store, courseId, {title, due?: string | null, description?}): Promise<string>`:
    folder `path.join("作業", uniqueName(folderName(title), sibling folders))`, status 未完成.
  - `updateAssignment(store, id, {title?, due?, description?, status?})`: new title → new folder
    (unless absolute).
  - `deleteAssignment(store, id)`: also removes 行程 with its `assignmentId`.
  - `addStep(store, assignmentId, {title, minutes?: number | null}): Promise<string>`,
    `updateStep(store, id, {title?, minutes?, done?})`, `deleteStep(store, id)` (also removes 行程
    with its `stepId`).
  - `scheduleStep(store, stepId, {date, start}): Promise<string>`: a one-off 行程 titled
    `<作業>：<步驟>`, `courseId`, `assignmentId`, `stepId`, category null, length `minutes ?? 60`,
    end cut at `23:59`. Label `安排步驟：<步驟>`.
  - `relinkFolder(store, kind: "課程" | "作業", id, absolutePath)`;
    `setWorkspaceRoot(store, path: string | null)`.
  - `due` schema: `/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/` or null; `minutes`: integer
    1–1440 or null.
  - Messages: 請輸入作業標題, 請輸入步驟名稱, 找不到這個作業, 找不到這個步驟.
  - Labels: 新增作業／修改作業／刪除作業：<title>, 新增步驟／修改步驟／刪除步驟：<title>,
    重新指定資料夾：<name>, 修改工作資料夾.

- [ ] **Step 1: Write the failing tests**
  - two 作業 titled `"報告"` in one course → folders `作業\報告`, `作業\報告 (2)`.
  - `due: "2026-11-28"` → 輸入有誤 (the renderer sends `T23:59` for a date alone).
  - `scheduleStep` with minutes 120 at `23:30` → end `23:59`; minutes null at `14:00` → end
    `15:00`; at `23:59` → 結束時間要晚於開始時間.
  - deleting a step removes its 行程; deleting a 作業 removes its step 行程.
  - `relinkFolder("課程", id, "D:\\x")` stores the absolute path; `setWorkspaceRoot(null)`.
- [ ] **Step 2: Run** `pnpm vitest run src/main/actions` — Expected: FAIL on the new tests.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add assignment, step and folder actions`.

### Task 4: Folders follow the data

**Files:**

- Create: `src/main/courses/sync.ts`; Test: `src/main/courses/sync.test.ts`
- Modify: `src/main/courses/index.ts`, `src/main/index.ts`

**Interfaces:**

- Produces: `syncFolders(prev: Readonly<Data>, next: Readonly<Data>, defaultRoot: string):
Promise<void>` and `followStore(store: Store, defaultRoot: string): void` (subscribes, keeps the
  previous data, runs syncs one after another, logs failures).
- Rules: for each course and 作業 in `next`: new (id not in `prev`) → `mkdir -p` its folder and
  subfolders (`教材`, or `附件` and `產出`); `folder` changed → rename old to new when old exists
  and new does not, then `mkdir -p` the new one. Nothing else; never delete.

- [ ] **Step 1: Write the failing tests** (temp dir as root, real `Store`)
  - add a course → `R\微積分\教材` exists; add a 作業 → `…\作業\期中報告\附件` and `產出` exist.
  - rename the course with a file inside `教材` → the folder is renamed and the file is there;
    `undo()` → renamed back.
  - delete the course → folder still there; `undo()` → no error, folder unchanged.
  - rename onto a name whose folder already exists on disk → neither folder is removed.
- [ ] **Step 2: Run** `pnpm vitest run src/main/courses/sync.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement**, and call `followStore(store, path.join(app.getPath("documents"),
"AI日曆"))` in `start()` in `src/main/index.ts`.
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat: keep course folders in step with the data`.

### Task 5: File operations

**Files:**

- Create: `src/main/courses/files.ts`; Test: `src/main/courses/files.test.ts`
- Modify: `src/main/courses/index.ts`, `src/shared/types.ts`

**Interfaces:**

- Produces:
  - `type FileEntry = { name: string; isFolder: boolean; size: number; modified: string }`;
    `type FileListing = { folder: string; missing: boolean; files: FileEntry[] }` (shared types).
  - `createFiles(deps: { store: Store; defaultRoot: string; trashItem: (p: string) =>
Promise<void>; openPath: (p: string) => Promise<string>; pickFolder: () =>
Promise<string | null> })` returning:
    `listFiles(kind: FileKind, id)`, `addFiles(kind: FileKind, id, paths: string[]):
Promise<string[]>`, `trashFile(kind: FileKind, id, name)`, `openFile(kind: FileKind, id,
name)`, `openFolder(kind: FolderKind, id)`, `ensureFolder(kind: "課程" | "作業", id)`,
    `pickFolder()`.
  - Errors (ActionError): 找不到這個課程, 找不到這個作業, 找不到資料夾, 找不到這個檔案, 無法開啟這個檔案
    (non-empty `openPath` result).

- [ ] **Step 1: Write the failing tests** (temp dirs, fake `trashItem`/`openPath`)
  - list a missing folder → `{missing: true, files: []}`; files written straight to disk appear,
    folders first, then by name.
  - `addFiles` copies (the source still exists); a second copy of `講義.pdf` → `講義 (2).pdf`;
    a folder path is copied recursively; files added to 教材 are read-only (`(mode & 0o200) ===
0`), and listing 教材 makes a writable file read-only.
  - `trashFile` on a read-only 教材 clears the attribute, then calls `trashItem` with the full
    path; names `"..\\x"`, `"a/b"`, `""` → 找不到這個檔案, `trashItem` not called.
  - `openFile` with `openPath` returning `"error"` → 無法開啟這個檔案.
- [ ] **Step 2: Run** `pnpm vitest run src/main/courses/files.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** with `node:fs/promises` (`cp` with `recursive`, `chmod 0o444` /
      `0o666`).
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add course file operations`.

### Task 6: IPC for courses and files

**Files:**

- Modify: `src/shared/api.ts`, `src/main/ipc/handlers.ts`, `src/main/ipc/handlers.test.ts`,
  `src/preload/index.ts`, `src/main/index.ts`
- Create: `src/renderer/src/test-api.ts` (`fakeApi(overrides?: Partial<Api>): Api`, every method
  resolving ok); Modify: `src/renderer/src/App.test.tsx` to use it.

**Interfaces:**

- Produces on `Api` (invoke methods, each `Promise<Result<…>>`): `addCourse`, `updateCourse`,
  `deleteCourse`, `addClassTime`, `addAssignment`, `updateAssignment`, `deleteAssignment`,
  `addStep`, `updateStep`, `deleteStep`, `scheduleStep`, `relinkFolder`, `setWorkspaceRoot`,
  `listFiles`, `addFiles`, `trashFile`, `openFile`, `openFolder`, `ensureFolder`, `pickFolder`;
  and `pathForFile(file: File): string` (preload only, `webUtils.getPathForFile`, not in
  `InvokeMethod`).
- `createHandlers(store, notice, files)` where `files` is `ReturnType<typeof createFiles>`; main
  builds it with `shell.trashItem`, `shell.openPath` and `dialog.showOpenDialog({properties:
["openDirectory"]})`.

- [ ] **Step 1: Write the failing tests**: `addCourse` through the handlers returns `{ok: true}`
      and the course is in `state()`; `addCourse({name: ""})` → `{ok: false, error: "請輸入課程名稱"}`;
      `trashFile` with a bad name → `{ok: false, error: "找不到這個檔案"}`; every `CHANNELS` key except
      `state` has a handler.
- [ ] **Step 2: Run** `pnpm vitest run src/main/ipc` — Expected: FAIL.
- [ ] **Step 3: Implement**; `pnpm typecheck` catches a missing preload entry.
- [ ] **Step 4: Run** `pnpm check` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: expose courses and files over ipc`.

### Task 7: App shell and course colors on the week

**Files:**

- Create: `src/renderer/src/ui/AppHeader.tsx`, `src/renderer/src/week/colors.ts`
- Test: `src/renderer/src/week/colors.test.ts`, `src/renderer/src/App.test.tsx`
- Modify: `src/renderer/src/App.tsx`, `src/renderer/src/week/WeekHeader.tsx`,
  `src/renderer/src/week/WeekPage.tsx`, `src/renderer/src/week/WeekView.tsx`

**Interfaces:**

- Produces: `occurrenceColor(data: Readonly<Data>, occ: {categoryId; courseId}): string` (course
  color, else 類別 color, else `#8d999b`). `AppHeader` holds the 週曆 | 課程 switch, 復原 / 重做,
  設定 and a slot for page controls (the week's range and arrows). Ctrl+Z / Ctrl+Y move from
  `WeekPage` to `App`, still ignoring auto-repeat and text fields. App screen state: `{page:
"week" | "courses" | "settings"; courseId?: string; assignmentId?: string}`, with
  `openAssignment(id)` used by the week later.

- [ ] **Step 1: Write the failing tests**: `occurrenceColor` with a `courseId` returns the course
      color even when the 類別 differs; App test: clicking 課程 shows the 課程 page's empty state
      「還沒有課程」, clicking 週曆 shows the week again; Ctrl+Z on the 課程 page calls `undo`.
- [ ] **Step 2: Run** `pnpm vitest run src/renderer` — Expected: FAIL.
- [ ] **Step 3: Implement** (a placeholder 課程 page with the empty state is enough here).
- [ ] **Step 4: Run** `pnpm check` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add the page switch and course colors`.

### Task 8: 課程 page

**Files:**

- Create in `src/renderer/src/courses/`: `CoursesPage.tsx`, `CourseList.tsx`,
  `CourseDetail.tsx`, `ClassTimes.tsx`, `FileList.tsx`, `use-files.ts`
- Test: `CoursesPage.test.tsx`, `FileList.test.tsx`

**Interfaces:**

- Consumes: `Api` methods from Task 6; `inputClass`, `Button`.
- Produces: `FileList({kind, id, title})`: lists via `useFiles(kind, id)` (reloads on mount, after
  own operations, and on window `focus`), adds through 加入檔案 (hidden file input) and drop
  (`window.api.pathForFile`), opens on double-click, 移到資源回收筒 per file, and shows
  「找不到資料夾」 with 重新指定 (`pickFolder` → `relinkFolder`) and 重新建立 (`ensureFolder`)
  when `missing`. Reused by Task 9.
- 上課時間: weekday (一–日), start, end; sends `addClassTime` with the date of that weekday in the
  current week (`weekDates`). Lists the course's class 行程 with 刪除 (`deleteEvent`, 全部).

- [ ] **Step 1: Write the failing tests** (`fakeApi`)
  - empty state 「還沒有課程」 with 新增課程; adding `"微積分"` calls `addCourse({name: "微積分"})`.
  - selecting a course shows its name, 上課時間, 教材 and 作業 sections; adding 週一 10:10–12:00
    calls `addClassTime` with that week's Monday.
  - `FileList` with `listFiles` → `{missing: true}` shows 找不到資料夾 and 重新建立 calls
    `ensureFolder`; dropping a file calls `addFiles` with the path from `pathForFile`.
  - 刪除課程 asks once, then calls `deleteCourse` and shows 「已刪除，資料夾仍在 <folder>」.
- [ ] **Step 2: Run** `pnpm vitest run src/renderer/src/courses` — Expected: FAIL.
- [ ] **Step 3: Implement** in the week's visual language (paper, line, ink tokens).
- [ ] **Step 4: Run** `pnpm check` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add the course page`.

### Task 9: 作業 detail

**Files:**

- Create: `src/renderer/src/courses/AssignmentDetail.tsx`, `StepList.tsx`
- Test: `AssignmentDetail.test.tsx`

**Interfaces:**

- Consumes: `FileList` (Task 8); `addStep`, `updateStep`, `deleteStep`, `updateAssignment`,
  `deleteAssignment`.
- Shows title, 截止 (date, optional time; a date alone is sent as `T23:59`; cleared → null), 說明,
  附件, 步驟 (checkbox, title, estimate in minutes, delete; ＋ 新增步驟), 產出, 已繳交 toggle,
  開啟資料夾, 刪除作業. Text fields save on blur.

- [ ] **Step 1: Write the failing tests**: setting 截止 to 2026-11-28 with no time calls
      `updateAssignment(id, {due: "2026-11-28T23:59"})`; ticking a step calls `updateStep(id, {done:
true})`; 已繳交 calls `updateAssignment(id, {status: "已繳交"})`.
- [ ] **Step 2: Run** `pnpm vitest run src/renderer/src/courses` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add the assignment detail`.

### Task 10: 作業 on the week

**Files:**

- Create: `src/renderer/src/week/AssignmentPanel.tsx`, `src/renderer/src/week/due.ts`
- Test: `src/renderer/src/week/due.test.ts`, `src/renderer/src/week/drag.test.ts`,
  `src/renderer/src/week/AssignmentPanel.test.tsx`, `src/renderer/src/week/layout.test.ts`
- Modify: `drag.ts`, `layout.ts`, `WeekView.tsx`, `WeekPage.tsx`

**Interfaces:**

- Produces:
  - `dueMarkers(data, weekDates: string[]): { assignment: Assignment; day: number; time: string
}[]`: unfinished 作業 with a 截止 in the week.
  - `visibleHours(dayStart, dayEnd, occs, extraTimes: string[] = [])`: also widens to include
    each extra time.
  - `slotAt(m: GridMetrics, y: number): string`: the snapped start time at `y` pixels.
  - `AssignmentPanel({data, onOpen, onDragStep})`: unfinished 作業 sorted by 截止 (none last)
    with their unfinished 步驟 and estimates; collapsible (state kept in `localStorage`, read and
    written in try/catch).
  - Dragging a 步驟 (pointer events, a ghost under the pointer, the target slot highlighted on the
    grid) and releasing over a day calls `scheduleStep(stepId, {date, start})`; releasing outside
    the grid does nothing. A step 行程 whose 步驟 is done renders dimmed with ✓. A due marker is
    a line with the 作業 title at its time; clicking it calls `openAssignment`.

- [ ] **Step 1: Write the failing tests**
  - `dueMarkers`: a 已繳交 作業 and one due next week are left out; `"2026-11-28T23:59"` in the
    week of 11-23 (Monday start) → day 5, `"23:59"`.
  - `visibleHours("08:00", "23:00", [], ["23:59"])` → end `"23:59"`.
  - `slotAt({dayStart: "08:00", pxPerMin: 1.2, slotMinutes: 30, dayEnd: "23:00"}, 1.2 * 75)` →
    `"09:00"` (floor to the slot).
  - `AssignmentPanel` lists 作業 by 截止 with none last and hides done steps.
- [ ] **Step 2: Run** `pnpm vitest run src/renderer/src/week` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: show assignments on the week`.

### Task 11: 工作資料夾 setting

**Files:**

- Modify: `src/renderer/src/settings/SettingsScreen.tsx`; Test:
  `src/renderer/src/settings/SettingsScreen.test.tsx`

**Interfaces:**

- Consumes: `pickFolder`, `setWorkspaceRoot`, `openFolder`.
- Shows the current 工作資料夾 (the default shown as `文件\AI日曆`), 變更 (picker →
  `setWorkspaceRoot(path)`), 還原預設 (`setWorkspaceRoot(null)`, shown only when set), and the
  note 「變更位置不會搬移檔案，請先在檔案總管把資料夾搬過去」.

- [ ] **Step 1: Write the failing test**: 變更 with `pickFolder` resolving `"D:\\課業"` calls
      `setWorkspaceRoot("D:\\課業")`; 還原預設 calls `setWorkspaceRoot(null)`.
- [ ] **Step 2: Run** `pnpm vitest run src/renderer/src/settings` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add the workspace folder setting`.

### Finish

- [ ] Update `docs/architecture.md` (the `courses/` module, files over IPC) and `docs/product.md`
      if anything changed; `pnpm check` and `pnpm build` PASS.
- [ ] Hand check with `pnpm dev`: the trial path in the design's Success line, plus renaming a
      course and undoing it while File Explorer shows the folder.
- [ ] Whole-branch review, fixes RED→GREEN, then owner review before merging into `main`.
