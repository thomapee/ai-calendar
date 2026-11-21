# Product

A Windows desktop app where a Taiwanese university student keeps each course's assignments and
course materials in one well-ordered folder, and an AI agent reads those materials and produces
assignment files the student can hand in. How it is built: [architecture.md](architecture.md).

Working name: AI日曆 (no longer fits; the owner picks a new name).

## Why

The student's coursework is scattered: assignment sheets, slides, PDFs, Word and Excel files.
General chat AIs do not keep a course's materials together and do not hand back a finished file.
This app keeps everything in one folder with a fixed, readable layout, and turns an assignment
plus its materials into a file ready to submit.

## Users and constraints

- The owner and a few classmates (closed trial). Windows 10/11.
- Single user, local only: no accounts, no cloud sync. Each student enters their own Gemini API
  key.
- Everything the student reads is Traditional Chinese (zh-Hant-TW).

## Goals

1. **The folder is the product.** All courses, materials and assignments live in one 工作資料夾
   with a fixed layout a person can read and manage in File Explorer. The app shows exactly what
   is in the folder and follows changes made outside it.
2. **Materials are kept as they are.** An original 教材 is never changed by the app.
3. **Every 教材 gets a faithful Markdown transcription** with the same structure (headings,
   lists, tables, page or slide markers), stored in a mirrored folder. The agent works from these
   transcriptions.
4. **The agent produces files the student can hand in**: .docx first, also .md, .txt and code
   files, in a fixed place with earlier versions kept.
5. The codebase stays small, modular and easy to change.

## Non-goals (first version)

Calendar, time slots or scheduling of any kind; daily review panels; .ics import or export;
NTU COOL / Moodle sync; turning pasted messages into 作業; splitting work into steps; math
equations in outputs (formulas are written as text); phone app; accounts or cloud; audio or video
materials; notifications.

## Anti-goals

- Files the student cannot find or understand without the app.
- The app changing or losing an original 教材.
- The agent answering with an outline or advice when the student asked for the finished work.
- Academic-integrity lectures or softened output. The agent helps finish the assignment fully.
- Dialogs the student clicks through without reading. Removals go to the Recycle Bin and outputs
  keep earlier versions, so nothing needs a confirmation.
- Process and rule bloat; modules that reach into each other's internals.

## The 工作資料夾

Default `文件\AI日曆\`, chosen on first launch and changeable in 設定.

```
文件\AI日曆\
  統計學\                              ← a 課程 is a folder
    教材\                              ← originals, any subfolders, set read-only
      第1週\講義.pdf
      第5章 迴歸.pptx
    教材MD\                            ← transcriptions, same tree as 教材
      第1週\講義.md
      第5章 迴歸.md
    作業\
      作業三\                          ← a 作業 is a folder
        作業說明.md                    ← 截止日, 狀態 and the description
        附件\作業單.pdf                ← files given with the assignment
        產出\作業三.docx               ← latest version of each output
        產出\舊版\作業三 2026-11-21 1530.docx
```

- Creating, renaming, moving or deleting a 課程, 作業 or 教材 works the same in the app and in
  File Explorer. Renaming a folder renames the 課程 or 作業.
- Files placed elsewhere in the folder are left alone and not shown.
- 教材MD and 舊版 are managed by the app. If the student moves a 教材, its transcription moves
  with it; if they delete one, its transcription goes too.
- 作業說明.md starts with two lines the student can edit by hand:

  ```
  截止日: 2026-11-28
  狀態: 未完成
  ```

  followed by the free-text description. 截止日 may be left empty; 狀態 is 未完成 or 已繳交.

## Transcription

- Word, PowerPoint and Excel files are converted by code, which keeps their structure exactly.
- PDFs and images are transcribed page by page by Gemini, because a PDF carries no reliable
  structure and a scan carries no text. This spends API credit; the plan measures the cost on one
  real PDF before this is built.
- A transcription is complete, not a summary. Each page or slide is marked (「第 3 頁」,
  「投影片 5」). Figures are described in one line where they appear.
- Plain text and code 教材 need no transcription; the agent reads them directly.
- The 課程 screen shows each 教材's state: 轉錄中, 完成, or 失敗 with the reason and a retry.

## Screens

```
首頁                                   課程：統計學
┌──────────────────────────────┐       ┌──────────────────────────────┐
│ [+ 新增課程]                 │       │ 作業  [+ 新增作業]           │
│ 統計學   作業三  11/28 截止  │       │   作業三   11/28  未完成     │
│ 英文寫作 期中報告 12/02 截止 │       │   作業二   11/14  已繳交     │
│ 程式設計 Lab 5   未定        │       │ 教材  [加入檔案] [在檔案總管開啟]│
│ ▸ 已繳交 (4)                 │       │   ▾ 第1週                    │
└──────────────────────────────┘       │       講義.pdf      完成     │
                                       │     第5章 迴歸.pptx 轉錄中   │
                                       └──────────────────────────────┘
```

- **首頁**: every course's unfinished 作業, sorted by 截止日 (none last), and a collapsed
  已繳交 group. 新增課程 and a 設定 entry.
- **課程**: its 作業 list and its 教材 tree with transcription states. 加入檔案 copies files into
  教材 (into a chosen subfolder). Every screen has 在檔案總管開啟.
- **作業**: title (the folder name), 截止日, 狀態, the description, 附件, the 產出 list (open,
  show in folder, earlier versions), and the agent chat beside it.
- **設定**: the 工作資料夾 location and the Gemini API key.

## The agent

The experience aims at Claude Code and Antigravity: the agent works on its own, step by step,
reading and changing files and running programs until the job is done, and the student watches
every step.

- Opened from a 作業. It starts knowing the 作業說明, the 附件 and the list of that course's
  教材. The conversation is saved inside the 作業 folder (hidden), so it moves with the folder.
- It reads, writes and edits files anywhere in the 工作資料夾, and runs PowerShell commands and
  programs on the student's computer. It may install tools it needs (for example Python); the
  student sees each step. Nothing asks for confirmation.
- Two lines are held by code: originals in 教材 and the 教材MD transcriptions are never changed,
  and a file in 產出 is copied to 舊版 before it is overwritten, so outputs can be undone.
- It reads transcriptions by page or slide range, searches them, and looks at original PDF pages
  and images when a figure matters.
- It cites what it used as file and page (「講義.pdf 第 12 頁」). Knowledge that is not from the
  materials is labelled as such.
- 產出 .docx files have headings, lists, tables, charts and citations.
- The chat shows each step (reading, running, editing, with the diff) folded under a one-line
  summary, a to-do list for longer jobs, and a 停止 button. The student can type while it works
  to steer it.

## Errors

Every failure tells the student what happened and what to do, in one line: no key, invalid key,
no quota, Gemini unavailable (retry), a file that cannot be read or transcribed (which file and
why), the 工作資料夾 missing (choose it again).

## Success for the trial

A classmate points the app at a folder, drops in a real course's materials (PDF, PPTX, DOCX),
finds the transcriptions readable and complete, creates a 作業 from a real assignment sheet, and
in one sitting gets a .docx they would actually submit, sitting in 產出 where they expect it.
