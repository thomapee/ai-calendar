# AI eval sets

Fixed inputs and hand-written labels for the live AI evals behind the MVP success criteria in
[docs/product.md](../docs/product.md): 丟給 AI (capture, criteria 1 and 2), 拆成步驟 (split) and
the AI 代理 (criterion 5). Nothing here is product code. The capture evals run against Gemini
(`gemini-4-hydrogen`, the app's own client); the agent set runs on Gemini CLI with `gemini-4-neon`
(`agent/run-gemini.mjs`, see [agent/README.md](agent/README.md#running-on-gemini-cli)).

```
eval/
  capture/
    context.json      fixed today, time zone, semester start, 上課時間, 課程 list
    text-01..20.txt   20 text inputs
    shot-01..10.png   10 screenshots (8 announcement-style, 2 weekly timetables)
    expected.json     hand labels, one entry per input id
    real/             5 real phone screenshots (masked), own context.json and expected.json
  split/
    split-01..20.json 20 作業 or 考試 descriptions, no labels
    rubric.md         how split output is judged (by hand; no script reads split/)
  agent/              frozen criterion-5 set for the AI 代理, see agent/README.md
```

## Running

`src/server/ai/capture.eval.ts` runs the labelled inputs through the app's own `extractCapture`
(real prompt, `callJson`, card mapping) and scores the 草稿 cards with
`src/server/ai/eval-score.ts`. It needs `GEMINI_API_KEY` in `.env.local`. `pnpm eval smoke` makes
one text and one image call to check the key, JSON mode and latency.

```
RUNS=3 pnpm eval capture                  # synthetic, real, and real-01 with no 課程 entered
EVAL_HOLDOUT=1 RUNS=3 pnpm eval capture   # also eval/capture/holdout (not collected yet)
EVAL_DUMP=<dir> RUNS=3 pnpm eval capture  # keep every call's cards as JSON to inspect misses
```

## Results

| Model (date)                    | Real fields | Real no-edit | Synthetic fields      | Median text / image                  | Notes                                                                                         |
| ------------------------------- | ----------- | ------------ | --------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------- |
| `deepseek-flash` (reference)    | 91.0%       | 76.0%        | —                     | —                                    | The saved real run `eval-score.test.ts` pins.                                                 |
| `gemini-3.5-flash-lite` (11-20) | 100%        | 100%         | 95.2%                 | ~8 s (free tier)                     | Spike stand-in (ADR 0001); 0 Simplified characters before OpenCC.                             |
| `gemini-4-hydrogen` (11-20)     | 97.3%       | 86.7%        | 97.7% (no-edit 90.8%) | 3.13 s / 4.19 s (real images 6.37 s) | Paid tier, `reasoning_effort: "low"`, 3 runs, 0 failed calls; timetables 100%. Shipped model. |

Gates: real ≥ 85% fields and ≥ 70% no-edit; median ≤ 4 s text and ≤ 8 s screenshot.

## Provenance

The synthetic set is hybrid: 課程 facts (names, days, times, rooms) come from the owner's real
NCUE 115-1 timetable, and syllabus facts from two real courses, wrapped in invented messages
(班代 LINE messages, teacher e-mails, LMS announcements, school notices). Every specific
assignment, quiz, due date and non-course 事項 is invented. The ten screenshots are rendered HTML
mockups; their sources are not in the repo, so the PNGs are fixed. Names, e-mail addresses and
phone numbers are placeholders (`王老師`, `Dr. A`, `teacher@example.edu.tw`); no lecture text is
copied beyond short facts.

The five inputs in `capture/real/` are real phone screenshots: `real-01` is the real timetable
page, `real-02`..`real-05` come from the 基礎寫作 B 組 LINE group, where a class rep relays the
teacher. The class rep's name and avatar are covered; nothing else is edited.

## Fixed context (`capture/context.json`)

Today is Thursday 2026-11-05, time zone Asia/Taipei (UTC+08:00, no DST). `semesterStart` is
Monday 2026-09-07, so Week N runs Monday `2026-09-07 + 7(N-1)` through Sunday, and today is in
Week 9. `courses` is the 課程 list the student has entered; `sessions` is the timetable code uses
(not the model) to resolve a cancelled class to its start.

| 課程             | Day | Time        | Room                      |
| ---------------- | --- | ----------- | ------------------------- |
| 體育(一)         | Mon | 10:15-12:00 | 進德體育館 體育館         |
| 基礎寫作(一)B組  | Mon | 13:10-14:55 | 擷英館 13102              |
| 英語語音學       | Tue | 09:05-12:00 | 擷英館 英語小劇場(新館2F) |
| 發音練習B組      | Tue | 13:10-14:55 | 擷英館 13104              |
| 閱讀指導B組      | Wed | 15:15-17:00 | 擷英館 13102              |
| 國文(一)         | Thu | 10:15-12:00 | T大 T202                  |
| 西洋文學概論(一) | Thu | 13:10-14:55 | T大 T101                  |
| 文學作品導讀(一) | Thu | 15:15-17:00 | 擷英館 英語小劇場(新館2F) |
| 人工智慧及其應用 | Fri | 10:15-12:00 | 圖書館 電一教室           |
| 英文(一)         | Fri | 15:15-17:00 | T大 T203                  |

Consecutive periods are merged into one 上課時間.

## Labels (`capture/expected.json`)

Keys are input ids. Each entry is `{ "items": [...] }` or, for the timetable screenshots
(`shot-09`, `shot-10`), `{ "sessions": [...] }`.

- `items` is always an array; `[]` means no actionable 事項 (`text-06`, `shot-06`); `text-07`
  has two.
- `kind` is `assignment`, `exam` or `other`. Quizzes are `exam`; cancellations, club and job
  schedules, dorm notices and school administrative deadlines are `other`.
- `title` is a short canonical title; `titleAlt` and `titleContains` say what else matches.
- `course` is a string from `context.json` or `null`. `courseNullOk: true` (text-01, 12, 13, 14, 19) also accepts `null`, because no course is named and both literature courses fit.
- `due` is an ISO-8601 instant with `+08:00`, or `null` when the input gives none.
- `notes` summarises useful detail (format, length, scope, place, how to submit), or is `null`.
- `sessions`: ISO `weekday` (1 = Monday), local `start` and `end` (`HH:mm`), `course` as in
  `context.json` even when the screenshot shows the English name, `room` and `roomAlt`.

`real/expected.json` adds `optional: true` (a reminder a student may or may not want as a card;
a match or a miss is ignored, a spurious card still counts) and `anchor` (documents a relative
date, with `messageDate` and `headerVisible`, or a month/day without a year). Relative dates in
real inputs anchor to the message's date, not the day of capture.

## Date resolution rules

1. A stated time is used as given; a time is never inferred from the timetable.
2. A date without a time (including "before class") is **23:59** local.
3. A month/day without a year is the nearest occurrence on or after today (in a dated real
   message: that message's year).
4. ROC years add 1911 (`115/11/20` = 2026-11-20).
5. 明天 = 2026-11-06, 後天 = 2026-11-07. 這週X / this X is that weekday of the current week, even
   if past; 下週X / next X is that weekday of the following week (`next Thursday` = 2026-11-12).
6. `第 N 週` with a weekday is that weekday of Week N; `Week N (m/d)` takes the printed date; a
   bare `Week N` is **Sunday 23:59** of Week N.
7. A corrected date replaces the earlier one (`text-10`, `shot-07`).
8. A cancellation (`text-09`) is `other`, due at the start of the cancelled class.
9. Events (rehearsal, shift, inspection) and exams are due at their start time.

## Scoring (`src/server/ai/eval-score.ts`)

- **Normalise** strings by NFKC, lower case, and removing whitespace and punctuation.
- **Match** expected to predicted items greedily: same `due` to the minute first, then a title
  match. Unmatched expected items and spurious predicted items score five fields wrong each.
- **Fields**: `kind` and `course` exact (`null` equals empty or absent); `due` the same instant to
  the minute; `title` equal to `title` or a `titleAlt` after normalising, or containing every
  string of some `titleContains` group; `notes` empty when the label is `null`, otherwise
  non-empty and satisfying `notesContains` the same way. `notes` is the least reliable field:
  check its failures by hand.
- **Accuracy** is correct fields over all scored fields (micro average). The report also gives
  per-field and per-style scores and the per-card no-edit rate (every field right).
- **Sessions**: contiguous predicted sessions with the same weekday, course and room (gap ≤ 10
  min) are merged, then matched by weekday and start; five fields each (`room` also matches by
  containment of at least three characters). Reported separately from items.
- **Lenient and strict.** A card marked 「請確認日期」 (`needsConfirm`) on a label with
  `anchor.relativeDays` has its due excused in the lenient numbers (`fieldAccuracy`,
  `cardNoEdit`) and counted in the strict ones (`fieldAccuracyStrict`, `cardNoEditStrict`). The
  holdout gate is judged on the strict numbers.
- **Marker metrics**: `markerRecall` is the share of `headerVisible: false` labels with at least
  one fitting flagged card; `markerPrecision` is fitting flagged cards over all flagged cards;
  `flaggedRate` is flagged cards over all cards.

`eval-score.test.ts` pins the scorer to a saved real run (91.0% fields, 76.0% cards).
