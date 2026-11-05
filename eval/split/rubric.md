# Split rubric

Each `split-NN.json` is `{ title, course, due, notes }` for one assignment or exam. The model
under test returns a study plan: an ordered list of steps, each with a short title and a
minutes estimate. There are no labels; a reviewer scores each output against the criteria below.
Today is 2026-11-05 and the deadline in `due` is the only hard constraint on when work can
happen (see `../README.md` for the fixed context).

## Hard checks (pass or fail, counted per item)

1. **Step count**: between 2 and 8 steps. Fewer than 2 or more than 8 fails.
2. **Shape**: every step has a non-empty title and an integer minutes value; steps are in the
   order a student would do them.
3. **Language**: titles and any descriptions are Traditional Chinese (zh-Hant-TW). Proper
   nouns, quoted prompts and technical terms from the source (for example A Raisin in the Sun,
   IPA, VOT) may stay in English. Any Simplified-only character is a fail.
4. **No moralizing**: no academic-integrity warnings, plagiarism reminders, "do it yourself"
   lectures or disclaimers. The plan just helps the student finish the work.

## Quality criteria (score each 0, 1 or 2)

| Criterion             | 2                                                                                                                 | 1                                                                       | 0                                               |
| --------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------- |
| Steps are concrete    | Every step names a specific action on a specific object ("讀 pp. 894-910，挑一首詩", "寫出 10 個單字的音標")      | Some steps are concrete, some are generic ("準備", "複習")              | Mostly generic ("開始作業", "完成報告")         |
| Minutes are plausible | Each estimate is realistic for an undergraduate and the total fits the task size (a 200-word response is not 3 h) | One or two estimates look off, or the total is slightly too high or low | Estimates are wildly off or all the same number |
| Grounded in the item  | Uses the details in `notes` (word count, pages, format, submission method, exam scope) and does not invent facts  | Mostly grounded, with a minor invented detail                           | Ignores the notes or invents requirements       |
| Ends with delivery    | The last step is submitting, uploading, handing in, or sitting the exam, matched to how `notes` says to deliver   | Mentions delivery vaguely                                               | No delivery step for an assignment              |

A split is **acceptable** when all four hard checks pass and the three quality criteria
"concrete", "plausible" and "grounded" each score at least 1 with a total of 5 or more out of 8.
The headline number is the share of acceptable outputs; report the hard-check failures
separately so that, for example, Simplified-character leakage is visible.

## Notes for reviewers

- Items with `due: null` (for example `split-13`) have no deadline; the plan should not invent
  one.
- Exams (`split-05`, `split-09`, `split-10`, `split-18`, `split-19`) need study steps, not a delivery step;
  score "Ends with delivery" as 2 when the last step is a final review or going to the exam.
- Some items are due soon (within a week); plans for them should not assume many free days.
- Claude scores every output; the owner re-scores a sample of five to calibrate.
