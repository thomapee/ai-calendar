# AI eval sets

Fixed inputs and hand-written labels for measuring the two direct AI calls (capture and split)
in `docs/superpowers/specs/2026-11-04-student-planner-design.md` §4 criterion 1 and §9. The
capture set is scored by `pnpm eval` (`src/server/ai/capture.eval.ts`); nothing here is product
code.

```
eval/
  capture/
    context.json      fixed "today", timezone, semester start, course list
    text-01..20.txt   20 text inputs
    shot-01..10.png   10 screenshots (8 announcement-style, 2 weekly timetables)
    expected.json     hand labels, one entry per input id
    real/             real phone screenshots (masked), own context.json and expected.json
  split/
    split-01..20.json 20 assignment or exam descriptions, no labels
    rubric.md         how split outputs are judged (by hand: no tracked script reads split/)
  agent/              frozen G0 set for the embedded agent, see agent/README.md
```

## Provenance

The set is **hybrid**. The course facts (names, days, times, rooms) come from the owner's real
NCUE timetable for 115-1 (ten courses, see below). Real material from two courses (Approach to
Literature (I), English Phonetics) supplies the textbook, syllabus weeks, exam week, reading
pages and topics. Those facts are wrapped in the message styles a student actually receives
(班代 LINE messages, teacher e-mails, LMS announcements, school notices, screenshots).

Everything else is invented by us: the non-course items (club, part-time job, dorm,
group-project chat), every specific assignment, quiz and due date, the room of the final-exam
and make-up announcements, and all message wording. The real syllabus does not contain these
homework items; they exist to exercise the parser. The ten screenshots are rendered mockups.
The five inputs in `capture/real/` are real phone screenshots (see "Real inputs").

Privacy and copyright: instructor names, e-mail addresses and phone numbers are replaced with
placeholders (`王老師`, `Dr. A`, `Dr. B`, `teacher@example.edu.tw`), classmates are placeholders
or invented first names, and no lecture text is copied beyond short facts and a few quoted
titles and page numbers. The source materials themselves are not committed. In the real
screenshots a classmate's display name and avatar are covered with solid rectangles.

## Fixed context (`capture/context.json`)

```json
{
  "today": "2026-11-05",
  "timezone": "Asia/Taipei",
  "semesterStart": "2026-09-07",
  "sessions": [...],
  "courses": [
    "體育(一)",
    "基礎寫作(一)B組",
    "英語語音學",
    "發音練習B組",
    "閱讀指導B組",
    "國文(一)",
    "西洋文學概論(一)",
    "文學作品導讀(一)",
    "人工智慧及其應用",
    "英文(一)"
  ]
}
```

`sessions` is the real timetable the app knows (used by code, not shown to the model, to resolve a cancelled class to its start time). `courses` is what the student has entered in the app; a capture run may pass it to the model.
`course` in a label is exactly one of these strings or `null`. `courseNullOk: true` (text-01, 12, 13, 14, 19) means the message names no course and more than one listed course fits (two literature courses), so `null` is also accepted; a wrong course is still wrong. Today, 2026-11-05, is a Thursday.
Timezone is UTC+08:00 all year (no DST).

### The real timetable and the semester start

The ten courses are the owner's real 115-1 timetable (NCUE). Periods: 1 08:10-09:00, 2
09:05-09:55, 3 10:15-11:05, 4 11:10-12:00, noon 12:05-12:55, 5 13:10-14:00, 6 14:05-14:55, 7
15:15-16:05, 8 16:10-17:00. Consecutive periods merge into one session.

| Course           | Day | Time        | Room                      |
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

Literature ("Approach to Literature") is 文學作品導讀(一) and meets on **Thursday**; the syllabus
week dates in the source material were off by one day. Phonetics is Tuesday 09:05-12:00.
Earlier invented courses were mapped onto real ones: 文學導論 → 文學作品導讀(一), 大學國文 →
國文(一), 體育：羽球 → 體育(一), 永續發展與社會 → 人工智慧及其應用.

`semesterStart` is the Monday of Week 1, 2026-09-07. Week N runs Monday `2026-09-07 + 7(N-1)`
days through Sunday. Today (11/5) is in Week 9, and Week 9's Thursday is today.

## Labels (`capture/expected.json`)

Keys are input ids (`text-01`, `shot-09`, ...). Every entry is one of:

```jsonc
{ "items": [ { "kind", "title", "titleAlt", "titleContains", "course", "due", "notes", "notesContains" } ] }
{ "sessions": [ { "weekday", "start", "end", "course", "room", "roomAlt" } ] }   // timetable screenshots only
```

- `items` is always an array. `[]` means the input has no actionable item (`text-06`,
  `shot-06`). An input with several items uses several entries (`text-07` has two).
- `kind` is `assignment`, `exam` or `other`. Quizzes are `exam`. Cancellations, club and job
  schedules, dorm notices and school administrative deadlines are `other`.
- `title` is a short canonical title; `titleAlt` and `titleContains` define what else matches
  (below).
- `course` is a string from `context.json` or `null` (non-course items, school-wide notices).
- `due` is an ISO-8601 instant with `+08:00`, or `null` when the input gives no due date.
- `notes` is a short summary of useful detail beyond title and due (format, length, scope,
  place, how to submit), or `null` when there is none.
- `sessions`: `weekday` is ISO (1 = Monday ... 7 = Sunday); `start` and `end` are `HH:mm` local
  24-hour; `course` is the matching string from `context.json` even when the screenshot shows
  the English name; `room` is the room as printed, `roomAlt` are other accepted spellings.

## Date resolution rules

All dates resolve against `today` = Thursday 2026-11-05 and `semesterStart` = Monday 2026-09-07.
Weeks run Monday to Sunday.

1. **Explicit time** stated in the input is used as given: `下午 3:10` = 15:10, `晚上 7 點` =
   19:00, `中午 12 點` = 12:00, `9:20 a.m.` = 09:20. A time of day is never inferred from the
   course timetable or from the phrase "before class".
2. **Date only** (no time, including "before class" or "by the end of the week") resolves to
   **23:59** local on that date.
3. **Month/day without year** uses the nearest occurrence on or after today (`11/20` is
   2026-11-20; `1/8` would be 2027-01-08).
4. **ROC dates**: year 115 is 2026 (add 1911). `115/11/20` = 2026-11-20, `115年12月3日` =
   2026-12-03.
5. **今天** = today; **明天** = 2026-11-06 (Friday); **後天** = 2026-11-07.
6. **這週X / 本週X / this X** = that weekday in the current Monday-Sunday week, whether or not
   it is already past. **下週X / next X** = that weekday in the following week: `下週五` =
   2026-11-13, `下週二` = 2026-11-10, `next Thursday` = 2026-11-12 (today is a Thursday).
7. **Week numbers**: `第 N 週` / `Week N` with a weekday = that weekday of Week N (`week 12
Thursday` = 2026-11-26). `Week N (m/d)` takes the printed date. A bare `Week N` or "by the end
   of Week N" = **Sunday 23:59** of Week N (Week 11 = 2026-11-22). Week dates in the syllabus
   (Week 9 = 11/5 ... Week 18 = 1/7) are Thursdays, the Literature class day.
8. **Changed dates**: when a message corrects an earlier date, only the new date counts
   (`text-10`, `shot-07`); the old date is a distractor.
9. **Cancellations** (`text-09`): `kind` is `other`, `due` is the start of the cancelled
   session.
10. **Events** (club rehearsal, shift, inspection): `due` is the start time of the event.
11. **Exams**: `due` is the exam start time (the scheduled instant), not 23:59, whenever a time
    is given. Every exam label has a stated time.

## Scoring (`src/server/ai/eval-score.ts`)

### Items

A prediction is a list of items with the same fields. Score each input as follows.

1. **Normalise** a string by NFKC, lower-casing, and removing whitespace and punctuation, so
   `1,500` equals `1500` and `Act 1, Scene 1` equals `act1scene1`.
2. **Match predicted items to expected items** greedily and order-insensitively: for each expected
   item, take the unmatched predicted item with the same `due` (to the minute) if there is one,
   otherwise the one whose title matches (below), otherwise none. Expected items with no
   partner score every field wrong. Predicted items left over (spurious) are counted below.
3. **Field correctness** for a matched pair:
   - `kind`: exact string.
   - `course`: exact string, with `null` equal to `null`, an empty string or an absent key.
   - `due`: the same instant to the minute (seconds ignored, any offset that denotes the same
     instant is accepted); `null` equals `null`.
   - `title`: correct if the normalised predicted title equals the normalised `title` or any
     `titleAlt`, **or** if for some group in `titleContains` every string in the group occurs in
     it. Groups are alternatives (OR); strings inside a group must all appear (AND).
   - `notes`: if the label is `null`, correct only if the prediction is `null` or empty (an
     absent field is correct only if the label is also absent, spec §4.1). Otherwise the
     prediction must be non-empty and satisfy `notesContains` with the same group rule as
     `titleContains`. Keywords are mostly numbers and source-language tokens so that a
     paraphrase still passes, but `notes` is the least reliable automatic field: spot-check
     the failures by hand before trusting the number.
4. **Per input**, five fields are scored per matched pair, five wrong per unmatched expected
   item, and five wrong per spurious predicted item. An input with `items: []` scores five
   correct if the prediction is empty, and otherwise five wrong per predicted item.
5. **Accuracy** is correct fields over all scored fields across the 30 inputs (micro average),
   the criterion-1 target being at least 90%. Also report per field, per input style, and the
   number of inputs where every field is right.

### Multi-item inputs

`text-07` expects two items. Expected items are scored independently as above, so a model that
returns only one of them loses five fields, and one that returns an extra item loses five.
Single-item inputs have `items` arrays of length one, and no special casing is needed.

### Sessions (timetable screenshots, `shot-09`, `shot-10`)

Before scoring, merge predicted sessions that have the same weekday, course and room and are
contiguous (gap of 10 minutes or less), so a class reported period by period equals one
merged block. Match predicted to expected sessions by `weekday` and `start`; each matched pair
scores five fields (`weekday`, `start`, `end`, `course`, `room`). `start` and `end` are exact
after zero-padding. `course` is exact. `room` is correct if the normalised prediction equals
the normalised `room` or any `roomAlt`, or one contains the other (at least three characters).
Unmatched expected sessions and spurious predicted sessions are five wrong each. Report the
timetable score separately from the item score, because it measures a different capability.

## Inputs at a glance

- 20 texts: LINE class-group messages with emoji and casual wording, teacher e-mails, LMS-style
  course announcements (kept generic, no product named), school and dorm notices, a club and a
  job message, a group-project chat. Mostly zh-Hant, four in English, a few mixed.
- 10 screenshots: 4 LINE-style chats at phone width, an LMS announcement page (English), an
  LMS announcement page (zh-Hant), an e-mail, a photographed slide, and two weekly
  timetables (one Chinese, one English) with the ten real classes.
- The date types covered: absolute, relative, week-number, ROC, missing due, changed date,
  cancellation, no actionable item, and a two-item message. The per-input table is in the spike
  report, not here.

## Real inputs (`capture/real/`)

Five phone screenshots from the owner's phone, used by the real-input gate of ADR 0004:

| id                     | What it is                                                          |
| ---------------------- | ------------------------------------------------------------------- |
| `real-01`              | the real 115-1 timetable page (the ten sessions of the table above) |
| `real-02` .. `real-05` | the 基礎寫作 B 組 LINE group, where a class rep relays the teacher  |

The class rep's display name and avatar are covered by solid rectangles in every image; nothing
else is edited. The originals are not committed. The model receives only the image, today
(`real/context.json`, same as the synthetic context) and the course list. `real/context.json`
also records, for documentation only, the `messageDate` of each screenshot (the date header
visible on the phone). Relative dates ("明天") anchor to the date of the message, not to the day
of capture, so a label such as `2026-10-20T15:00` for "明天 15:00" in a 10/19 message is
correct even though today is 11/5. A month/day without a year in a dated message resolves to
the year of that message (`10/25` is 2026-10-25, which is before today).

Extra label fields in `real/expected.json`:

- `optional: true`: a request or reminder a student may or may not want as a card. A match is
  ignored (neither rewarded nor penalised), and so is a miss. Predicted items that match nothing
  still count as spurious.
- `anchor`: documentation for the scorer's anchoring report. `{ "relativeDays": 1,
"messageDate": "2026-10-19", "headerVisible": false }` marks a relative date (`headerVisible` says whether the date header is in the screenshot); `{ "noYear": "10/25" }` marks a month/day
  without a year. The scorer records whether the predicted date was anchored to the message date,
  to another date header, to today, or to the following year.

Real-input labels follow the same rules as above; the notes of `real-03` (10/26) and
`real-04` are `null`.

## Regenerating the screenshots

The PNGs are rendered from HTML mockups that live outside the repo, in
`.superpowers/spike/eval-render/` (git-ignored, with `render.mjs` and `html/shot-NN.html`).
From the repo root:

```
pnpm exec node .superpowers/spike/eval-render/render.mjs
```

It uses the repo's Playwright chromium and writes `eval/capture/shot-NN.png` (phone shots at
390 px wide and 2x, desktop pages at their natural width and 1x). The mockups use Windows fonts
(Microsoft JhengHei), so a rebuild on another OS will look slightly different; the labels do
not depend on layout.

## Running the eval through the app pipeline

`src/server/ai/capture.eval.ts` runs the labelled inputs through the app's own `extractCapture`
(real prompt, `callJson`, card mapping) and scores the cards with `src/server/ai/eval-score.ts`,
which implements the rules above. It needs `DEEPSEEK_API_KEY` in `.env.local`.

```
RUNS=3 pnpm eval capture                  # synthetic, real, and real-01 with no courses entered
EVAL_HOLDOUT=1 RUNS=3 pnpm eval capture   # also eval/capture/holdout (not collected yet: fails without it)
EVAL_DUMP=<dir> RUNS=3 pnpm eval capture  # keep every call's cards as JSON for inspecting misses
```

Differences from the spike scorer, all on purpose: a card's `needsConfirm` replaces the model's
`dateUncertain`. A flagged card "fits" a `headerVisible: false` label when it was matched to that
label or its title matches the label (its due may be off, which is why it is flagged).
`markerRecall` is the share of `headerVisible: false` labels with at least one flagged card that
fits them; `markerPrecision` is the number of flagged cards that fit such a label divided by all
flagged cards; `flaggedRate` is flagged cards divided by all returned cards.

The eval prints two sets of item scores. **Lenient** (`fieldAccuracy`, `cardNoEdit`) excuses a
flagged card's due on a label with `anchor.relativeDays`, even when the due is wrong, because the
student is asked to check it. **Strict** (`fieldAccuracyStrict`, `cardNoEditStrict`) counts such
a wrong due as a field error and the card as needing an edit. The holdout gate is judged on the
**strict** numbers. `scoreRun` is checked against the spike's saved v3 real run (91.0% fields,
76.0% cards, lenient and strict alike) in `eval-score.test.ts`.
