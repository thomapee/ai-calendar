# Frozen G0 agent set

Copied on 2026-11-08 from `.superpowers/spike/dsh-gate/` (git-ignored spike output, since
deleted; gate G0). The agent passed 30/30 runs against `reference-stub.mjs` with these inputs when scored
with the r01 correction (27/30 as frozen). **Do not edit any file in the table below**; a changed
file would no longer be the set the gate validated.

| file                 | sha256                                                           | source                       |
| -------------------- | ---------------------------------------------------------------- | ---------------------------- |
| `seed.json`          | 35123ca6665fd0f0e76178ca45c8d10c04d9f7c80516281e2b8b2c2fb92dd220 | `seed.json`                  |
| `requests.json`      | 10485375eecc671c8c5716f03df09dadfcde7e358080c41e12bc9a9b352a712b | `requests.json`              |
| `expected.json`      | c55d834bf37eabb4ae64c89d6d1d4ca79d6a8b539c271b88fbb977461f7ec7d8 | `expected.json`              |
| `check.mjs`          | e5200386a1373c293db8f7c4c3b7ac524e4280cd383bde81d0816c9c6e85aa58 | `check.mjs`                  |
| `reference-stub.mjs` | 8429ba4c60e0bef08565b7d886446ac98bb7d986324f80eb7f8dfc28aecd6ab3 | `planner-mcp.mjs`            |
| `persona.md`         | 6a7b7b58c5333091a9c5bb470acf028b31ae085c37b87ee72120f673ecbedb73 | `persona.md` (not in FROZEN) |

The first five hashes equal the values in the spike's `FROZEN.md`. `persona.md` is not listed
there; its hash is that of the copy and of the spike original.

`check.mjs` imports `./planner-mcp.mjs`, the stub's original name. To run it, copy
`reference-stub.mjs` to that name next to it.

The real planner tools in `src/server/mcp/tools/` keep the stub's tool names, input property
names and output field names; `src/server/mcp/g0-seed.ts` loads `seed.json` into a database.

## Running G0 against the real tools

`load-seed.mjs` is not part of the frozen set. It writes `seed.json` into a fresh SQLite file
through the app's own `openDb` (migrations included) and `seedFromG0`, compiling the TypeScript
in memory with Node's `stripTypeScriptTypes`, so no extra tooling is needed:

```sh
node eval/agent/load-seed.mjs .superpowers/g0/planner-g0.db
```

Then start the built server on that file with the clock pinned to the seed's `now`.
`PLANNER_FAKE_NOW` is honoured only outside production or with `PLANNER_EVAL=1` (see
`src/server/clock.ts`); the packaged app never sets either.

```sh
pnpm build
PLANNER_EVAL=1 PLANNER_FAKE_NOW=2026-11-12T14:00:00+08:00 \
  PLANNER_DB_PATH="$PWD/.superpowers/g0/planner-g0.db" PLANNER_MCP_TOKEN=<test token> \
  node node_modules/next/dist/bin/next start -p 3217 -H 127.0.0.1
```

The agent side was the dsh gate spike's harness. It was git-ignored and deleted on 2026-11-19 and
rebuilt for Gemini CLI ([below](#running-on-gemini-cli)). For the record, the 2026-11-08 run used:

- dsh `0.2.2-rc.1`, launched by the native real path of `lib/bin.js`, `DSH_HOME` and the
  workspace, with `--patch <overlay>`. The overlay overrides `preset-standard` with
  `persona.md` as the persona prefix and without `time-context` (the seed's date is fixed),
  turns the session log off, acknowledges the welcome notice and inserts the planner MCP row:

  ```yaml
  - insert:
      - id: mcp-planner
        name: "@deepseek-ai/dsh-mcp-client"
        config:
          serverName: planner
          transport: streamable-http
          url: http://127.0.0.1:8788/mcp
          failOnStartupError: true
          headers:
            Authorization: "Bearer <test token>"
  ```

- The workspace holds an empty `.git` so dsh does not climb into this repo and inject its
  `AGENTS.md` or `CLAUDE.md`.
- A small front proxy on `:8788` forwards to `/mcp` unchanged and logs every `tools/call` with
  the current run's tag in the stub's log format (`{ t, session, name, arguments, result }`),
  which is what `check.mjs` reads.
- The model goes through the spike's key proxy (`node --env-file=.env.local proxy.mjs`, cost cap
  `CAP_USD`); dsh only holds a fake token.
- One fresh session and one turn per run, 3 runs per request. Score each run with `check.mjs`
  (with `reference-stub.mjs` copied to `planner-mcp.mjs`, and `seed.json` next to it) and with
  the r01 correction. The gate passes when at least 8 of 10 requests pass on at
  least 2 of their 3 runs.

## Running on Gemini CLI

`run-gemini.mjs` is not part of the frozen set. It runs the requests through AI 代理's real stack:
`load-seed.mjs` into a fresh database under `.superpowers/eval-agent/<stamp>/` (git-ignored), a
copy of it per run, `next start` with `PLANNER_EVAL=1`, `PLANNER_FAKE_NOW` = the seed's `now`
and the MCP and proxy tokens, a front on `/mcp` that logs each `tools/call` in the stub's
format, and per run a fresh Gemini CLI 0.68.0 from `buildGeminiLaunch` and `writeGeminiHome`
with the shipped persona, settings and policy, the gateway at the server's `/llm`, one session
and one prompt. Permissions go through `decidePermission`, and every ask is answered 拒絕. Each
run is scored with the frozen `check.mjs` (copied to a temp folder with `reference-stub.mjs` as
`planner-mcp.mjs`), as frozen and with the r01 correction; spend is estimated from `ai_usage`
and the run stops at the cap.

```sh
pnpm build && pnpm desktop:stage-gemini && pnpm desktop:fetch-node && pnpm desktop:build
node eval/agent/run-gemini.mjs --mock --runs 1 --only r01     # the harness itself, US$0
node --env-file=.env.local eval/agent/run-gemini.mjs --probe  # 1-token credit check
node --env-file=.env.local eval/agent/run-gemini.mjs --runs 2 --cap-usd 4.5
```

`--out <dir>` reuses a results folder, so a third run of the requests split 1–1 (`--only …`)
counts toward the same gate and cap. It prints each run and
`gate: N/10 requests pass on ≥ 2 of 3 runs → PASS|FAIL`.

Result, 2026-11-20, `gemini-4-neon` on a paid key: **10/10** with the r01 correction (20 of 20
runs; 9/10 as frozen), median turn 54 s (17–109 s), US$0.07–0.19 per turn, 2 Simplified
characters in 20 replies (the reply guard converts them), US$2.61 spent.

Result, 2026-11-21, `gemini-4-hydrogen` on a paid key: **10/10** with the r01 correction (20 of
20 runs; 9/10 as frozen), median turn 33 s, US$0.04–0.10 per turn, 2 Simplified characters in
20 replies, US$1.27 spent. Equal quality, faster and cheaper than Neon, so the agent runs on
Hydrogen ([ADR 0001](../../docs/adr/0001-google-gemini-runtime.md)) and the harness prices it so.

## The r01 correction

Request r01 (「今天好累，剩下的移到週末」) is scored twice, a ruling made before the runs:

- as frozen, which forbids touching a block due tomorrow;
- corrected, which also accepts moving that block to a free slot before its deadline.
