# ADR 0005: dsh gate results and the desktop shell

- Status: accepted; decision 4 (approvals) amended by [ADR 0008](0008-embedded-agent.md)
- Date: 2026-11-06
- Confirms: [ADR 0002](0002-desktop-shell-local-data-and-ai-runtime.md) decisions 1 and 6
- Follows: [ADR 0004](0004-ai-spike-findings.md) decision 4 (gates G0–G2) and decision 6 (plan order)
- Context document: [Student Planner MVP design](../superpowers/specs/2026-11-04-student-planner-design.md)
  §4 criterion 5, §5, §8

## Context

The owner asked whether Electron is really needed. The shell is justified mainly by the
embedded dsh agent:

- dsh's UI is embedded in a `WebContentsView`.
- The key is stored with `safeStorage`.
- Electron's main process supervises dsh and the Next server.
- The preload bridge links the two UIs.

Without the agent, a bundled Node server plus an Edge app window would do. So the shell
decision waited on the dsh gate spike: G0 (criterion 5) and G1 (settings and the welcome modal),
with a first look at G2 (approvals) and at running dsh on Electron's own Node.

The alternatives considered before the spike:

- **Tauri 2.** Rejected:
  - It still needs a Node sidecar for Next and for dsh.
  - Its size advantage is minor next to dsh's ~885 MB.
  - It adds a Rust shell.
  - Child webviews are unstable.
- **No shell** (bundled `node.exe` + launcher + Edge app window). Viable, and kept as the
  fallback if the agent is dropped.

## Method

dsh `0.2.2-rc.1` (the newest on npm on 2026-11-06), spike scripts in `.superpowers/spike/dsh-gate/`
(not committed).

- **Test set.** One agent wrote and froze the test set (sha256 recorded) before any model call:
  - a seeded two-week calendar;
  - a planner MCP stub implementing the spec §7 tools with conflict and deadline checks;
  - 10 zh-Hant requests;
  - constraint-based expectations, with a checker that passed a 64-assertion self-test.
- **Runs.** A second agent ran them: each run was a fresh session and one turn, 3 runs per
  request, scored by the frozen checker.
- **Key and cost.** The proxy held the real key; dsh only had a fake token. Cost was US$0.22 in
  total.
- **Ruling made before the runs.** Request r01 (「今天好累，剩下的移到週末」) is scored twice:
  - as frozen, which forbids touching a block due tomorrow;
  - corrected, which also accepts moving that block to a free slot before its deadline.

## Findings

| Gate                   | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **G0** criterion 5     | **Pass.** As frozen: 9/10 requests passed on ≥ 2 of 3 runs (27/30 runs). Corrected: 10/10 requests (30/30 runs). Every r01 run moved the block to Friday, before its due time. Every run made exactly one `propose_changes` call, with no rejections and no conflicts. US$0.0044 per turn; median turn 15.6 s (p90 27.5 s). Language: one Simplified opener in 30 replies; no mainland vocabulary.                                                                           |
| **G1** settings, modal | **Pass, with a launch rule.** The ADR 0004 "settings never persist" defect is a path mismatch. The CLI entry and dsh's plugin resolver canonicalise paths differently (`realpathSync` vs `realpathSync.native`), so `dsh-app-boot` loads twice and its root-Include `WeakMap` is empty in the copy that handles `settings/mutate`. The spike ran inside an MSIX-virtualised app, which triggers it. Launched by its native real path, settings persist and survive restarts. |
| **G2** approvals       | **Not yet met; buildable** (superseded: met by the planner-gate plugin, see ADR 0008). Under `workspace-write`, writes and shell commands run without asking. Under `read-only`, writes and writing shell commands ask (one-shot), but read-only shell commands do not. A profile plugin on `tools/pre-execute` can force "ask", and approval `callId`s join the full tool arguments, so an argument-aware session allow can be built.                                       |
| dsh on Electron's Node | **No.** dsh's `node-addon-require-builtin` accepts a compiled-in list of Electron versions (43.0.0, 44.0.0, 44.7.0, 45.0.0-alpha.6). Stable 45.2.3 fails at boot. Plain Node 24: boot 7.7 s, about 270 MB RAM after one turn.                                                                                                                                                                                                                                                |

## Decision

1. **The desktop shell is Electron**, as ADR 0002 decided. The gates that could have made the
   agent unshippable before the shell work (G0, G1) passed. The no-shell fallback is used only
   if a later gate (G2–G6) drops the agent.
2. **dsh keeps its own bundled Node 24** (spec §5) and the RunAsNode fuse stays off. Running dsh
   on Electron's Node would tie every Electron upgrade to dsh's version list.
3. **Launch rules for dsh** (desktop-shell plan):
   - **Paths:** spawn `fs.realpathSync.native(<dsh>/lib/bin.js)` and canonicalise `DSH_HOME` and
     `cwd` the same way.
   - **Welcome modal:** ship the profile row `ui-settings-general` with
     `welcomeNoticeVersion` set to dsh's current notice version as a safeguard. Check that value
     on every dsh upgrade.
   - **Boot smoke test:** one `settings/mutate` must succeed.
   - **Overlay contents:** keep student-changeable settings out of the overlay, because
     ConfigEditor refuses fields the overlay overrides.
4. **Agent profile rules** (agent plan):
   - **Persona:** the zh-Hant persona goes in by overriding `preset-standard`.
     `system-prompt.personaPrefix` is shadowed by the preset's nested `persona` row.
   - **Workspace:** the student workspace gets its own project-root marker, or
     `projectRootMarkers`. Otherwise `dsh-agent-instructions` climbs into parent folders and
     injects any `AGENTS.md` or `CLAUDE.md` it finds.
   - **Language:** agent replies pass through our own s2twp conversion. The persona alone leaked
     once in 30 replies.
   - **Approvals (G2), amended by [ADR 0008](0008-embedded-agent.md):** `workspace-write`
     replaces `read-only` as the default preset. A host plugin forces "ask" for `pwsh`,
     `workflow`, `job_*` and writes outside the workspace; writes inside the workspace run
     without asking. Our host keeps the session allow list. (Was: the `read-only` default
     preset plus a host plugin that forces "ask" for `pwsh`, `write` and `edit`.)
5. **Upstream report:** `realModuleDirectory` should use the same realpath as Node's ESM loader,
   or the bootstrap registry should survive duplicate module instances.

## Consequences

- The installer stays large. Unpacked, dsh is about 885 MB, Electron about 370 MB and Node
  about 89 MB. G6 measures the packed installer, RAM and boot time on a classmate's laptop (superseded:
  ADR 0008 records them on the owner's machine; a classmate laptop is still unmeasured).
- The path bug may also hit students with 8.3 short names, `subst` drives or junctions (not
  tested). The native-path rule and the boot smoke test cover it.
- G0 limits:
  - The calendar is synthetic.
  - Every run is a single turn, so clarifying questions are not tested.
  - dsh's real-clock `time-context` was removed so the seeded date held.
  - The persona's generic rules (start with `get_today`, use step ids, keep block lengths) line
    up with what the checker rewards.
  - The trial script (G5) re-checks the result with real data.
- dsh `0.2.2-rc.1` ships `libreoffice-kit-win32-x64` and a `dsh-skill-office` skill, which may
  change the G3 document plan. They were not tested.
- Next plan: **desktop-shell**, then **agent** (G2–G6).
