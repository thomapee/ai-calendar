# Product

What the app does, derived from [vision.md](vision.md) v1, which outranks this file. How it is
built: [architecture.md](architecture.md).

AI日曆: a Windows desktop app for Taiwanese university students.

## Users and constraints

- The owner and a few classmates (closed trial). Windows 10/11.
- Installed from one installer without admin rights ([install guide](install.zh-TW.md)). It is
  unsigned, so SmartScreen asks once. A new version installs over the old one; uninstalling
  keeps the student's data and folders. 設定 shows the version.
- Single user, local only: no accounts, no cloud sync. Each student enters their own model API
  key.
- Everything the student reads is Traditional Chinese (zh-Hant-TW). Times are local time
  (Asia/Taipei).

## 1. 週曆 (main page)

The student sees and manages classes, clubs, work and anything else on one week, and plans their
time, alone or with the AI.

- **行程**: a block on the week with a title, a time range, a 類別, optional notes, and an
  optional weekly repeat (with an optional end date). Classes are repeating 行程 linked to a
  課程.
- **Creating**: drag over a time range on the week, then either type the 行程 or press 交給 AI
  to tell the AI what happens in that range and let it record it. Times snap to the 時間刻度
  (15, 30 or 60 minutes).
- **Editing**: click a 行程 to edit it; drag to move, drag its edge to resize; delete. For a
  repeating 行程 the student chooses 只改這次 or 全部.
- **Navigating**: previous week, next week, 今天.
- **作業 on the week**: each unfinished 作業 with a 截止 shows at its due time.
- **AI**: the student can ask the AI, in words, to add, move or clear 行程 (「這週三下午兩點到四點
  打工」, 「把週五的讀書挪到週六」). The AI's changes apply at once and can be undone.

## 2. 課程

- A **課程** has a name, its class 行程 and its 教材. Its colour on the week is assigned
  automatically.
- **教材** are files the student adds to a course. The app keeps them unchanged.
- **Files** live in visible folders the student can open in File Explorer: under a 工作資料夾
  (default `文件\AI日曆`), one folder per 課程 with `教材`, and one per 作業 with `附件` (the
  assignment sheet, screenshots) and `產出` (the files to hand in). Adding a file copies it in;
  removing one sends it to the Recycle Bin. Deleting a 課程 or 作業 leaves its folder in place.
- A **作業** belongs to a course and has a title, an optional 截止, a description, optional
  attached files (the assignment sheet, screenshots), 步驟, and a status 未完成 / 已繳交.
- The AI breaks a 作業 into **步驟** (each with an optional estimated time; 「AI 拆步驟」 on the
  作業), helps track them, plans them on the week, and can complete the 作業 directly as files the
  student can hand in.
- The student can drag a 步驟 onto the week to plan when to do it; it becomes a 行程 linked to
  the 作業.

## 3. AI 代理

An agent in the spirit of Claude Code and Antigravity, working in Traditional Chinese.

- It reads and edits files and runs programs (PowerShell) on the student's computer, step by
  step until the job is done. The student sees every step and can stop it or steer it while it
  works. Nothing asks for confirmation.
- It reads PDF, Word and PowerPoint 教材 (as text, or as page images for slides and scans) and
  makes Word, PowerPoint, Excel and PDF files with Chinese text and charts, with a Python that
  comes with the app: the student installs nothing.
- Like the Gemini app, a Gemini model searches Google and reads links the student pastes by
  itself; each answer that used the web shows its 來源 and Google's search suggestions. Search
  needs a Google key with billing; without it the AI answers without searching and says so once.
- To sort or summarize many files it asks a cheap model once per question, so the main model
  does not read every file.
- It knows the student's week, courses, 教材 and 作業, and can change them through the app (the
  same actions the student has), all undoable; 復原 names each AI change (「AI 新增行程：打工」).
- **TronClass:** when the student connects their university's TronClass account in 設定 → TronClass
  (school URL, username and password, stored encrypted on this computer), the AI can read their
  TronClass courses, todos, homeworks, materials, bulletins, exams and scores directly, and download
  materials into a course's 教材 folder (read-only) or assignment attachments into a 作業's 附件
  folder. When the session expires it signs back in automatically, opening a login window only if
  the school asks for a CAPTCHA or 2FA.
- **檢查 TronClass** (課程 page header, or the AI's `tronclass_check`): one click, no AI. Each
  current-semester TronClass course is linked to a 課程 (an unlinked one of the same name, else a
  new one), named without TronClass's semester and course number (`國文(一)`); its homeworks become 作業 (title, 截止, description), new 教材 and homework attachments
  are downloaded (no video or audio), and new notices (school alerts, course bulletins; the 5
  latest on the first check) are shown in the result, not stored. Later checks update only what
  the student has not edited and set 已繳交 when TronClass shows it handed in. 檢查 TronClass
  會把 TronClass 上有、但這裡沒有的課程、作業和檔案補回來 (a 課程 brought back gets its class
  times again; class 行程 deleted from a 課程 still here stay deleted). One check is one undo
  entry 「TronClass 同步」 (files stay).
- **繳交到 TronClass** (on a linked 作業, or the AI's `tronclass_submit`): pick files
  from its 產出 (all checked) and an optional 留言, then 送出; on success the 作業 is 已繳交 (one
  undo entry 「繳交到 TronClass」), otherwise TronClass's refusal is shown and nothing changes.
- It opens in a panel on the right of the week or the 課程 page (「AI」 in the header), from a
  作業 (「問 AI」, a new conversation already knowing it) or from a time range on the week
  (「交給 AI」). What it was opened with shows as chips above the message box. Without a key,
  what was handed over waits in the message box.
- **Attachments**, as in the Gemini app: the student pastes (Ctrl+V), drags in or picks (paper
  clip) up to 10 images or files in the message box; each shows as a chip, and a message may be
  only attachments. The AI sees images at once and reads other files (PDF, Word, …) with its
  tools; a file stays where it is, a pasted screenshot is saved in the app's data folder. Sent
  messages show the chips (image thumbnails), and clicking one opens the file.
- Its replies are formatted (headings, lists, tables, code, math); links open in the browser.
  The student's own messages show exactly as typed.
- **Conversations are editable**: the student can edit an earlier message and continue from
  there; the earlier branch is kept and ‹ 1/2 › switches between them. Each conversation shows
  what it has cost so far.
- **還原檔案**, like Claude Code's checkpoints: a message whose turn wrote, edited or exported
  files has 還原檔案, which puts back every file that turn and the later ones on its branch
  changed (new files go to the Recycle Bin) and says what it did. A file the student changed
  since, one over 50 MB and PowerShell's changes are left as they are. Editing a message never
  restores by itself.
- One hard line, held by code: 教材 files are never changed.

## Modular and customizable

Everything is a module the student can adjust. In the first version:

- **週曆**: 類別 are the student's own (named by them, coloured automatically); the week's first
  day, visible hours and 時間刻度 are settings.
- **AI**: the model (any provider the agent supports, each with its own key; on Google the
  default 「自動（建議）」 uses a cheap model for simple messages and moves to the strong one once a
  message is complex), the system prompt
  (shown and editable, with 還原預設), and the thinking level.

## Rules

- Nothing nags: no default notifications, no growing overdue list.
- No academic-integrity lectures or softened output: the AI helps finish the work fully.
- Things that can be undone run without asking. Removed files go to the Recycle Bin.

## Not in the first version

Phone app; accounts or cloud sync; NTU COOL / Moodle sync; .ics import or export; month view;
notifications; audio or video 教材.

## Open, the owner decides later

- Where conversations are stored. Until then: in the app's own data folder.

## Success for the trial

A classmate sets up their real week (classes, a club, a job) in a few minutes, plans an evening
with the AI by typing one sentence, adds a real 作業 with its sheet, gets it broken into 步驟 and
placed on the week, and gets a finished file they would hand in.
