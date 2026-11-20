# ADR 0001: Google Gemini for the model and the agent runtime

- Status: accepted (owner, 2026-11-19: "全面換過去", newest model)
- Date: 2026-11-20

## Context

AI日曆 used DeepSeek (`deepseek-flash`) for 丟給 AI and 拆成步驟, and DeepSeek Harness (dsh) for
AI 代理. The owner switched both to Google. Each student uses their own Gemini API key. Two
spikes on 2026-11-20 measured the switch (raw data in `.superpowers/spike/gemini-*`, ignored).

## Decision

1. **Model: Gemini 4 Hydrogen, one model for everything**, pinned by full id, never a
   `-latest` alias (Google's models page, 2026-11-20, calls `gemini-3.8-flash`
   "previous-generation" and says to start with `gemini-4-hydrogen`):
   - AI 代理: **`gemini-4-hydrogen`** (lead ruling, 2026-11-21). `gemini-4-neon` (GA
     2026-11-18, US$3 / US$15 per 1M tokens, no free tier) was tried first and dropped: on the
     same criterion-5 set it scored the same as Hydrogen but was slower and pricier (Evidence).
   - 丟給 AI and 拆成步驟: **`gemini-4-hydrogen`** (GA 2026-11-12, Google's default fast model;
     US$1.50 / US$7.50) at thinking level `low`. If its paid-tier latency misses the targets
     (≤ 4 s text, ≤ 8 s screenshot), use `gemini-3.5-flash-lite` for these two calls.
2. **Direct calls** keep the thin fetch client and switch it to Gemini's OpenAI-compatible
   endpoint (`/v1beta/openai/`). JSON mode and image parts work there; the native API is not
   needed. Errors are mapped by reading the body, because Gemini returns 400 for a bad key.
3. **Agent runtime: Gemini CLI (`@google/gemini-cli`) over ACP** (`--acp`, stdio JSON-RPC),
   driven by our Electron main process, with our own zh-Hant chat UI. It replaces dsh, the
   embedded dsh web UI, the planner-gate plugin and the generated zh-TW pack. The planner MCP
   endpoint `/mcp` stays.
4. **Approvals** run in Gemini CLI's `default` mode, where every edit, shell command and fetch
   reaches our client, which decides in code: writes inside 工作區 are allowed, protected files
   are refused, fetch is allowed, and shell commands follow code rules (allow, refuse, or ask the
   student phrased as the outcome). `auto_edit` and `yolo` are never used: `auto_edit` skips
   policy deny rules on writes.
5. **Isolation:** the key reaches Gemini CLI only through ACP `authenticate` with a per-launch
   proxy token to our `/llm` proxy; `GEMINI_CLI_HOME`, `TEMP` and `TMP` point into userData;
   usage statistics, telemetry, auto-update, hooks, skills, subagents, extensions, folder trust
   and "always allow" are off; `--allowed-mcp-server-names planner`; the workspace `.gemini/`
   folder is checked and quarantined before each session, because its settings can run code.
6. **Paid key required for the trial.** The free tier allows 20 requests a day per Flash model
   (about 3 agent turns), and Google may use free-tier prompts, which hold classmates' names
   from chat screenshots.

## Evidence (2026-11-20)

- Capture on `gemini-3.5-flash-lite` (stand-in; 3.8 Flash quota was exhausted): real set 100%
  fields and 100% no-edit, synthetic 95.2% fields, 0 Simplified characters before OpenCC. Free
  tier latency ~8 s median with about a third of requests failing (503); paid tier unmeasured.
- Gemini CLI 0.68.0: 96 MB bundle on our Node 24, ACP ready in ~1.2 s, ~190 MB RAM after a turn
  (dsh: 1.08 GB installed, 1.1–1.3 GB RAM, 18–25 s first boot). ACP, planner MCP over HTTP with
  a Bearer header, streaming, cancel, a Chinese workspace path and the proxy all worked.
- Agent criterion 5 on flash-lite: 7/10 (gate ≥ 8).
- Paid tier, 2026-11-20: agent criterion 5 on `gemini-4-neon` via Gemini CLI 0.68.0 passed
  **10/10** (20/20 runs corrected; frozen 9/10), median turn 54 s (17–109 s), US$0.07–0.19 per
  turn, 2 Simplified characters in 20 replies (OpenCC converts them); spend US$2.61.
  丟給 AI on `gemini-4-hydrogen` (`low`): real 97.3% fields / 86.7% no-edit, synthetic 97.7% /
  90.8%, median 3.13 s text and 4.19 s images (6.37 s real screenshots), 0 failed calls. Both
  targets met, so Hydrogen ships and the Flash-Lite fallback is not used.
- Paid tier, 2026-11-21: agent criterion 5 on `gemini-4-hydrogen` via Gemini CLI 0.68.0 passed
  **10/10** (20/20 runs corrected; frozen 9/10), median turn 33 s (Neon: 54 s), US$0.04–0.10
  per turn (Neon: US$0.07–0.19), 2 Simplified characters in 20 replies; spend US$1.27. Equal
  quality, faster and cheaper, so the agent moved to Hydrogen.

## Consequences

- Done before the trial, with a paid key: criterion 5 on `gemini-4-neon` and then
  `gemini-4-hydrogen`, and capture and split latency and accuracy on `gemini-4-hydrogen` (all
  passed). Had the agent gate failed, the fallback was our own loop on `@google/genai`.
- Cost: 丟給 AI on Hydrogen about US$0.003–0.006 per call; an agent turn on Hydrogen measured
  US$0.04–0.10 (the spike's estimate for Neon, ~71 k prompt tokens with ~32 k cached, was
  US$0.15–0.25).
- Known Gemini CLI issues to handle: no Windows sandbox without Docker; 5–12 s per shell command
  for PowerShell parsing; Chinese shell output decoded wrongly (set UTF-8 output); English tool
  titles (we label tool kinds ourselves); the child must be killed as a process tree; weekly
  releases, so the version is pinned and upgraded deliberately.
- Deleted with the switch: `desktop/dsh-runtime/`, `desktop/resources/dsh/`, `desktop/src/dsh/`,
  the dsh scripts and the embedded agent view.
