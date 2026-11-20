# Gemini CLI agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. One whole-branch
> `code-reviewer` review runs at the end (Task 12); there are no per-task reviewers.

**Goal:** AI 代理 runs on Gemini CLI 0.68.0 over ACP with `gemini-4-neon`, driven by Electron
main, with our own zh-Hant chat in the AI 代理 tab; dsh is deleted.

**Architecture:** Main spawns Gemini CLI on the bundled Node 24 (allow-listed env, locked
settings, admin policy) and is its ACP client (`desktop/src/gemini/`, Electron-free). The key
reaches Gemini CLI only as a proxy token via ACP `authenticate`; `/llm` swaps in the real key.
Edits, shell commands and fetches arrive as `session/request_permission` and are decided by
code ported from planner-gate or asked in a chat card. Main holds the conversation; the renderer
draws snapshots.

**Tech Stack:** Electron 45, Node 24, TypeScript strict, Next.js 16, React 19, Tailwind 4,
Vitest + Testing Library, Playwright, `@google/gemini-cli` 0.68.0 (pending approval).

**Spec:** `docs/adr/0001-google-gemini-runtime.md` (binding), `docs/product.md` (AI 代理,
owner rulings, error handling, criteria 5 and 6), `docs/glossary.md`, `docs/architecture.md`.
Spike evidence: `.superpowers/spike/gemini-cli/` (ignored).

## Global Constraints

- Branch `feat/gemini`, after `docs/plans/gemini-direct.md` is done (`gemini-key.bin`,
  `GEMINI_API_KEY`, `src/server/ai/client.ts` and `gemini-errors.ts` exist). No commit to
  `main`; nothing merges until Task 12. Conventional Commits; never `--no-verify`.
- Gemini CLI exactly `0.68.0`, launched as `<node.exe> <gemini.js>` with the args
  `--acp --model gemini-4-neon --allowed-mcp-server-names planner --admin-policy <policyDir>
--include-directories <desktop>,<documents>,<downloads>` (Electron's `app.getPath` folders, so
  writes there reach our client as permission requests; contract check C11 in Task 3 proves it).
  Never `--approval-mode` (default mode only, never `auto_edit` or `yolo`), `--sandbox` or
  `--fake-responses` in shipped code.
- Model id `gemini-4-neon` only; the proxy refuses every other model.
- The real key never reaches Gemini CLI's env, argv, files or logs. Gemini CLI holds only the
  proxy token, sent in `authenticate` as `{methodId: "gateway", _meta: {"api-key": token,
gateway: {baseUrl: origin + "/llm"}}}`. Every token goes through `log.addSecret`.
- Gemini CLI env is exactly: `SystemRoot SystemDrive windir ComSpec PATHEXT PATH USERPROFILE
HOMEDRIVE HOMEPATH APPDATA LOCALAPPDATA ProgramData ProgramFiles ProgramFiles(x86)
NUMBER_OF_PROCESSORS PROCESSOR_ARCHITECTURE OS USERNAME COMPUTERNAME PSModulePath` (copied,
  names matched case-insensitively) plus `GEMINI_CLI_HOME` = `<userData>\gemini`,
  `GEMINI_CLI_NO_RELAUNCH` = `1`, `GEMINI_SYSTEM_MD` = the persona file,
  `GEMINI_CLI_SYSTEM_SETTINGS_PATH` = `<userData>\gemini\system-settings.json`,
  `GEMINI_CLI_SYSTEM_DEFAULTS_PATH` = `<userData>\gemini\none\system-defaults.json` (never
  created), `TEMP` = `TMP` = `<userData>\tmp`.
- Process cwd = every session's `cwd` = the 工作區's native real path.
- ACP `initialize` sends `protocolVersion: 1` and `clientCapabilities` with `fs.readTextFile`
  and `fs.writeTextFile` false and `terminal` false. Permission replies pick the option whose
  `kind` is `allow_once` or `reject_once` (never by id, never `allow_always`); no such option →
  outcome `cancelled`.
- Order and budget: Tasks 1–4, then Task 10 Step 3's persona, Task 11 Step 3's harness and the
  **early live gate** (Task 12 Step 2). Continue with Tasks 5–9 only if it passes. All live tests
  of both plans together stay under **US$5** (owner, 2026-11-20); this plan's share is US$4.5.
- Decisions (Task 5): write in 工作區 → allow; protected → refuse; write outside 工作區 inside an
  included folder (桌面, 文件, 下載) → ask with the save card (owner, 2026-11-20); any other
  outside write → refuse;
  fetch → allow; shell → refuse, run or ask by `classifyCommand`; any other kind → refuse.
- The agent starts only when the AI 代理 tab opens after the notice and a key is set; it
  restarts with `backoffMs` (`desktop/src/readiness.ts`), at most 3 times. The child is always
  killed as a tree (`taskkill /T /F`).
- `desktop/src/gemini/*` imports no `electron`, so scripts and Vitest can load it.
- Student copy, exactly; the renderer owns all of it, main sends codes:

  | Where         | Copy                                                                                                                                                                                                                                                                                                                                                                                                                 |
  | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | composer      | placeholder `想請 AI 代理做什麼？`; buttons `送出`, `停止`, `新對話`                                                                                                                                                                                                                                                                                                                                                 |
  | turn phases   | `思考中…（N 秒）`, `準備執行指令…（N 秒）`, `等你決定…`                                                                                                                                                                                                                                                                                                                                                              |
  | runtime       | `AI 代理啟動中…（N 秒）`; `AI 代理無法啟動` + `重新啟動` (unchanged)                                                                                                                                                                                                                                                                                                                                                 |
  | no key        | `尚未設定 Gemini API 金鑰` + link `前往設定` (`/settings`)                                                                                                                                                                                                                                                                                                                                                           |
  | tool kinds    | read `讀取檔案`, edit `寫入檔案`, delete `刪除檔案`, move `移動檔案`, search `搜尋`, execute `執行指令`, fetch `讀取網頁`, think `思考`, other or unknown `使用工具`                                                                                                                                                                                                                                                 |
  | planner tools | get_today `查看今天`, get_week `查看日曆`, list_inbox `查看待安排`, get_item `查看事項`, find_free_slots `找空檔`, create_item_draft `建立草稿`, split_item_draft `拆成步驟`, complete_step `標記步驟完成`, propose_changes `提出日曆變更`                                                                                                                                                                           |
  | tool suffix   | running `…`, failed `（失敗）`, refused `（已拒絕）`                                                                                                                                                                                                                                                                                                                                                                 |
  | save card     | heading `AI 代理想存一個檔案`; outcome `要把「{file}」存到「{folder}」嗎？`; buttons `儲存`, `拒絕` (focus on `拒絕`); afterwards `已儲存` or `已拒絕`                                                                                                                                                                                                                                                               |
  | ask card      | heading `AI 代理想執行一個指令`; `AI 代理的說明：{description}` first, when given; then outcome `允許後，這個指令可以改動你電腦上的檔案，也能連上網路。不確定的話選「拒絕」，AI 代理會改用別的方法。`; a `<details>` with summary `詳細` holding the command block and `執行位置：{folder}`; buttons `允許執行`, `拒絕` (focus on `拒絕`); afterwards `已允許` or `已拒絕`                                           |
  | refusals      | shown under `詳細` of the tool row: protected `會動到 AI日曆 自己的檔案`; agent-config `AI 代理的設定檔不能寫入`; outside `只能存到工作區、桌面、文件或下載資料夾`; install `AI 代理不安裝程式`; system `會改動系統設定`; download-run `會下載並執行程式`; subexpression `AI 代理無法執行含 $(…) 的指令`; recursive-delete `會刪除工作區以外的資料夾`; too-long `指令太長，無法讓你確認`; unsupported `不支援的動作` |
  | notices       | restarted `AI 代理重新啟動了，它不記得之前的對話。`; quarantined `工作區裡的 .gemini 設定資料夾可能讓程式自動執行，已移到 AI日曆 的隔離資料夾。`; cancelled `已停止`                                                                                                                                                                                                                                                 |
  | errors        | bad_key `Gemini API 金鑰無效` + `前往設定`; no_credit `Gemini API 額度已用完，請到 Google AI Studio 確認帳單`; no_key `尚未設定 Gemini API 金鑰` + `前往設定`; unavailable `AI 暫時無法回應，請稍後再試` + `重試`; quarantine_failed `工作區裡的 .gemini 資料夾無法移開，請先把它移出「AI日曆工作區」再試一次。`                                                                                                     |

## Review Focus

1. The student leaves AI 代理 for 日曆 mid-turn and returns: the turn still runs, an open ask is
   still answerable, nothing is sent twice (Task 3 `state() equals the last pushed snapshot`,
   Task 8 `a remount shows the pending ask and answering it works`).
2. The app crashes or is killed while a command runs: the next launch kills the stale Gemini CLI
   tree, but only if that PID's image is our `node.exe` (Task 3 `killStale …`).
3. A junction inside the 工作區 pointing outside or into userData: a write through it is refused
   (Task 5 `a junction inside the workspace pointing outside is refused`).
4. The key is cleared or rejected while AI 代理 is open: the next turn fails at once with the
   right copy, not after Gemini CLI's ~6-minute retries (Task 4 `… becomes 400
PLANNER_BAD_KEY`, Task 3 `maps PLANNER_* markers`, Task 11 `a rejected key shows …`).
5. A command with invisible or bidi characters, or too long to show whole: escaped, and refused
   rather than asked when it cannot be shown (Task 5 `invisible characters …`, `over 2,000
characters …`).

## Dependencies to approve (owner)

- `@google/gemini-cli` **0.68.0**, pinned in `desktop/gemini-runtime/` (own manifest and
  lockfile, installed outside the repo as dsh was), not a root dependency. Only `bundle/` and
  `package.json` ship (~96 MB). Why: ADR 0001's agent runtime, replacing dsh (1.08 GB). Optional
  native deps (`node-pty`, `keytar`) are not installed or shipped. Upgrades are deliberate and
  re-run Task 3's contract.

## Decisions (settled 2026-11-20)

- Q1 Shell (Claude, under the owner's "ask only what a student can judge" rule): commands made
  only of read-only cmdlets (Task 5 list) run unasked; other non-refused commands ask.
- Q2 Installs (`pip install`, `winget` …) are refused by code, as the persona forbids
  (Claude). So .docx/.pptx deliverables are out for the trial; the persona offers .md instead.
- Q3 Writes outside the 工作區 (owner): inside 桌面, 文件 or 下載 they ask with the save card.
- Q4 Spend (owner): every live test of both plans together under US$5.
- Students only paste a key; there is no billing walkthrough in the app (owner).

---

### Task 1: Stage and package Gemini CLI

**Files:**

- Create: `desktop/gemini-runtime/{package.json, pnpm-workspace.yaml, pnpm-lock.yaml}`
  (`package.json` = `{"private": true, "dependencies": {"@google/gemini-cli": "0.68.0"}}`; the
  lockfile is written by the first run); `desktop/scripts/stage-gemini.mjs`,
  `stage-gemini-lib.mjs`, `stage-gemini-lib.test.mjs`
- Modify: `package.json` (add `desktop:stage-gemini`; in `desktop:package` replace the
  `stage-dsh` and `internals` steps with `pnpm desktop:stage-gemini`), `electron-builder.yml`,
  `e2e-desktop/smoke.spec.ts:134-147`

**Interfaces:** Produces `desktop/build/gemini/{package.json, bundle/gemini.js}`, packaged as
`resources/gemini/…` next to `resources/node/node.exe`, and `checkStagedGemini(dir: string):
string | null` (null = good, else the reason).

- [ ] **Step 0:** Get the owner's OK for the dependency. Stop until given.
- [ ] **Step 1: Failing tests** in `stage-gemini-lib.test.mjs`: `accepts @google/gemini-cli
0.68.0 with bundle/gemini.js` → null; `refuses another version` → message names `0.68.0`;
      `refuses a stage without bundle/gemini.js`; `refuses a stage that carries node_modules`.
- [ ] **Step 2:** `pnpm exec vitest run desktop/scripts/stage-gemini-lib.test.mjs` → FAIL.
- [ ] **Step 3: Implement.** Copy the manifests to
      `%LOCALAPPDATA%\student-planner-build\gemini-runtime`; run `pnpm install --no-optional
--ignore-scripts` (plus `--frozen-lockfile` once a lockfile exists; copy it back on the first
      run); copy only `node_modules/@google/gemini-cli/{package.json,bundle}` to
      `desktop/build/gemini`; call `checkStagedGemini`. In `electron-builder.yml` add
      `desktop/build/gemini → gemini` and remove the `dsh/node_modules` and `dsh-config` entries.
      Rename the smoke test `the shipped build carries Gemini CLI and its Node` and check
      `gemini/bundle/gemini.js`, `gemini/package.json`, `node/node.exe`.
- [ ] **Step 4:** Tests pass; `pnpm desktop:stage-gemini && pnpm desktop:fetch-node`, then
      `desktop/build/node/node.exe desktop/build/gemini/bundle/gemini.js --version` prints `0.68.0`.
- [ ] **Step 5:** Commit `build: stage gemini cli 0.68.0 for the desktop package`.

### Task 2: Launch, settings and admin policy

**Files:**

- Create: `desktop/src/gemini/paths.ts`, `launch.ts`, `home.ts` (each with `.test.ts`);
  `desktop/resources/agent/policy/planner.toml`; `desktop/resources/agent/persona.md` (a copy of
  `desktop/resources/dsh/persona.md` for now; Task 10 rewrites it)
- Modify: `electron-builder.yml` (`desktop/resources/agent → agent`, without `*.test.*`)

**Interfaces:**

- Produces (`launch.ts`): `GEMINI_VERSION = "0.68.0"`, `AGENT_MODEL = "gemini-4-neon"`,
  `buildGeminiLaunch(o: {paths: GeminiPaths; dirs: AgentDirs; workspace: string; baseEnv:
NodeJS.ProcessEnv; realpath?: (p: string) => string}): GeminiLaunch`, where `GeminiLaunch =
{command: string; args: string[]; cwd: string; env: Record<string, string>}`.
- Produces (`paths.ts`): `geminiPaths({packaged, resourcesPath, desktopDir}): GeminiPaths =
{nodeExe; geminiJs; policyDir; personaFile; codeDirs}` (packaged, under `resources`:
  `node\node.exe`, `gemini\bundle\gemini.js`, `agent\policy`, `agent\persona.md`; `codeDirs` =
  those folders plus `resources`; dev uses `desktop\build` and `desktop\resources\agent`);
  `agentDirs(userData): AgentDirs` = `{home, tmp, quarantine, systemSettings, pidFile}` under
  userData: `gemini`, `tmp`, `quarantine`, `gemini\system-settings.json`, `gemini\agent.pid`.
- Produces (`home.ts`): `GEMINI_SETTINGS` (const), `writeGeminiHome(dirs: AgentDirs): void`.

- [ ] **Step 1: Failing tests.**
  - launch: `passes only the allow-listed names, matched case-insensitively` (the base env also
    holds `Path`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GOOGLE_GEMINI_BASE_URL`, `HTTPS_PROXY`,
    `NODE_OPTIONS`, `ELECTRON_RUN_AS_NODE`, `PLANNER_PROXY_TOKEN`; the sorted env keys equal the
    Global Constraints list); `args are exactly [geminiJs, "--acp", "--model", "gemini-4-neon",
"--allowed-mcp-server-names", "planner", "--admin-policy", policyDir]`; `cwd is the
workspace's native real path`; `TEMP and TMP are <userData>\tmp`.
  - home: `writes GEMINI_SETTINGS to systemSettings`; `writes {security: {auth: {selectedType:
"gateway"}}} to <home>\.gemini\settings.json`; `overwrites a tampered file`; `removes
extensions, commands, skills, agents, policies, hooks and GEMINI.md under <home>\.gemini`;
    `never creates the system-defaults file`.
  - paths: packaged and dev layouts; `codeDirs` holds `resources` only when packaged.
  - policy (file text): `planner.toml allows mcpName planner, asks for write_file, replace,
run_shell_command and web_fetch, and denies invoke_agent, activate_skill and enter_plan_mode`.
- [ ] **Step 2:** `pnpm exec vitest run desktop/src/gemini` → FAIL.
- [ ] **Step 3: Implement.** `GEMINI_SETTINGS`, exactly:
  ```
  { "privacy": { "usageStatisticsEnabled": false },
    "telemetry": { "enabled": false, "logPrompts": false },
    "general": { "enableAutoUpdate": false, "enableAutoUpdateNotification": false,
                 "checkpointing": { "enabled": false } },
    "security": { "folderTrust": { "enabled": false }, "disableAlwaysAllow": true },
    "tools": { "shell": { "enableInteractiveShell": false },
               "exclude": ["invoke_agent", "activate_skill", "enter_plan_mode"] },
    "advanced": { "ignoreLocalEnv": true, "autoConfigureMemory": false },
    "ide": { "enabled": false }, "experimental": { "enableAgents": false },
    "skills": { "enabled": false }, "hooksConfig": { "enabled": false } }
  ```
  System scope because it outranks workspace settings. `planner.toml`: planner MCP `allow`
  (priority 900); the four tools `ask_user` (900), so no user or workspace policy can loosen
  them; the three tools `deny` (950).
- [ ] **Step 4:** Tests pass. **Step 5:** Commit `feat: build the gemini cli launch, settings and policy`.

### Task 3: ACP client, supervisor, conversation, contract

**Files:**

- Create: `desktop/src/gemini/acp.ts`, `kill.ts`, `supervisor.ts`, `conversation.ts`,
  `snapshot.ts` (each with `.test.ts` except `snapshot.ts`); `desktop/src/gemini/__fixtures__/`
  (recorded in Step 6); `desktop/scripts/mock-gemini-agent.mjs`, `desktop/scripts/gemini-contract.mjs`;
  script `"desktop:gemini-contract": "pnpm desktop:build && node desktop/scripts/gemini-contract.mjs"`
- Modify (only if C4 needs it): `desktop/src/gemini/launch.ts`

**Interfaces:**

- Consumes: Task 2 `buildGeminiLaunch`, `GEMINI_VERSION`; `backoffMs`.
- Produces (`acp.ts`): `class AcpConnection(io: {stdin: Writable; stdout: Readable}, h:
{onRequest(method, params): Promise<unknown>; onNotification(method, params): void})` with
  `request<T>(method, params, timeoutMs?)`, `notify(method, params)`, `close(reason)`;
  newline-delimited JSON-RPC 2.0, lines over 4 MiB dropped.
- Produces (`kill.ts`): `killTree(pid)` (moved from `dsh/supervisor.ts`); `killStale(pidFile,
nodeExe, imagePath: (pid: number) => string | null): boolean`.
- Produces (`supervisor.ts`): `RuntimeStatus = {state: "idle" | "starting" | "ready" | "failed";
startedAt?: number}`; `class GeminiSupervisor(deps: {prepare(): Promise<GeminiLaunch>;
spawn(l: GeminiLaunch): ChildLike; kill(pid: number): void; proxy: {baseUrl; token}; pidFile;
onRequest; onNotification; onChange(s: RuntimeStatus): void; log(line: string): void})` with
  `start()`, `restart()`, `stop(): Promise<void>`, `status()`, `connection()`. Ready =
  `initialize` answered with protocol 1 and `agentInfo.version === GEMINI_VERSION`, then
  `authenticate` resolved; boot timeout 30 s.
- Produces (`snapshot.ts`, mirrored by Task 8 in `src/lib/desktop-bridge.ts`):
  ```
  export type RefuseReason = "protected" | "agent-config" | "outside" | "install" | "system"
    | "download-run" | "subexpression" | "recursive-delete" | "too-long" | "unsupported";
  export type AgentToolKind = "read" | "edit" | "delete" | "move" | "search" | "execute"
    | "think" | "fetch" | "switch_mode" | "other";
  export type AgentEntry =
    | { type: "user" | "reply"; id: string; text: string }
    | { type: "tool"; id: string; kind: AgentToolKind; plannerTool: string | null;
        status: "running" | "done" | "failed" | "refused"; reason: RefuseReason | null }
    | { type: "ask"; id: string; command: string; folder: string; description: string | null;
        answer: "allowed" | "refused" | null }
    | { type: "notice"; id: string; code: "restarted" | "quarantined" | "cancelled" }
    | { type: "error"; id: string; code: "bad_key" | "no_credit" | "no_key" | "unavailable"
        | "quarantine_failed"; retryText: string | null };
  export type AgentTurn = { state: "idle" } | { state: "running"; elapsedS: number;
    phase: "thinking" | "preparing-command" | "waiting-for-you" | "working" };
  export type AgentSnapshot = { keySet: boolean;
    runtime: { state: RuntimeStatus["state"]; elapsedS?: number };
    turn: AgentTurn; entries: AgentEntry[] };
  ```
- Produces (`conversation.ts`): `Decision = {action: "allow"} | {action: "refuse"; reason:
RefuseReason} | {action: "ask"; ask: AskInfo}`, `AskInfo = {command; folder; description:
string | null}`; `class Conversation(deps: {connection(): AcpConnection | null; mcp: {url;
token}; workspace; beforeSession(): Promise<"quarantined" | null>; decide(toolCall: unknown):
Decision; onChange(s: {turn: AgentTurn; entries: AgentEntry[]}): void; log})` with
  `send(text): Promise<boolean>`, `cancel()`, `reset()`, `answer(askId, allow): boolean`,
  `handleUpdate(params)`, `handlePermission(params): Promise<unknown>`, `runtimeRestarted()`,
  `state()`. The session is created lazily on the first send; until Task 5, `decide` refuses.

- [ ] **Step 1: Failing tests** (fake child = `PassThrough` pairs):
  - acp: `pairs responses with requests by id`; `answers an unknown agent request with -32601`;
    `rejects pending requests when the child exits`; `skips a non-JSON line and keeps reading`;
    `reassembles frames split across chunks and CRLF`.
  - kill: `killStale kills only when the pid's image path equals nodeExe, then deletes the pid
file`; `a missing or unreadable pid file kills nothing`.
  - supervisor: `is ready after initialize and authenticate, the token only in
_meta["api-key"]` (absent from `launch.args` and every `launch.env` value); `fails when
agentInfo.version is not 0.68.0`; `restarts after an exit with backoff, at most 3 times, then
failed`; `restart() resets the count`; `stop() kills the spawned pid's tree, never a pid that
already exited`; `writes the pid file on spawn and removes it on exit`.
  - conversation: `the first send creates the session with cwd = workspace and mcpServers
[{type: "http", name: "planner", url, headers: [{name: "Authorization", value: "Bearer " +
token}]}]`; `agent_message_chunk streams into one reply entry`; `agent_thought_chunk sets
phase thinking and its text is never stored`; `tool_call and tool_call_update map kind,
status and plannerTool from a toolCallId "mcp_planner_<name>__…"`; `a pending execute
tool_call sets phase preparing-command`; `cancel() sends session/cancel and stopReason
cancelled appends the cancelled notice`; `maps PLANNER_* markers: BAD_KEY, NO_CREDIT and
NO_KEY in a prompt error give bad_key, no_credit and no_key; anything else gives unavailable
with retryText`; `an ask waits for answer() and replies with the allow_once or reject_once
option`; `answer() for an unknown or answered ask returns false`; `no allow_once option →
cancelled`; `a refuse marks the tool entry refused with its reason`; `send during a turn
returns false`; `runtimeRestarted() drops the session, fails a running turn and appends the
restarted notice`; `reset() cancels a running turn and clears the entries`; `state() equals
the last pushed snapshot`.
- [ ] **Step 2:** `pnpm exec vitest run desktop/src/gemini` → FAIL.
- [ ] **Step 3: Implement.** `spawn` = `child_process.spawn(command, args, {cwd, env, stdio:
"pipe", windowsHide: true})`; stderr lines go to `log` (redacted); `prepare` runs `killStale`
      before every spawn. **Step 4:** Unit tests pass.
- [ ] **Step 5: Mock and contract.** `mock-gemini-agent.mjs` (native Gemini SSE, unlike gemini-direct's
      `e2e/mock-gemini.ts` on port 3199) exports `startMockGeminiAgent(): Promise<{url;
requests: Array<{path; apiKey?; body}>; failNext(status, body); stop()}>`. It serves
      `POST /v1beta/models/<model>:streamGenerateContent?alt=sse` and `:generateContent` from lines
      in the newest user text: `TOOL <name> <json-args>` (the next one without a `functionResponse`
      yet) or `REPLY <text>` (default `好的，完成了。`), with `usageMetadata`. `gemini-contract.mjs`
      runs the staged CLI with the gateway at the mock and `eval/agent/reference-stub.mjs` as the
      MCP server, in a temp 工作區 named `AI日曆 工作區`, and prints one line per check:
  - C1 ready ≤ 5 s, `agentInfo.version` 0.68.0. C2 first model request: `gemini-4-neon` in the
    path, `x-goog-api-key` = proxy token, `systemInstruction` contains `AI日曆`, tools include
    `mcp_planner_get_today` and exclude `invoke_agent`, `activate_skill`, `enter_plan_mode`.
  - C3 fixtures saved: write inside, write `GEMINI.md`, shell, shell with `dir_path`, a
    3,000-character shell command, web_fetch, a planner `tool_call`.
  - C4 `Write-Output '中文輸出測試'` comes back intact in the `tool_call_update` content. C5 an
    allowed `Start-Sleep -Seconds 30` then `session/cancel`: `cancelled` within 2 s, no
    `powershell.exe` left. C6 a shell call's timeline (`tool_call`, permission, completion).
  - C7 `killTree` leaves no process. C8 a temp `USERPROFILE` whose `.geminiGEMINI.md` holds a
    canary: no model request contains it. C9 a web_fetch of `http://127.0.0.1:<listener>/`
    never reaches the listener. C10 after `failNext(400, {error: {code: 400, message:
"PLANNER_BAD_KEY"}})` the prompt error contains the marker and the mock saw one request.
- [ ] **Step 6:** `pnpm desktop:stage-gemini && pnpm desktop:gemini-contract` → `10/10 checks
passed`. If C4 fails, add `utf8Console: true` to `buildGeminiLaunch`, which wraps the launch
      in `cmd.exe /d /s /c "chcp 65001>nul && <node> <args>"` (Gemini CLI injects `chcp 65001` only
      on the PTY path we turn off), add its launch test and re-run; if C4 still fails, stop and
      report. If C3 shows a cut shell `title`, note the cut length for Task 5. If C6 shows no
      `tool_call` before the permission, the 準備執行指令 phase stays unused (思考中 covers it).
- [ ] **Step 7:** Commit `feat: drive gemini cli over acp from the desktop shell`.

### Task 4: `/llm` proxy for the Gemini API

**Files:** Modify `src/server/proxy/llm-proxy.ts`, `llm-proxy.test.ts` (rewrite),
`src/app/llm/[...path]/route.ts`, `src/server/http/launch-gate.ts:34-36` (comment).

**Interfaces:** Consumes `classifyGeminiError(status, body, hasImage)` (gemini-direct Task 3) and
`getApiKey()`. Produces `forwardLlm(req, path, deps)` (same signature), `AGENT_MODELS =
["gemini-4-neon"]`, `AGENT_ERROR_MARKERS = {bad_key: "PLANNER_BAD_KEY", no_credit:
"PLANNER_NO_CREDIT", no_key: "PLANNER_NO_KEY"}` (Task 3's literals); default upstream
`https://generativelanguage.googleapis.com`.

- [ ] **Step 1: Failing tests:**
  - auth: `accepts the proxy token only as x-goog-api-key`; `refuses a ?key= query, a bearer
and a wrong token without contacting upstream`; `refuses everything with no token configured`.
  - paths: `v1beta/models/gemini-4-neon:` + `streamGenerateContent`, `generateContent`,
    `countTokens` pass; 404 for `gemini-3.1-pro-preview:generateContent`, `v1beta/models`,
    `gemini-4-neon:embedContent`, `anthropic/v1/messages`, `v1/tools/fetch`, `%2f` and `..`.
  - key swap: `sends the real key as x-goog-api-key, forwards only content-type and accept, and
drops every query parameter except alt=sse`.
  - usage: `logs the last SSE usageMetadata as prompt = promptTokenCount +
toolUsePromptTokenCount, cacheHit = cachedContentTokenCount, output = candidatesTokenCount +
thoughtsTokenCount`; `reads usage from a JSON generateContent body`; `returns the stream
before usage finishes`; `a throwing logUsage does not break the response`.
  - errors: `a 400 "API key not valid" becomes 400 PLANNER_BAD_KEY` (body `{"error": {"code":
400, "message": "PLANNER_BAD_KEY", "status": "INVALID_ARGUMENT"}}`); `a daily-quota or
depleted-credit 429 becomes 400 PLANNER_NO_CREDIT, so Gemini CLI does not retry`; `no key →
400 PLANNER_NO_KEY`; `a 503 passes through and logs http_503`; `after 3 upstream 503s within 60 s the proxy answers
400 PLANNER_UNAVAILABLE for the next 30 s, so the student sees 重試 instead of minutes of 思考中`; `an unreachable upstream →
502 without echoing the error`; keep `answers 413 over 20 MB`; `resolveUpstream defaults to
Google and honours PLANNER_LLM_UPSTREAM only outside production or with PLANNER_EVAL=1`.
- [ ] **Step 2:** `pnpm exec vitest run src/server/proxy` → FAIL.
- [ ] **Step 3: Implement.** The last segment must match
      `^gemini-4-neon:(streamGenerateContent|generateContent|countTokens)$`. Delete
      `STRIPPED_FIELDS`, the fetch route, `isBlockedFetchHost` and the Anthropic usage parser (Gemini
      CLI fetches pages itself and refuses private hosts; C9 checks it). Read ≤ 4 KB of an error body.
- [ ] **Step 4:** `pnpm test` green. **Step 5:** Commit `feat: proxy the agent's gemini api calls`.

### Task 5: Permission rules

**Files:** Create `desktop/src/gemini/targets.ts`, `shell-rules.ts`, `permissions.ts` (each with
`.test.ts`) and `show-text.ts` + test (`showText`, `INVISIBLE`, `BLOCK_CAP` and their tests moved
out of `approval-request.ts`).

**Interfaces:**

- Consumes: Task 3 fixtures, `Decision`, `AskInfo`, `RefuseReason`; `isInside` (`workspace.ts`).
- Produces: `expandVars`, `resolveTarget(p, cwd): string | null`, `targetCandidates(p, cwd,
env)`: TypeScript ports of planner-gate `lib/paths.js`, same behaviour and comments.
- Produces: `PermissionContext = {workspace: string; protectedDirs: string[]; env:
Record<string, string | undefined>}` (protectedDirs = userData, which holds the Gemini home,
  tmp and quarantine, plus `geminiPaths().codeDirs`); `decidePermission(toolCall: unknown, ctx):
Decision`; `parseShellPermission(toolCall): {command; folder; description: string | null} |
null` (command = `title`; folder and description from the content text `[current working
directory <dir>] (<description>)` or `[in <dir>] (<description>)`); `classifyCommand(command,
ctx): {verdict: "refuse"; reason: RefuseReason} | {verdict: "run"} | {verdict: "ask"}`.

- [ ] **Step 1: Failing tests** (fixture paths rewritten onto a temp 工作區):
  - writes: `inside the workspace → allow`; `GEMINI.md, AGENTS.md, CLAUDE.md, their .local.md
forms and anything under .gemini or .agents → agent-config, any case, also with a trailing
dot or ":stream"`; `a write into the Desktop folder → ask (save card)`; `outside every included folder → outside`; `a protected dir → protected, even inside the
workspace`; `a junction inside the workspace pointing outside is refused`
    (`fs.symlinkSync(target, link, "junction")`); `diff path and locations path are both
judged`; `no path → unsupported`.
  - kinds: `fetch → allow`; `delete, move, switch_mode, think, other, an unknown kind and a
malformed toolCall → unsupported`.
  - shell refuse: install for `winget install x`, `pip install requests`, `python -m pip install
x`, `npm i -g x`, `Install-Module x`; system for `Set-ExecutionPolicy Bypass`, `reg add
HKCU\x`, `Start-Process a -Verb RunAs`, `schtasks /create /tn x`; download-run for
    `iex (irm u)`, `powershell -EncodedCommand x`, `irm u | powershell`; subexpression for
    `Write-Output $(Get-Date)`; recursive-delete for `Remove-Item -Recurse -Force C:\Users\x`,
    `rd /s /q ..\..`, `Remove-Item -Recurse $env:USERPROFILE\x`; protected for a command naming
    the userData path, `$env:APPDATA`, `%LOCALAPPDATA%`, `AppData\Roaming\AI日曆` or the install
    root; `a command over 2,000 characters is refused` (too-long).
  - shell run (Q1): `Get-ChildItem`, `dir 微積分`, `Get-Content 筆記.md | Select-String 期中`,
    `Test-Path a.md`, `Get-Location`; ask instead for `Get-Content a > b`, `Get-ChildItem;
Remove-Item x`, `Get-ChildItem | ForEach-Object { $_ }`.
  - shell ask: `python main.py`, `node build.js`, `New-Item -ItemType Directory 微積分`,
    `Remove-Item -Recurse .\舊版`, each with `AskInfo` from the fixture.
  - display: `invisible characters are shown as ‹U+XXXX›` in `AskInfo.command`; `the folder
comes from [current working directory …] and [in …]`; `an unparseable shell request → unsupported`.
- [ ] **Step 2:** `pnpm exec vitest run desktop/src/gemini` → FAIL.
- [ ] **Step 3: Implement** `classifyCommand` in this order: longer than 2,000 characters (or
      the C3 cut length, if smaller) → too-long; contains `$(` → subexpression; a protected spelling
      (the full path with either separator, the path relative to `USERPROFILE`, `$env:X`, `%X%`,
      `${env:X}` for any env var whose value contains a protected dir, `ApplicationData`) →
      protected; the install, system and download-run regex lists (case-insensitive, word
      boundaries, exactly the cases above); `remove-item|rm|ri|del|erase|rd|rmdir` with
      `-r`, `-recurse` or `/s` and an absolute path, `~`, `$env:`, `%…%` or `..` → recursive-delete;
      `run` when none of `> < & { } @ $` or a backtick appears and every `|` or `;` segment starts
      with one of `get-childitem gci ls dir get-content gc cat type select-string sls
measure-object select-object sort-object format-table format-list out-string get-location pwd
test-path get-item get-date write-output echo resolve-path split-path join-path get-filehash`;
      else ask. Writes run `targetCandidates` on every path and refuse when any candidate is null,
      protected, agent-config or outside. Log each decision as kind and verdict only.
- [ ] **Step 4:** Tests pass. **Step 5:** Commit `feat: decide agent permissions in code`.

### Task 6: Quarantine the workspace `.gemini`

**Files:** Create `desktop/src/gemini/quarantine.ts` + test; Modify `supervisor.ts`, `conversation.ts`.

**Interfaces:** `quarantineWorkspaceConfig(workspace, quarantineDir, now: Date): {moved:
string[]}` moves `<ws>\.gemini` (any case; folder, file, junction or symlink, moved as itself
via `lstat`, never followed) to `<quarantine>\<yyyyMMdd-HHmmss>-<n>\.gemini`; throws
`QuarantineError` when a move fails. `GEMINI.md` stays: it is text the agent reads and runs no
code, and agent writes to it are refused (Task 5).

- [ ] **Step 1: Failing tests:** `moves a .gemini folder holding settings.json`; `moves a .gemini
junction without touching its target`; `matches .GEMINI`; `leaves GEMINI.md and other files`;
      `does nothing when there is none`; `two quarantines in one second do not collide`; `throws
QuarantineError and leaves the folder when the move fails`; `a quarantine appends the
quarantined notice before session/new`; `a QuarantineError appends quarantine_failed and
creates no session`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Call it in `prepare()` before every spawn (workspace
      settings load at process start) and in `beforeSession()` before every `session/new`; log each
      move. **Step 4:** Tests pass. **Step 5:** Commit `feat: quarantine the workspace .gemini folder`.

### Task 7: Runtime wiring and IPC

**Files:**

- Rewrite: `desktop/src/agent-runtime.ts`; Modify: `desktop/src/main.ts`, `preload.ts`,
  `server-host.ts` (drop `onMcpToolsListed`), `workspace.ts` + test (drop `WORKSPACE_MARKER`),
  `src/app/mcp/route.ts` (drop `notifyShell`); Delete: `src/server/shell-notify.ts`
- Create: `desktop/src/gemini/ipc.ts` + test (`checkPrompt` and its tests moved from
  `agent-prefill.ts`, `MAX_PROMPT_LENGTH = 8000`; `parseAnswer`; `throttle`)

**Interfaces:**

- Consumes: Tasks 2–6.
- Produces: IPC `planner:agent:{open,restart,new}` → `AgentSnapshot`, `send` (text) → `{ok}`,
  `cancel`, `answer` (askId, allow) → `{ok}`, all behind `trusted(event)`; push
  `planner:agent:snapshot`. Preload `agent`: `open, restart, send, cancel, newConversation,
answer, onSnapshot(cb) → unsubscribe`. `parseAnswer(raw): {askId; allow: boolean} | null`
  (askId ≤ 64 chars); `throttle<T>(push, ms = 100)` (trailing edge, last value wins). `open`
  starts the runtime only with a key; key save or clear pushes a snapshot. Test hook
  (`PLANNER_TEST` only): `__plannerAgentTest = {snapshot(), pid(), dirs}`.

- [ ] **Step 1: Failing tests:** moved `checkPrompt` cases; `parseAnswer refuses non-strings,
long ids and a non-boolean allow`; `throttle delivers the last value within 100 ms and at most
10 per second`.
- [ ] **Step 2:** Run → FAIL. **Step 3: Implement.** `agent-runtime.ts` builds the paths and
      dirs, `ensureWorkspace`, `workspaceLayoutError(workspace, protectedDirs)`, `writeGeminiHome`,
      the supervisor (proxy `{baseUrl: origin + "/llm", token: proxyToken}`), the conversation
      (`decide` = `decidePermission`) and a 1 s ticker while starting or running. An exit of a ready
      runtime calls `runtimeRestarted()`. Remove the agent view, approval host, test hook and prefill
      from `main.ts`. The old pane is left alone (its calls go nowhere until Task 8).
- [ ] **Step 4:** `pnpm check` passes. **Step 5:** Commit `feat: wire the gemini agent to the window`.

### Task 8: Chat UI in the AI 代理 tab

**Files:**

- Modify: `src/lib/desktop-bridge.ts` (the Task 3 snapshot types and the Task 7 `agent` API);
  rewrite `src/components/agent/agent-pane.tsx` + test
- Create: `src/components/agent/agent-chat.tsx`, `agent-entry.tsx`, `ask-card.tsx` (with tests),
  `use-zh-guard.ts`; `src/lib/agent-labels.ts` + test; `src/lib/zh-guard.ts` + test (a port of
  planner-gate `zh-guard.js` with injected converters); `e2e/agent-chat.spec.ts`,
  `e2e/fake-agent-bridge.ts`

**Interfaces:**

- Produces: `toolLabel(e: {kind; plannerTool}): string`, `refuseLabel(r: RefuseReason)`,
  `phaseLabel(phase, elapsedS)`; `guardReply(text, conv: {s2twp(s: string): string; chars(s:
string): string}): string` (a clause is converted only when character-level cn→tw changes it;
  backtick spans untouched); `useZhGuard(): (text: string) => string`, which lazily imports
  `opencc-js/cn2t` on /agent only (identity until loaded).
- `?item=` prefill: the pane calls `newConversation()`, puts the prompt in the composer
  unsent, then `router.replace("/agent")`.

- [ ] **Step 1: Failing tests:**
  - labels: every row of the copy table (kinds, planner tools, suffixes, refusals, phases).
  - zh-guard: `converts 视频 to 影片`; `leaves 了解 and 台灣 unchanged`; `never touches backtick
spans`.
  - pane: `no bridge → AI 代理只能在桌面版使用`; `the notice comes first and open() only after
it`; `keySet false → 尚未設定 Gemini API 金鑰 with 前往設定 and no open()`; `starting shows
啟動中 with seconds`; `failed shows 重新啟動, which calls restart()`; `?item= fills the
composer, calls newConversation() and sends nothing`.
  - chat: `送出 sends the trimmed text and is disabled while running or empty`; `停止 calls
cancel()`; `新對話 calls newConversation()`; `a reply renders through the zh guard`; `a tool
entry shows its zh label and suffix, never an English title`; `an error shows its copy and
前往設定 or 重試 (重試 sends retryText)`; `notices render their copy`.
  - ask card: `heading and outcome, and the description line only when given`; `詳細 starts
closed and holds the command and 執行位置`; `允許執行 and 拒絕 call answer(id, true | false)
once, then show 已允許 or 已拒絕`; `a remount shows the pending ask and answering it works`.
  - e2e `agent-chat.spec.ts` (fake bridge via `page.addInitScript`, scripted snapshots): a turn
    streams a reply; an ask card is answered; 停止 during a turn; every visible string is zh-Hant.
- [ ] **Step 2:** `pnpm exec vitest run src/components/agent src/lib` → FAIL.
- [ ] **Step 3: Implement.** The composer is a `<textarea>` (Enter sends, Shift+Enter breaks
      the line, at most 8,000 characters); the list keeps the newest entry in view. Text only:
      images reach the model as workspace files the agent reads.
- [ ] **Step 4:** `pnpm check` and `pnpm test:e2e` pass. **Step 5:** Commit
      `feat: chat with the gemini agent in the ai 代理 tab`.

### Task 9: Delete dsh

**Files (delete):** `desktop/dsh-runtime/`, `desktop/resources/dsh/`, `desktop/src/dsh/`;
`desktop/src/{agent-view,agent-bounds,agent-prefill,agent-approval,approval-host,approval-dialog,approval-ask,approval-request,approval-test-hook}.ts`
with their tests; `desktop/scripts/{dsh-contract,dsh-internals-check,dsh-launch-dev,dsh-stage-lib,stage-dsh,gen-dsh-overlay,gen-zh-tw,mock-llm}.mjs`,
`planner-ui-client.template.js` with their tests; `package.json` scripts `desktop:stage-dsh`,
`desktop:internals`, `desktop:contract`. The app's own `opencc-js` stays.

- [ ] **Step 1:** `git rm -r` the list and fix what no longer compiles; then
      `rg -n -i "dsh|deepseek|planner-gate|隨時問" desktop src e2e e2e-desktop package.json electron-builder.yml`
      finds nothing. **Step 2:** `pnpm check` passes. **Step 3:** Commit `chore: remove deepseek harness`.

### Task 10: Persona, privacy notice, docs

**Files:**

- Rewrite: `desktop/resources/agent/persona.md`; Create: `desktop/src/gemini/persona.test.ts`
- Modify: `src/components/agent/privacy-notice.tsx` + test; `docs/architecture.md` (diagram,
  module map, Agent runtime section, decisions); `docs/desktop.md`; `docs/product.md` (the
  AI 代理 approvals paragraph and the runtime line)
- Create: `docs/adr/0002-agent-shell-rules.md` (read-only commands run
  unasked, the refuse lists, why)

- [ ] **Step 1: Failing tests:**
  - persona: `uses glossary terms` (no `待辦`, `讀書時段`, `隨時問`, `mcp__planner__`, and
    `行事曆` only inside `外部行事曆`); `names mcp_planner_propose_changes and the other eight
planner tools`; `says commands run in Windows PowerShell, never use $(…), and need a
one-sentence zh-Hant description`; `forbids installing software`.
  - notice renders exactly these lines, then the button `我了解，開啟 AI 代理`:
    1. `AI 代理使用 Google Gemini。你的訊息、它讀到的檔案與網頁內容（包括工作區裡的圖片）都會傳送給 Google 處理。`
    2. `請使用已啟用付費的 Gemini API 金鑰：免費額度的內容可能被 Google 用來改善服務。每次對話都會用掉你的額度。`
    3. `AI 代理可以執行指令、讀取這台電腦上你能開啟的任何檔案，也能連上網路，所以網頁內容可能影響它的行為，它讀到的內容也可能被它送出去。`
    4. `在「AI日曆工作區」裡寫檔案不會問你；要存到桌面、文件或下載資料夾時會先問你；AI 代理的設定檔一律拒絕；會改動東西的指令執行前會先問你。`
    5. `你的 API 金鑰不會交給 AI 代理。`
- [ ] **Step 2:** Run → FAIL. **Step 3:** Rewrite the persona from the current one: rules 1–6
      kept, glossary terms (日曆, 事項, 時段, 可安排時間, 待安排, 草稿, 日曆變更, 工作區), the
      `mcp_planner_` names, a tools section with `${AvailableTools}` (as in the spike's working
      file), the shell rules above, no `{{model}}`. Update the notice and docs.
- [ ] **Step 4:** `pnpm check` passes. **Step 5:** Commit `docs: describe the gemini agent and its persona`.

### Task 11: Packaged agent spec and criterion-5 harness

**Files:**

- Rewrite: `e2e-desktop/agent.spec.ts`; Modify: `e2e-desktop/packaged.ts` (process tree:
  `resources\node\node.exe`, `powershell.exe`), `e2e-desktop/smoke.spec.ts` (the secret scan
  covers `<userData>\gemini` and `<userData>\tmp`)
- Create: `eval/agent/run-gemini.mjs`; Modify: `eval/agent/README.md` (a "Running on Gemini
  CLI" section; the frozen files and hashes stay untouched)

**Interfaces:**

- Consumes: `startMockGeminiAgent` through `PLANNER_LLM_UPSTREAM` and `PLANNER_EVAL=1` (test hooks
  only); the compiled `desktop/dist/gemini/*` in the harness.
- Produces: `node --env-file=.env.local eval/agent/run-gemini.mjs [--runs 3] [--only r01,…]
[--cap-usd 15] [--mock]`.

- [ ] **Step 1: Packaged tests** (a fake key saved through 設定, the mock upstream):
      `the notice gates the agent; then ready, and 交給 AI 代理 leaves one unsent prompt` (the mock
      saw 0 requests); `a turn streams a Traditional reply` (mock `视频` → page `影片`); `a workspace
write runs unasked; GEMINI.md and a write outside the included folders are refused; a Desktop write shows the save card` (checked on disk); `a refused
command never asks and never runs`; `an asked command: 拒絕 does not run it, 允許執行 runs it
and its Chinese output is intact` (marker files); `a .gemini folder in the workspace is
quarantined before the session`; `停止 ends a running Start-Sleep within 3 s and leaves no
powershell.exe`; `a scripted propose_changes shows the planner's banner within one poll` (the
      old timing); `a rejected key shows Gemini API 金鑰無效 after one upstream request`; `after quit
no Electron, server, node or shell process survives`; `a warm open reaches ready, and its quit
leaves nothing`; `the mock saw only the fake key; no key or token is in userData, the Gemini
home, tmp, the workspace or the output` (an allowed `Get-ChildItem env:` dump included).
- [ ] **Step 2:** `pnpm desktop:package && pnpm test:desktop` → all pass.
- [ ] **Step 3: Harness.** `load-seed.mjs` into a fresh DB under
      `.superpowers/eval-agent/<stamp>/`; `next start` with `PLANNER_EVAL=1`, `PLANNER_FAKE_NOW` =
      the seed's `now`, `PLANNER_DB_PATH`, `PLANNER_MCP_TOKEN`, `PLANNER_PROXY_TOKEN` and
      `GEMINI_API_KEY`; a front on `/mcp` logging each `tools/call` as `{t, session, name,
arguments, result}`; per run a fresh Gemini CLI from `buildGeminiLaunch` and
      `writeGeminiHome` (temp userData) with the shipped persona, the gateway at the server's
      `/llm`, one session and one prompt, `decidePermission` with every ask answered 拒絕. Score with
      `check.mjs` (frozen files copied to a temp dir, `reference-stub.mjs` as `planner-mcp.mjs`),
      frozen and r01-corrected. Spend from `ai_usage` rows at US$3 input, US$0.30 cached, US$15
      output per 1M tokens (estimate), stopping at the cap. Print each run and `gate: N/10 requests
pass on ≥ 2 of 3 runs → PASS|FAIL`.
- [ ] **Step 4:** `node eval/agent/run-gemini.mjs --mock --runs 1 --only r01` runs end to end
      at US$0 (the mock scripted to call `propose_changes`) and prints the gate line.
- [ ] **Step 5:** Commit `test: cover the gemini agent end to end and add its eval harness`.

### Task 12: Acceptance

- [ ] **Step 1:** `pnpm check`, `pnpm test:e2e`, `pnpm desktop:gemini-contract`,
      `pnpm desktop:package`, `pnpm test:desktop`; paste the real summaries. Walk through AI 代理 in
      the packaged app (notice, chat, ask card, refusals, errors, restart): every string matches the
      copy table (criterion 6).
- [ ] **Step 2: Live gate (run early; see Order and budget).** Run the harness with `--runs 2
--cap-usd 4.5` on the paid key, then `--only <requests split 1–1>` for a third run within the
      same cap. Record gate, passes per request, median turn time and tokens, spend and
      Simplified characters in ADR 0001 "Evidence" and `eval/agent/README.md`. Below 8/10: stop and
      report; the fallback (our own loop on `@google/genai`) is a new plan.
- [ ] **Step 3:** `verify` skill, then one `code-reviewer` subagent on the whole branch against
      this plan and ADR 0001; fix findings and repeat Step 1.
- [ ] **Step 4:** Commit `docs: record the gemini agent acceptance`; with the owner's OK merge
      `feat/gemini` into `main` with `--no-ff`, then delete both plans (CLAUDE.md workflow).
