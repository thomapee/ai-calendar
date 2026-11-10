# ai-capture Implementation Plan

> **Status:** executed and merged to `main`; kept as a record. The unticked boxes below are not
> open work.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** the student pastes text or a screenshot anywhere on the planner page (or drops/picks
an image). One DeepSeek call returns editable item cards, and confirming saves them. A timetable
screenshot in settings becomes courses and sessions to review, and 「拆一下」 on an item returns
2–8 steps to accept.

**Architecture:** server-only AI code lives in `src/server/ai/`:

- a thin `fetch` client for DeepSeek's chat API, the same wire shape as the measured spike;
- a pure capture core (prompt v3, mapping, date rules) with no DB;
- repos for `drafts` that hold results until the student confirms.

Date phrases are resolved in pure code (`src/lib/capture-dates.ts`). The UI is a page-level
capture zone with cards above the inbox, a timetable import in settings, and split on the inbox
row.

**Tech Stack:** Next.js 16.4.5 server actions, React 19, Drizzle/better-sqlite3, zod 4,
`opencc-js` 1.4.2, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-04-student-planner-design.md`: §3 (隨手記, 拆一下),
§4 (capture, timetable via capture, criteria 1, 2, 6), §6 (`drafts`, `ai_usage`), §9 and §10.

**Binding amendments:** `docs/adr/0004-ai-spike-findings.md` Decisions 1 and 2, applied to the
spec in Task 0. Eval set: `eval/`.

## Global Constraints

- **Earlier constraints still bind.** Everything in planner-core's and planner-intake's
  constraints applies:
  - pnpm only; English code, zh-Hant-TW UI copy; ULIDs; UTC ISO instants; explicit `tz`/`now`;
    repos take `db`.
  - One transaction and one `bumpRevision` per write that touches items, steps, courses,
    sessions or skips. No bump on failure or no-op, and drafts never bump.
  - Actions go through `run`/`runAction`/`runActionAsync` and never throw.
  - Forms use `method="post"`. Commits are Conventional Commits; never `--no-verify`.
- **One new dependency** (owner approves with this plan): `pnpm add opencc-js@1.4.2`, for
  Simplified-to-Taiwan conversion of model output. Import `Converter` from `opencc-js/cn2t`,
  server-only, created once. **No AI SDK:** it injects its own schema instruction into the system
  prompt, so the app would no longer send the frozen, measured prompt v3 (ruling recorded in
  Task 0).
- **DeepSeek wire shape.** Every call is `POST ${DEEPSEEK_BASE_URL ?? "https://api.deepseek.com"}/chat/completions`
  with headers `Authorization: Bearer <key>` and `Content-Type: application/json`, and this body:
  `{ model: "deepseek-flash", messages, response_format: { type: "json_object" }, thinking:
{ type: "disabled" } }`.
  - Images are sent as `{ type: "image_url", image_url: { url: "data:<mime>;base64,<b64>" } }`.
  - Each attempt is aborted at 20 s, and one capture is aborted at 45 s overall.
  - Network failures, 429 and 5xx get up to 2 retries with backoff of 1 s, then 3 s.
  - A blank or schema-invalid output gets one more attempt: append the assistant's raw output,
    then the user message `輸出有誤：<issues joined by ；>。請修正後重新輸出 JSON。`.
- **API key.** Read `process.env.DEEPSEEK_API_KEY` only in `src/server/ai/deepseek.ts`. It is
  never logged, never in an error message, never sent to the client and never stored in the DB.
  Encrypted key entry is desktop-shell's job.
- **Images.**
  - Server: PNG, JPEG or WebP, ≤ 4 MB decoded.
  - Client: re-encode through a canvas as PNG only when the file is over 4 MB or a side is over
    4096 px (scaled to fit 4096). Normal screenshots are sent byte-identical.
  - Refuse an aspect ratio over 3:1.
- **Out of scope** (recorded in Task 0): PDF drop, which waits to share one text extractor with
  the agent's G3 `extract_text`; encrypted key entry; updating an existing item from a
  「可能重複」 hint.
- **Chinese normalisation.** Every string from the model passes `toTaiwan`. Course matching
  normalises both sides: `toTaiwan`, NFKC, whitespace removed, `（）` folded to `()`.
- **Copy (exact):**

  | Use                   | Text                                                                                                                 |
  | --------------------- | -------------------------------------------------------------------------------------------------------------------- |
  | No key                | `尚未設定 DeepSeek API 金鑰` with the link `前往設定` (to `/settings`)                                               |
  | Bad key               | `DeepSeek API 金鑰無效`                                                                                              |
  | Service unavailable   | `AI 暫時無法回應，請稍後再試`                                                                                        |
  | Bad output            | `AI 回應格式有誤`                                                                                                    |
  | Unreadable image      | `圖片無法讀取，請換一張截圖`                                                                                         |
  | Nothing found         | `沒有找到需要處理的事項`                                                                                             |
  | Empty input           | `請貼上文字或圖片`                                                                                                   |
  | Text too long         | `文字太長（上限 5000 字）`                                                                                           |
  | Wrong image type      | `只支援 PNG、JPEG、WebP 圖片`                                                                                        |
  | Image too big         | `圖片太大（上限 4 MB）`                                                                                              |
  | Image too tall        | `圖片太長，請分段截圖`                                                                                               |
  | Draft already handled | `這張卡片已經處理過了`                                                                                               |
  | Badges                | `請確認日期`, `已過期`, `可能重複：「<title>」`                                                                      |
  | Buttons               | `擷取`, `加入待安排`, `捨棄`, `移除`, `標記停課`, `原文`, `加入課表`, `從課表截圖匯入`, `拆一下`, `加入步驟`, `重試` |
  | Pending               | `AI 讀取中…`                                                                                                         |

## Review Focus

1. **The request on the wire is the measured one.** That means `thinking` disabled, JSON mode,
   a system message byte-identical to `captureSystemPrompt(ctx)`, and the image as a data URL. A
   drift silently costs 4x, adds latency, or voids the frozen-prompt holdout. Test: the Task 3
   wire test and the live smoke.
2. **Model output out of bounds.** Examples: a course not in the list, a title over 120 chars,
   notes over 2000, 0 or 9 steps, minutes of 0 or 900, weekday 8. These are clamped, nulled or
   dropped as specified and never crash. A schema miss after the retry gives `AI 回應格式有誤`.
   Test: Tasks 3, 4a and 8.
3. **Confirming the same draft twice** (double click, two windows). The second confirm gets
   `這張卡片已經處理過了`, with no duplicate items, steps, sessions or skips. Test: Tasks 4b, 7 and 8.
4. **Network down, timeout or 429.** After the retries the student sees
   `AI 暫時無法回應，請稍後再試`. The input stays on the draft or in the box, and `重試` resends it.
   Test: Tasks 3 and 6.
5. **An old screenshot with 明天 or 下週** shows `請確認日期` when the date came from a relative
   phrase in an image. Text input is exempt, per ADR Decision 1. The eval measures marker recall
   on headers scrolled out of view. Test: Tasks 4a and 5.

---

### Task 0: Accept ADR 0004 and amend the spec

**Files:**

- Modify: `docs/adr/0004-ai-spike-findings.md` (status `accepted`, plus a dated note
  "Direct calls use a thin fetch client, not the AI SDK: the SDK rewrites the system prompt")
- Modify: `docs/superpowers/specs/2026-11-04-student-planner-design.md`
- Modify: `docs/adr/0002-desktop-shell-local-data-and-ai-runtime.md` (decision 5: "superseded
  in part by ADR 0004: thin fetch client")

- [ ] **Step 1: Amend §9.** Replace "Vercel AI SDK …" with the thin client and the wire shape
      from the Global Constraints. Thinking is "disabled". PDFs are deferred. Add prompt v3's rules
      and the code-side rules from ADR 0004 Decision 1.
- [ ] **Step 2: Amend §3 and §4.** §3 隨手記: the PDF drop is deferred. §4 timetable: import
      from settings, as an optional helper.
- [ ] **Step 3: Amend §6.** `drafts` keeps `source`.
- [ ] **Step 4: Amend criterion 1.** It now reports per-card no-edit, and holdout rules
      apply: labels are committed before the first run, the run happens once with the prompt and
      mapping frozen, and the holdout is excluded from the default `pnpm eval`.
- [ ] **Step 5: Commit.** Run `pnpm format:check`, then commit
      `docs: accept ADR 0004 and amend the capture spec`.

### Task 1: Dependency, schema and the item insert helper

**Files:**

- Modify: `package.json`, `pnpm-lock.yaml` (both through `pnpm add`), `src/server/db/schema.ts`
  and `src/server/planner/items.ts`
- Create: `drizzle/0002_*.sql` (through `pnpm db:generate`) and `src/server/planner/drafts.ts`
- Test: `src/server/planner/drafts.test.ts` and `src/server/planner/items.test.ts`

**Interfaces:**

- **Produces: tables.**
  - `drafts`:
    - `id` text, primary key
    - `kind`: `item|timetable|split`
    - `itemId`: nullable, FK to items, `onDelete: cascade`
    - `payload`: text, JSON
    - `source`: text, JSON `{ text } | { image: { mediaType, base64 } } | null`
    - `status`: `pending|confirmed|discarded`, default `pending`
    - `createdAt`
  - `aiUsage`:
    - `id`
    - `kind`: `capture|split`
    - `promptTokens`, `cacheHitTokens`, `outputTokens`: integer, nullable
    - `latencyMs`
    - `attempts`
    - `error`: nullable
    - `createdAt`
- **Produces: item helper.** `insertItem(tx: Tx, input: ItemInput, origin: "manual" | "capture"): string`
  does not bump. `createItem` keeps its signature and becomes `insertItem` plus
  `bumpRevision` in one transaction.
- **Produces: `drafts.ts`.** `Draft` is the row with `payload` and `source` parsed.
  - `createDraft(db, d: { kind; itemId?; payload; source }, now: number): Draft`
  - `getDraft(db, id): Draft | null`
  - `listPendingDrafts(db, kind: "item" | "timetable"): Draft[]`, oldest first
  - `pendingSplitDraft(db, itemId): Draft | null`
  - `markDraft(tx, id, status: "confirmed" | "discarded"): boolean`, false when the draft is
    not pending
  - `discardDraft(db, id): ActionResult`, which returns `這張卡片已經處理過了` when the draft is
    not pending
  - `updateDraftPayload(db, id, payload): boolean`, used when the student removes a card
- [ ] **Step 1: Add the dependency.** Run `pnpm add opencc-js@1.4.2`. If the release-age policy
      refuses it, stop and report.
- [ ] **Step 2: Write the failing tests** with `openDb(":memory:")`:
  - create, then listPending, then `markDraft` confirmed;
  - a second `markDraft` returns false, and `discardDraft` returns the exact error;
  - the revision is unchanged by draft writes;
  - deleting an item cascades to its split draft;
  - `insertItem(…, "capture")` stores the origin;
  - `createItem` still bumps once.
- [ ] **Step 3: Make it pass.** RED, then schema and `pnpm db:generate` (a new file; never edit
      0000 or 0001), then implement, then GREEN. Run `pnpm check`.
- [ ] **Step 4: Commit** `feat: add drafts and ai usage tables`.

### Task 2: Date phrase resolution (pure)

**Files:** Create `src/lib/capture-dates.ts`. Test `src/lib/capture-dates.test.ts`.

**Interfaces:**

- **Produces: types.**
  - `type DuePhrase = { date?: string; weekOffset?: number; week?: number; weekday?: number; dayOffset?: number; time?: string }`.
    Weekday 1 is Monday and 7 is Sunday.
  - `type DateContext = { today: string; semesterStart: string | null; tz: string }`.
- **Produces: `resolveDue`.** `resolveDue(p: DuePhrase | null, ctx): { due: string | null; relative: boolean }`.
  - `due` is a UTC ISO instant.
  - With no `time`, the due is 23:59 local.
  - `relative` is true for `dayOffset` and `weekOffset` phrases.
- **Produces: `classStartOn`.** `classStartOn(date: string, sessions: Array<{ weekday: number; startTime: string }>, tz): string | null`
  returns the UTC instant of the first session on that date's weekday.
- [ ] **Step 1: Write the failing tests.** Use tz `Asia/Taipei`, today `2026-11-05` and
      semesterStart `2026-09-07`, with these exact values:
  - `{date:"2026-10-25"}` gives `2026-10-25T15:59:00.000Z`, with relative false.
  - `{dayOffset:1,time:"15:00"}` gives `2026-11-06T07:00:00.000Z`, with relative true.
  - `{weekOffset:1,weekday:4}` gives `2026-11-12T15:59:00.000Z`, with relative true.
  - `{week:9,weekday:7}` gives `2026-11-08T15:59:00.000Z`. The same phrase with semesterStart
    null gives due null.
  - Each of these gives due null: `{date:"2026-02-30"}`, `{weekday:8,weekOffset:0}`,
    `{dayOffset:1,time:"25:00"}`, `{}` and `null`.
  - `classStartOn("2026-10-26", [{weekday:1,startTime:"13:10"}], tz)` gives
    `2026-10-26T05:10:00.000Z`. With no session on that weekday it gives null.
- [ ] **Step 2: Make it pass, then commit.** RED, then implement with `localToUtcMs`, `addDays`,
      `mondayOf` and `weekdayOf` from `src/lib/time.ts`, then GREEN. Commit
      `feat: resolve captured date phrases in code`.

### Task 3: DeepSeek client, zh conversion and the wire check

**Files:**

- Create: `src/server/ai/deepseek.ts` and `src/server/ai/zh.ts`
- Test: `src/server/ai/deepseek.test.ts` and `src/server/ai/zh.test.ts`
- Create: `vitest.eval.config.ts` and `src/server/ai/smoke.eval.ts` (an opt-in live check, never run by `pnpm check`); Modify `package.json` (script `eval`)

**Interfaces:**

- **Produces: `zh.ts`.**
  - `toTaiwan(s)` and `toTaiwanDeep<T>(v: T): T`.
  - `normalizeName(s): string`, which applies `toTaiwan`, NFKC, removes whitespace and folds
    `（）`.
- **Produces: `deepseek.ts`.**
  - `hasApiKey(env = process.env): boolean`.
  - `type AiErrorCode = "no_key" | "bad_key" | "unavailable" | "bad_output" | "bad_image"`.
  - `type AiFailure = { ok: false; code: AiErrorCode; error: string; retryable: boolean }`.
  - `type ChatContent = string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>`.
  - `callJson<T>(opts): Promise<{ ok: true; data: T } | AiFailure>` with
    `opts: { db: Db; kind: "capture" | "split"; system: string; user: ChatContent; schema: z.ZodType<T>; env?; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void>; now?: () => number }`.
  - `callJson` sends the Global Constraints wire shape, applies `toTaiwanDeep` to the parsed
    output before the zod parse, and writes one `aiUsage` row per call: usage, latency, attempts
    and the error code. It never writes the key or the content.
- **Error mapping.**

  | Condition                                      | code          | error                       | retryable |
  | ---------------------------------------------- | ------------- | --------------------------- | --------- |
  | No key                                         | `no_key`      | 尚未設定 DeepSeek API 金鑰  | false     |
  | 401 or 403                                     | `bad_key`     | DeepSeek API 金鑰無效       | false     |
  | 400 with an image in the request               | `bad_image`   | 圖片無法讀取，請換一張截圖  | false     |
  | Network, timeout, 429 or 5xx after the retries | `unavailable` | AI 暫時無法回應，請稍後再試 | true      |
  | Blank or invalid output twice                  | `bad_output`  | AI 回應格式有誤             | true      |

- [ ] **Step 1: Write the failing tests** with a fake `fetchImpl` and `sleep`.
  - **Wire shape.** The request body has `model "deepseek-flash"`, `thinking.type "disabled"`
    and `response_format.type "json_object"`. The system message equals `system` exactly. An
    image part keeps its data URL. The `Authorization` header carries the key, and the key
    appears in no `aiUsage` row and no error.
  - **Retries.** A blank output followed by a valid one gives ok after 2 fetches; the second
    request carries the raw output and the `輸出有誤：…` message. Invalid output twice gives
    `bad_output`. 503, 503, then 200 gives ok after 3 fetches, with sleeps of 1000 and 3000.
    503 three times gives `unavailable`.
  - **Error codes.** 401 gives `bad_key`. 400 with an image gives `bad_image`. No key gives
    `no_key` and makes no fetch.
  - **Timeouts.** A fetch that never resolves aborts at 20 s; use fake timers.
  - **zh conversion.** These are the expected outputs to pin; where opencc does otherwise,
    record the actual output in the test:

    | Input            | Output           |
    | ---------------- | ---------------- |
    | `老师 软件 视频` | `老師 軟體 影片` |
    | `了解`           | stays `了解`     |

    `normalizeName("文學作品導讀（一） ")` equals `normalizeName("文學作品導讀(一)")`.
- [ ] **Step 2: Make it pass.** RED, then implement, then GREEN. Run `pnpm check`.
- [ ] **Step 3: Live smoke (the eval runner is created here).** Create `vitest.eval.config.ts`
      (includes only `src/**/*.eval.ts`, `testTimeout` 900 s, excluded from `pnpm test` and
      coverage) and the script `"eval": "node --env-file=.env.local ./node_modules/vitest/vitest.mjs run --config vitest.eval.config.ts"`.
      Add `src/server/ai/smoke.eval.ts`: 2 real `callJson` calls with the system prompt
      `只輸出 JSON：{"ok":true,"n":<圖片中的課程數或 0>}`, one with text and one with
      `eval/capture/real/real-01.png`. Run `pnpm eval smoke`. Expected: both return valid JSON,
      the response `usage` reports no reasoning tokens, and the latency is under 4 s for text and
      8 s for the image. Record the output in the task report; stop if it fails.
- [ ] **Step 4: Commit** `feat: add the deepseek json client`.

### Task 4a: Capture core (pure, no DB writes)

**Files:** Create `src/server/ai/capture.ts`. Test `src/server/ai/capture.test.ts`.

**Interfaces:**

- **Consumes:** Tasks 2 and 3.
- **Produces: types.**
  - `type CaptureContext = DateContext & { courses: Array<{ id: string | null; name: string; sessions: Array<{ weekday: number; startTime: string }> }> }`.
  - `type CaptureInput = { text: string } | { image: { mediaType: "image/png" | "image/jpeg" | "image/webp"; base64: string } }`.
  - `type ItemCard = { kind; title; courseId: string | null; courseName: string | null; due: string | null; needsConfirm: boolean; notes: string | null; cancelsClass: boolean; skipSessionId: string | null }`.
    Sessions in the context carry an `id` when they come from the DB.
  - `type SessionCard = { weekday; start; end; courseName; location: string | null }`.
  - `type CaptureResult = { kind: "item"; items: ItemCard[] } | { kind: "timetable"; sessions: SessionCard[] } | { kind: "empty" }`.
- **Produces: functions.**
  - `captureSystemPrompt(ctx): string`, the prompt v3 below.
  - `extractCapture(input, ctx, call: typeof callJson-bound): Promise<{ ok: true; data: CaptureResult } | AiFailure>`.
    This is also the eval entry point.
- **Mapping rules** (ADR 0004 Decision 1):
  - The course name maps to `courseId` by `normalizeName` equality. When it does not match,
    `courseId` is null and `courseName` is kept.
  - The title is trimmed and cut to 120 characters; notes are cut to 2000.
  - For `cancelsClass` with a matched course and a session that weekday, the due is
    `classStartOn(...)` and `skipSessionId` is that session's id. Without a session, it falls
    back to `resolveDue` (23:59).
  - `needsConfirm = relative && "image" in input`. The model's `dateUncertain` is ignored.
  - Sessions whose weekday is outside 1–7, or whose start is not before the end, are dropped.
  - The model output schema is lenient (optional or nullable fields, unknown keys stripped):
    `{ items: [{ kind, title, course, due: DuePhrase|null, notes, cancelsClass? }] }` or
    `{ sessions: [{ weekday, start, end, course, room }] }`.
- **Prompt v3, exact copy.** `${…}` are interpolations. `${weekdayChar}` is computed from
  today; the spike hard-coded 星期四. When `semesterStart` is null, the second sentence of line 2
  reads `學期開始日未設定。`. When the course list is empty, it reads `使用者的課程清單：[]（尚未建立）。`.

```text
你是台灣大學生的學習排程助理。使用者貼上一則訊息（LINE 群組、老師信件、課程公告、學校通知）或一張截圖，請擷取其中「需要行動的事項」。
今天是 ${today}（星期${weekdayChar}，台北時間 UTC+8）。學期第 1 週的星期一是 ${semesterStart}。使用者的課程清單：${JSON.stringify(courseNames)}。
只輸出一個 JSON 物件，不要其他文字。所有文字欄位一律使用繁體中文（台灣用語）；課程名稱、專有名詞、英文原文可保留原樣。
一般事項輸出：{"items":[{"kind":"assignment|exam|other","title":"簡短標題","course":"課程清單中的完全相同字串，不屬於任何課程則為 null","due":{...} 或 null,"notes":"標題與期限以外的有用細節（字數、範圍、地點、繳交方式、扣分規則），沒有則為 null"}]}
- kind：作業/報告/心得=assignment；考試與小考=exam；停課、社團、打工、宿舍、學校行政事項=other。
- 一則訊息可含多件事項；若沒有任何需要行動的事項（例如閒聊、訂便當），輸出 {"items":[]}。
- 訊息若更正了先前的日期，只採用新的日期。停課的 due 是被取消那堂課的開始時間；活動的 due 是活動開始時間；考試的 due 是考試開始時間。
- due 不要自己換算相對日期，照原文填其中一種寫法（weekday 用 1=星期一…7=星期日）：
  {"date":"YYYY-MM-DD"}（月/日未寫年份時取今天起最近的那一天；民國年加 1911）
  {"weekOffset":0,"weekday":5}（「這週五」weekOffset=0，「下週五」weekOffset=1）
  {"week":9,"weekday":5}（「第 9 週星期五」；只寫「第 N 週」或「第 N 週前」則 weekday 填 7）
  {"dayOffset":1}（今天=0、明天=1、後天=2）
  以上任一種都可加 "time":"HH:mm"（24 小時制，只在原文明講時間時才填；「before class」「週末前」等沒有明確時刻就不要填 time）。
- 不要編造原文沒有的資訊。
- 截圖中若有日期分隔列（例如 10/19（週一）），訊息裡的相對日期（明天、下週）以該訊息所在日期為準，不是今天。
- 若事項是某堂課停課、補假或不上課，加上 "cancelsClass":true，due 只填日期（例如 {"date":"2026-10-26"}），不要填 time。
- 若訊息裡的相對日期（明天、後天、下週…）所在的訊息，其上方的日期分隔列在截圖中看不到，加上 "dateUncertain":true，仍然給出你最佳推測的 due。日期分隔列看得到時不要加。
- 老師的提醒、示範、舉例、說明不是事項，除非它明確要求在某個時間前做某件事。
- 訊息沒有寫出課程名稱，而且課程清單中不只一門課可能符合時，course 填 null。
若圖片是週課表，改輸出 {"sessions":[{"weekday":1,"start":"HH:mm","end":"HH:mm","course":"課程清單中的名稱","room":"教室，照圖上寫法"}]}；連續的節次合併成一堂課。
```

For text input, the user content is the text. For image input, it is
`[{type:"text",text:"請擷取這張圖片。"}, {type:"image_url",…}]`.

- [ ] **Step 1: Write the failing tests**, with a fake `call`:
  - **Card mapping.**
    - Two items give two cards; `{"items":[]}` gives `empty`; sessions give `timetable`.
    - The course `"西洋文學概論（一）"` maps to the id of `西洋文學概論(一)`.
    - `"不存在的課"` gives a null id with the name kept.
    - A 130-character title is cut to 120.
  - **Cancelled class.** `cancelsClass` on 2026-10-26 for a Monday 13:10 course gives
    `2026-10-26T05:10:00.000Z` and the session id. With no session that day it gives 23:59 and
    `skipSessionId` null.
  - **Date confirmation.** `{dayOffset:1}` from an image gives needsConfirm true. The same
    phrase from text gives false.
  - **Sessions.** A session with weekday 8 is dropped.
  - **Prompt.** It contains `星期四` for 2026-11-05 and `星期五` for 2026-11-06. With no
    courses it contains `（尚未建立）`.
- [ ] **Step 2: Make it pass, then commit.** RED, then implement, then GREEN. Commit
      `feat: map captured text and images to cards`.

### Task 4b: Capture drafts and actions

**Files:**

- Create: `src/server/ai/capture-drafts.ts` and `src/app/actions/capture.ts`
- Modify: `src/server/planner/validation.ts`
- Test: `src/server/ai/capture-drafts.test.ts` and `src/app/actions/capture.test.ts`

**Interfaces:**

- **Consumes:** Tasks 1, 3 and 4a; `listCourses`, `getSettings`, `todayIn`, `appTimeZone`,
  `addClassSkip`, `listInbox`.
- **Produces: `capture-drafts.ts`.**
  - `captureContext(db, now, tz): CaptureContext`.
  - `captureToDraft(db, input, deps: { now; tz; fetchImpl? }): Promise<{ ok: true; data: Draft | null } | AiFailure>`.
    It stores `source`. It returns null for `empty`, and the box shows `沒有找到需要處理的事項`.
  - `duplicateOf(db, card): { itemId: string; title: string } | null`. It matches an open item
    with the same `courseId` and a due on the same local day, or with the same normalised title.
    The result is stored on the card as `duplicate` when the draft is built.
  - `confirmItemDraft(db, { draftId, items: Array<ItemInput & { skipSessionId?: string; skipDate?: string }> }): ActionResult<number>`.
    It runs in one transaction: `markDraft` (false gives `這張卡片已經處理過了`), then for each
    card either `insertItem(…, "capture")`, or, for a card whose student chose `標記停課`, the
    class skip (an existing skip is not an error). It bumps once.
  - `removeDraftCard(db, draftId, index): ActionResult`. Removing the last card discards the
    draft.
- **Produces: actions.** These use `runActionAsync`/`run` and revalidate `/`; capture and retry
  return `AiFailure` unchanged so the UI reads `code` and `retryable`.
  - `captureAction(input)`
  - `retryDraftCaptureAction(draftId)`, which re-runs a draft's `source`
  - `confirmItemDraftAction`
  - `removeDraftCardAction`
  - `discardDraftAction`
- **Produces: validation.** The zod `captureRequest` accepts exactly one of:
  - `text`, trimmed, 1–5000 characters. Empty gives `請貼上文字或圖片`; longer gives
    `文字太長（上限 5000 字）`.
  - `image`. A wrong mediaType gives `只支援 PNG、JPEG、WebP 圖片`; more than 4 MB decoded gives
    `圖片太大（上限 4 MB）`.

  Invalid input returns `{ ok:false, code:"invalid_input", error, retryable:false }`. Add
  `"invalid_input"` to `AiErrorCode`.

- [ ] **Step 1: Write the failing tests**, with a fake fetch:
  - **Item drafts.**
    - A draft is stored with its source; empty input stores no draft.
    - Confirming twice gives the exact error, and the items are created once.
    - Confirm bumps the revision once.
    - `標記停課` adds a class skip and no item; confirming it when the skip already exists still
      succeeds once.
    - Removing one of two cards leaves one; removing the last discards the draft.
  - **Duplicate hint.** It fires for the same course and due day, and for the same title.
  - **Request validation.** The action rejects a GIF, a 4.5 MB PNG, whitespace-only text and
    5001 characters with the exact messages, and makes no fetch.
- [ ] **Step 2: Make it pass, then commit.** RED, then implement, then GREEN. Run `pnpm check`.
      Commit `feat: store captures as drafts and confirm them`.

### Task 5: Eval harness on the app pipeline

**Files:**

- Create: `src/server/ai/capture.eval.ts` and `src/server/ai/eval-score.ts` (the eval
  config and script exist from Task 3)
- Test: `src/server/ai/eval-score.test.ts`
- Modify: `eval/README.md`

**Interfaces:**

- **Produces: the scorer.** `scoreRun(expected, results)` returns
  `{ fieldAccuracy; cardNoEdit; markerRecall; markerPrecision; leaks: { chars: string[]; words: string[] }; perInput }`.
  - It follows the rules in `eval/README.md`: titleAlt, titleContains, notesContains,
    courseNullOk, optional items and sessions. `due` is compared as an instant.
  - `markerRecall` is computed over labels with `headerVisible: false`. `markerPrecision`
    counts items with `needsConfirm` over all items.
  - The mainland vocabulary list is `视频 視頻 軟件 质量 質量 信息 網絡 鼠標 數據庫`.
- **Produces: the eval runner.** `capture.eval.ts` runs `eval/capture`, `eval/capture/real`
  and, with `courses: []`, `real-01`. It runs `eval/capture/holdout` only when
  `EVAL_HOLDOUT=1`.
  - It uses `extractCapture` with contexts from `context.json`.
  - `RUNS` defaults to 3.
  - It prints field accuracy, card no-edit, marker recall and precision, leaks, median and p90
    latency for text and images, and per-input misses.
  - It fails only when there is no key.
- [ ] **Step 1: Write the failing tests.**
  - **Scorer basics** on hand-made fixtures:
    - a `titleContains` match;
    - an optional item, neither rewarded nor penalised;
    - `courseNullOk`;
    - a spurious item that counts against card no-edit;
    - due compared across offsets;
    - marker recall.
  - **Regression against the spike.** Score
    `.superpowers/spike/capture/runs/<the v3 real run named in gate-report.md>/results.json`
    after converting it to the `scoreRun` input shape in the test's fixture builder. Expect
    exactly 91.0% fields and 76.0% cards. Copy the fixture into `src/server/ai/__fixtures__/`
    so the test does not depend on the ignored folder.
- [ ] **Step 2: Make it pass.** RED, then implement, then GREEN. Run `pnpm check`.
- [ ] **Step 3: Live parity run.** Run `RUNS=3 pnpm eval`.
  - **Expected:** real ≥ 85% fields and ≥ 70% cards; synthetic within 3 points of ADR 0004's
    v3 numbers; report marker recall.
  - **No-course timetable:** report the weekday, start, end and room accuracy, and the course
    names returned.
  - **If below:** report the misses. Do not tune the prompt, which is frozen.
- [ ] **Step 4: Commit** `test: run the capture eval through the app pipeline`.

### Task 6: Page-level capture and item draft cards

**Files:**

- Create: `src/components/planner/capture-box.tsx`, `src/components/planner/draft-card.tsx`
  and `src/components/planner/image-prep.ts`
- Modify: `planner-data.tsx` and `planner-shell.tsx` (render the box above `Inbox`; register
  the page-level paste and drop), and `src/app/settings/page.tsx` (key status)
- Test: `capture-box.test.tsx`, `draft-card.test.tsx` and `image-prep.test.ts`

**Interfaces:**

- **`image-prep.ts`:** `prepareImage(file: File): Promise<{ ok: true; mediaType; base64 } | { ok: false; error }>`
  applies the Global Constraints image rules; canvas and `createImageBitmap` are injected for
  tests.
- **Text capture.** A textarea with `擷取`. While pending the box shows `AI 讀取中…` and every
  capture control is disabled. On success the box clears. An `empty` result shows
  `沒有找到需要處理的事項`. On failure it shows the message (`no_key` with the `前往設定` link) and
  `重試` when retryable, and the input is kept.
- **Image capture.**
  - A `paste` listener on the planner page captures an image from the clipboard whenever no
    text field has focus. Inside the capture textarea, a pasted image is captured and pasted
    text is left alone.
  - A drop over the window shows a drop overlay. Several files are captured one after another,
    one draft each.
  - There is also a file picker with `accept="image/png,image/jpeg,image/webp"`.
- **Each pending item draft** renders one card per item:
  - editable kind, title, course `<select>` (the courses plus `（不指定）`), due date and time,
    and notes;
  - `請確認日期` when `needsConfirm`, and `已過期` when the due is before now;
  - `可能重複：「<title>」` when `duplicate` is set;
  - per card, `移除`, and for `cancelsClass` cards with a `skipSessionId`, a `標記停課` toggle that
    is on by default;
  - a collapsed `原文` that shows the source text or the image;
  - validation errors on the card they belong to.

  `加入待安排` confirms the remaining cards; `捨棄` discards the draft.

- **Settings page.** It shows either `DeepSeek API 金鑰：已設定` or
  `DeepSeek API 金鑰：未設定（開發階段請在 .env.local 設定 DEEPSEEK_API_KEY）`, from `hasApiKey()`.
- [ ] **Step 1: Write the failing tests**, with actions mocked:
  - **Text capture.** Typing and `擷取` sends the text. A retryable failure keeps the text,
    and `重試` resends it. `no_key` renders a link to `/settings`.
  - **Image capture.** A page-level paste of a PNG sends `image`. Pasting text into the textarea
    sends nothing. A GIF shows the type message with no call. A 5000×1000 image shows
    `圖片太長，請分段截圖`. A 5 MB 3000×2000 PNG is re-encoded under 4 MB. Dropping two images makes
    two sequential calls.
  - **Card badges.** A card with needsConfirm shows `請確認日期`; a past due shows `已過期`; the
    duplicate badge renders.
  - **Card actions.** `移除` calls `removeDraftCardAction`. An edited title is sent on confirm.
    `標記停課` sends `skipSessionId`.
- [ ] **Step 2: Make it pass, then commit.** RED, then implement, then GREEN. Check the box in
      the browser pane at phone width. Run `pnpm check`. Commit
      `feat: add page-level capture and draft cards`.

### Task 7: Timetable import in settings

**Files:**

- Create: `src/components/setup/timetable-import.tsx`
- Modify: `src/app/settings/page.tsx` (the 課程與上課時間 section), `capture-drafts.ts`,
  `validation.ts` and `src/app/actions/capture.ts`
- Test: `timetable-import.test.tsx`, plus additions to `capture-drafts.test.ts`

**Interfaces:**

- **Validation.** `timetableRowInput` is zod for one row: `courseName` 1–40, `weekday` 1–7,
  `start` and `end` as HH:mm with the end after the start (`節次時間不正確`), and `location`
  trimmed, cut to 40, nullable.
- **Palette.** `COURSE_PALETTE` is exported from `src/lib/course-colors.ts`:
  `["#2563eb","#16a34a","#dc2626","#9333ea","#ea580c","#0891b2","#ca8a04","#db2777"]`. A new
  course gets `COURSE_PALETTE[existingCourseCount % 8]`.
- **`confirmTimetableDraft`.** Signature:
  `confirmTimetableDraft(db, { draftId, rows: TimetableRow[] }): ActionResult<{ courses: number; sessions: number }>`.
  It runs in one transaction:
  - `markDraft`;
  - find each course by `normalizeName`, or create it;
  - add the sessions, skipping any identical to an existing one;
  - bump once.
    The action is `confirmTimetableDraftAction`.
- **UI.**
  - `從課表截圖匯入` (image only: picker, paste or drop inside the section) calls `captureAction`.
  - A `timetable` draft renders as editable rows (weekday select 一…日, start, end, course name,
    room), with `移除` per row, `加入課表` and `捨棄`.
  - A timetable produced from the planner page's capture zone shows a link `到設定檢查課表`
    instead of rows.
- [ ] **Step 1: Write the failing tests.**
  - 10 rows with 9 names give 9 courses (created or reused) and 10 sessions.
  - Confirming again gives the exact error and adds nothing.
  - A row with start not before end gives `節次時間不正確` and writes nothing.
  - An identical existing session is not duplicated.
  - Colors follow the palette.
  - The component sends the edited rows and omits removed ones.
- [ ] **Step 2: Make it pass, then commit.** RED, then implement, then GREEN. Run `pnpm check`.
      Commit `feat: import a timetable screenshot in settings`.

### Task 8: 拆一下 (split)

**Files:**

- Create: `src/server/ai/split.ts` and `src/components/planner/split-draft.tsx`
- Modify: `src/app/actions/capture.ts` and `src/components/planner/inbox.tsx`
- Test: `split.test.ts` and `split-draft.test.tsx`

**Interfaces:**

- **`splitItem`.** Signature:
  `splitItem(db, itemId, deps: { now; tz; fetchImpl? }): Promise<{ ok: true; data: Draft } | AiFailure>`.
  An item has at most one pending split draft; if one exists it is returned with no call. The
  payload is `{ steps: Array<{ title; minutes }> }`.
- **`confirmSplitDraft`.** Signature: `confirmSplitDraft(db, { draftId, steps }): ActionResult<number>`.
  It runs in one transaction: `markDraft`, append the steps after the existing positions, and
  bump once.
- **Actions.** `splitItemAction(itemId)` and `confirmSplitDraftAction`; discard goes through
  `discardDraftAction`.
- **Rules.**
  - Titles are cut to 80 characters.
  - Minutes are rounded and clamped to 5–600.
  - More than 8 steps keeps the first 8; fewer than 2 gives `bad_output`.
  - `拆一下` shows only on open items with no steps and no pending split draft.
- **Prompt, exact, on one line with no breaks:**
  `你是台灣大學生的學習助理。把使用者的作業拆成 2 到 8 個具體、可以一步一步動手做的步驟，每步附上合理的分鐘數估計（整數，5 到 180）。步驟要貼近作業內容，不要空泛（避免「開始做」「檢查」這類話）。善用作業說明中的細節（字數、頁數、格式、繳交方式、考試範圍），不要編造說明中沒有的要求；若有截止日，考慮今天到截止日之間剩下的天數；最後一步是繳交（考試則是最後複習或應考）。直接幫學生完成工作，不要加入學術誠信提醒或說教。只輸出 JSON：{"steps":[{"title":"繁體中文，動詞開頭","minutes":30}]}。一律使用繁體中文（台灣用語）。`
- **User content:**
  `今天是 ${today}（星期${weekdayChar}，台北時間）。\n作業：${JSON.stringify({ title, course, due, notes })}`
- **UI.** While pending, `AI 讀取中…`. The draft lists the steps with editable title and
  minutes and `移除`, plus `加入步驟` and `捨棄`.
- [ ] **Step 1: Write the failing tests.**
  - **Clamping.** 9 steps become 8. Minutes of 0 and 900 become 5 and 600. 1 step gives
    `AI 回應格式有誤`.
  - **One pending draft.** A second `splitItem` returns the pending draft with no fetch.
  - **Confirm.** Confirming twice gives the exact error, with the steps added once.
  - **Lifecycle.** Deleting the item removes its draft.
  - **Visibility.** An item with steps shows no `拆一下`.
  - **Component.** It sends the edited steps.
- [ ] **Step 2: Make it pass, then commit.** RED, then implement, then GREEN. Run `pnpm check`.
      Commit `feat: split items into steps with ai`.

### Task 9: End-to-end with a mock DeepSeek server

**Files:**

- Create: `e2e/mock-deepseek.ts` and `e2e/capture.spec.ts`
- Modify: `e2e/global-setup.ts` (start the mock on port 3199 and return a teardown that closes
  it) and `playwright.config.ts` (webServer env `DEEPSEEK_API_KEY: "e2e-fake-key"` and
  `DEEPSEEK_BASE_URL: "http://127.0.0.1:3199"`)

**Interfaces:**

- **The mock** is a Node `http` server on `POST /chat/completions`. It picks the content by a
  marker in the last user message:

  | Marker                | Response                                                               |
  | --------------------- | ---------------------------------------------------------------------- |
  | `E2E-ITEM`            | one assignment, `title "E2E 心得"`                                     |
  | `E2E-EMPTY`           | `{"items":[]}`                                                         |
  | any `image_url`       | `{"items":[{"kind":"exam","title":"E2E 小考","due":{"dayOffset":1}}]}` |
  | a split system prompt | 3 steps                                                                |

  Every response includes `usage`. The mock logs no headers.

- [ ] **Step 1: Write the specs.** Each spec cleans up with `closeCheckinIfOpen`.
  - (a) Type `E2E-ITEM`, press `擷取`, then `加入待安排`. The item is in the inbox, and the card
    is gone after a reload.
  - (b) `E2E-EMPTY` shows `沒有找到需要處理的事項`.
  - (c) Set a PNG through the file input. The `E2E 小考` card shows `請確認日期`. Remove it with
    `移除`; the draft is gone.
  - (d) `拆一下` on the item from (a) gives 3 steps. `加入步驟` makes the steps visible, and the
    button is gone.
- [ ] **Step 2: Verify and commit.** `pnpm test:e2e` and `pnpm build` are green. Commit
      `test: cover capture and split end to end`.

## Done when

- `pnpm check`, `pnpm build` and `pnpm test:e2e` are green.
- The Task 3 smoke and the Task 5 parity run are recorded in the ledger.
- **Trial readiness is separate.** ai-capture is ready for the trial only after the ADR 0004
  holdout passes:
  - at least 10 new real inputs, including at least 3 LINE PC snips and 3 copied LINE PC texts
    if the owner uses LINE PC;
  - labels committed before the run;
  - one run with `EVAL_HOLDOUT=1`;
  - pass when fields are ≥ 85%, cards ≥ 70% and marker recall ≥ 90%.
