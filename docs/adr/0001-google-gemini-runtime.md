# ADR 0001: Google Gemini for the model and the agent runtime

- Status: accepted (owner, 2026-11-19: "全面換過去", newest model)
- Date: 2026-11-20

## Context

AI日曆 used DeepSeek (`deepseek-flash`) for 丟給 AI and 拆成步驟, and DeepSeek Harness (dsh) for
AI 代理. The owner switched both to Google. Each student uses their own Gemini API key. Two
spikes on 2026-11-20 measured the switch (raw data in `.superpowers/spike/gemini-*`, ignored).

## Decision

1. **Model: `gemini-3.8-flash`** (released 2026-09-02, the newest Flash) for 丟給 AI, 拆成步驟 and
   AI 代理, pinned by full id, never a `-latest` alias. Thinking at its lowest level (`low`) for
   丟給 AI and 拆成步驟. Gemini 4 models are not used: Argon, Carbon and Neon have no free or
   general access, and Hydrogen took 101 s for a one-word reply.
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
- Agent criterion 5 on flash-lite: 7/10 (gate ≥ 8). Not yet run on `gemini-3.8-flash`.

## Consequences

- Before the trial: run criterion 5 on `gemini-3.8-flash` with a paid key (~US$1.6). If it fails,
  the fallback is our own loop on `@google/genai`.
- Cost per 丟給 AI about US$0.001–0.002 (3–6× DeepSeek); per agent turn about US$0.05. 3.8 Flash's
  introductory price ends 2026-12-31.
- Known Gemini CLI issues to handle: no Windows sandbox without Docker; 5–12 s per shell command
  for PowerShell parsing; Chinese shell output decoded wrongly (set UTF-8 output); English tool
  titles (we label tool kinds ourselves); the child must be killed as a process tree; weekly
  releases, so the version is pinned and upgraded deliberately.
- Deleted with the switch: `desktop/dsh-runtime/`, `desktop/resources/dsh/`, `desktop/src/dsh/`,
  the dsh scripts and the embedded agent view.
