# AI Agent (Plan 3A) Implementation Plan

> Executed task by task with TDD; progress ledger in `.superpowers/sdd/agent/progress.md`. Steps
> use checkbox (`- [ ]`) syntax for tracking.

**Goal:** an 「AI」 panel on the right of the week and the 課程 page where a student gives Pi real
work in their 工作資料夾, watches it stream, stops or steers it, edits an earlier message to
branch the conversation and flips between branches; 設定 → AI holds the model, keys, system
prompt and 思考程度.

**Architecture:** a new `main/agent/` module embeds Pi in the main process: keys in safeStorage,
the system prompt, a `tool_call` guard for 教材, a pure view model built from Pi's session tree,
and one `Agent` object that owns the open conversation and pushes views over one IPC event
channel. The renderer gets `agent/` (panel, transcript, composer) and an AI section in 設定.

**Tech Stack:** as before, plus `@earendil-works/pi-coding-agent` 1.6.0 and, for tests,
`@earendil-works/pi-ai` 1.6.0 (faux provider).

**Spec:** `docs/plans/2026-11-22-agent-design.md` (approved 2026-11-22, without OpenCC).

## Global Constraints

- Dependencies exactly as approved: `@earendil-works/pi-coding-agent@1.6.0` (dependency) and
  `@earendil-works/pi-ai@1.6.0` (devDependency), both pinned without `^`. Nothing else.
- Pi reads and writes nothing under `~/.pi`: agent folder `userData/pi`, auth path inside it,
  conversations in `userData/conversations`. No telemetry, no update check, no network model
  catalog refresh.
- An API key never crosses IPC to the renderer and is never logged or written in plain text.
- The agent's `write` and `edit` never change a file inside any course's 教材.
- Every student-facing string is Traditional Chinese; code, comments, commits English.
- Modules are imported only through their `index.ts`; tests sit next to the code.
- Tests never call a real model: they use the faux provider. Live runs only at Finish, with the
  cost stated first.
- `pnpm check` green at the end of every task; one commit per task on `feat/agent`.

## Review Focus

1. 教材 guard: relative paths, `..`, absolute paths, different letter case, forward slashes, a
   relinked (absolute) course folder, a file next to 教材 named `教材x`: blocked exactly when
   inside a 教材 folder (Task 3).
2. Keys: the renderer only ever sees `hasKey`; `keys.json` holds no readable key; a machine
   without safeStorage refuses to save instead of saving plain text (Task 2).
3. Branching: editing the first message, a middle message, a message on a non-latest branch;
   the switcher's count and order; reopening the conversation from disk shows the same tree
   (Tasks 4, 5).
4. Runs: 停止 mid-text and mid-tool; sending while running steers; switching or opening a
   conversation while running is refused; quitting the app while running leaves a readable
   conversation file (Tasks 5, 6).
5. Settings changes between runs (model, 思考程度, system prompt, 工作資料夾, key removed): the
   next send uses the new values or says what is missing (Task 5).

---

### Task 1: Install Pi and load it in Electron

**Files:**

- Modify: `package.json`, `pnpm-lock.yaml`, `electron.vite.config.ts` (only if needed)
- Create: `src/main/agent/pi.ts`, `src/main/agent/test-faux.ts`, `src/main/agent/index.ts`
- Test: `src/main/agent/pi.test.ts`

**Interfaces:**

- Produces:
  - `loadPi(): Promise<typeof import("@earendil-works/pi-coding-agent")>`: the one place Pi is
    imported (Pi is ESM-only; the main bundle is CommonJS).
  - `piEnvironment(): void`: sets the `PI_*` environment values that turn off telemetry and the
    version check (exact names confirmed from Pi's source in this task), called once before
    `loadPi`.
  - `piRuntime(agentDir: string): Promise<ModelRuntime>`: `ModelRuntime.create` with its auth
    and models paths inside `agentDir` and no network catalog refresh.
  - Test only, `fakeModel(): { runtime: ModelRuntime; model: Model; respond(steps): void }`:
    the faux provider wired into a runtime, found by reading how Pi's own code registers
    `fauxProvider` / `registerFauxProvider` (`@earendil-works/pi-ai/providers/faux`, `/compat`).

- [ ] **Step 1: Install**: `pnpm add -E @earendil-works/pi-coding-agent@1.6.0` and
      `pnpm add -E -D @earendil-works/pi-ai@1.6.0`. Check `pnpm-lock.yaml` resolves
      `pi-ai` to the same copy Pi uses (one version in the tree).
- [ ] **Step 2: Write the failing test** `pi.test.ts`: with `fakeModel()` scripted to answer
      `fauxText("好")`, a session from `createAgentSession` with `SessionManager.inMemory`,
      `SettingsManager.inMemory({})` and a `DefaultResourceLoader` (agentDir a temp folder,
      `noExtensions`, `noSkills`, `noPromptTemplates`, `noThemes`, `noContextFiles`) answers
      `好`; a temp `HOME`/`USERPROFILE` has no `.pi` folder afterwards.
- [ ] **Step 3: Run** `pnpm vitest run src/main/agent` — Expected: FAIL, modules missing.
- [ ] **Step 4: Implement** `pi.ts` and `test-faux.ts`.
- [ ] **Step 5: Run** the same — Expected: PASS.
- [ ] **Step 6: Electron smoke test**: temporarily call `loadPi()` and `piRuntime` from
      `start()` and log `getModel("google", "gemini-4-hydrogen")?.id`; `pnpm build`, launch the
      built app, read the log. If the CommonJS bundle cannot import Pi, switch the main build
      to ESM output in `electron.vite.config.ts` (and fix `__dirname` uses) and retry. If
      neither works, stop and report to the owner. Remove the temporary call.
- [ ] **Step 7: Commit** `feat: add pi and load it in the main process`.

### Task 2: API keys and AI settings

**Files:**

- Create: `src/main/agent/keys.ts`, `src/main/agent/providers.ts`,
  `src/main/actions/ai-settings.ts`
- Test: `src/main/agent/keys.test.ts`, `src/main/actions/ai-settings.test.ts`
- Modify: `src/shared/schema.ts`, `src/shared/types.ts`, `src/main/actions/index.ts`,
  `src/main/agent/index.ts`

**Interfaces:**

- Produces:
  - `type Cipher = { available(): boolean; encrypt(s: string): Buffer; decrypt(b: Buffer):
string }` (Electron `safeStorage` in production, a reversible fake in tests).
  - `createKeys(file: string, cipher: Cipher): Keys` with `get(provider): Promise<string |
null>`, `set(provider, key): Promise<void>`, `remove(provider): Promise<void>`,
    `status(): Promise<Record<string, boolean>>`. File: `{ [provider]: base64 }`, written
    atomically. `set` with `available() === false` throws `ActionError("這台電腦無法安全保存金鑰")`;
    an empty key throws 請貼上 API 金鑰.
  - `KEY_PROVIDERS: { id: string; name: string }[]`: Google Gemini (`google`), OpenAI
    (`openai`), Anthropic (`anthropic`), OpenRouter (`openrouter`).
  - `type ThinkingLevel = "off" | "low" | "medium" | "high"`; `AiSettings.thinking` narrowed to
    it (the stored default `"low"` stays valid).
  - `updateAiSettings(store, patch: Partial<AiSettings>)`: zod-checked, label 修改 AI 設定;
    `systemPrompt: null` means the default.

- [ ] **Step 1: Write the failing tests**
  - keys: set then get returns the key; the file contains no plain key; `status()` is
    `{google: true}`; remove clears it; `available() === false` refuses; a corrupt file
    reads as no keys.
  - settings: thinking `"max"` → 輸入有誤; a patch of `{model}` keeps the other fields; undo
    restores.
- [ ] **Step 2: Run** `pnpm vitest run src/main/agent src/main/actions/ai-settings.test.ts` —
      Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat: store api keys and ai settings`.

### Task 3: System prompt and the 教材 guard

**Files:**

- Create: `src/main/agent/prompt.ts`, `src/main/agent/guard.ts`
- Test: `src/main/agent/prompt.test.ts`, `src/main/agent/guard.test.ts`

**Interfaces:**

- Consumes: `folderOf` / `courseDir` from `courses/` for each course's 教材.
- Produces:
  - `DEFAULT_SYSTEM_PROMPT: string` (Traditional Chinese, Taiwan wording): who the student is;
    the 工作資料夾 layout (`<課程>\教材` never changed, `<課程>\作業\<作業>\附件` and `產出`);
    answers and files go into 產出; the shell is PowerShell on Windows; reply in Traditional
    Chinese with Taiwan wording; finish the work fully.
  - `systemPrompt(settings: AiSettings, root: string): string`: the custom prompt or the
    default, followed by a line giving the 工作資料夾 path.
  - `insideMaterials(target: string, cwd: string, materialDirs: string[]): boolean`.
  - `materialsGuard(getDirs: () => string[]): InlineExtension` named `教材保護`: on
    `tool_call` for `write` or `edit`, returns `{ block: true, reason: "教材不能修改" }` when
    the path argument is inside a 教材 folder.

- [ ] **Step 1: Write the failing tests**
  - `insideMaterials` true for `微積分\教材\a.md`, `./微積分/教材/a.md`,
    `作業\..\微積分\教材\a.md` (cwd-relative), the absolute path, `微積分\教材` itself, upper
    or lower case, a relinked course at `D:\別處\微積分\教材\x`; false for `微積分\教材x\a`,
    `微積分\作業\報告\產出\a.md`, a path outside the 工作資料夾.
  - guard through a faux session: a scripted `write` into 教材 leaves no file and the tool
    result says 教材不能修改; a `write` into 產出 creates the file.
  - `systemPrompt` returns the default plus the path when `systemPrompt` is null, the custom
    text otherwise.
- [ ] **Step 2: Run** `pnpm vitest run src/main/agent` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add the agent system prompt and materials guard`.

### Task 4: Conversation view model

**Files:**

- Create: `src/shared/agent.ts`, `src/main/agent/view.ts`
- Test: `src/main/agent/view.test.ts`

**Interfaces:**

- Produces (shared, so the renderer uses the same types):
  - `ToolStepView = { id; tool; summary: string; status: "running" | "done" | "error";
output: string; change: { path: string; before: string; after: string } | null }`.
    `summary`: the path for file tools, the command for `powershell`, the pattern for
    `grep`/`find`. `change`: from `edit`'s old and new text, or `write`'s content with an empty
    `before`. `output` cut to 4,000 characters.
  - `AssistantView = { id; parts: ({ type: "text" | "thinking"; text } | { type: "tool";
step: ToolStepView })[]; error: string | null }`.
  - `UserView = { id; text; branch: { index: number; count: number; ids: string[] } | null }`
    (`ids` are the sibling user entries, oldest first).
  - `ChatItem = ({ role: "user" } & UserView) | ({ role: "assistant" } & AssistantView)`.
  - `AgentView = { conversationId: string | null; title: string; items: ChatItem[];
live: AssistantView | null; running: boolean; costUsd: number; error: string | null;
hasKey: boolean }`.
  - `ConversationSummary = { id; title; modified: string }`.
  - `AgentEvent = { type: "view"; view: AgentView } | { type: "live"; message:
AssistantView }`.
  - main: `buildItems(manager: ReadonlySessionManager): ChatItem[]` over the current branch,
    pairing each tool call with its result; `assistantView(message, results)` for a live
    message; `costOf(manager): number` summed over every assistant entry in the file (all
    branches: money already spent); `titleOf(text)`: first line, 30 characters.
  - `latestLeaf(manager, entryId): string`: the newest entry under `entryId`, for switching.

- [ ] **Step 1: Write the failing tests** with `SessionManager.inMemory` and appended messages:
      a plain exchange; a tool call with its result (done) and without (running); an errored
      tool; an assistant error message (`stopReason: "error"`) shown as `error`; two user
      siblings under the same parent → `branch {index, count: 2}` on the current one;
      `latestLeaf` picks the newest leaf of a sub-branch; cost sums both branches.
- [ ] **Step 2: Run** `pnpm vitest run src/main/agent/view.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** (exact Pi message and tool argument shapes read from Pi's types).
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat: build the conversation view from pi sessions`.

### Task 5: The Agent

**Files:**

- Create: `src/main/agent/agent.ts`; Test: `src/main/agent/agent.test.ts`
- Modify: `src/main/agent/index.ts`

**Interfaces:**

- Consumes: Tasks 1–4; `workspaceRoot` from `courses/`.
- Produces `createAgent(deps): Agent` with deps `{ dataDir: string; store: Store;
defaultRoot: string; keys: Keys; runtime: () => Promise<ModelRuntime>; ensureRoot: () =>
Promise<void>; emit: (e: AgentEvent) => void }` and:
  - `view(): Promise<AgentView>`, `conversations(): Promise<ConversationSummary[]>` (from
    `userData/conversations`, newest first, any 工作資料夾).
  - `newConversation()`, `open(id)`: refused while running with 「AI 還在做事，請先停止」.
  - `send(text)`: idle → prompt; running → `steer`. Resolves once accepted. With no key for
    the chosen provider → `ActionError("請先到 設定 → AI 貼上 <name> 的 API 金鑰")`; unknown
    model → 「找不到這個模型，請到設定重新選擇」.
  - `edit(userEntryId, text)`: navigates the tree to the parent of that message (no summary)
    and prompts with `text`.
  - `showBranch(userEntryId)`: moves to `latestLeaf(userEntryId)`; refused while running.
  - `stop()`, `dispose()` (aborts and disposes; used at quit).
- Behaviour: the Pi session is built on first send and rebuilt (only while idle) when the
  provider, key, system prompt or 工作資料夾 changed; model and 思考程度 are applied with
  `setModel` / `setThinkingLevel` before each send. Session: cwd = 工作資料夾 (ensured to exist),
  tools `read write edit ls grep find powershell`, inline extension `materialsGuard`, key set
  with `setRuntimeApiKey`. Events: `live` at most every 50 ms while text streams and on every
  tool start and end; `view` on open, after each message, when the run settles and on error.
  Provider errors are mapped: 401/403 or "API key" → 「API 金鑰無效，請到設定檢查」, 429 →
  「用量已達上限，請稍後再試」, network → 「連不上 AI 服務，請檢查網路」, else 「AI 發生錯誤：<原文>」.

- [ ] **Step 1: Write the failing tests** (faux model, temp dirs, fake keys):
  - send → `live` events then a `view` with the user and assistant items, `running` false,
    and a `.jsonl` file in `conversations`; `conversations()` lists it with the title.
  - a scripted `powershell` tool call shows as a step with the command as `summary` and its
    output.
  - `edit` of the first message → two user siblings, the view shows the new branch with
    `branch {index: 1, count: 2}`; `showBranch` of the other id → back to the first answer;
    `open` of the same id from a fresh `createAgent` → the same items.
  - `stop` during a slow faux reply → `running` false, partial text kept; `send` while
    running steers (the faux model sees the extra user message).
  - `open` while running → refused; no key → the 設定 message; changing `settings.ai.thinking`
    between sends reaches the session.
- [ ] **Step 2: Run** `pnpm vitest run src/main/agent/agent.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `pnpm vitest run src/main` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: run pi conversations from the main process`.

### Task 6: IPC and wiring

**Files:**

- Modify: `src/shared/api.ts`, `src/shared/schema.ts`, `src/main/ipc/handlers.ts`,
  `src/main/ipc/handlers.test.ts`, `src/main/index.ts`, `src/preload/index.ts`,
  `src/renderer/src/test-api.ts`

**Interfaces:**

- Produces on `Api` (all invoke methods except `onAgent`):
  - `agentView(): Promise<Result<AgentView>>`, `agentConversations(): Promise<Result<
ConversationSummary[]>>`, `agentNew()`, `agentOpen(id)`, `agentSend(text)`,
    `agentEdit(entryId, text)`, `agentShowBranch(entryId)`, `agentStop()`.
  - `getAiOptions(): Promise<Result<AiOptions>>` with `AiOptions = { providers: { id; name;
hasKey }[]; models: { provider; id; name }[]; defaultSystemPrompt: string;
canStoreKeys: boolean }`; models only for providers with a key, plus the selected one.
  - `setApiKey(provider, key)`, `removeApiKey(provider)`, `updateAiSettings(patch)`.
  - `onAgent(cb: (e: AgentEvent) => void): () => void`, channel `agent:event`.
- `HandlerDeps` gains `agent: Agent` and `keys: Keys`. Every argument zod-checked (`provider`
  in `KEY_PROVIDERS`, text 1–20,000 characters, ids as strings). `index.ts` builds keys with
  `safeStorage`, the agent with `piRuntime(userData/pi)`, sends `agent:event` to the window,
  and calls `agent.dispose()` on `before-quit`.

- [ ] **Step 1: Write the failing handler tests**: `setApiKey` with an unknown provider →
      輸入有誤; `getAiOptions` returns `hasKey` and never the key; `agentSend("")` → 輸入有誤;
      `agentSend` forwards to a fake agent.
- [ ] **Step 2: Run** `pnpm vitest run src/main/ipc` — Expected: FAIL.
- [ ] **Step 3: Implement**; extend `fakeApi` with the new methods (default empty view).
- [ ] **Step 4: Run** `pnpm check` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: expose the agent over ipc`.

### Task 7: 設定 → AI

**Files:**

- Create: `src/renderer/src/settings/AiSettings.tsx`; Test: `AiSettings.test.tsx`
- Modify: `src/renderer/src/settings/SettingsScreen.tsx`

**Interfaces:**

- Consumes: `getAiOptions`, `setApiKey`, `removeApiKey`, `updateAiSettings`.
- Produces a section 「AI」 under 工作資料夾:
  - 模型: a select grouped by provider; disabled with 「先貼上 API 金鑰」 when no key is set.
  - API 金鑰: one row per provider: a password input and 儲存, or 「已設定」 and 移除.
  - 思考程度: 關 / 低 / 中 / 高.
  - 系統提示詞: a textarea showing the custom or default text, saved on blur; 還原預設
    (shown only when custom) sets `null`.
  - When `canStoreKeys` is false: 「這台電腦無法安全保存金鑰」 and inputs disabled.

- [ ] **Step 1: Write the failing tests**: saving a key calls `setApiKey` and then shows 已設定
      with no key text on screen; 移除 calls `removeApiKey`; choosing 高 calls
      `updateAiSettings({thinking: "high"})`; editing the prompt and blurring saves it; 還原預設
      sends `null`.
- [ ] **Step 2: Run** `pnpm vitest run src/renderer/src/settings` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add ai settings`.

### Task 8: The panel, composer and conversation menu

**Files:**

- Create: `src/renderer/src/agent/AgentPanel.tsx`, `Composer.tsx`, `ConversationMenu.tsx`,
  `use-agent.ts`, `index.ts`; Tests: `AgentPanel.test.tsx`, `Composer.test.tsx`
- Modify: `src/renderer/src/ui/AppHeader.tsx`, `src/renderer/src/App.tsx`,
  `src/renderer/src/week/WeekPage.tsx`, `src/renderer/src/courses/CoursesPage.tsx`

**Interfaces:**

- Produces:
  - `useAgent(): { view: AgentView | null; live: AssistantView | null; conversations;
refreshConversations() }`: loads `agentView`, applies `onAgent` events (a `view` clears
    `live`).
  - `AgentPanel({ onOpenSettings })`: ~420 px wide, left border; top row with
    `ConversationMenu` (title, list newest first, 新對話; disabled while running); the
    transcript area (Task 9 fills it; this task shows plain text); `Composer`.
  - `Composer({ running, onSend, onStop })`: textarea, Enter sends, Shift+Enter new line,
    IME composition never sends; 送出, and 停止 while running; keeps focus after sending.
  - Header: an 「AI」 toggle (`aria-pressed`) left of 復原. App keeps `aiOpen`; on the week the
    panel replaces `AssignmentPanel`, on 課程 it sits right of the detail.
  - Empty state 「交給 AI 的事，例如：讀第1章教材整理重點」; no key → 「還沒有 API 金鑰」 and a
    button 前往設定 (opens 設定, which returns to the same page).
  - `agentSend` errors show under the composer.

- [ ] **Step 1: Write the failing tests**: the toggle shows and hides the panel on both pages
      and the 作業 panel comes back; Enter sends and clears, Shift+Enter does not send, Enter
      during IME composition does not send; 停止 shown while `running` and calls `agentStop`;
      a `view` event re-renders; the menu lists conversations and 新對話 calls `agentNew`;
      no-key state links to 設定.
- [ ] **Step 2: Run** `pnpm vitest run src/renderer` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat: add the ai panel`.

### Task 9: Transcript

**Files:**

- Create: `src/renderer/src/agent/Transcript.tsx`, `ToolStep.tsx`, `UserMessage.tsx`;
  Tests: `Transcript.test.tsx`
- Modify: `src/renderer/src/agent/AgentPanel.tsx`

**Interfaces:**

- Produces:
  - `Transcript({ items, live, running, costUsd, onEdit, onShowBranch })`: messages in order,
    `live` last; follows the bottom while the student has not scrolled up.
  - Assistant text with line breaks and code blocks in monospace (no markdown library);
    thinking folded as 「思考中…」 / 「思考過程」.
  - `ToolStep`: one folded row with a tool label (讀取, 寫入, 修改, 列出, 搜尋, 尋找,
    PowerShell), the `summary`, and a spinner, ✓ or ✕; opened, it shows `change` as removed
    and added lines (a line diff of before/after) or `output`.
  - `UserMessage`: the text, 編輯 (turns it into a textarea with 送出 / 取消; hidden while
    running), and `‹ i/n ›` when `branch` is set.
  - Cost line under the transcript: `本段對話 US$0.03` (two decimals, `< US$0.01` below a
    cent). An assistant `error` shows in red under that message.

- [ ] **Step 1: Write the failing tests**: text and a running tool render; a done `edit` step
      opens to show the removed and added lines; 編輯 → change → 送出 calls `agentEdit(id,
text)`; ‹ › call `agentShowBranch` with the neighbour id and are disabled at the ends;
      cost formats `0.004` as `< US$0.01` and `0.0312` as `US$0.03`.
- [ ] **Step 2: Run** `pnpm vitest run src/renderer/src/agent` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: show the conversation with steps and branches`.

### Task 10: Docs

**Files:** Modify `docs/product.md` (§3 as built; conversation storage decided),
`docs/architecture.md` (`main/agent/`: Pi loading, keys, guard, view, events; Pi's folders;
the test faux provider).

- [ ] **Step 1: Update** both docs; nothing in them still says "planned" for 3A.
- [ ] **Step 2: Run** `pnpm format:check` — Expected: PASS.
- [ ] **Step 3: Commit** `docs: describe the agent`.

### Finish

- [ ] `pnpm check` and `pnpm build` pass.
- [ ] Hand check without a key (CDP, as in plan 2): the AI toggle on both pages, the no-key
      state, 設定 → AI, `%USERPROFILE%\.pi` not created.
- [ ] Live run: the owner pastes their Gemini key in 設定 → AI themselves. State the cost
      (about US$0.03) and wait for the go-ahead, then run the success line from the design:
      read 教材, write into 產出, a blocked 教材 write, 停止 once, edit the first message,
      flip branches. Report the real cost.
- [ ] Whole-branch review; fix what it finds.
- [ ] Ask the owner before merging into `main`; then delete the design and this plan.
