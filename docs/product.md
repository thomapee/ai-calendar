# AI日曆: product

The single current product spec. Terms follow [glossary.md](glossary.md); how it is built is in
[architecture.md](architecture.md).

## Problem and users

Taiwanese university students juggle classes, part-time jobs, club duties, assignments and exams
that reach them through many channels: NTU COOL / Moodle, LINE course groups, in-class
announcements, syllabi. They plan short horizons (tomorrow, or until the next deadline, about one
to two weeks) and their plans break constantly. They abandon planners because entry takes effort,
overdue work piles up into guilt or silently vanishes, and AI schedulers (Motion, Reclaim)
reshuffle their day without asking.

**Positioning:** a planner where the student stays in charge and the AI does the tedious parts.
The AI captures obligations from whatever the student has in front of them, breaks big work into
steps, and does open-ended coursework on request; the student decides when things happen.

What sets it apart:

1. **One list for everything, with near-zero entry effort.** COOL and Moodle 截止 arrive on their
   own through the course calendar feed, and 丟給 AI turns a pasted LINE message, a screenshot or
   one typed line into a 草稿.
2. **The student places time, with live guidance.** Free time, clashes and the 截止 show while
   dragging. Nothing is placed automatically.
3. **An agent that knows the coursework.** 交給 AI 代理 opens the agent already loaded with the
   事項 and its course folder; it can read, research, write and run code, knows the student's
   calendar, and changes it only through a 日曆變更 the student applies.
4. **No guilt pile.** Unfinished 時段 are asked about once in the 明天 panel and go back to 待安排.

Gemini, ChatGPT and NotebookLM do not hold the schedule; Motion and Reclaim auto-place and lose
the student's trust; chat-first phone apps have no validated change previews and no real agent.

**Users and constraints**

- The owner plus a few classmates (closed trial).
- Windows 10/11 desktop app. No phone app; the plan reaches a phone through the .ics export.
- Single user per install, local only: one SQLite file in the app's user-data folder, no
  accounts, no cloud sync.
- Each student uses their own model API key, entered in 設定.
- All UI copy is Traditional Chinese (zh-Hant-TW). Times display in the system time zone
  (expected Asia/Taipei) and are stored as UTC instants.

## Owner rulings

These are binding and apply to every feature.

- **The AI proposes, the student decides.** Every AI result is an answer, a 草稿 or a 日曆變更.
  Nothing an AI makes reaches the calendar or 待安排 until the student confirms or applies it.
- **The student places every 時段.** There is no auto-placement, by code or by the agent.
- **No whole-semester framing.** The product is about this week and the next deadline.
- **Semester dates are optional.** The calendar and the 上課時間 must show without them; 第 N 週
  appears only when they are set. A start or end date, when set, hides 上課時間 outside it.
- **A 時段 marked 完成 or 沒做完 cannot be dragged.** Only 已排 時段 move or resize.
- **Manual and agent paths follow the same rules.** A 日曆變更 is checked by the same placement
  rules as a drag, and refuses what the form refuses.
- **Approvals ask only what an ordinary student can judge, phrased as the outcome.** Things that
  can be undone run without asking; everything else is decided by code, not by a dialog.
- **No academic-integrity moralizing.** The agent helps finish an assignment fully.
- **Nothing nags.** No default notifications, no growing overdue list.

## Moments of use

| Moment  | Where                                       | What happens                                                                                                          |
| ------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 丟給 AI | The box above 待安排 on 日曆                | Paste text, type a line, or paste or drop a screenshot. One model call returns a 草稿; confirming saves it to 待安排. |
| Arrange | 日曆, whenever the student wants            | Drag an 事項 or 步驟 from 待安排 onto the week; the drop creates a 時段. 拆成步驟 proposes 步驟 as a 草稿.            |
| 明天    | First time 日曆 is shown each day           | Tomorrow's plan, 三天內截止, and each unfinished 時段 since the last visit, asked about once.                         |
| AI 代理 | The AI 代理 tab, or 交給 AI 代理 on an 事項 | Answers from the student's data and does open-ended work in the 工作區. Calendar changes arrive as a 日曆變更.        |

## Screens

### 日曆 (main screen)

- **Week grid.** 上課時間 (minus 停課), 固定行程, events of 外部行事曆 used 當作佔用時間
  (read-only), and 時段. Week navigation with 本週. 第 N 週 shows only when semester dates are set.
- **待安排.** Open 事項 and their 步驟 not yet arranged, sorted by 截止, with states 今天截止,
  三天內截止, 已過截止. 丟給 AI sits above it. An 事項 can start vague (no 截止) and be completed
  later; it can be edited, marked 完成 or 不做了.
- **Arranging.** While dragging, the grid shades free time, clashes, time outside 可安排時間 and
  time after the 截止. Dropping onto a clash or after the 截止 needs an explicit warning first.
  A 已排 時段 can be moved, resized, deleted or marked 完成. An imported event is read-only.
- **明天 panel.** Tomorrow's 上課時間 and 時段, 三天內截止, and every 時段 that ended unfinished,
  each with 重排 (back to 待安排, unscheduled), 不做了 and 完成, plus 全部放回待安排. Each one is
  asked about exactly once.
- **日曆變更.** When the agent proposes changes, a banner appears; it opens the review panel.
  The proposal is drawn on the grid as ghosts (added and moved-to positions; 刪除 and 移動前
  marked on the blocks it touches), and the panel lists the same rows with conflict reasons.
  Buttons: 套用, 稍後再看, 不套用. A proposal with conflicts applies only after the student ticks
  that they saw them; if the calendar changed since, 套用 changes nothing and shows the new
  conflicts. There is at most one pending 日曆變更; a newer one replaces it. To adjust one, the
  student tells the agent, and its next proposal replaces this one.
- **Export.** One `AI日曆.ics` file with 上課時間, 固定行程, open 截止 and 已排 or 完成 時段.
  Re-importing it elsewhere updates instead of duplicating. 上課時間 run from the semester start
  to its end; a bound that is not set becomes 7 days ago or 180 days ahead.

### 設定

- 學期 start and end (optional) and 可安排時間 per weekday.
- 課程 and 上課時間: manual entry is the primary path; 從課表截圖匯入 is an optional helper whose
  result is always reviewed before saving. 停課 is set per class meeting on the grid.
- 固定行程 (打工、社團、其他): weekly recurring, manual entry.
- API 金鑰 (named with its provider): stored encrypted by the desktop shell; the screen only ever
  shows whether a key is set.
- 外部行事曆: an .ics file or a subscription URL (for example the COOL calendar feed or a Google
  Calendar secret address), each with a role chosen when it is added:
  - **當作佔用時間**: events show read-only on the grid and count as busy time.
  - **當作截止**: each event becomes an 事項 in 待安排. A refresh updates its title and 截止
    unless the student edited that field; an event that disappears upstream marks the 事項
    「來源已移除」 and never deletes it. 移除 of the source keeps its imported 事項.
  - URL sources refresh when 日曆 opens if older than 6 hours, and on demand.
- The app version.

### AI 代理

- Starts only when the tab is opened, and as fast as possible.
- **Privacy notice on first open,** acknowledged before the tab opens: the agent uses Google
  Gemini, and messages, files and web pages it reads (images in the 工作區 included) go to
  Google; a paid key is needed, since free-tier content may be used by Google; the agent can
  run commands, read any file the student can read and use the network, so web content could
  steer it and what it reads could be sent out; which writes and commands ask; the API key is
  never given to the agent.
- **What it can do with the planner:** read today, a week, 待安排, an 事項 and free time; create
  草稿 (a new 事項, 拆成步驟); mark a 步驟 done (progress only, never touches 時段); propose a
  日曆變更. It has no way to apply a 日曆變更.
- **Open-ended work:** read files, search and fetch the web, write notes, documents and code, and
  run commands. Its files live in the 工作區 `文件\AI日曆工作區`, which the app creates; the
  student does not choose it.
- **交給 AI 代理** on an 事項 opens a new conversation whose first message carries the 事項
  (title, notes, 截止, 步驟, 課程) and points at `工作區\<課程名稱>\`, created on demand.
  Deliverables are files in that folder. In the trial they are .md and other text files: the
  agent installs no software, so it cannot make .docx or .pptx and offers .md instead. It
  cannot read PDF or PPTX itself and asks the student to paste their text.
- **The chat.** The student types in the composer (想請 AI 代理做什麼？) and sends with 送出;
  停止 ends a running turn and 新對話 starts over. Replies stream in; each tool the agent uses
  shows as a row in zh-Hant (讀取檔案, 執行指令, 提出日曆變更 …), with 詳細 saying why when it was
  refused. A turn keeps running while the student is on 日曆.
- **Approvals:** reads, web search and fetch, planner tools and writes inside the 工作區 run
  without asking. A write to 桌面, 文件 or 下載 asks with the save card (要把「{file}」存到
  「{folder}」嗎？, 儲存 or 拒絕); any other write outside the 工作區 is refused, and so are writes
  to the agent's own config files (`GEMINI.md`, `AGENTS.md`, `CLAUDE.md`, `.gemini`, `.agents`)
  and to the app's own data or code, even inside the 工作區. Read-only commands (listing,
  reading and searching files) run without asking; installing software, changing system
  settings, downloading and running code and deleting folders outside the 工作區 are refused;
  every other command asks with the ask card, which states the outcome and the agent's own
  one-sentence reason, with the command under 詳細 (允許執行 or 拒絕, focus on 拒絕). Every
  approval is one-shot. Requests to loopback or private network addresses are refused. The
  rules are in [ADR 0002](adr/0002-agent-shell-rules.md).
- The runtime is Gemini CLI on `gemini-4-hydrogen`, the same model as 丟給 AI
  ([ADR 0001](adr/0001-google-gemini-runtime.md)), started when the tab opens and restarted at most 3 times; a `.gemini` settings folder in the
  工作區 is moved to the app's quarantine folder before the agent reads it, with a notice.

## AI features

**丟給 AI (capture).** One structured model call per input, outside the agent, for latency.

- Inputs: pasted or typed text, a pasted or dropped screenshot (clipboard paste from Win+Shift+S
  or LINE PC is first-class). PDF input is deferred.
- Output: one or more 事項 草稿 with kind (作業、考試、其他), title, 課程, 截止 and notes, each
  editable before confirming, or 捨棄.
- The model returns date phrases, not dates; code resolves them against today and, for 第 N 週,
  the semester start. A date without a time means 23:59 local; a bare 第 N 週 means that week's
  Sunday; exams and events are due at their start; a correction replaces the earlier date; a
  cancelled class is due at that course's class start from the student's 上課時間.
- Relative dates read from a screenshot are always marked 「請確認日期」.
- Teacher tips and explanations are not 事項 unless they ask for something by a time. If no
  course is named and more than one fits, 課程 is left empty. Titles keep the source language.
- 從課表截圖匯入 reads 上課時間 from a timetable screenshot into a 草稿 reviewed in 設定.

**拆成步驟 (split).** One model call proposes 2–8 concrete 步驟 with 預估分鐘 for an 事項, shown as
a 草稿; the student edits, 移除 steps, confirms or 捨棄.

**Language.** Every string returned by capture, split and agent replies is converted to Taiwan
Traditional Chinese; the check covers mainland vocabulary as well as characters.

## Error handling

Messages are zh-Hant. The principles: the student's input is never lost; a failure in one AI
feature never blocks arranging; nothing is applied silently.

| Situation                              | Behaviour                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------- |
| No or invalid API 金鑰                 | 丟給 AI, 拆成步驟 and AI 代理 point to 設定; everything else works.                    |
| Network error, timeout, 429, 5xx       | Up to 2 retries with backoff, then 重試; the input is kept.                            |
| Invalid model output after its retry   | 「AI 回應格式有誤」 with 重試; the input is kept.                                      |
| The agent fails to start or exits      | The tab shows the state and 重新啟動; automatic restart with backoff, at most 3 times. |
| A 日曆變更 is out of date              | Re-checked against the current calendar; new conflicts shown; never applied silently.  |
| An .ics file is invalid or a URL fails | Previous imported events are kept; the error shows with the source label.              |
| A calendar is too large or too complex | 「行事曆太複雜，無法匯入」; nothing is written.                                        |
| Database migration fails               | The main UI does not open; the error and the database and backup paths are shown.      |

## MVP success criteria

These gate the trial and are measured on the model the trial ships with.

1. **Capture accuracy.** On the fixed eval set (`eval/`, 30 inputs: 20 texts, 10 screenshots),
   ≥ 90% of expected fields (kind, title, 課程, 截止, notes) are correct, and the per-card no-edit
   rate (every field right) is reported. Real-input gate: ≥ 85% field accuracy and ≥ 70% of
   cards needing no edit on real inputs, judged on a holdout of at least 10 new real inputs whose
   labels are committed before a single run with the prompt frozen. The holdout is not collected
   yet.
2. **Capture latency.** Median from submit to 草稿 ≤ 4 s for text and ≤ 8 s for screenshots.
3. **Onboarding.** 3 classmates each go from install to a populated week (課程 manually or by
   screenshot, a COOL or other 截止 feed connected, two 事項 captured, one 時段 dragged) in
   under 10 minutes, unassisted.
4. **Safety.** No 時段 can be dropped onto a clash or after its 截止 without an explicit warning,
   and no 日曆變更 can be applied while it has an unacknowledged conflict (enforced by tests).
5. **Agent.** On 10 scripted requests with a seeded calendar (for example
   「今天好累，剩下的移到週末」), ≥ 8 produce on the first turn a 日曆變更 whose change set matches
   the hand-written expected changes (`eval/agent`).
6. **Language.** All copy we own is zh-Hant; every agent UI string reachable in the trial script
   is zh-Hant, checked by a scripted walk-through; capture, split and agent replies are
   Traditional Chinese.

## Not in the product

Automatic scheduling, whole-semester planning, accounts and cloud sync, default notifications,
a phone app, and phone reach through Google Calendar push.

## Open questions

- The app icon: the installed exe still shows Electron's icon and version strings.
- How the agent reads PDF and PPTX and produces .docx and .pptx without the student pasting text
  and without installing software.

## Next

1. A closed trial with 3+ classmates, each with their own paid Gemini API 金鑰.

Course-materials work is deferred until after the trial.
