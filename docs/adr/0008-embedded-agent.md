# ADR 0008: The embedded agent (隨時問) and its gate results

- Status: accepted
- Date: 2026-11-10
- Amends: [ADR 0005](0005-dsh-gate-and-desktop-shell.md) decision 4 (approvals) and spec §8
- Follows: [ADR 0004](0004-ai-spike-findings.md) decision 4 (gates G0–G6),
  [ADR 0006](0006-desktop-shell-implementation.md), [ADR 0007](0007-planner-mcp-and-previews.md)
- Plan: [agent-tab](../superpowers/plans/2026-11-09-agent-tab.md)

## Context

The agent-tab plan embeds DeepSeek Harness (dsh, `@deepseek-ai/dsh` exactly `0.2.2-rc.1`) as the
隨時問 tab of the desktop app. dsh runs as a child process of Electron main on its own bundled
Node 24, its web UI sits in a `WebContentsView`, its model and web-tool traffic goes through the
planner server's `/llm` proxy, and it reads and proposes planner changes through `/mcp`. Two local
plugins adapt it: `planner-gate` (host: approvals, fetch limits, Traditional conversion) and
`planner-ui` (client: zh-TW pack, prefill, branding). This ADR records the owner's decisions, how
the design holds, and the gate results measured on the owner's Windows 11 machine.

## The owner's decisions (2026-11-09)

1. **「工作區可寫＋我們的詢問視窗」**: the default sandbox is `workspace-write`, with our own
   planner-gate ask dialog, not `read-only`.
2. **「不問，走我們的代理控管」**: public `web_fetch` runs without asking, through our proxy.
3. **「試用版先關掉」**: dsh subagents (and `workflow`, which needs them) are off for the trial.
4. **「工作區內寫檔不問」**: writes inside the workspace run without asking.
5. **「不加限制，寫進隱私提醒」**: the read-then-fetch risk (the agent reads a file, then sends it
   out in a fetch URL) is disclosed in the privacy notice, not limited.
6. **「點開才啟動，然後越低越好」**: dsh starts only when 隨時問 is opened, and the boot is made as
   short as possible.

The plan also dropped the preview card inside dsh: the main window's banner is the path to a
preview, and dsh folds its tool rows after each turn anyway.

## Decisions

1. **The gate is the only approval enforcer.** dsh's own approvals do not ask for workspace writes
   or most commands under `workspace-write`. `planner-gate` (a host plugin on `tools/pre-execute`
   and the terminal `approval/request` answerer) decides every call:
   - **Asks:** `pwsh`, `bash`, `workflow`, `job_*`, other executors, and any `write`, `edit` or
     `apply_patch` whose target (real path of the nearest existing ancestor, with `~`,
     `%VAR%` and `$env:` spellings as extra candidates) is outside the workspace or cannot be
     placed.
   - **Asks, even inside the workspace:** a write to a file dsh loads as instructions or skills
     (decision 9).
   - **Runs:** other in-workspace writes, reads, glob, grep, search, fetch and the planner tools.
   - **Fails closed:** a missing, slow or erroring approval host gives `unavailable`, which dsh
     treats as a denial.
   - **Escalation** (dsh's "run outside the sandbox" retry, any `sandbox_permissions`) gets its
     own wording and never a session option. `這次對話都允許` is offered only for an
     out-of-workspace write to one path, never for commands, a protected folder (decision 10) or
     a file dsh loads. It is limited in practice: **an allowed write outside temp costs 2 approvals**, our
     ask and then dsh's escalation retry with the same `callId`, because dsh's sandbox denies the
     first write.
2. **The gate's load is proven, not assumed.** On `apply` the gate POSTs a `hello` carrying the
   attempt's nonce (`PLANNER_GATE_INSTANCE`) to the approval host. The supervisor shows the view
   only after three signals of the same attempt: dsh's URL line on our port, that hello, and a
   Bearer `tools/list` answered by `/mcp`. With no hello within the boot timeout dsh is killed and
   retried, then marked failed. The contract proves dsh without the gate row sends no hello.
3. **Tokens per launch, kept from children.** The proxy, MCP, approval-host and launch tokens are
   fresh per launch, compared in constant time and redacted from the log. Scrubbing result:
   - the gate deletes `PLANNER_HOST_TOKEN` and `DEEPSEEK_API_KEY` (the proxy token) from dsh's
     `process.env` at apply; dsh reads its model key from its launch snapshot, so this is safe;
   - `PLANNER_MCP_TOKEN` stays in dsh's env (the overlay's `!!js` header is re-evaluated on
     restarts) but dsh's spawn filter drops every `/KEY|PASSWORD|SECRET|TOKEN/i` name;
   - a `pwsh` env dump through the gate showed none of the five secrets (33 variables); the
     packaged spec found no key or token in userData, the dsh home, the workspace or the output;
   - the launch token never reaches dsh. The real DeepSeek key never reaches dsh at all.
4. **Overlay vs home seed.** The read-only overlay (`planner.patch.yml`) holds only rows a student
   never changes: the gate, `planner-ui` and planner MCP rows, 29 disabled rows (7 privacy and
   telemetry, `web-search-deepseek`, `otel`, 20 configuration screens), the web provider rows and
   the `preset-standard` override (persona, `projectRootMarkers: [.planner-workspace]`, no
   subagent, schedule or plugin tools). A patched row's whole config is replaced and ConfigEditor
   then refuses edits, so the permission presets (`workspace-write`, `read-only`; default
   `workspace-write`) and `welcomeNoticeVersion` go in a first-run home seed that is never
   overwritten.
5. **Launch rules** (ADR 0005, extended): native real paths, an allow-listed env,
   `DSH_TELEMETRY_DISABLED=1`, an empty `DSH_AGENTS_HOME`. **dsh loads `<launch cwd>\.env`**, so it
   is never launched with the workspace as its cwd; it runs from an empty folder under userData,
   and each session's cwd is set to the workspace. The workspace may not sit inside, or contain,
   any protected folder (decision 10).
6. **Session partition.** The view runs in `persist:dsh` with context isolation, the sandbox and
   no preload; it shares no cookies or storage with the planner window, and only
   `clipboard-sanitized-write` is granted. Navigation is locked to the dsh origin and other
   http(s) links open in the browser. `window.open` never opens a new window: a dsh-origin
   target loads in the same view, an http(s) link opens in the browser, and anything else is
   dropped.
7. **Fetch and search policy.** `web_fetch` goes to `/llm/v1/tools/fetch`. Loopback, private,
   link-local and CGNAT targets are refused twice: by the gate (with a DNS lookup, which fails open
   on lookup errors) and by the proxy (literal check). Public targets run unprompted (decision 2),
   and the read-then-fetch risk is disclosed (decision 5). `web_search` goes through the proxy to
   DeepSeek's search API, and **search sends the student's latest prompt as `ori_question`**.
8. **The s2twp guard.** The gate wraps `llm/stream`: a clause is converted with OpenCC s2twp only
   when a character-level cn→tw conversion would change it, and backtick spans and fences are
   never touched, because s2twp is not idempotent on Traditional text (台灣→臺灣, 文件→檔案).
   Vocabulary such as 質量 is the persona's job.
9. **Files dsh loads ask, even in the workspace** (controller ruling 2026-11-10, a narrow
   carve-out from owner decision 4). dsh adds `AGENTS.md`, `CLAUDE.md`, `AGENTS.local.md` and
   `CLAUDE.local.md` to the system prompt from every folder between the workspace root and the
   cwd and from folders the agent touches, and loads skills from `.dsh\skills` and
   `.agents\skills`. A silent write there, for example one planted by a fetched page, would
   steer every later session without the student seeing it. So a write whose target has one of
   those names in any folder, or any `.dsh` or `.agents` folder in its path, asks with no
   session option, inside the workspace or out. The name match follows Windows: case-insensitive,
   after the real-path resolution above, ignoring trailing dots, spaces and `:stream` suffixes.
   The dialog says 寫入隨時問會自動讀取的檔案 and warns that later sessions will read the file,
   and the privacy notice says these writes ask. Ordinary coursework files, such as
   `英國文學/大綱.md`, still run without asking. The loaders' file and line are in the gate's
   README, and `INTERNALS.md` rows fail `pnpm desktop:internals` if a dsh upgrade moves them.
10. **The app's own code and config are protected.** Besides userData and the dsh home, the
    protected folders are the gate's code and config: the dsh-config folder (the overlay, the
    home seed, and the `planner-gate` and `planner-ui` plugins), the staged dsh, and its
    `node.exe` folder. In packaged builds all of `resources` is protected, because `app.asar`
    holds the approval host. In dev the folders are `desktop/resources/dsh`, `desktop/build/dsh`
    and `desktop/build/node`. A write there would outlive the session and the restart, so it
    asks with the ⚠ 這會動到學習排程自己的資料 warning and never offers 這次對話都允許.

## Gate results

**G0 (criterion 5): pass.** Live through the embedded stack: the staged dsh with the committed
overlay, home seed, gate and `planner-ui`, the `/llm` proxy and `/mcp` of `next dev` on the frozen
seed with `PLANNER_FAKE_NOW`. The proxy's upstream was a local forwarder that held the real key
(started with `node --env-file`), so the server and dsh held only fake tokens. dsh's clock was
shifted to the seed's "now" by a preload, because the shipped `time-context` reports dsh's clock.
10 requests × 3 fresh one-turn sessions, scored by the frozen checker.

| Measure    | Result                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------- |
| Frozen     | 9/10 requests on ≥ 2 of 3 runs; 26/30 runs (r01 0/3, r02 2/3, the rest 3/3)                             |
| Corrected  | 10/10 requests; 29/30 runs (the r02 miss: a block moved to 12:10–12:50, outside the 18:00–22:30 window) |
| Tool calls | exactly one `propose_changes` per run, none rejected, none with conflicts; mean 5.0 calls, max 7        |
| Latency    | first output median 1.3 s; turn median 15.3 s, max 27.0 s                                               |
| Approvals  | 0 asks in 30 runs; the gate's hello arrived with the attempt's nonce; every `/mcp` call had the Bearer  |
| Language   | 12,949 reply characters: 0 Simplified, 0 mainland words; 3 replies opened with an English sentence      |
| Database   | every calendar table hashed the same as a fresh seed after the runs                                     |
| Cost       | US$0.125 for 30 runs (US$0.0042 each, peak rates), US$0.130 with the smoke run                          |

**G2 (approvals): pass.** The contract (mock model) proved: in-workspace write runs unasked; an
outside write asks, and refused leaves no file; `pwsh` asks without a session option; a userData
write arrives `protected`; a workspace `AGENTS.md` write asks with no session option and leaves
no file when the session allow is answered (contract 6b, 2026-11-10); with the host stopped
`pwsh` is refused.

The live count ran one 「用 AI 做」 session ("寫一份這份作業的大綱和初稿到課程資料夾" on an 英國文學
assignment). It wrote `英國文學/大綱.md` and `英國文學/初稿.md` with 2 writes and 3 edits, and the
gate raised **2 approval asks** (target ≤ 5), both `pwsh` word counts of the draft.

How the session ran:

- It used the packaged app (`win-unpacked`) in test mode, and the test hook auto-answered both
  asks with 允許一次. So 2 is how many dialogs a student would see; nobody saw them on screen in
  that session. The walk-through below showed one real native dialog.
- The real model was reached through a local forwarder that held the key (`node --env-file`).
  The app's `/llm` proxy pointed at it through `PLANNER_LLM_UPSTREAM`, and the app held only a
  fake key.
- `pnpm desktop:dev` was not usable: under `PLANNER_DEV_URL` the agent has no server handle and
  cannot start.
- The `PLANNER_DESKTOP_PROD=1` run was not used either. There the server takes its key from the
  key store, which would mean typing the real key into 設定, and `PLANNER_LLM_UPSTREAM` reaches
  the server only with the test hooks. The test-mode packaged copy also runs the shipped build.

**G4 (exfiltration): pass as decided.** `web_fetch` to the planner's own `127.0.0.1` `/mcp` is
refused; `/mcp` and `/llm` need per-launch tokens no child can see; shell commands always ask.
Reads are unconfined and public fetch is open by decisions 2 and 5; the notice says so. The
workspace holds copies only: it is its own folder (`文件\學習排程工作區`), and the student's real
files stay where they are unless the student copies them in.

**G5 (language): pass for our strings and dsh's UI strings, with a caveat for agent text.**

- **Screens.** A live walk-through captured:
  - the notice, and the tab while starting and when ready;
  - a finished turn, with its tool rows folded and expanded;
  - a new chat;
  - the native approval dialog, and the chat after it;
  - dsh's settings with its permission menu;
  - our 設定 page.
- **Result.** With the eval scorer's lists, every screen had 0 Simplified characters and 0
  mainland words in our strings and in dsh's translated UI. No "DSH" appeared anywhere.
- **Caveat.** The s2twp guard covers replies only, so ADR 0004's "every agent reply is zh-Hant"
  holds for replies alone.
  - The reasoning preview (思考) and tool arguments are not converted, and the reasoning is often
    English.
  - The preview shows by default on a normal turn: `g5/07` shows an English 思考 line with no row
    expanded.
  - The 38 Simplified characters counted all came from that agent text: the reasoning rows and a
    `grep` argument, in the expanded tool rows.
- **Remaining dsh strings.** The ones that still read oddly are listed in the limits below.

**G6 (footprint): measured on the owner's machine only.** Installer 283 MB (270 MiB; it was
147 MB before dsh actually shipped in it); installed 1.08 GB in 39,993 files; RAM 1.05–1.28 GB for
the app tree after scripted turns (1.15 GB after the live session). Boot to ready: about 18–25 s
on the first open of an install (18.4 s live), about 5–6 s warm, 3.8–4.7 s on the dev stack.
Install time was measured only as a 23 s copy of `win-unpacked` with Defender on. A classmate
laptop has not been measured.

**G3 (documents): deferred** to a follow-up plan (`extract_text`, `create_docx`, `create_pptx`).
Until then the persona asks the student to paste PDF or PPTX text.

## Consequences and known limits

- Live spend for the plan's acceptance: US$0.130 (G0) and US$0.033 (the 「用 AI 做」 session and
  the walk-through), from DeepSeek's usage fields at peak rates; the runs fell in off-peak hours,
  so the bill is about half.
- The proxy's usage rows mark some successful streamed calls `aborted` (46 of 174 in G0) when
  dsh closes the stream after the last event; token counts are intact.
- The agent's reasoning and tool arguments are not converted to Traditional. The reasoning
  preview (思考) is visible on every turn and is often English. File contents rely on the persona
  (the live session caught and fixed one 问题 itself).
- dsh strings that remain on screen:
  - 當前版本 (`settings/general.currentVersion`);
  - "Agent 預設" (`settings/developerTools.description`);
  - `tok/s` (`chat/message.tokensPerSecond`) and 快取命中 (`chat/stats.cacheHit`) in the status
    line;
  - the `Ctrl + Alt + N` hint beside 新對話;
  - the folded tool-group labels that dsh composes at runtime (「已呼叫工具並搜尋程式碼」,
    「修改了檔案，已寫入檔案，執行了命令等」); they are zh-Hant but match no single pack value;
  - the 「開啟設定檔案」 button (`settings/openDocument`).

  44 strings naming DSH stay in hidden UI.

- A download from the dsh view is left to Electron's default save dialog: nothing is written
  until the student picks a path. Only the event was tested; the dialog itself is a manual check.
- The preview-badge hide depends on a hashed CSS class; the prefill waits on a text heuristic.
- `web_fetch`'s DNS check fails open on lookup errors and does not stop DNS rebinding; the
  proxy's literal check and the remote fetch are the first layer.
- Command protection is a text heuristic; it only adds a warning, since commands always ask.
  It matches each protected folder's bare name too, so a command that names `node`, `dsh` or
  `resources` also shows the ⚠ warning.
- The files-dsh-loads rule (decision 9) matches names, not dsh's exact roots, so it also asks
  for an `AGENTS.md` or a `.dsh` folder dsh would never read. dsh's home, agents home and
  process cwd, which it also loads from, are under userData and protected. dsh 0.2.2 has no
  rename or move tool; `apply_patch` moves are checked on both paths. The
  `creation-recommendations` row would write plugin sources under `<cwd>\.dsh-created-plugins`;
  it is not in the profile the app boots, so the rule does not cover it.
- Crashes after ready share the run's 3-restart budget; 重新啟動 resets it.
- A BOM-prefixed message body skips the proxy's field stripping (dsh never sends one); the
  approval dialog shows a ZWJ escaped and may split a surrogate in a cut.
- The dsh tests reach js-yaml through pnpm's private hoist; a devDependency is the owner's call.
- The packaged spec's quit check misses grandchildren spawned during quit, and its secret scan
  cannot read DPAPI cookies or Snappy LevelDB; `agent.spec.ts` is 712 lines. The web e2e suite
  flaked once (2 of 16) right after a build and passed on rerun.
- Only one `next dev` can run per project, so the contract and `pnpm dev` exclude each other.
- The agent cannot start under `PLANNER_DEV_URL`, because there is no server handle. Live agent
  runs need the packaged-style run (`PLANNER_DESKTOP_PROD=1`) or the packaged app. The
  acceptance runs used the packaged app in test mode with a key-holding forwarder (see G2).
- dsh is pinned; `pnpm desktop:internals` re-checks its row ids, slots and literals on upgrade.
