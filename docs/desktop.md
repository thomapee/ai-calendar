# Desktop shell (Windows only)

- `pnpm desktop:dev`: Electron against `PLANNER_DEV_URL` (run `pnpm dev` first). A key saved
  there stays in Electron and does not reach the separate `pnpm dev` server. It skips the
  Electron-binary check that `desktop:package` runs. AI 代理 (the agent tab) cannot start under
  `PLANNER_DEV_URL`, because there is no server handle; for the agent use the packaged-style
  run below or `pnpm test:desktop`.
- Packaged-style local run (Electron starts the staged server itself):
  `pnpm build && pnpm desktop:stage-server && pnpm desktop:stage-gemini &&
pnpm desktop:fetch-node && PLANNER_DESKTOP_PROD=1 pnpm desktop:dev`.
  Main, server and Gemini CLI output go to `<userData>/logs/main.log`.
- `pnpm desktop:package`: check the Electron binary, build, stage the server and Gemini CLI,
  fetch Node, compile the shell and write the NSIS installer and `win-unpacked` to
  `desktop/release/`.
- `pnpm desktop:stage-gemini`: installs the pinned `@google/gemini-cli` from
  `desktop/gemini-runtime/` (its own manifest and lockfile, frozen) under
  `%LOCALAPPDATA%\student-planner-build\gemini-runtime`, without optional or native deps and
  without install scripts, and copies only its `package.json` and `bundle/` to
  `desktop/build/gemini`. It refuses any version but 0.68.0 and a stage that carries
  `node_modules`.
- `pnpm desktop:fetch-node`: the pinned Node 24 for Gemini CLI, into `desktop/build/node`.
- `pnpm desktop:gemini-contract`: compiles the shell, then runs the staged Gemini CLI on the
  staged Node against the mock Gemini API (`desktop/scripts/mock-gemini-agent.mjs`) and
  `eval/agent/reference-stub.mjs` as the planner MCP server, in a temp `AI日曆 工作區`. It prints
  one line per check and `12/12 checks passed`. Run it after staging, and again on every
  Gemini CLI upgrade; it makes no live model calls.
- `pnpm test:desktop`: Playwright specs of `desktop/release/win-unpacked` (package first): the
  smoke test and AI 代理 end to end (`e2e-desktop/agent.spec.ts`), both on the mock Gemini API
  with a fake key.
- Criterion 5 (live, paid key): `node --env-file=.env.local eval/agent/run-gemini.mjs` (see
  `eval/agent/README.md`); `--mock --runs 1 --only r01` checks the harness at US$0.

## Upgrading Gemini CLI

Change the version in `desktop/gemini-runtime/package.json`, `GEMINI_VERSION` in
`desktop/src/gemini/launch.ts` and `GEMINI_CLI_VERSION` in `stage-gemini-lib.mjs`, delete the
lockfile there, run `pnpm desktop:stage-gemini` (it writes a new lockfile back), then
`pnpm desktop:gemini-contract` and the criterion-5 harness. Ready refuses any other
`agentInfo.version`.

## Test-only switches

These are read only with the desktop test hooks (`PLANNER_TEST=1` and the Node inspector, which
the shipped exe's fuses switch off): `PLANNER_USER_DATA`, `PLANNER_DOCUMENTS`,
`PLANNER_DESKTOP`, `PLANNER_DOWNLOADS` (folders), `PLANNER_KEY_CHECK_URL` (the key check on
save), and, passed to the server, `PLANNER_LLM_UPSTREAM`, `PLANNER_FAKE_NOW` and
`PLANNER_EVAL`.

## Gotchas

- pnpm may install `electron` without its binary; `desktop:package` then stops with a message.
  Fix it with `node node_modules/electron/install.js`.
- No Windows Developer Mode is needed: staging copies real files instead of symlinks, and the
  exe keeps Electron's version info because editing it needs the symlinked winCodeSign tools.
- PowerShell 7 on a dev machine is kept off the agent's PATH, like on a student's machine; the
  contract and the specs test Windows PowerShell 5.1.
