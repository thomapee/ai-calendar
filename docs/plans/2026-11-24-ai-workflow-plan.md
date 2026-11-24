# AI workflow from the ground up (plan 10)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The same results for a fraction of the cost. Cheap models do the simple and bulk work,
the prompt carries only what every request needs, and the AI reads only what the task needs.

**Owner's points (2026-11-24):** too expensive; much of the work could go to cheaper models; the
panel defaults to Hydrogen; slim the workflow and the system prompt; it re-reads the courses for
unrelated things; turn that know-how into skills and tools.

**Spec:** [vision.md](../vision.md), [product.md](../product.md) §3. Deleted after the merge.

## Facts

**The owner's 8 real conversations (75 model calls, all Hydrogen, US$0.72):**

- Cost by kind: fresh input US$0.39, output (thinking included) US$0.28, cached input US$0.04.
- A one-line 行程 such as 「打工」 or 「取消」 takes 3 calls and US$0.02–0.03. Every calendar
  request calls `read_calendar` and `read_courses`, as the prompt tells it to. 「打工」 read 17k
  input tokens.
- The first call of a conversation is about 3.9k input tokens before the student says anything.
  That is below Gemini 4's implicit-cache minimum of 4,096, so it is never cached.

**Fixed overhead per request:**

| Part          | Characters                                            |
| ------------- | ----------------------------------------------------- |
| System prompt | 1.2k                                                  |
| Pi tools      | 2.9k                                                  |
| App tools     | 9.4k (`update_event` alone is 2.1k, `add_event` 1.2k) |

**What the tools return:**

- `read_courses` takes no filter. It dumps every course and every assignment, old ones included,
  with four absolute paths, the description and every step: 8–15 KB, growing all semester.
- `read_calendar` takes a range. A week is about 2 KB.

**Official prices** (USD per 1M tokens, input / output / cached; aistudio.google.com/docs/pricing,
2026-11-24):

| Model                   | Price                                                           |
| ----------------------- | --------------------------------------------------------------- |
| `gemini-4-hydrogen`     | 1.50 / 7.50 / 0.075                                             |
| `gemini-3.8-flash`      | 0.75 / 3.75 / 0.075 until 2026-12-31, then the same as Hydrogen |
| `gemini-3.5-flash-lite` | 0.30 / 2.50 / 0.03                                              |
| `gemini-3.1-flash-lite` | 0.25 / 1.50 / 0.025                                             |

- Google's choosing-a-model page calls Hydrogen the default for agents and suits worker subagents.
  It calls Flash-Lite for extraction and summarization.
- Hydrogen's thinking levels are low, medium, high and xhigh; we use medium.

**Pi 1.6.0:**

- **Skills:** Agent Skills are supported. Only the name, description and path of each go into the
  system prompt, and the model reads the body with `read`. Bundled skill folders can be loaded
  with `additionalSkillPaths` while `noSkills` keeps user folders out.
- **Model changes:** `setModel` and `setThinkingLevel` work between prompts. A model change drops
  earlier thought signatures and misses the cache once.
- **Subagents:** there is no built-in subagent tool. A child `createAgentSession` with an
  in-memory session works in process. `getSessionStats()` gives its cost.
- **Compaction:** on by default, using the session's model.

**Reference products:**

- **Gemini CLI `auto`:** a Flash-Lite classifier routes each user prompt to Pro or Flash, once per
  prompt.
  - Simple: a bounded task with about 1–3 tool calls.
  - Complex: 4 or more steps, planning, ambiguity, or deep debugging.
- **Gemini CLI and Claude Code subagents:** each is a tool with its own prompt, tools and cheaper
  model, and returns a report.
- **Skills:** the name and description go up front, and the body loads on demand.

## Rulings

1. **Measure first and last.** `scripts/ai-bench.mjs` runs 8 fixed student requests on a scratch
   copy of the data with a real key:
   - 「明天晚上七點到十點打工」
   - 「把週五的讀書挪到週六」
   - 「這週四的課取消」
   - 「整理這個資料夾的檔案」
   - 「讀第一章教材整理重點」
   - 「這份作業拆步驟」
   - 「做一份 docx 報告」
   - 「查明天台北天氣」

   For each it records calls, tokens, cost, seconds and a pass check on the resulting data or
   files. It is run before and after the change. The change ships only if it passes the same
   checks.

2. **Auto model (Gemini CLI's router).**
   - **The setting:** for Google, 設定's model list gains 「自動（建議）」, the new default.
   - **Routing:** each student message (not steering, not tool loops) is classified once by
     `gemini-3.5-flash-lite` with thinking minimal and a short prompt adapted from Gemini CLI's
     classifier, given the last 4 messages.
     - 簡單 runs the whole turn on the cheap model with thinking low.
     - 複雜 runs it on Hydrogen with the student's thinking level.
   - **When it is unsure:** a classifier failure or timeout (3 s) means Hydrogen.
   - **Which cheap model:** the bench decides between `gemini-3.5-flash-lite` and
     `gemini-3.8-flash`, by price after 2027-01-01 at equal pass rate.
   - **Unchanged:** a model the student picks by hand, and every non-Google provider.
3. **Helper subagent tool `delegate`** (Gemini CLI's investigator).
   - **What it is:** the main model hands a self-contained job to a child Pi session on the cheap
     model. The child gets `read`, `ls`, `powershell` and the 教材 guard, and returns a report.
   - **What it is for:** reading or sorting many files, reading long 教材, or summarizing many
     pages.
   - **What the student sees:** one tool step 「交給助手：…」, with the child's steps folded
     inside it.
   - **Cost and limits:** the child's cost is added to the conversation's. Stop aborts it. It is
     limited to 30 turns.
4. **Slim prompt plus skills.**
   - **What stays in the system prompt:** who it is, the folder layout and the 教材 rule, the
     answer in Traditional Chinese, and "do it fully".
   - **What moves to skills:** these become bundled skills in `resources/skills/`, loaded by Pi on
     demand:
     - 做 Word／簡報／Excel
     - 做 PDF
     - 讀教材（PDF、投影片、掃描）
     - 規劃作業（拆步驟、排進週曆）
     - 整理檔案
   - **The prompt line about reading first changes to:** 「需要 id 或細節時才查，只查需要的範圍」.
5. **Leaner tools.**
   - `read_courses` returns one line per course: name, id and how many 作業 are unfinished.
   - A new `read_course(id)` gives one course's unfinished 作業 with their details, plus the
     finished ones as titles only.
   - Folder paths are given once per course, not per assignment.
   - Every tool's description and schema is cut to what the model needs. The target is under
     5k characters for all app tools.
   - Same tools and same behaviour otherwise.
6. **Cost shown honestly.** Each reply's cost includes the router and the helper.
7. **Not now:** compaction on the cheap model (it is rare at our conversation sizes), and explicit
   caching (Gemini 4 does not support it).

## Review focus

1. A misrouted complex request still finishes. Once the turn exceeds 6 calls on the cheap model,
   the next message goes to Hydrogen.
2. Switching models between messages keeps the conversation valid: no 400 from missing thought
   signatures, and search and attachments still work.
3. A student who picked a model by hand, or uses another provider, sees no change.
4. `delegate` cannot escape the 教材 guard, Stop kills it, and its cost appears.
5. Skills reach the model in the packaged app (resources path), and a student's own system prompt
   still gets them.

---

### Task 1: Bench

- [ ] `scripts/ai-bench.mjs`: scratch copy of the data, the 8 requests, the pass checks, and a
      JSON plus table report.
- [ ] Run the baseline on the current main build (about US$0.15) and save the report in this
      plan.

### Task 2: Prompt, skills, tools

- [ ] Core prompt, the five skills, `additionalSkillPaths` from the app's resources, and
      packaging (`extraResources`). Tests: prompt contents, skills listed in the session.
- [ ] `read_courses` / `read_course`, the trimmed tool texts, the prompt line. Tests.
- [ ] Commit `feat: slim prompt, skills and leaner tools`.

### Task 3: Auto model

- [ ] Router module (classifier call, fallback), `setModel` and `setThinkingLevel` before each
      student prompt, the 「自動」 setting and migration of the default. Tests with the faux
      provider: routing, fallback, steering keeps the model, the hand-picked model is untouched.
- [ ] Commit `feat: route each message to a cheap or strong model`.

### Task 4: Helper subagent

- [ ] `delegate` tool, child session, folded steps in the view, cost, and abort. Tests.
- [ ] Commit `feat: hand bulk reading to a cheaper helper`.

### Task 5: Bench, docs, review

- [ ] Bench after (about US$0.15, plus about US$0.15 to compare the two cheap models). Report the
      before/after table.
- [ ] product.md §3, architecture.md.
- [ ] Whole-branch review; fixes test-first; merge on the owner's word.
