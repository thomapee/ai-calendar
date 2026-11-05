# ADR 0004: AI spike findings

- Status: proposed (owner decides the agent runtime question before merge)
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
     that week's Sunday; exams and events are due at their start; a cancelled class is due at
     that class's start; a correction replaces the earlier date.
   - Titles keep the source language (no translation). Form hand-ins count as `assignment`.
     Time ranges go into notes.
   - Timetable capture always passes through the review step; misread end times are expected.
   - Clipboard image paste (Win+Shift+S, LINE PC copy) and drag-drop are first-class inputs.
     Messages and screenshots live on the phone, and the spike tested parsing, not how inputs
     reach the app.
   - **Real-input gate, before the ai-capture plan is approved:** about 20 real messages and
     phone screenshots from the owner and two classmates, plus the real NCUE timetable page.
     They run through the existing spike scripts. Pass bar: ≥ 85% field accuracy and ≥ 70% of
     cards needing no edit.
   - Timetable by screenshot is an optional helper with mandatory review. Manual entry and .ics
     stay the primary onboarding path, so criterion 3 does not depend on vision.
2. **OpenCC is not added in the MVP.** No Simplified characters appeared in 110 outputs. The
   zh-Hant test checks Simplified-only characters and also mainland vocabulary (視頻, 軟件,
   質量, 信息, …), which a character list misses. OpenCC is added if the real-input gate shows
   leaks. This changes spec §9.
3. **Embedded dsh web UI: no-go for the MVP** (re-evaluate at dsh 0.3 stable). Measured
   against spec §8, nearly every agent requirement failed or needs our own work:
   - Approvals do not prompt for routine shell or writes, and requests carry no arguments.
   - zh-TW needs a pack of hundreds of dictionaries, and missing keys fall back to Simplified.
   - Hiding screens works in the UI only.
   - The preview card, prefill and session allow are all plugins we would write.
   - There is no office tooling.
   - Settings never persist.

   What dsh actually adds is an agent loop, a shell tool, subagents and a Simplified UI, at the
   cost of 823 MB, about 400 MB RAM, an rc dependency, and unconfined reads with open egress.
   dsh headless/ACP fixes the UI problems but keeps the weight, the sandbox and the churn.

4. **Recommended agent runtime (pending the owner's answer on shell):** our own tool loop in
   the Next server on the AI SDK stack capture already uses, with `deepseek-flash` and a zh-Hant
   chat UI in the main window.
   - Tools:
     - planner tools in-process, including `propose_changes` and `complete_step`;
     - `list_files`, `read_file` and `write_file`, fenced in code to `工作區/<課程>/`;
     - `extract_text`, `create_docx` and `create_pptx`;
     - `web_search` through DeepSeek;
     - `web_fetch` with approval or a domain rule.
   - Approvals are argument-aware and session-scoped (the AI SDK tool-approval API; verify the
     exact v6/v7 shape).
   - Dropped: shell and subagents. The effort goes to context instead: the prefilled item, the
     course folder, steps and previews. File generation alone is something ChatGPT and
     NotebookLM already give students; that context is what they do not have.
   - The key-holding proxy is not needed in-process. The real key stays in the server.
   - If the owner needs shell or code execution, dsh returns as the candidate, gated on G1
     (modal) and G2 (approvals that cannot be waived by a disclosure). In that case the
     egress gate must cover unconfined reads exfiltrated through public `web_fetch` or the
     shell network, not only SSRF.
5. **G0, criterion 5, before the agent runtime is final:** run the 10 scripted requests on a
   seeded stub calendar with `deepseek-flash` through a bare loop with the same tools. Cost is
   under US$0.10. Score the change sets (≥ 8/10) and count Simplified characters and vocabulary
   in the replies. The spike did not measure criterion 5: one `propose_changes` call on fake
   data shows the schema is followed, not that the agent plans well.
6. **Plan order:** ai-capture (after the real-input gate) → a new agent-runtime ADR plus G0 →
   desktop-shell, simpler without a dsh child process, WebContentsView or `/llm` proxy →
   agent. The runtime is decided before desktop-shell because the shell's architecture
   depends on it.

## Consequences

- Capture is the proven differentiator and can ship alone if the agent slips.
- Direct-call cost is negligible: about 1000 captures for US$0.20, and about US$0.03 per agent
  document.
- With our own loop, the installer loses about 0.9 GB, there is no second runtime, and zh-Hant
  costs nothing extra. In exchange, the agent cannot run arbitrary code.
- Images go to DeepSeek: inline for capture, and through the Files API in an agent. This
  belongs in the first-run privacy notice.
- Once the owner accepts this ADR, these change: spec §5 and §8 (agent runtime), §9 (OpenCC),
  the date conventions, ADR 0002 decision 6 (superseded by the agent-runtime ADR), and
  criterion 1 reporting (per-card).
