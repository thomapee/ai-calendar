# ADR 0004: AI spike findings

- Status: accepted (agent runtime decided by the owner: dsh, 2026-11-05)
- Date: 2026-11-05
- Context documents: [Student Planner MVP design](../superpowers/specs/2026-11-04-student-planner-design.md)
  §4, §8, §9, §12 milestone 0; [AI spike plan](../superpowers/plans/2026-11-05-ai-spike.md);
  eval set in [`eval/`](../../eval/README.md)

## Context

Two plans shipped planner features without any AI, so neither differentiator was tested. They
are direct capture/split, and the embedded DeepSeek Harness (dsh) agent. The spike measured
both with the owner's live key on the owner's Windows 11 machine before any more product code.
Throwaway scripts and raw evidence stay in the git-ignored `.superpowers/spike/`. Total API
spend was US$0.14 against the US$5 cap: US$0.043 for capture and split, US$0.096 for dsh.

## Findings: model

- The key exposes `deepseek-flash` (= DeepSeek-V4.1-Flash-1017, the owner's target) and
  `deepseek-v4-pro`. Only `deepseek-flash` has vision. `/models` lists the alias, not a dated
  id, so every number here belongs to 1017. Re-run `eval/` if the alias moves.
- **Thinking is on by default.** Every direct call must send `thinking: {type: "disabled"}`.
  With thinking `low` on a hard 5-input subset, accuracy did not improve, the timetable median
  rose to 9.4 s (over budget) and cost rose about 4x.
- `response_format: json_object` works, also combined with a base64 `image_url`.
- Prices per 1M tokens, off-peak / peak: cache hit $0.003 / $0.006, miss $0.15 / $0.30,
  output $0.60 / $1.20. A capture call costs about $0.0002 (about 930 tokens).

## Findings: capture and split (criteria 1, 2, 6)

The eval set has 30 inputs: 20 texts, 8 item screenshots and 2 weekly timetables. They are
hybrid: real facts from the owner's two NCUE courses, written as LINE, announcement and email
messages. Each input ran 3 times on prompt v1, with no tuning rounds.

| Criterion          | Target                  | Result                                                                                          |
| ------------------ | ----------------------- | ----------------------------------------------------------------------------------------------- |
| 1. Field accuracy  | ≥ 90%                   | **96.8%** (421/435): kind 96.3, title 92.6, course 97.5, due 100, notes 96.3 (97.5 adjudicated) |
| 2. Latency, median | text ≤ 4 s, image ≤ 8 s | text **1.18 s** (p90 1.44), screenshots **1.38 s** (p90 1.64), timetables 1.63 s                |
| 6. zh-Hant output  | no Simplified           | **0** Simplified characters in 90 capture and 20 split outputs                                  |
| Timetable sessions | (onboarding)            | **89.7%** (139/155): end times misread; in one run a whole day was shifted to another day       |
| Split              | 2–8 concrete steps      | 20/20 acceptable, mean 7.4/8 on the rubric, median 1.9 s                                        |

Systematic misses:

- A form hand-in was typed `other` instead of `assignment`.
- English titles came back translated.
- One time range was dropped from the notes.
- Variance is real: in a rerun, one screenshot once produced a spurious extra item.

Per card, 70 of 84 item results (83%) had every field right, so about one card in six needs an
edit. That is the number a student feels, and it becomes the headline metric from now on.
Thinking `low` scored 92% against 85% for disabled on the n=15 subset, which is within noise.

**Limits:** the same agent wrote the inputs, the labels, the prompt and the lenient
`titleContains` scorer, and the prompt encodes the label conventions. All 10 screenshots are
clean HTML mockups rendered in one font, not phone screenshots. One model scored split. So
these numbers show the approach is feasible; they do not measure real-world accuracy.

## Findings: real-input gate, first round (2026-11-05)

The owner supplied 5 real phone screenshots: the real NCUE timetable page (115-1), and 4 from
the 基礎寫作 B 組 LINE group, where the class representative relays the teacher. The classmate's
name and avatar are masked in `eval/capture/real/`. The real timetable corrected the synthetic
set too: 文學作品導讀(一) meets on Thursday (the syllabus dates were a day off), and 英語語音學
meets Tuesday 09:05–12:00. The set now uses the 10 real course names. Real runs: 10 per prompt.

| Prompt                                | Real: fields | Real: no-edit cards | Synthetic: fields | Synthetic: no-edit cards |
| ------------------------------------- | ------------ | ------------------- | ----------------- | ------------------------ |
| v1                                    | 77.3%        | 52.0%               | 95.9%             | 85.6%                    |
| v2 (+ anchor to visible message date) | 77.2%        | 54.0%               | 95.5%             | 83.9%                    |
| v3 (+ the four rules in decision 1)   | **91.0%**    | **76.0%**           | 96.1%             | 86.8%                    |

These are strict scores. Synthetic numbers are re-scored on corrected labels, which accept a
null course where two literature courses fit.

- The real timetable was read 100% correctly (500/500 sessions in 20 runs). The clean mockups
  are harder than the real app page.
- v1 failed for reasons the model cannot fix:
  - A cancelled class is due at the class start, which needs the timetable. It was wrong in
    20/20 runs; with code resolution it is 40/40 right.
  - "明天" under a date header scrolled out of view was anchored to today in 17/20 runs.
- Teacher tips became spurious cards in 13/20 runs; v3 cut this to 1/10.
- The model's `dateUncertain` flag is unreliable: it was set in only 3/10 runs where it applies.
- One Simplified leak appeared ("老师") in about 690 outputs.
- Latency on real screenshots: median 2.3 s, p90 2.8 s.
- **Limit:** the v3 rules were written after seeing these same 5 inputs, so the real v3 numbers
  are optimistic. The synthetic set is flat across prompts, which shows no regression but is
  not a holdout.

## Findings: dsh (`@deepseek-ai/dsh@0.2.1-rc.5`)

Verified as DeepSeek's package (scope, repo, maintainer). The install is 823 MB with no native
build and runs at about 400 MB RAM. It boots in about 10 s.

| #   | Question                                               | Answer                                                                                                                                                                                                                                                                              |
| --- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Boots on Windows, `dsh web:` URL, UI loads             | **Yes**                                                                                                                                                                                                                                                                             |
| 2   | Model traffic only through our proxy with a fake token | **Yes.** 87/87 requests went through the proxy, all 200. The protocol is Anthropic Messages (`/anthropic/v1/messages`, `x-api-key`), and search and image upload (`/v1/files`) go through it too. `web_fetch` and agent shell traffic (for example pip) go direct.                  |
| 3   | HTTP MCP planner tools listed and callable             | **Yes.** Live `get_today` and a schema-exact `propose_changes`, with no approval prompt. `failOnStartupError: true` does not stop boot. Results render as a generic "已调用工具" row.                                                                                               |
| 4   | `workspace-write` sandbox and approvals                | **Partial.** Writes outside the workspace are refused. Routine shell commands and in-workspace writes run **without a prompt**. A prompt (允许一次 / 拒绝, never "always") appears only on escalation to `danger-full-access`. Reads are unconfined and network egress is open.     |
| 5   | Hide dsh config screens                                | **Yes, UI only**, through `disabled: true` rows. Model, account, plugin manager and others can be hidden. "DSH 本地构建", "预览版" and the mascot remain, and the `/api` RPC stays reachable. The row ids are not a stable API.                                                     |
| 6   | .docx / .pptx deliverables                             | **Yes, by hand.** There is no office tool, and `read` refuses PDF and docx. The agent extracted text with pdftotext and Python and hand-wrote OOXML from the owner's files as templates: valid files, about 14 turns and US$0.03 each. A normal student PC has none of these tools. |
| 7   | Session with prefilled context                         | **Partial.** There is no URL or CLI flag. Routes are a client plugin `startSession({prompt})` (draft, not sent) or the RPC `session/create` plus prompt.                                                                                                                            |
| 8   | Client plugins                                         | **Mechanism yes.** A preview card is possible through the `tool.call.toolview` slot, and a zh-TW pack through `ctx.locale.addLanguage` (hundreds of dictionaries). A session-scoped allow does not exist: approval requests carry no tool arguments.                                |

More findings:

- **Settings never persist** in the npm web carrier: `settings/mutate` returns "profile reload
  requires the root Include entry". It reproduces on a pristine home and on `0.2.2-rc.1`. This is
  a dsh defect. As a result the welcome or preview modal returns on every load.
- **Privacy and cost:** by default dsh attaches the whole session log and its plugin inventory
  to every model request. Disabling `session-log-deepseek` stops the log. The proxy strips
  both fields (52 KB → 40 KB per turn).
- Workspace paths are compared by realpath, so virtualised paths fail to attach.
- dsh auto-creates `Documents\deepseek-harness\default-workspace`.
- Prompt caching is strong (about 98% cache-read).

## Decision

1. **ai-capture: go.** It is the next plan, with these rules:
   - Use `deepseek-flash` with thinking explicitly disabled, `json_object`, one validation
     retry and a 20 s timeout.
   - The model returns date _phrases_, as `date`, `weekOffset`+`weekday`, `week`+`weekday` or
     `dayOffset`, with an optional `time`. Code resolves them against today and the semester
     start.
   - Product date conventions: a date without a time means 23:59 local; a bare "第 N 週" means
     that week's Sunday; exams and events are due at their start; a correction replaces the
     earlier date.
   - A cancelled class: the model returns `cancelsClass: true` with the date, and code sets the
     due to that course's session start from the student's timetable.
   - Relative dates from a screenshot (`dayOffset`, `weekOffset`) are always shown resolved
     with a 「請確認日期」 marker. Code decides this from the phrase type, not from the model's
     unreliable flag, because the message's date header may be out of view.
   - Teacher tips, examples and explanations are not items unless they ask for something by a
     time. If no course is named and more than one fits, course is null and the student picks.
   - Titles keep the source language (no translation). Form hand-ins count as `assignment`.
     Time ranges go into notes.
   - Prompt v3 from the spike is the starting prompt.
   - Timetable capture always passes through the review step. Mockup end times were misread;
     the real timetable page was read 100%.
   - Clipboard image paste (Win+Shift+S, LINE PC copy) and drag-drop are first-class inputs.
     Messages and screenshots live on the phone, and the spike tested parsing, not how inputs
     reach the app.
   - **Real-input gate.** The pass bar is ≥ 85% field accuracy and ≥ 70% of cards needing no
     edit.
     - The first round passed provisionally on 5 inputs (91.0% / 76.0%), but its rules were tuned
       on those same inputs.
     - **Holdout before ai-capture is called done:** at least 10 new real inputs that were not
       used to write the prompt, from other groups or classmates, scored with prompt v3 frozen.
       They must also clear the bar.
   - Timetable by screenshot is an optional helper with mandatory review. Manual entry and .ics
     stay the primary onboarding path, so criterion 3 does not depend on vision.
2. **OpenCC stays, as spec §9 says.** The rule was to drop it unless the real-input gate showed
   leaks. It did: one "老师" in about 690 outputs.
   - Every returned string passes s2twp conversion. The dependency is approved in the
     ai-capture plan.
   - The zh-Hant test also checks mainland vocabulary (視頻, 軟件, 質量, 信息, …), which a
     character list misses.
3. **Agent runtime: dsh, embedded** (owner's decision, 2026-11-05: the agent must be able to
   run shell commands and code, which only dsh offers).

   - **Rejected:** our own AI SDK tool loop. It is lighter, zh-Hant natively, with
     argument-aware approvals and file access fenced in code, but it cannot execute code.
     product-critic recommended it; the owner chose execution.
   - **Cost accepted with this choice:** 823 MB and about 400 MB RAM; a pinned rc dependency;
     a zh-TW pack of hundreds of dictionaries; and our own client plugins for the preview card,
     prefill and branding.

4. **Gates before and during the agent work.** None of them can be passed by a disclosure
   alone.
   - **G0, criterion 5:** run the 10 scripted requests through dsh with the planner MCP stub on a
     seeded calendar. Score the change sets (≥ 8/10), and count Simplified characters and
     mainland vocabulary in the replies under a zh-Hant persona patch. Cost is under US$0.10. The
     spike did not measure this: one `propose_changes` call on fake data shows the schema is
     followed, not that the agent plans well.
   - **G1, settings and modal:** the welcome modal can be acknowledged or suppressed, and
     settings persist. Candidates: the Electron desktop carrier, disabling the notice row, or an
     upstream fix. If none works, the embedded web UI is not shippable.
   - **G2, approvals:** shell commands and file writes ask first, as spec §8 requires.
     Candidates: the `read-only` preset with escalation for writes, or our own `approval/request`
     answerer. A session-scoped allow is ours to build.
   - **G3, documents:** our planner MCP server gains `extract_text` (pdf/docx/pptx) and
     `create_docx` / `create_pptx` tools taking an outline. Its new dependencies are approved in
     that plan. A student PC has no Python, pandoc or LibreOffice.
   - **G4, exfiltration:** reads are unconfined and egress is open, so the gate is broader than
     SSRF:
     - `web_fetch` to loopback, link-local and private ranges is blocked, as ADR 0003 requires;
     - shell network access and `web_fetch` to public hosts ask first, or are limited by policy;
     - agent workspaces hold copies only, and the real path is registered.
   - **G5, language:** every string in the trial script and every agent reply is zh-Hant
     (criterion 6), checked by the scripted walk-through.
   - **G6, footprint:** installer size, RAM and boot time are measured on a typical classmate
     laptop. An upgrade smoke test checks the hidden-row ids, which are not a stable API.
   - Always: `session-log-deepseek` is disabled, both telemetry switches are off, and the proxy
     strips `dsh_session_log` and `dsh_plugin_packages`.

5. **Effort goes to context, not breadth.** File generation alone is something ChatGPT and
   NotebookLM already give students. What they lack is the context: the prefilled item, the
   course folder, `complete_step` and previews.

6. **Plan order:** ai-capture (after the real-input gate) → a dsh gate spike: G0 and G1, plus
   a first look at G2, which is about one day → desktop-shell (dsh child process,
   WebContentsView, `/llm` proxy, per ADR 0002) → agent (G2–G6). G1 runs before desktop-shell
   because the shell is built around dsh.

## Consequences

- Capture is the proven differentiator and can ship alone if the agent slips.
- Direct-call cost is negligible: about 1000 captures for US$0.20, and about US$0.03 per agent
  document.
- The installer stays large (about 1 GB), and dsh churn (0.2.2-rc.1 shipped 6 days after rc.5)
  is absorbed by pinning plus the upgrade smoke test.
- The first-run privacy notice must state:
  - the agent can run commands and read any file the student can read;
  - images go to DeepSeek, inline for capture and through the Files API in the agent.
- Once the owner accepts this ADR, these change:
  - spec §9: the date conventions and prompt v3 rules;
  - criterion 1 reporting, now per card;
  - §8 gains the G-gates.

  ADR 0002 decision 6 stands.

## Notes

- 2026-11-05: Direct calls use a thin fetch client, not the AI SDK: the SDK rewrites the system
  prompt, so the measured prompt v3 would no longer be what is sent.
- 2026-11-06: 「請確認日期」 (R5) is decided in code as
  `needsConfirm = fromImage && (relative || dateUncertain === true)`: a relative phrase type, or
  the model's `dateUncertain` flag, image input only. The flag alone is unreliable (3/10 runs
  where it applies), so it only adds recall on top of the phrase rule; the spike saw no false
  flags on 180 synthetic outputs, so it costs no precision there.
- 2026-11-06: G0 and G1 passed in the dsh gate spike; the "settings never persist" finding above
  is a path-canonicalisation mismatch fixed by a launch rule. See
  [ADR 0005](0005-dsh-gate-and-desktop-shell.md).
