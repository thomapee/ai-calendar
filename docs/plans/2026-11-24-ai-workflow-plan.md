# AI workflow from the ground up (plan 10)

**Goal:** Same results, a fraction of the cost. Code does what code can do, a cheap model does simple
and bulk work, and every request carries only what it needs.

**Owner (2026-11-24):** too expensive; give work to cheaper models; slim the prompt and workflow;
stop re-reading courses for unrelated things; skills and tools; plain code where it does as well;
lean docs and few tests. Reviewed against current practice (Anthropic context engineering and
skills, Gemini CLI routing, OpenAI Agents SDK). Deleted after the merge.

## Facts

- **Where the money went.** The owner's 8 conversations cost US$0.72 over 75 Hydrogen calls.
  Fresh input was 55% of it. Cached input is 1/20 of the price, so cache hits matter.
- **A one-line 行程.** It takes 3 calls and about US$0.025, because the prompt says to call
  `read_calendar` and `read_courses` first. `read_courses` dumps everything (8–15 KB).
  - Each extra step costs about US$0.003. On Gemini 4, a step adding fewer than 2,050 tokens
    re-bills the last 2,050 tokens at full price.
  - So fewer steps saves more than shorter text.
- **Fixed overhead per request.** About 13.5k characters: 1.2k of prompt, 2.9k of Pi tools and
  9.4k of app tools.
- **Prices** (USD per 1M tokens, input/output):

  | Model                   | Price       |
  | ----------------------- | ----------- |
  | `gemini-4-hydrogen`     | 1.50 / 7.50 |
  | `gemini-3.5-flash-lite` | 0.30 / 2.50 |

  Google pitches Flash-Lite for extraction and summaries, not for agent work.

- **Switching models** throws away the cache. Thought signatures are handled by the backend.

## Rulings

1. **Code first.**
   - **Context.** Each message's `<context>` gains a line of course names and ids. It stays in
     the user message, never in the system prompt.
   - **Batch tools.** `add_event` and `delete_event` take several items, and so does
     `add_course` with its class times. A 課表 then takes 1 call instead of 20.
   - **Lean lookups.** `read_courses` gives one line per course; `read_course(id)` gives the
     details.
   - **Shorter tools.** Every tool's text is trimmed, to under 5k characters in total. App tool
     output is capped at 8k characters, with a note saying how to ask for more.
   - **`read_document(path, pages?)`.** Code extracts PDF, Word, PowerPoint or text, and returns
     page images when a page has little text. It replaces the model writing pymupdf code.
   - **Office files from scripts.** `md_to_docx.py`, `md_to_pptx.py` and `md_to_xlsx.py` sit next
     to the existing HTML-to-PDF path. The model writes Markdown; python-docx stays available for
     charts and custom layouts.
2. **Slim prompt plus skills.**
   - The prompt keeps: who it is, the folders and the 教材 rule, Traditional Chinese, and "finish
     the job".
   - Bundled skills: 做文件, 規劃作業, 整理檔案, each with its scripts.
   - The prompt line about lookups becomes 「需要時才查，只查需要的範圍」.
3. **Cheap model, switching at most once.**
   - **Choosing.** For Google with 「自動（建議）」 (the new default), a new conversation's first
     message is classified by Flash-Lite, Gemini CLI's way. 簡單 means a bounded task of 1–3
     steps; it runs on Flash-Lite with thinking low.
   - **Staying.** Each later message is classified the same way. The first 複雜 one moves the
     conversation to Hydrogen with the student's thinking level, and it stays there. That is one
     cache loss at most.
   - **Fallbacks.** A classifier failure means Hydrogen. A model picked by hand, and other
     providers, are unchanged.
4. **`summarize_files(paths, question)` instead of an agentic subagent.**
   - Code extracts the text (as in `read_document`), then one Flash-Lite call answers in under
     about 1.5k tokens.
   - No loop and no shell, so each call has a fixed upper cost.
   - Its cost counts toward the conversation, and Stop stops it.
   - It serves "sort this folder" and "summarize these chapters" without the main model reading
     every file.
5. **Check.** Each saved assistant message already holds its usage: fresh, cached and output
   tokens, and cost. One live run of 「明天晚上七點到十點打工」 and 「讀第一章教材整理重點並做成
   docx」 is read from that, before and after, about US$0.05 each.

## Tasks

1. Context line, batch and lean tools, `read_document`, the scripts, the slim prompt and the
   skills. Commit.
2. Cheap model with the single switch. Commit.
3. `summarize_files`. Commit.
4. Live check, short doc updates, review, and merge on the owner's word.
