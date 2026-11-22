# AI and the app (plan 3B): design and plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI reads and changes the student's week, 課程, 作業 and 步驟 through `actions/`
(all undoable), opens from a 作業 or a time range on the week already knowing it, and breaks a
作業 into 步驟.

**Architecture:** Our own Pi tools in `main/agent/tools/`, one per action, whose parameters are
zod schemas turned into JSON Schema. They call the same `actions/` as the UI through a store
wrapper that labels undo entries 「AI …」. What the student is looking at reaches the model as a
context block at the start of each message, which the view strips.

**Tech stack:** as 3A. No new dependency: Pi validates tool arguments as plain JSON Schema
(`pi-schema`), and zod 4's `z.toJSONSchema` makes it, so `typebox` is not needed.

**Spec:** [product.md](../product.md) §1 (AI on the week), §2 (步驟), §3 (knows and changes the
app; opens from a 作業 or a time range) and "Success for the trial". Deleted after the merge;
lasting facts go into product.md and architecture.md.

## Intent

A student types 「這週三下午兩點到四點打工」 and the 行程 appears; 「把週五的讀書挪到週六」 and it
moves. On a 作業 they press 「AI 拆步驟」 and get 步驟 with estimates, then ask 「排進這週晚上」 and
they land on the week. They drag over Thursday evening, type 「讀統計第三章」, press 「交給 AI」 and
the AI plans that slot. Every change shows as a step in the chat and 復原 takes it back.

**Success:** the trial line: plan an evening with one sentence; a real 作業 broken into 步驟 and
placed on the week; a finished file in 產出 (3A already does the file).

**Non-goals:** changing 類別 or settings by AI; files tools beyond 3A's (adding 教材 stays the
student's); images in chat; grouping several AI changes into one 復原.

**Anti-goals:** a confirmation before an AI change; the AI changing data any way but
`actions/`; the context block showing in the student's own message.

## How it works

**Tools** (names for the model, Chinese labels for the chat):

| Tool                                                         | Label              | Action                                                     |
| ------------------------------------------------------------ | ------------------ | ---------------------------------------------------------- |
| `read_calendar` {from, days ≤ 31}                            | 查看行程           | occurrences (repeats expanded) and 作業 due, with ids      |
| `read_courses`                                               | 查看課程           | 課程, 作業, 步驟, 類別, with ids and absolute folder paths |
| `add_event`                                                  | 新增行程           | `addEvent`                                                 |
| `update_event` {id, occurrenceDate?, scope, …}               | 修改行程           | `updateEvent`                                              |
| `delete_event` {id, occurrenceDate?, scope}                  | 刪除行程           | `deleteEvent`                                              |
| `add_course` / `update_course` / `delete_course`             | 新增/修改/刪除課程 | course actions (with `Disk`)                               |
| `add_class_time`                                             | 新增上課時間       | `addClassTime`                                             |
| `add_assignment` / `update_assignment` / `delete_assignment` | 新增/修改/刪除作業 | assignment actions                                         |
| `add_steps` {assignmentId, steps[]}                          | 新增步驟           | new `addSteps`: one undo entry for all                     |
| `update_step` / `delete_step`                                | 修改/刪除步驟      | step actions                                               |
| `schedule_step` {id, date, start}                            | 安排步驟           | `scheduleStep`                                             |

Scope is `"single"` (needs `occurrenceDate`) or `"all"`, as the UI's 只改這次 / 全部. Each tool
returns one Traditional Chinese line saying what changed, with the new id, for example
「已新增行程「打工」2026-11-25 14:00–16:00（id: …）」. An `ActionError` becomes a tool error with
its message, so the model sees 「結束時間要晚於開始時間」 and can retry.

**Undo:** each change tool call is one undo entry, labelled 「AI 」 plus the action's own label
(「AI 新增行程：打工」), so 復原 shows 「已復原：AI 新增行程：打工」.

**Context block:** every message the student sends goes to Pi as

```
<context>
現在：2026-11-22（日）15:30
作業：期中報告（統計學，截止 2026-11-28 23:59，id: …，資料夾：D:\…\期中報告）
時段：2026-11-25（三）14:00–16:00
</context>

讀統計第三章
```

`現在` is always there; `作業` and `時段` only when the panel carries them. `view.ts` shows and
edits only the text after the block. 編輯 keeps the old message's block with a fresh `現在`.

**Entry points** (renderer):

- **From a 作業:** 「問 AI」 in the 作業 header opens the panel on a new conversation (the current
  one stays in the list) with a chip 「作業：期中報告 ×」 above the composer. 「AI 拆步驟」 beside
  the 步驟 list does the same and sends 「把這份作業拆成步驟，每步估計需要的時間」 at once.
- **From the week:** the new-行程 editor (after drag-selecting) gets 「交給 AI」: it closes the
  editor, opens the panel with a chip 「時段：11/25（三）14:00–16:00 ×」 and, when a title was
  typed, sends it at once; otherwise the composer gets focus.
- The chips stay for the conversation until × or 新對話.
- While the AI runs, these entry points only open the panel (and add the chip); nothing is sent.

**After a run:** when `running` goes from true to false the app bumps `historyVersion`, so open
file lists and the 作業 form show what the AI wrote or changed. Data changes already arrive
through `app:state` while it runs.

**System prompt:** the default gains a short part on the tools: use them to change 行程, 課程,
作業 and 步驟 (never just describe the change), read before changing, times are local, the
context block says what the student is looking at, keep a repeating 行程's other weeks unless
asked. A student's own prompt still gets the tools; their descriptions carry the rules that
matter.

## Rulings (my calls; the owner may overrule)

- One 復原 per AI change (not per message); `add_steps` adds many 步驟 as one entry, which covers
  the common many-changes case. Grouping a whole message needs a store transaction: later if
  wanted.
- Opening from a 作業 starts a new conversation; from the week it keeps the current one.
- 「交給 AI」 with a typed title sends at once (the student pressed a button that says so).
- Context goes in the message, not the system prompt: the system prompt is part of what rebuilds
  the session, and the context changes every message.
- Tool parameters in zod → JSON Schema, cast to Pi's `TSchema` type; no `typebox` dependency.

## Global constraints

- Everything the student reads in Traditional Chinese; code, comments, commits, docs in English.
- All data changes through `actions/`; modules only through `index.ts`; tests beside code.
- No new dependency. `pnpm check` green before every commit.
- Live model runs: state the cost first; one run at the end, about US$0.05.

## Review focus

1. A repeating 行程 changed with `scope: "single"` and no `occurrenceDate`: refused with a clear
   message, never applied to the whole series.
2. A tool call while the student also edits (store queue): both land, each its own undo entry.
3. The context block with odd input (a 作業 deleted after the chip was set, a title with `<`):
   the message still sends; a missing 作業 is left out of the block.
4. 編輯 of a message with a block: the edit box shows only the student's text; the resent
   message has the old 作業/時段 lines.
5. Gemini rejecting a JSON Schema feature zod emits (`$schema`, `additionalProperties`,
   `anyOf` for nullable): strip what Pi's Google provider does not handle; the live run proves it.

---

### Task 1: Tool plumbing and the AI store

**Files:** create `src/main/agent/tools/define.ts`, `tools/define.test.ts`,
`tools/index.ts`; modify `src/main/store/index.ts` (export `Changes`), every
`src/main/actions/*.ts` signature `store: Store` → `store: Changes`, `src/main/agent/agent.ts`
(`AgentDeps.disk`, `customTools`), `src/main/index.ts`.

**Interfaces:**

- Produces: `type Changes = Pick<Store, "data" | "change">` (store);
  `aiChanges(store: Changes): Changes` (prefixes labels with 「AI 」);
  `appTool<S extends z.ZodType>(spec: { name: string; label: string; description: string; params: S; run: (args: z.infer<S>) => Promise<string> }): ToolDefinition`
  (JSON Schema from `z.toJSONSchema(params)` without `$schema`; `ActionError` → thrown `Error`
  with its message; other errors → 「發生錯誤，請再試一次」 and logged);
  `appTools(deps: { store: Store; disk: Disk }): ToolDefinition[]`;
  `APP_TOOL_LABELS: Record<string, string>` in `src/shared/agent.ts`.

- [ ] **Step 1: Write the failing tests** in `define.test.ts`:
  - `aiChanges` labels: after `addEvent(aiChanges(store), …)`, `store.undo()` resolves
    `"AI 新增行程：打工"`.
  - A faux run (`fakeModel`) whose model calls a test `appTool` named `echo_test` with
    `{ title: "x" }`: the tool's `run` receives `{ title: "x" }` and the tool result text is
    what `run` returned.
  - The same tool called with `{ title: 3 }`: the run gets a validation error and `run` is not
    called.
  - `run` throwing `new ActionError("找不到這個行程")`: the tool result is an error containing
    「找不到這個行程」.
- [ ] **Step 2:** `pnpm vitest run src/main/agent/tools` → FAIL (module missing).
- [ ] **Step 3:** implement; change action signatures to `Changes` (mechanical); pass
      `appTools({ store, disk })` into `customTools` next to `guardedFileTools`, and `disk` into
      `createAgent` from `src/main/index.ts`.
- [ ] **Step 4:** `pnpm check` → PASS.
- [ ] **Step 5:** commit `feat: add app tool plumbing and ai undo labels`.

### Task 2: Read tools

**Files:** create `tools/read.ts`, `tools/read.test.ts`.

**Interfaces:** `readCalendar(data, defaultRoot, { from: string; days: number }): string`,
`readCourses(data, defaultRoot): string` (pure, tested with plain data), wrapped as
`read_calendar` and `read_courses` in `appTools`.

- [ ] **Step 1: Tests:** a weekly class on Monday read over 14 days lists two lines with the
      same id and their dates; a skipped date is missing; `days: 40` is refused by the schema
      (`max(31)`); a 作業 due in range is listed with 「截止」; `readCourses` lists each 課程 with its
      absolute folder, each 作業 with status, 截止, 附件 and 產出 paths and its 步驟
      (「✓」 for done, minutes when set), and 類別 with ids. Uses `occurrencesInWeek` per week.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** `pnpm check` → PASS.
- [ ] **Step 5:** commit `feat: let the ai read the week and courses`.

### Task 3: Change tools and `addSteps`

**Files:** create `tools/change.ts`, `tools/change.test.ts`; modify
`src/main/actions/assignments.ts` (+ test), `actions/index.ts`.

**Interfaces:** `addSteps(store: Changes, assignmentId: string, inputs: { title: string; minutes?: number | null }[]): Promise<string[]>`
— 1 to 30 steps, label 「新增步驟：<first>」 for one, 「新增 N 個步驟：<作業>」 for more. Tools as
in the table; params reuse the zod input schemas from `shared/schema.ts`.

- [ ] **Step 1: Tests** (`change.test.ts`, calling each tool's `execute` directly on a temp
      store, plus one faux run end to end):
  - `add_event` then `store.undo()` → `"AI 新增行程：打工"`, event gone.
  - `update_event` on a repeating event with `scope: "single"` and no `occurrenceDate` →
    error 「只改這次需要指定日期」, data unchanged (Review focus 1).
  - `update_event` single with a date → series gets a skip, a one-off copy exists.
  - `add_steps` with 3 steps → one undo entry 「AI 新增 3 個步驟：期中報告」; one undo removes all.
  - `schedule_step` → event linked to the 作業 and 步驟; result text has its id.
  - `add_assignment` with a temp `Disk` creates the folder name; result has the id.
  - `addSteps` with 0 or 31 steps → 「輸入有誤」.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** `pnpm check` → PASS.
- [ ] **Step 5:** commit `feat: let the ai change the week, courses and assignments`.

### Task 4: Context block and the system prompt

**Files:** create `src/main/agent/context.ts`, `context.test.ts`; modify `agent.ts`, `view.ts`,
`prompt.ts` (+ tests), `src/shared/agent.ts`, `src/shared/schema.ts`, `src/shared/api.ts`,
`src/main/ipc/handlers.ts` (+ test).

**Interfaces:**

- `type AiContext = { assignmentId?: string; range?: { date: string; start: string; end: string } }`
  (shared) and `aiContextSchema` (zod, strict).
- `contextBlock(data, defaultRoot, ctx: AiContext, now: Date): string`,
  `withContext(block, text): string`, `splitContext(message): { block: string | null; text: string }`,
  `refreshNow(block, now): string`.
- `agent.send(text, ctx?: AiContext)`; `agent.edit(id, text)` reuses the old block via
  `refreshNow`. Steering (send while running) gets no block. `AgentDeps.now?: () => Date`.
- `Api.agentSend(text: string, context?: AiContext)`.

- [ ] **Step 1: Tests:** block with 作業 and 時段 matches the example above (fixed `now`); a
      deleted 作業 id is left out; `splitContext(withContext(b, "讀書"))` gives back both; text with
      no block → `block: null`; a faux run's user message in the session starts with `<context>` but
      `buildItems` shows only 「讀書」; 編輯 sends the old 作業 line with the new `現在`; the default
      prompt mentions the tools and 「<context>」; the handler refuses an unknown context key.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement; add the tools part to
      `DEFAULT_SYSTEM_PROMPT`. **Step 4:** `pnpm check` → PASS.
- [ ] **Step 5:** commit `feat: send what the student is looking at with each message`.

### Task 5: Entry points and chat display (renderer)

**Files:** modify `App.tsx`, `agent/AgentPanel.tsx`, `agent/Composer.tsx`,
`agent/use-agent.ts`, `agent/ToolStep.tsx`, `courses/AssignmentDetail.tsx`,
`courses/StepList.tsx`, `courses/CoursesPage.tsx`, `week/EventEditor.tsx`, `week/WeekPage.tsx`,
`test-api.ts`, `src/main/agent/view.ts` (summary for app tools: the result's first line), with
tests beside each.

**Interfaces:** `App` holds `aiContext: AiContext` and
`openAi(opts: { context?: AiContext; fresh?: boolean; send?: string })`; `AgentPanel` gets
`context`, `onClearContext(key: "assignmentId" | "range")` and `autoSend: string | null`
(sent once, then cleared via `onAutoSent()`); `AssignmentDetail` gets
`onAskAi(assignmentId, send?)`; `EventEditor` gets `onAskAi?(range, text)` (new 行程 only).

- [ ] **Step 1: Tests:** 「問 AI」 calls `agentNew` then shows the 作業 chip; 「AI 拆步驟」 sends the
      fixed text with `{ assignmentId }`; 「交給 AI」 with a title sends it with `{ range }` and
      closes the editor; with no title it sends nothing and the composer has focus; × removes a chip
      and the next send omits it; while `running` no entry point sends; an `add_event` step shows
      「新增行程」 and the result line; `historyVersion` bumps when a view goes from running to
      idle.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** `pnpm check` → PASS.
- [ ] **Step 5:** commit `feat: open the ai from an assignment or a time range`.

### Task 6: Docs, review, live run

- [ ] Update architecture.md "The agent" (tools, context block, AI undo labels; drop
      "Planned (3B)") and product.md §1–§3 where wording changes.
- [ ] Whole-branch review by one fresh reviewer; fix Critical/Important with a failing test
      first.
- [ ] Hand check in the built app (CDP, faux-free, owner's key, about US$0.05, stated first):
      「這週三下午兩點到四點打工」 → 行程 appears, 復原 removes it; a 作業 → 「AI 拆步驟」 → 步驟
      appear; 「排進這週晚上」 → 行程 linked to 步驟; drag-select → 「交給 AI」.
- [ ] Commit `docs: describe the app tools`; ask the owner before merging.
