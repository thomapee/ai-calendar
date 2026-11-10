# planner-gate

The dsh host plugin that makes the embedded agent ask the student before it runs a shell
command, writes outside the workspace, or writes a file dsh loads as instructions or skills. It
is the only approval enforcer: when the approval host is missing, slow or erroring, the call is
refused. Plan: `docs/superpowers/plans/2026-11-09-agent-tab.md`
(Task 3, Global Constraints G2 and G5); dsh contracts: `.superpowers/spike/dsh-integration/report.md`
§1, §3 and §6.

The overlay (Task 5) inserts it as a local plugin row; its own `package.json` stops dsh's
compatibility walk here.

## Config

| Field           | Source                   | Meaning                                                                               |
| --------------- | ------------------------ | ------------------------------------------------------------------------------------- |
| `hostUrl`       | `PLANNER_HOST_URL`       | Approval host base URL; the plugin POSTs `/hello`, `/approve`                         |
| `hostToken`     | `PLANNER_HOST_TOKEN`     | Bearer token for the host                                                             |
| `workspaceDir`  | `PLANNER_WORKSPACE`      | The student's workspace; writes inside it run without asking (except the files below) |
| `protectedDirs` | `PLANNER_PROTECTED_DIRS` | JSON array of absolute paths (array or JSON string)                                   |

The desktop app protects its userData, the dsh home, and the gate's own code and config: the
dsh-config folder (overlay, home seed, `plugins/planner-gate`, `plugins/planner-ui`), the staged
dsh and its `node.exe` folder, and in packaged builds all of `process.resourcesPath`
(`desktop/src/dsh/paths.ts`). A write there is marked protected (⚠) and never offers a session
allow. The shell-command check also matches each folder's bare name, so a command that names
`node` or `dsh` carries the warning too; commands ask anyway.

Config is read once at `apply`; then `PLANNER_HOST_TOKEN` and `DEEPSEEK_API_KEY` are removed
from `process.env`. An invalid `protectedDirs` treats every target outside the workspace as
protected.

## Host contract

- `POST {hostUrl}/hello` with `{ type: "hello", version, instance }` once, at the end of `apply`
  after every handler is registered, so a hello means the gate is fully loaded.
- `POST {hostUrl}/approve` with
  `{ sessionId, toolName, callId, args, truncated, kind, protected, instructions }`, `kind`
  being `ask`, `ask-no-session` or `escalation`; `instructions` marks a write to a file dsh
  loads (below). Strings in `args` longer than 8 KB are cut (`truncated: true`). The student never approves what they cannot see, so the plugin
  rejects without asking when the body would still exceed 60 KB, when a command tool's
  arguments were cut, or when its own ask has lost its record.
- The host answers `{ outcome: "allowed-once" | "allow-session" | "rejected" }`. `allow-session`
  counts only for `kind: "ask"`; any other answer is a rejection. Errors and the 10-minute
  timeout refuse the call.

## Write targets

A write's target is resolved the way dsh's local filesystem resolves it: only a leading `~`
expanded, `path.resolve(cwd, p)` against the session's working directory, then the
`realpathSync.native` of the nearest existing ancestor (junctions, 8.3 names, `\\?\`,
`GLOBALROOT` and `Volume{}` spellings canonicalize there). The `%VAR%` / `$env:VAR` expansion
is an extra candidate: outside if any candidate is outside, protected if any is protected. A
target that cannot be placed (a relative path with an unknown working directory, a UNC or
device path realpath leaves as `\\…`, an `apply_patch` the gate cannot parse the way dsh does)
asks without the session option and is marked protected.

## Files dsh loads

A write that lands on a file dsh loads as instructions or skills asks without the session
option, inside the workspace too (`loadsAsInstructions`, `instructions: true` to the host). It is
a narrow carve-out from "writes inside the workspace run without asking": such a file steers
every later session. Ordinary coursework files (`英國文學/大綱.md`) still run unasked. Loaders,
in the staged dsh 0.2.2-rc.1 (rows in `desktop/resources/dsh/INTERNALS.md`):

| Loader                                                            | What it reads                                                                                                                     | Gate rule                       |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `dsh-agent-instructions/lib/index.js:17-18`                       | candidates `AGENTS.md`, `CLAUDE.md`, `AGENTS.local.md`, `CLAUDE.local.md` (the overlay keeps the defaults)                        | basename, any folder            |
| same, `:646-657`, `:664-677`, `:749`                              | each candidate in every folder from the project root (`.planner-workspace` marker, else the cwd) down to the cwd                  | basename, any folder            |
| same, `:684-690`, `:1127`                                         | each candidate in the folders crossed between the cwd and a file the agent touches                                                | basename, any folder            |
| same, `:168`, `:731`                                              | `AGENTS.md` in the dsh home and the agents home                                                                                   | protected (under userData)      |
| `dsh-skill-filesystem/lib/index.js:161-171`                       | `<project root>\.dsh\skills` and `<project root>\.agents\skills`, the project root being the nearest `.git` ancestor (`:821-828`) | any `.dsh` or `.agents` segment |
| same, `:181-190`                                                  | `skills` in the dsh home and the agents home                                                                                      | protected (under userData)      |
| `dsh-app-boot/lib/index.js:4352-4357`, `:4452-4453`, `:4486-4490` | `.env` in dsh's process cwd (`dsh-cwd` under userData) and the dsh home                                                           | protected (under userData)      |

Matching is by Windows rules: case-insensitive, on every candidate target after resolution (so
an existing file's 8.3 name resolves to its long name), with each segment's `:stream` suffix and
trailing dots and spaces dropped (`AGENTS.md.`, `AGENTS.md::$DATA`, `.dsh.\skills`). Any `.dsh`
or `.agents` segment counts because the skill root moves with the cwd and `.git`. The write
tools are `write`, `edit` and `apply_patch` (Add, Update, Delete and `Move to` paths); dsh 0.2.2
has no rename or move tool, and shell commands always ask. Not covered: the
`creation-recommendations` row writes plugin sources under `<cwd>\.dsh-created-plugins`, but it is
not in the profile this app boots.

## web_fetch

The plugin refuses private literals and names whose `dns.lookup` returns a private address.
DNS lookup errors, redirects and DNS rebinding are left to the proxy
(`src/server/proxy/llm-proxy.ts`), which is the first layer; this check is the second.

## Files

- `index.js`: the plugin (events `tools/pre-execute`, `approval/request`, `tools/result`,
  `llm/stream`).
- `lib/policy.js`, `lib/paths.js`, `lib/private-host.js`, `lib/zh-guard.js`: pure modules,
  tested by the root Vitest config (`*.test.mjs`).
- `vendor/cn2t.js`: OpenCC converter, copied unchanged from `opencc-js@1.4.2`
  `dist/esm/cn2t.js` (SHA-256 `f11354bf1dc5fdc4a53a5cfbf8808fe832bc27640a69d96fb60e547090010214`).
  Refresh it from the root dependency when `opencc-js` is upgraded.
