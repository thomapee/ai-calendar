# AI workflow from the ground up (plan 10)

**Goal:** the same results for a fraction of the cost. Code does what code can, a cheap model does
the simple work, and the prompt carries only what every request needs.

**Baseline:** the owner's 8 saved conversations, which cost US$0.72 over 75 Hydrogen calls. A
one-line 行程 takes 3 calls and US$0.02–0.03, because it always runs `read_calendar` and
`read_courses`. A fixed 13.5k characters go with every request.

## Rulings

1. **Code instead of AI.**
   - **Reading documents:** a `read_document(path)` tool returns the text of a PDF, Word,
     PowerPoint or Excel file, page by page, using the bundled Python. Slides and scans come back
     as page images. The model no longer writes extraction scripts.
   - **Making files:** a bundled Python module `aical` turns Markdown (headings, lists, tables,
     images, math as an image) into a .docx, .pptx or .pdf in one call. The model writes the
     content, not python-docx code.
   - **Reading the calendar and courses:** `read_courses` becomes one line per course. A new
     `read_course(id)` gives the details. The prompt says to read only when an id is needed.
2. **A slim prompt plus skills.**
   - **What stays in the prompt:** the core rules.
   - **What becomes skills:** making files, reading 教材, planning a 作業 and sorting files.
     They live in `resources/skills/` and Pi loads one only when it is needed.
   - **Tool texts:** cut to under 5k characters in total.
3. **Auto model** (as in Gemini CLI). 設定 gains 「自動（建議）」 for Google, as the default.
   - **Routing:** a `gemini-3.5-flash-lite` classifier sees each student message once.
     - 簡單 means a bounded task of about 1–3 steps. It runs on Flash-Lite with thinking set to
       low.
     - Anything else runs on Hydrogen.
   - **Fallbacks:**
     - A failure or a timeout goes to Hydrogen.
     - If a cheap turn runs past 6 calls, the next message goes to Hydrogen.
   - **Unchanged:** a model picked by hand, and other providers.
4. **Helper subagent `delegate`.** Hydrogen can hand a self-contained job to a child Pi session on
   Flash-Lite and get a report back.
   - **What it gets:** `read`, `read_document`, `ls` and `powershell`, with the 教材 guard.
   - **What it is for:** reading many files, long 教材, or sorting a folder.
   - **How it shows:** one step, 「交給助手：…」.
   - **Cost and limits:** its cost is added to the conversation's, Stop stops it, and it may take
     at most 30 turns.
5. **One live check at the end** (about US$0.05): 「明天晚上七點到十點打工」, 「讀這份 PDF 整理
   重點做成 docx」, and a folder sort. It is compared with the baseline.

## Tasks

- [ ] 1. `read_document` and `aical` (tests on small files), the slimmer read tools and tool
      texts, the prompt, and the skills (bundled with `extraResources` and loaded with
      `additionalSkillPaths`). Commit `feat: code over ai for documents, slim prompt and skills`.
- [ ] 2. Auto model: the router, `setModel` and `setThinkingLevel` before each student prompt,
      and the setting. Tests use the faux provider. Commit
      `feat: route each message to a cheap or strong model`.
- [ ] 3. `delegate`: the child session, the step, cost and abort. Tests. Commit
      `feat: hand bulk work to a cheaper helper`.
- [ ] 4. The live check, a line each in product.md and architecture.md, the review, and a merge
      on the owner's word.
