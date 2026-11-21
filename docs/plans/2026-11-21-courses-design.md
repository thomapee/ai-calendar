# Courses and assignments: design

Plan 2 of the rebuild. Builds [product.md](../product.md) §2 without the AI parts, which plan 3
connects. Approved by the owner 2026-11-21. Deleted after the plan is merged; the lasting facts go
into product.md and architecture.md.

## Intent

A student keeps each course's 教材 and each 作業's files in one predictable place they can open
in File Explorer, sees every unfinished 作業 on the week at its 截止, and plans the work by
dragging 步驟 onto the week. Plan 3's agent then works inside the same folders and through the
same actions.

**Success:** a student adds 微積分 with its class time and two PDFs, adds 期中報告 with its sheet
and three 步驟, drags 步驟 onto Wednesday evening, ticks one off, and finds everything under
`文件\AI日曆\微積分` in File Explorer.

**Non-goals (this plan):** the AI breaking down or completing 作業; reordering 步驟; watching
folders live; moving the 工作資料夾 for the student; grades, 學分, semesters.

**Anti-goals:** the app changing a 教材 file; a lost file because of an app action; any
nagging about overdue work.

## Owner decisions

- Files live in visible folders under `文件\AI日曆` (changeable in 設定), not inside the app and
  not linked in place.
- Layout: a 課程 page (course list on the left, the course on the right) behind a 週曆 | 課程
  switch, and a collapsible 作業 panel on the right of the week.
- Adding a file copies it in; the original stays. Removing a file sends it to the Recycle Bin.
- Deleting a 課程 or 作業 removes it from the app only; its folder stays and the app says where.
- Renaming a 課程 renames its folder.
- A 步驟 dropped on the week becomes a 行程 as long as its estimate, or 1 hour without one.
- 步驟 are added by hand for now.

## Approaches considered

1. **Folders hold the files, data.json holds the rest (chosen).** File lists are read from the
   folders, so files dropped in via File Explorer appear; data.json stores each folder's path.
   Undo covers data, and disk follows data for folder paths only.
2. **data.json lists every file.** Exact undo of file additions, but files added in File
   Explorer would be invisible until imported, and the list drifts from the disk.
3. **Files hidden in the app's data folder** or **linked in place**: both rejected by the owner.

## Folders

```
<工作資料夾>\                 default: 文件\AI日曆 (settings.workspaceRoot null = default)
  <課程>\                     course.folder, relative to the 工作資料夾 (or absolute)
    教材\
    作業\<作業>\              assignment.folder, relative to the course folder
      附件\
      產出\
```

- Folder names come from the 課程 / 作業 name with Windows-invalid characters (`<>:"/\|?*`,
  control characters, trailing dots and spaces, reserved names like `CON`) replaced by `_`. A name
  already taken on disk gets ` (2)`, ` (3)`.
- **Disk follows data.** After every store change, including 復原 and 重做, the main process
  compares the previous and new data: a folder path that changed is renamed on disk when the old
  folder exists and the new one does not; a folder that does not exist is created (with its
  `教材`, `附件`, `產出`). Nothing is ever deleted, and files inside are never touched. So undoing a
  rename renames the folder back, and undoing a delete finds the folder still there.
- **Missing folder** (moved or renamed in File Explorer, outside the sync): the course or 作業
  shows 「找不到資料夾」 with 重新指定 (pick a folder, stored as an absolute path) and 重新建立.
- **教材 are read-only:** files copied into `教材` get the read-only attribute, and listing a
  `教材` folder sets it on any file that lacks it. Before trashing a read-only file the attribute
  is cleared, so Windows does not ask.
- File lists show the top level of a folder (subfolders appear as folders), re-read when a screen
  opens, after the app's own file operations, and when the window regains focus.
- A name clash on copy-in becomes `名稱 (2).ext`; nothing is overwritten.
- File operations are not undoable (Recycle Bin instead) and do not enter the undo history.
- Every path the renderer sends for trash or open is checked to be inside the folder it names;
  anything else is refused.

## Data

No schema version change: `courses` and `assignments` are still empty in every data file.

- `Course.folder` and `Assignment.folder` are relative paths (course to the 工作資料夾, 作業 to
  its course folder), or absolute after 重新指定.
- **Display color:** a 行程 with a `courseId` takes the course color; otherwise its 類別 color.
- **Class times** are repeating 行程 with the `courseId`, the 課程 category when one with that
  name exists (else null), and the course name as title. Added from the course page by weekday
  and time; the first date is that weekday in the current week. Edited and deleted on the week
  like any 行程, or from the course page.
- **Step 行程** carry `courseId`, `assignmentId` and `stepId`, title `作業：步驟`, category null.
  A done 步驟 shows its 行程 dimmed with a check.

## Actions

All in `actions/`, each one undoable entry with a 繁體中文 label, used later by the agent.

- `addCourse({name, color?})`, `updateCourse(id, {name?, color?})`, `deleteCourse(id)`: deleting
  also removes the course's class 行程, 作業 and step 行程, in one entry.
- `addClassTime(courseId, {weekday, start, end})`: weekly, no end date.
- `addAssignment(courseId, {title, due?, description?})`, `updateAssignment(id, {title?, due?,
description?, status?})`, `deleteAssignment(id)` (also removes its step 行程).
- `addStep(assignmentId, {title, minutes?})`, `updateStep(id, {title?, minutes?, done?})`,
  `deleteStep(id)` (also removes its 行程), `scheduleStep(id, {date, start})`.
- `relinkFolder(kind, id, absolutePath)` for 重新指定; `setWorkspaceRoot(path | null)`.
- Checks: 請輸入課程名稱, 已有同名課程, 請輸入作業標題, 請輸入步驟名稱, plus the existing time checks.
  A renamed course or 作業 gets a new folder name by the rules above.

## Files module

`main/files/`, behind `window.api`, outside the undo history: `listFiles(kind, id)` for 教材,
附件, 產出; `addFiles(kind, id, paths)`; `trashFile(kind, id, name)`; `openFile(kind, id, name)`;
`openFolder(kind, id)`; `pickFolder()`. The preload adds `pathForFile(file)` (Electron
`webUtils`), because a sandboxed renderer cannot read a dropped file's path.

## Screens

- **Header:** 週曆 | 課程 switch, 復原 / 重做 and 設定 on both pages (Ctrl+Z / Ctrl+Y too, except
  while typing in a text field, where they edit the text).
- **課程 page:** course list with color dots and ＋ 新增課程; the course shows name and color
  (editable), 開啟資料夾, 上課時間 (list, ＋), 教材 (files; drop or 加入檔案), 作業 (title, 截止,
  status; ＋). Empty state invites adding the first course.
- **作業 detail** (inside the 課程 page): title, 截止 (optional; a date alone means 23:59), 說明, 附件, 步驟
  (checkbox, title, estimate, delete; ＋), 產出, 已繳交 toggle, 開啟資料夾, 刪除.
- **Week:** a collapsible 作業 panel on the right lists unfinished 作業 by 截止 (none last) with
  their unfinished 步驟; a 步驟 is dragged onto the grid (pointer events, with a ghost; the drop
  slot snaps to the 時間刻度; a 行程 that would pass 23:59 is cut there) and becomes a 行程. Each unfinished 作業 with a 截止 in the week shows
  a marker at that time in its day; clicking it opens the 作業.
- **設定:** 工作資料夾 with 變更 (folder picker) and 還原預設. Changing it moves nothing; existing
  relative folders are looked up under the new location.

## Left to the builder

Component split, exact copy beyond the strings above, the default course colors (reuse the 類別
palette), panel width and collapse state (remember per window), and how the grid exposes
pointer-to-slot mapping for the panel drop.
