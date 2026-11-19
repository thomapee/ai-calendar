# Desktop shell (Windows only)

- `pnpm desktop:dev`: Electron against `PLANNER_DEV_URL` (run `pnpm dev` first). A key saved
  there stays in Electron and does not reach the separate `pnpm dev` server. It skips the
  Electron-binary check that `desktop:package` runs. AI 代理 (the agent tab) cannot start under
  `PLANNER_DEV_URL`, because there is no server handle; for the agent use the packaged-style
  run below or `pnpm test:desktop`.
- Packaged-style local run (Electron starts the staged server itself):
  `pnpm build && pnpm desktop:stage-server && PLANNER_DESKTOP_PROD=1 pnpm desktop:dev`.
  Main and server output go to `<userData>/logs/main.log`.
- `pnpm desktop:package`: build, stage the server and dsh, fetch Node, run the internals check,
  compile the shell and write the NSIS installer and `win-unpacked` to `desktop/release/`.
- `pnpm desktop:stage-dsh` / `pnpm desktop:fetch-node`: stage the pinned dsh into
  `desktop/build/dsh` and its Node into `desktop/build/node` (both run by `desktop:package`).
- `pnpm desktop:internals`: checks every row of `desktop/resources/dsh/INTERNALS.md` against the
  staged dsh and runs `gen-zh-tw.mjs --check` and `gen-dsh-overlay.mjs --check`; a failure stops
  `desktop:package`. Run it first after a dsh upgrade.
- `pnpm desktop:contract`: the dsh contract in dev (mock model, `next dev`, staged dsh); needs the
  two staging steps, and no other `next dev` may run.
- `pnpm test:desktop`: Playwright specs of `desktop/release/win-unpacked` (package first): the
  smoke test and the embedded agent end to end (`e2e-desktop/agent.spec.ts`, mock model).

## Gotchas

- pnpm may install `electron` without its binary; `desktop:package` then stops with a message.
  Fix it with `node node_modules/electron/install.js`.
- No Windows Developer Mode is needed: staging copies real files instead of symlinks, and the
  exe keeps Electron's version info because editing it needs the symlinked winCodeSign tools.
- The dsh-specific steps (stage-dsh, internals, contract, the zh-TW pack) go away when the agent
  moves to Gemini CLI.
