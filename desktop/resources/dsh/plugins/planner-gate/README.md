# planner-gate

The dsh host plugin that makes the embedded agent ask the student before it runs a shell
command or writes outside the workspace. It is the only approval enforcer: when the approval
host is missing, slow or erroring, the call is refused. Plan: `docs/superpowers/plans/2026-11-09-agent-tab.md`
(Task 3, Global Constraints G2 and G5); dsh contracts: `.superpowers/spike/dsh-integration/report.md`
§1, §3 and §6.

The overlay (Task 5) inserts it as a local plugin row; its own `package.json` stops dsh's
compatibility walk here.

## Config

| Field           | Source                   | Meaning                                                       |
| --------------- | ------------------------ | ------------------------------------------------------------- |
| `hostUrl`       | `PLANNER_HOST_URL`       | Approval host base URL; the plugin POSTs `/hello`, `/approve` |
| `hostToken`     | `PLANNER_HOST_TOKEN`     | Bearer token for the host                                     |
| `workspaceDir`  | `PLANNER_WORKSPACE`      | The student's workspace; writes inside it run without asking  |
| `protectedDirs` | `PLANNER_PROTECTED_DIRS` | JSON array of absolute paths (array or JSON string)           |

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

- `POST {hostUrl}/hello` with `{ type: "hello", version }` once at apply.
- `POST {hostUrl}/approve` with `{ sessionId, toolName, callId, args, truncated, kind, protected }`,
  `kind` being `ask`, `ask-no-session` or `escalation`. Strings in `args` longer than 8 KB are
  cut (`truncated: true`). The student never approves what they cannot see, so the plugin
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
