# Glossary

One term per concept, one concept per term. UI copy uses the zh-Hant term exactly; code keeps
the identifier in the second column. Code names change only where they name the product.

## Product and screens

| UI (zh-Hant) | Code                    | Meaning                                                       |
| ------------ | ----------------------- | ------------------------------------------------------------- |
| AI日曆       | `ai-calendar`           | The product. Export file `AI日曆.ics`, folder `AI日曆工作區`. |
| 日曆         | `planner` (main screen) | The weekly main screen. Not 時程表 or 週曆.                   |
| 設定         | `settings`              | The settings screen.                                          |
| AI 代理      | `agent`                 | The agent tab. Not 隨時問.                                    |

## On the calendar

| UI (zh-Hant)                | Code             | Meaning                                                                             |
| --------------------------- | ---------------- | ----------------------------------------------------------------------------------- |
| 課程                        | `course`         | A course.                                                                           |
| 上課時間                    | `classSession`   | A weekly class meeting of a course. Not 上課時段.                                   |
| 課表                        | (all sessions)   | The set of all class meetings, as in 從課表截圖匯入. Never the main screen.         |
| 停課                        | `classSkip`      | One class meeting that does not happen.                                             |
| 固定行程 (打工、社團、其他) | `commitment`     | A recurring non-class commitment.                                                   |
| 可安排時間                  | settings range   | The hours of the day the student arranges work in. Not 可讀書時段.                  |
| 外部行事曆                  | `calendarSource` | An imported .ics file or URL. Roles: 當作佔用時間 (`busy`), 當作截止 (`deadlines`). |
| 學期 (optional), 第 N 週    | `semester*`      | Semester dates; 第 N 週 shows only when they are set.                               |

## Work

| UI (zh-Hant)            | Code              | Meaning                                                                             |
| ----------------------- | ----------------- | ----------------------------------------------------------------------------------- |
| 事項 (作業、考試、其他) | `item`            | Something the student has to do. Umbrella term; not 待辦.                           |
| 步驟                    | `step`            | Part of an 事項.                                                                    |
| 截止                    | `due`             | The deadline. Field label 截止; states 今天截止, 三天內截止, 已過截止 (not 已過期). |
| 預估分鐘                | `estimateMinutes` | Estimated minutes.                                                                  |
| 待安排                  | `inbox`           | 事項 and 步驟 not yet arranged.                                                     |
| 時段                    | `block`           | A stretch of time arranged on the calendar for an 事項 or 步驟. Only this meaning.  |
| 排進日曆, 重排          | arrange           | Put a 事項 or 步驟 on the calendar; move it again. Not 拖曳到週曆.                  |
| 明天 (panel)            | `checkin`         | The panel with tomorrow's plan and unfinished 時段.                                 |

## States

| UI (zh-Hant)       | Code                              |
| ------------------ | --------------------------------- |
| 已排, 完成, 沒做完 | block `planned`, `done`, `missed` |
| 完成, 不做了       | item and step `done`, `dropped`   |

## AI

| UI (zh-Hant) | Code        | Meaning                                                                                                                               |
| ------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 丟給 AI      | `capture`   | Paste an announcement, LINE message or screenshot; AI turns it into 草稿. Not 擷取 or 隨手記. Placeholder: 貼上公告、LINE 訊息或截圖. |
| 草稿         | `draft`     | An AI-made card the student confirms or throws away.                                                                                  |
| 拆成步驟     | `split`     | AI proposes 步驟 for an 事項. Not 拆一下.                                                                                             |
| 日曆變更     | `preview`   | A set of changes the agent proposes. Buttons: 套用, 稍後再看, 不套用. Not 行事曆變更.                                                 |
| 交給 AI 代理 | do-with-ai  | Open the agent with an 事項 filled in. Not 用 AI 做.                                                                                  |
| 工作區       | `workspace` | The folder the agent writes in (`AI日曆工作區`).                                                                                      |
| API 金鑰     | API key     | The student's own model API key, named with the provider (e.g. Gemini API 金鑰).                                                      |

## Actions

| UI (zh-Hant)     | Meaning                                                                                                                    |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 刪除             | Permanently delete something the student made (課程, 時段).                                                                |
| 移除             | Take something out of a list; the thing itself stays (步驟 in a 草稿, a key, an 外部行事曆, whose imported 截止 are kept). |
| 捨棄             | Throw away an AI 草稿.                                                                                                     |
| 不做了           | Mark an 事項 or 步驟 dropped; its history stays.                                                                           |
| 取消             | Close a dialog and change nothing. Only this meaning.                                                                      |
| 新增             | Create something new.                                                                                                      |
| 加入             | Put an existing thing into a list (加入待安排, 加入課表).                                                                  |
| 套用             | Apply a 日曆變更.                                                                                                          |
| 重試, 匯入, 匯出 | Retry, import, export.                                                                                                     |
| 載入中…          | Loading. Not 讀取中.                                                                                                       |
