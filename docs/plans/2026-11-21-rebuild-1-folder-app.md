# Rebuild 1: Clean Slate and Folder App — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the calendar codebase with a small Electron + React app that shows and manages
the 工作資料夾 (courses, 教材, 作業) exactly as [product.md](../product.md) describes, with no AI
yet.

**Architecture:** One Electron process tree built by electron-vite. The main process owns the
folder (scan, watch, file operations, settings, API key); the renderer is React and talks to it
only through a typed `window.api`. The folder is the source of truth; there is no database.

**Tech Stack:** Electron 45, electron-vite 6, React 19, TypeScript strict, Tailwind CSS 4, zod,
Vitest + Testing Library, ESLint + Prettier, pnpm.

**Spec:** [docs/product.md](../product.md), [docs/architecture.md](../architecture.md).

**The rebuild is four plans, each ending in working software:**

1. This plan: clean slate, folder app, settings and key.
2. Transcription: DOCX, PPTX, XLSX converters; the PDF and image transcriber after a cost check
   on one real PDF.
3. Agent: Pi embedded in the main process, our tools and write guards, chat UI, .docx export.
4. Installer: trimmed electron-builder config, NSIS build, hand check on a clean machine.

## Global Constraints

- Everything a student reads is Traditional Chinese (zh-Hant-TW), with the exact terms of
  product.md: 課程, 作業, 教材, 教材MD, 附件, 產出, 舊版, 作業說明, 截止日, 狀態, 未完成, 已繳交,
  工作資料夾, 設定, 在檔案總管開啟.
- Folder names are spelled only in `src/main/workspace/layout.ts`.
- The renderer has no Node access: `contextIsolation: true`, `sandbox: true`,
  `nodeIntegration: false`. Every IPC input is validated with zod in the main process.
- No database, no Next.js, no SQLite. Settings live in `userData/config.json`; the key in
  `userData/gemini-key.bin` via `safeStorage`.
- New dependencies this plan adds (owner approves them by approving this plan): `electron-vite`
  6.0.0 (builds main, preload and renderer), `vite` 8.3.5 (its peer), `@tailwindcss/vite` 4.3.5
  (Tailwind without Next), `eslint-plugin-react-hooks` 7 (the hook rules Next's ESLint config
  used to provide). pnpm's minimum release age stays on.
- Removed dependencies: `next`, `eslint-config-next`, `better-sqlite3`, `@types/better-sqlite3`,
  `drizzle-orm`, `drizzle-kit`, `ical.js`, `@date-fns/tz`, `ulid`, `opencc-js` (plan 3 adds it
  back), `@tailwindcss/turbopack`, `@playwright/test`, `fast-check`, `@vitest/coverage-v8`,
  `lefthook`, `@commitlint/cli`, `@commitlint/config-conventional`.
- Paths crossing IPC are relative to the workspace root with `/` separators and are resolved
  with `resolveInside`; anything that escapes the root is refused.
- Removing from the app goes to the Recycle Bin (`shell.trashItem`). Writes use
  temp-file-and-rename.

## Review Focus

1. The 工作資料夾 is deleted, renamed or on an unplugged drive while the app runs: the app shows
   「找不到工作資料夾」 with a way to choose it again, and does not crash. (Task 3, Task 6)
2. 作業說明.md edited by hand into odd shapes (CRLF, BOM, full-width colon, missing lines, a bad
   date): the 作業 still lists, with 截止日 empty and 狀態 未完成 where unreadable. (Task 2)
3. Adding a file whose name already exists: it is copied as 「講義 (2).pdf」 and the original is
   untouched. (Task 4)
4. A path from the renderer such as `../../Windows` or `C:\Windows`: refused. (Task 2, Task 6)
5. Unzipping 200 files into 教材 at once: one rescan, not 200. (Task 5)

---

## File Structure

```
CLAUDE.md, README.md                     rewritten, short
package.json, pnpm-workspace.yaml        scripts and deps for electron-vite
electron.vite.config.ts
tsconfig.json                            references the two below
tsconfig.node.json                       src/main, src/preload, src/shared, configs
tsconfig.web.json                        src/renderer, src/shared (DOM, no Node types)
vitest.config.mts                        two projects: main (node), renderer (jsdom)
eslint.config.mjs                        typescript-eslint + react-hooks + prettier
src/shared/types.ts                      Workspace, Course, Assignment, FileEntry, Brief
src/shared/api.ts                        the Api interface and IPC channel names
src/main/index.ts                        app lifecycle, window, wiring
src/main/model.ts                        MODEL constant
src/main/workspace/index.ts              public surface of the module
src/main/workspace/layout.ts             folder names, path helpers, validateName, resolveInside
src/main/workspace/fs-utils.ts           writeFileAtomic, uniqueName
src/main/workspace/scan.ts               scanWorkspace
src/main/workspace/ops.ts                create, rename, addFiles, protectMaterials, trash
src/main/workspace/watch.ts              watchWorkspace (debounced)
src/main/assignment/index.ts
src/main/assignment/brief.ts             parseBrief, formatBrief
src/main/settings/index.ts
src/main/settings/config.ts              loadConfig, saveConfig
src/main/settings/key-store.ts           ported from main:desktop/src/key-store.ts
src/main/settings/key-check.ts           ported from main:desktop/src/key-check.ts
src/main/ipc/handlers.ts                 createHandlers(deps), registerHandlers
src/preload/index.ts                     exposes window.api
src/renderer/index.html
src/renderer/src/main.tsx, App.tsx, app.css
src/renderer/src/use-app-state.ts        state + subscription hook
src/renderer/src/lib/home-list.ts        homeList
src/renderer/src/screens/{Setup,Home,Course,Assignment,Settings}Screen.tsx
src/renderer/src/components/{MaterialTree,NameForm,FileList}.tsx
```

---

### Task 1: Clean slate and empty app

Removes everything from the calendar era, the process rules and the old tooling, and leaves an
Electron window that opens and shows 「AI日曆」.

**Files:**

- Delete: `src/`, `desktop/`, `e2e/`, `e2e-desktop/`, `eval/`, `drizzle/`, `public/`,
  `drizzle.config.ts`, `next.config.ts`, `next-env.d.ts`, `playwright.config.ts`,
  `playwright.desktop.config.ts`, `vitest.eval.config.mts`, `vitest.setup.ts`,
  `commitlint.config.mjs`, `lefthook.yml`, `electron-builder.yml` (plan 4 writes a new one),
  `AGENTS.md`, `docs/adr/`, `docs/glossary.md`, `docs/desktop.md`, `docs/trial/`,
  `.claude/agents/`, `.claude/skills/`, `.claude/hooks/`, `.env.example` (plan 2 adds one if
  needed), `.vscode/` if it only holds Next settings.
- Modify: `.claude/settings.json` (keep only `permissions`; drop the `playwright` allow entry,
  `hooks`, `enabledPlugins`, `extraKnownMarketplaces`), `.gitignore` (drop the Next, Playwright,
  `.data`, `desktop/*` and `.claude/.checks-pending` entries; add `/out/` and `/dist/`),
  `.prettierignore` (same paths), `package.json`, `pnpm-workspace.yaml` (drop `next` entries
  from `minimumReleaseAgeExclude` and `lefthook`, `sharp`, `unrs-resolver`, `better-sqlite3` from
  `allowBuilds`).
- Create: `CLAUDE.md`, `README.md`, `electron.vite.config.ts`, `tsconfig*.json`,
  `vitest.config.mts`, `vitest.setup.ts`, `eslint.config.mjs`, `src/main/index.ts`,
  `src/main/model.ts`, `src/preload/index.ts`, `src/renderer/index.html`,
  `src/renderer/src/{main.tsx,App.tsx,app.css}`, `src/renderer/src/App.test.tsx`.

**Interfaces:**

- Produces: `MODEL = "gemini-4-hydrogen"` in `src/main/model.ts`; scripts `dev`, `build`,
  `typecheck`, `lint`, `format`, `format:check`, `test`, `check`.

- [ ] **Step 1: Delete the files listed above** with `git rm -r` (never `rm -rf`), then remove
      `.next/`, `coverage/`, `test-results/`, `tsconfig.tsbuildinfo` and `.data/` from disk if the
      owner allows; they are ignored, so leaving them is harmless.

- [ ] **Step 2: Write `CLAUDE.md`** with exactly this text:

```markdown
# AI日曆

Windows desktop app for Taiwanese university students: each course's materials and assignments
live in one folder with a fixed layout, and an AI agent reads the materials and writes files the
student can hand in. Electron + React + TypeScript, pnpm only.

- What it does: `docs/product.md`. How it is built: `docs/architecture.md`.
- Code, comments, commits and docs in English. Everything a student reads, and chat replies to
  the owner, in Traditional Chinese (zh-Hant-TW).
- `pnpm dev` runs the app. `pnpm check` runs typecheck, lint, format check and tests.
- Modules are used only through their `index.ts`. Tests sit next to the code as `*.test.ts(x)`.
- One branch per change, merged into `main`. Ask the owner before adding a dependency.
```

`README.md`: the first paragraph of CLAUDE.md plus `pnpm install` and `pnpm dev`.

- [ ] **Step 3: Update `package.json`.** Remove the dependencies listed in Global Constraints
      with `pnpm remove`, add `electron-vite@6.0.0 vite@8.3.5 @tailwindcss/vite@4.3.5
eslint-plugin-react-hooks@7` as dev dependencies. `main` becomes `out/main/index.js`. Scripts:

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

- [ ] **Step 4: Write the configs.** `electron.vite.config.ts` with the default entry points
      (`src/main/index.ts`, `src/preload/index.ts`, `src/renderer/index.html`) and `react()` plus
      `tailwindcss()` for the renderer. `vitest.config.mts` with `test.projects`: `main` (environment
      `node`, include `src/main/**/*.test.ts`) and `renderer` (environment `jsdom`, include
      `src/renderer/**/*.test.tsx?`, setup `vitest.setup.ts` importing
      `@testing-library/jest-dom/vitest`), `globals: true`. `eslint.config.mjs`: typescript-eslint
      `recommendedTypeChecked` with the four rules the old config set, react-hooks `recommended`,
      `eslint-config-prettier` last, ignores `out/**`, `dist/**`, `.superpowers/**`,
      `.claude/worktrees/**`.

- [ ] **Step 5: Write the failing test** `src/renderer/src/App.test.tsx`:

```tsx
test("shows the app name", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "AI日曆" })).toBeInTheDocument();
});
```

Run `pnpm exec vitest run src/renderer/src/App.test.tsx`. Expected: FAIL (no `App`).

- [ ] **Step 6: Write the minimal app.** `App.tsx` renders `<h1>AI日曆</h1>`. `src/main/index.ts`
      takes the single-instance lock and opens one 1100×750 window with the security options from
      Global Constraints, loading the electron-vite renderer URL in dev and the built file otherwise.
      `src/preload/index.ts` is empty for now. `app.css` is `@import "tailwindcss";`.

- [ ] **Step 7: Verify.** Run `pnpm install`, `pnpm check` (expected: all pass, 1 test),
      `pnpm build` (expected: `out/` written), then `pnpm dev` and confirm the window shows 「AI日曆」.
      Check `git ls-files | wc -l` is under 40.

- [ ] **Step 8: Commit** `chore: remove the calendar app and start the folder app skeleton`.

---

### Task 2: Shared types, layout and 作業說明 parser

**Files:**

- Create: `src/shared/types.ts`, `src/main/workspace/layout.ts`, `src/main/workspace/index.ts`,
  `src/main/assignment/brief.ts`, `src/main/assignment/index.ts`
- Test: `src/main/workspace/layout.test.ts`, `src/main/assignment/brief.test.ts`

**Interfaces:**

- Produces, in `src/shared/types.ts`:

```ts
export type AssignmentStatus = "未完成" | "已繳交";
export type Brief = {
  due: string | null;
  status: AssignmentStatus;
  description: string;
};
/** relPath: from the workspace root, "/" separators. */
export type FileEntry = { name: string; relPath: string; size: number };
export type OutputEntry = FileEntry & { versions: FileEntry[] };
export type MaterialNode =
  | { kind: "dir"; name: string; relPath: string; children: MaterialNode[] }
  | ({ kind: "file" } & FileEntry);
export type Assignment = Brief & {
  course: string;
  name: string;
  attachments: FileEntry[];
  outputs: OutputEntry[];
};
export type Course = {
  name: string;
  materials: MaterialNode[];
  assignments: Assignment[];
};
export type Workspace = { root: string; courses: Course[] };
```

- Produces, in `layout.ts`: `DIR = { materials: "教材", transcripts: "教材MD", assignments: "作業",
attachments: "附件", outputs: "產出", versions: "舊版", conversation: ".對話" } as const`,
  `BRIEF_FILE = "作業說明.md"`, `coursePath(root, course): string`,
  `assignmentPath(root, course, name): string`, `validateName(name: string): string | null`
  (an error message or null), `resolveInside(root: string, relPath: string): string` (absolute
  path; throws `OutsideWorkspaceError`), `toRelPath(root, abs): string`.
- Produces, in `brief.ts`: `parseBrief(text: string): Brief`, `formatBrief(brief: Brief): string`.

- [ ] **Step 1: Write the failing tests.**

```ts
// layout.test.ts
test.each([
  ["", "名稱不能空白"],
  ["   ", "名稱不能空白"],
  ["a/b", '名稱不能包含 \\ / : * ? " < > |'],
  ["期中?", '名稱不能包含 \\ / : * ? " < > |'],
  ["CON", "這個名稱 Windows 不能使用"],
  ["com3", "這個名稱 Windows 不能使用"],
  ["報告.", "名稱結尾不能是句點或空白"],
  [".hidden", "名稱不能以句點開頭"],
  ["x".repeat(101), "名稱太長"],
])("validateName(%j) is %j", (name, msg) =>
  expect(validateName(name)).toBe(msg),
);
test("validateName accepts 統計學 and 作業 3（上）", () => {
  expect(validateName("統計學")).toBeNull();
  expect(validateName("作業 3（上）")).toBeNull();
});
test("resolveInside refuses paths outside the root", () => {
  expect(() => resolveInside("C:/ws", "../x")).toThrow(OutsideWorkspaceError);
  expect(() => resolveInside("C:/ws", "統計學/../../x")).toThrow(
    OutsideWorkspaceError,
  );
  expect(() => resolveInside("C:/ws", "C:/Windows")).toThrow(
    OutsideWorkspaceError,
  );
  expect(resolveInside("C:/ws", "統計學/教材/a.pdf")).toBe(
    path.resolve("C:/ws/統計學/教材/a.pdf"),
  );
  expect(resolveInside("C:/ws", "")).toBe(path.resolve("C:/ws"));
});

// brief.test.ts
test("reads the two header lines and the description", () => {
  expect(
    parseBrief("截止日: 2026-11-28\n狀態: 已繳交\n\n寫一份報告。\n第二行"),
  ).toEqual({
    due: "2026-11-28",
    status: "已繳交",
    description: "寫一份報告。\n第二行",
  });
});
test("tolerates CRLF, a BOM and full-width colons", () => {
  expect(
    parseBrief("\uFEFF截止日：2026-12-02\r\n狀態：未完成\r\n\r\n說明"),
  ).toEqual({
    due: "2026-12-02",
    status: "未完成",
    description: "說明",
  });
});
test("falls back when lines are missing or unreadable", () => {
  expect(parseBrief("只有說明")).toEqual({
    due: null,
    status: "未完成",
    description: "只有說明",
  });
  expect(parseBrief("截止日: 2026-13-40\n狀態: 好了\n\nx")).toEqual({
    due: null,
    status: "未完成",
    description: "x",
  });
  expect(parseBrief("")).toEqual({
    due: null,
    status: "未完成",
    description: "",
  });
});
test("formatBrief round-trips and writes an empty due as blank", () => {
  const b = { due: null, status: "未完成", description: "說明" } as const;
  expect(formatBrief(b)).toBe("截止日: \n狀態: 未完成\n\n說明\n");
  expect(parseBrief(formatBrief(b))).toEqual(b);
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run src/main/workspace src/main/assignment`. Expected:
      FAIL (modules missing).

- [ ] **Step 3: Implement** `layout.ts` and `brief.ts` to the interfaces. `parseBrief` reads
      header lines only from the top (`截止日` and `狀態`, in either order, `:` or `：`), accepts a
      date only if `YYYY-MM-DD` is a real calendar date, and treats everything after the first blank
      line (or after the headers) as the description, trimmed. Reserved Windows names: `CON PRN AUX
NUL COM1-9 LPT1-9`, case-insensitive, with or without an extension. Each module's `index.ts`
      re-exports its public names.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Commit** `feat: add workspace layout, shared types and brief parser`.

---

### Task 3: Scanning the folder

**Files:**

- Create: `src/main/workspace/scan.ts`
- Test: `src/main/workspace/scan.test.ts`

**Interfaces:**

- Consumes: `DIR`, `BRIEF_FILE`, `parseBrief`, the shared types.
- Produces: `scanWorkspace(root: string): Promise<Workspace>`; `class WorkspaceMissingError`.

- [ ] **Step 1: Write the failing tests**, building trees in `fs.mkdtemp(os.tmpdir())`:

```ts
test("lists courses, the 教材 tree and 作業 with their brief", async () => {
  // root/統計學/教材/第1週/講義.pdf, root/統計學/教材/大綱.docx,
  // root/統計學/作業/作業三/作業說明.md ("截止日: 2026-11-28\n狀態: 未完成\n\n算平均"),
  // root/統計學/作業/作業三/附件/作業單.pdf, root/統計學/作業/作業三/產出/作業三.docx,
  // root/統計學/作業/作業三/產出/舊版/作業三 2026-11-21 1530.docx
  const ws = await scanWorkspace(root);
  const c = ws.courses[0]!;
  expect(c.name).toBe("統計學");
  expect(c.materials.map((m) => m.name)).toEqual(["第1週", "大綱.docx"]); // dirs first
  const a = c.assignments[0]!;
  expect(a).toMatchObject({
    course: "統計學",
    name: "作業三",
    due: "2026-11-28",
    status: "未完成",
    description: "算平均",
  });
  expect(a.attachments.map((f) => f.relPath)).toEqual([
    "統計學/作業/作業三/附件/作業單.pdf",
  ]);
  expect(a.outputs).toHaveLength(1);
  expect(a.outputs[0]!.versions.map((v) => v.name)).toEqual([
    "作業三 2026-11-21 1530.docx",
  ]);
});
test("a plain folder made in File Explorer is a course; loose files and hidden entries are not shown", async () => {
  // root/英文寫作/ (empty), root/notes.txt, root/.trash/, root/統計學/作業/.對話/
  const ws = await scanWorkspace(root);
  expect(ws.courses.map((c) => c.name)).toEqual(["英文寫作"]);
});
test("a 作業 folder without 作業說明.md gets defaults", async () => {
  expect((await scanWorkspace(root)).courses[0]!.assignments[0]).toMatchObject({
    due: null,
    status: "未完成",
    description: "",
  });
});
test("a missing root throws WorkspaceMissingError", async () => {
  await expect(scanWorkspace(path.join(root, "nope"))).rejects.toBeInstanceOf(
    WorkspaceMissingError,
  );
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run src/main/workspace/scan.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `scanWorkspace`.** Names starting with `.` are skipped everywhere. Sort
      with `localeCompare(b, "zh-Hant-TW", { numeric: true })`, directories before files in the
      教材 tree. An output's versions are the files in `產出/舊版` whose name starts with the
      output's base name plus a space. `ENOENT` on the root becomes `WorkspaceMissingError`; a
      missing subfolder inside a course is treated as empty.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Commit** `feat: scan the workspace folder into courses and assignments`.

---

### Task 4: Folder operations

**Files:**

- Create: `src/main/workspace/fs-utils.ts`, `src/main/workspace/ops.ts`
- Test: `src/main/workspace/fs-utils.test.ts`, `src/main/workspace/ops.test.ts`

**Interfaces:**

- Consumes: `layout.ts`, `formatBrief`, the shared types.
- Produces:

```ts
export class OpError extends Error {} // message is the zh-Hant text shown to the student
export function writeFileAtomic(
  abs: string,
  data: string | Uint8Array,
): Promise<void>;
export function uniqueName(dir: string, name: string): Promise<string>; // "講義 (2).pdf"
export function createCourse(root: string, name: string): Promise<void>;
export function createAssignment(
  root: string,
  course: string,
  input: { name: string; due: string | null; description: string },
): Promise<void>;
export function updateBrief(
  root: string,
  course: string,
  name: string,
  brief: Brief,
): Promise<void>;
export function renameEntry(
  root: string,
  relPath: string,
  newName: string,
): Promise<void>;
export function addFiles(
  root: string,
  destRelDir: string,
  sources: string[],
): Promise<string[]>;
export function protectMaterials(root: string, ws: Workspace): Promise<void>;
export function trashEntry(
  root: string,
  relPath: string,
  trashItem: (abs: string) => Promise<void>,
): Promise<void>;
```

- [ ] **Step 1: Write the failing tests.**

```ts
test("createCourse makes 教材, 教材MD and 作業", async () => {
  await createCourse(root, "統計學");
  for (const d of ["教材", "教材MD", "作業"])
    expect(await isDir(root, "統計學", d)).toBe(true);
});
test("createCourse refuses a duplicate or invalid name", async () => {
  await createCourse(root, "統計學");
  await expect(createCourse(root, "統計學")).rejects.toThrow("已有同名課程");
  await expect(createCourse(root, "a/b")).rejects.toThrow("名稱不能包含");
});
test("createAssignment writes 作業說明.md, 附件 and 產出", async () => {
  await createCourse(root, "統計學");
  await createAssignment(root, "統計學", {
    name: "作業三",
    due: "2026-11-28",
    description: "算平均",
  });
  expect(await read(root, "統計學/作業/作業三/作業說明.md")).toBe(
    "截止日: 2026-11-28\n狀態: 未完成\n\n算平均\n",
  );
  await expect(
    createAssignment(root, "統計學", {
      name: "作業三",
      due: null,
      description: "",
    }),
  ).rejects.toThrow("已有同名作業");
});
test("addFiles copies into 教材 with a unique name and marks it read-only", async () => {
  // existing 統計學/教材/講義.pdf; source file 講義.pdf elsewhere
  const added = await addFiles(root, "統計學/教材", [src]);
  expect(added).toEqual(["統計學/教材/講義 (2).pdf"]);
  expect((await fs.stat(abs(added[0]!))).mode & 0o200).toBe(0);
  expect(await read(root, "統計學/教材/講義.pdf")).toBe(originalContent);
});
test("addFiles only accepts a course's 教材 (or a subfolder) or an assignment's 附件", async () => {
  await expect(
    addFiles(root, "統計學/作業/作業三/產出", [src]),
  ).rejects.toThrow(OpError);
  await expect(addFiles(root, "../x", [src])).rejects.toThrow();
});
test("protectMaterials makes writable originals read-only and leaves 教材MD alone", async () => {});
test("renameEntry renames a course folder and refuses an existing sibling", async () => {});
test("trashEntry clears read-only first and passes the absolute path", async () => {
  // read-only 統計學/教材/講義.pdf
  const seen: string[] = [];
  await trashEntry(root, "統計學/教材/講義.pdf", async (p) => {
    expect((await fs.stat(p)).mode & 0o200).not.toBe(0);
    seen.push(p);
  });
  expect(seen).toEqual([path.resolve(root, "統計學/教材/講義.pdf")]);
});
test("writeFileAtomic leaves no temp file behind", async () => {});
```

Fill the three empty tests with the assertions their names state.

- [ ] **Step 2: Run** `pnpm exec vitest run src/main/workspace`. Expected: the new tests FAIL.

- [ ] **Step 3: Implement.** Read-only is `fs.chmod(abs, 0o444)` (Windows maps it to the
      read-only attribute); writable is `0o666`. `writeFileAtomic` writes `<name>.<random>.tmp` in
      the same folder and renames. Errors students can act on are `OpError` with these texts:
      「已有同名課程」, 「已有同名作業」, 「已有同名檔案或資料夾」, 「只能加入到教材或附件」,
      plus `validateName` messages.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Commit** `feat: add workspace folder operations`.

---

### Task 5: Watching the folder

**Files:**

- Create: `src/main/workspace/watch.ts`
- Test: `src/main/workspace/watch.test.ts`

**Interfaces:**

- Produces: `watchWorkspace(root: string, onChange: () => void, debounceMs = 300): () => void`
  (returns a stop function).

- [ ] **Step 1: Write the failing tests.**

```ts
test("calls onChange once for a burst of 200 new files", async () => {
  const onChange = vi.fn();
  const stop = watchWorkspace(root, onChange, 200);
  await Promise.all(
    Array.from({ length: 200 }, (_, i) =>
      fs.writeFile(path.join(root, `${i}.txt`), "x"),
    ),
  );
  await new Promise((r) => setTimeout(r, 800));
  stop();
  expect(onChange).toHaveBeenCalledTimes(1);
});
test("does not call onChange after stop", async () => {});
test("calls onChange for a rename inside a subfolder", async () => {});
```

- [ ] **Step 2: Run** `pnpm exec vitest run src/main/workspace/watch.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** with `fs.watch(root, { recursive: true })` and a trailing debounce.
      A watcher `error` event (the root was removed) calls `onChange` too, so the next scan reports
      the missing folder.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Commit** `feat: watch the workspace folder for outside changes`.

---

### Task 6: Settings, key and IPC

**Files:**

- Create: `src/main/settings/{config,key-store,key-check,index}.ts`, `src/shared/api.ts`,
  `src/main/ipc/handlers.ts`, `src/preload/index.ts`
- Modify: `src/main/index.ts`
- Test: `src/main/settings/config.test.ts`, `src/main/settings/key-check.test.ts`,
  `src/main/ipc/handlers.test.ts`

**Interfaces:**

- Consumes: everything from `workspace/` and `assignment/`, `MODEL`.
- Produces, in `src/shared/api.ts`:

```ts
export type Result = { ok: true } | { ok: false; error: string };
export type KeyResult =
  { ok: true; warning?: string } | { ok: false; error: string };
export type AppState = {
  workspace: Workspace | null;
  workspaceError: string | null; // "找不到工作資料夾" when the saved root is missing
  defaultRoot: string; // <Documents>\AI日曆
  hasKey: boolean;
};
export type NewAssignment = {
  name: string;
  due: string | null;
  description: string;
};
export interface Api {
  getState(): Promise<AppState>;
  chooseWorkspace(): Promise<AppState>; // folder dialog; cancel returns the state unchanged
  useDefaultWorkspace(): Promise<AppState>; // creates defaultRoot if needed
  createCourse(name: string): Promise<Result>;
  createAssignment(course: string, input: NewAssignment): Promise<Result>;
  updateBrief(course: string, name: string, brief: Brief): Promise<Result>;
  renameEntry(relPath: string, newName: string): Promise<Result>;
  pickFiles(destRelDir: string): Promise<Result>; // file dialog in main
  addDroppedFiles(destRelDir: string, files: File[]): Promise<Result>; // preload maps to paths
  trashEntry(relPath: string): Promise<Result>;
  openPath(relPath: string): Promise<void>;
  showInFolder(relPath: string): Promise<void>; // "" opens the workspace root
  saveKey(key: string): Promise<KeyResult>;
  clearKey(): Promise<void>;
  onWorkspaceChanged(cb: (state: AppState) => void): () => void;
}
export const CHANNELS = {/* one string per method, "app:<method>" */} as const;
```

- Produces, in `settings/`: `loadConfig(dir: string): Promise<{ workspaceRoot: string | null }>`,
  `saveConfig(dir: string, cfg: { workspaceRoot: string | null }): Promise<void>`,
  `loadKey()`, `saveKey(key)`, `clearKey()`, `checkGeminiKey(key, fetchImpl?)`.
- Produces, in `ipc/handlers.ts`: `createHandlers(deps: HandlerDeps)` returning one function per
  `Api` method except `onWorkspaceChanged` and `addDroppedFiles` (the preload turns that one into
  `addFilePaths(destRelDir, paths: string[])`), and `registerHandlers(ipcMain, handlers)`.
  `HandlerDeps` holds `userDataDir`, `documentsDir`, the dialog, `shell.trashItem`,
  `shell.openPath`, `shell.showItemInFolder`, the key store and `checkGeminiKey`, so tests pass
  fakes.

- [ ] **Step 1: Port the key files.** Copy `desktop/src/key-store.ts` and `key-check.ts` from
      `main` (`git show main:desktop/src/key-store.ts`), dropping the DeepSeek removal,
      `keyCheckEndpoint` and the test-hook endpoint; `checkGeminiKey` uses `MODEL`. Port the matching
      tests from `main:desktop/src/key-check.test.ts`, minus the endpoint tests.

- [ ] **Step 2: Write the failing tests.**

```ts
// config.test.ts
test("missing or broken config.json gives defaults", async () => {
  expect(await loadConfig(dir)).toEqual({ workspaceRoot: null });
  await fs.writeFile(path.join(dir, "config.json"), "{oops");
  expect(await loadConfig(dir)).toEqual({ workspaceRoot: null });
});
test("saveConfig then loadConfig round-trips", async () => {});

// handlers.test.ts
test("getState reports a missing workspace instead of throwing", async () => {
  const h = createHandlers(fakeDeps({ workspaceRoot: path.join(tmp, "gone") }));
  expect(await h.getState()).toMatchObject({
    workspace: null,
    workspaceError: "找不到工作資料夾",
  });
});
test("invalid input is refused before touching the disk", async () => {
  const h = createHandlers(fakeDeps({ workspaceRoot: tmp }));
  expect(await h.createCourse(42 as unknown as string)).toEqual({
    ok: false,
    error: "輸入有誤",
  });
  expect(await h.trashEntry("../../Windows")).toEqual({
    ok: false,
    error: "路徑不在工作資料夾內",
  });
});
test("an OpError becomes { ok: false, error } with its text", async () => {
  const h = createHandlers(fakeDeps({ workspaceRoot: tmp }));
  await h.createCourse("統計學");
  expect(await h.createCourse("統計學")).toEqual({
    ok: false,
    error: "已有同名課程",
  });
});
test("useDefaultWorkspace creates <Documents>/AI日曆 and saves it", async () => {});
test("addFilePaths refuses relative or missing source paths", async () => {});
```

- [ ] **Step 3: Run** `pnpm exec vitest run src/main/settings src/main/ipc`. Expected: FAIL.

- [ ] **Step 4: Implement.** Handlers parse arguments with zod; `OutsideWorkspaceError` becomes
      「路徑不在工作資料夾內」, a zod failure 「輸入有誤」, an `OpError` its message, anything else
      「發生錯誤，請再試一次」 (logged without file contents or the key). `saveKey` checks the key
      first and stores it only when the check does not refuse it.

- [ ] **Step 5: Wire `src/main/index.ts`.** On start: load config; if a root is set, scan, run
      `protectMaterials`, start `watchWorkspace`. On every watcher change and on window `focus`:
      rescan and send `AppState` on `app:workspace-changed`. Changing the root restarts the watcher.
      The preload exposes `window.api` implementing `Api` with `ipcRenderer.invoke`, and maps
      dropped `File`s to paths with `webUtils.getPathForFile`. Declare `window.api: Api` in a
      `src/renderer/src/env.d.ts`.

- [ ] **Step 6: Run** `pnpm check`. Expected: PASS.

- [ ] **Step 7: Commit** `feat: add settings, api key storage and the ipc layer`.

---

### Task 7: Screens

**Files:**

- Create: `src/renderer/src/use-app-state.ts`, `src/renderer/src/lib/home-list.ts`, the five
  screens and three components from File Structure.
- Modify: `src/renderer/src/App.tsx`, `src/renderer/src/App.test.tsx`
- Test: `src/renderer/src/lib/home-list.test.ts`, `src/renderer/src/screens/HomeScreen.test.tsx`,
  `src/renderer/src/screens/CourseScreen.test.tsx`

**Interfaces:**

- Consumes: `Api`, `AppState` and the shared types.
- Produces: `homeList(courses: Course[]): { pending: Assignment[]; submitted: Assignment[] }`;
  `useAppState(): AppState | null`; `type Route = { screen: "home" } | { screen: "course";
course: string } | { screen: "assignment"; course: string; name: string } | { screen:
"settings" }`.

- [ ] **Step 1: Write the failing tests.**

```ts
// home-list.test.ts
test("pending is sorted by 截止日, undated last; submitted is separate", () => {
  const r = homeList([
    course("統計學", [
      a("作業三", "2026-11-28"),
      a("Lab", null),
      a("作業二", "2026-11-14", "已繳交"),
    ]),
    course("英文寫作", [a("期中報告", "2026-11-20")]),
  ]);
  expect(r.pending.map((x) => x.name)).toEqual(["期中報告", "作業三", "Lab"]);
  expect(r.submitted.map((x) => x.name)).toEqual(["作業二"]);
});
```

```tsx
// HomeScreen.test.tsx
test("lists pending 作業 with course and date, and folds 已繳交", async () => {
  render(<HomeScreen state={state} go={vi.fn()} />);
  expect(screen.getByText("11/28 截止")).toBeInTheDocument();
  expect(screen.getByText("未定")).toBeInTheDocument();
  expect(screen.queryByText("作業二")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "已繳交 (1)" }));
  expect(screen.getByText("作業二")).toBeInTheDocument();
});
// CourseScreen.test.tsx
test("新增作業 shows the error the api returns", async () => {
  window.api = fakeApi({
    createAssignment: async () => ({ ok: false, error: "已有同名作業" }),
  });
  render(<CourseScreen state={state} course="統計學" go={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "新增作業" }));
  await userEvent.type(screen.getByLabelText("作業名稱"), "作業三");
  await userEvent.click(screen.getByRole("button", { name: "建立" }));
  expect(await screen.findByText("已有同名作業")).toBeInTheDocument();
});
```

`App.test.tsx` becomes: with `getState` resolving `workspace: null`, the Setup screen shows
「使用預設位置」 and 「選擇資料夾」.

- [ ] **Step 2: Run** `pnpm exec vitest run src/renderer`. Expected: FAIL.

- [ ] **Step 3: Implement the screens** to product.md's Screens section and sketches:
  - **Setup** (no workspace or `workspaceError`): the error line if any, 「使用預設位置」 with
    `defaultRoot` shown, 「選擇資料夾」; then, if `!hasKey`, the key field from 設定.
  - **首頁**: rows 「課程 作業 日期」 with 「M/D 截止」 or 「未定」; 「已繳交 (n)」 folded; 新增課程
    (NameForm, label 「課程名稱」); course names link to 課程; 設定 and 在檔案總管開啟 in the header.
  - **課程**: 作業 list with 新增作業 (labels 「作業名稱」, 「截止日」 as `<input type="date">`,
    「作業說明」); 教材 as MaterialTree with 加入檔案, a drop zone (「拖曳檔案到這裡」), rename and
    remove on each entry; 在檔案總管開啟.
  - **作業**: title, 截止日 and 狀態 (editable, saved with `updateBrief`), 作業說明 textarea saved
    on blur, 附件 (FileList with 加入檔案 and drop), 產出 (FileList: open, show in folder, and a
    「舊版 (n)」 fold listing versions), 在檔案總管開啟. No agent panel yet.
  - **設定**: the 工作資料夾 path with 「變更」, the key field with 「檢查並儲存」 showing the
    returned warning or error, and 「移除金鑰」.
    Every list shows a one-line empty state (「還沒有作業」, 「還沒有教材」, 「還沒有產出」).
    Plain Tailwind; no component library.

- [ ] **Step 4: Run** `pnpm exec vitest run src/renderer`. Expected: PASS.

- [ ] **Step 5: Hand check with `pnpm dev`:** choose a temp folder; create 統計學 and 作業三; drop
      a PDF into 教材 and confirm it is read-only in File Explorer; in File Explorer create
      `英文寫作` and rename `作業三` to `作業3`, and confirm the app follows within a second; edit
      作業說明.md by hand to `狀態: 已繳交` and confirm it moves to 已繳交; rename the workspace folder
      and confirm 「找不到工作資料夾」 appears.

- [ ] **Step 6: Run** `pnpm check` and `pnpm build`. Expected: PASS.

- [ ] **Step 7: Commit** `feat: add home, course, assignment and settings screens`.

---

### Finish

- [ ] One whole-branch review by a fresh general-purpose reviewer against this plan and the spec;
      fix what it finds.
- [ ] `pnpm check` and `pnpm build` pass; report the real output.
- [ ] Update architecture.md's Repository section if anything changed, delete this plan, merge
      `feat/rebuild` into `main` with `--no-ff`.
