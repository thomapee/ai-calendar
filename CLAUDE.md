# Student Planner (學習排程，暫名)

Windows desktop planner for Taiwanese university students: a weekly timetable the student
arranges themself, AI that captures and splits work, and an embedded DeepSeek Harness agent.
Next.js 16 (App Router, Cache Components) + React 19 + TypeScript strict + Tailwind CSS 4 on
**pnpm** (never npm or yarn); Electron shell and SQLite per ADR 0002.

## Where things are

- Product spec (binding): `docs/superpowers/specs/2026-11-04-student-planner-design.md`
- Implementation plans, one per subsystem: `docs/superpowers/plans/`
- Decisions: `docs/adr/` (new significant decision → new ADR)
- Pure shared logic: `src/lib/`; server-only domain code: `src/server/`; UI: `src/app/`,
  `src/components/`

## Workflow

1. New feature or subsystem: brainstorm → spec (owner approves) → plan in
   `docs/superpowers/plans/` (owner approves) → execute.
2. Execute a plan on its own branch `feat/<plan-name>` with subagent-driven development: one
   implementer subagent per task, a reviewer subagent per task, a final whole-branch review,
   then merge to `main` with `--no-ff`. Scratch artifacts live in `.superpowers/` (ignored).
3. Use the `product-critic` agent at design milestones and after each plan lands.
4. Small fixes: `fix/…` branch, test first, `verify` skill, merge.

@AGENTS.md

## Commands

- Install: `pnpm install` (also installs git hooks via lefthook)
- Dev server: `pnpm dev` (http://localhost:3000)
- Full gate: `pnpm check` (lint + format check + typecheck + unit tests)
- Unit tests: `pnpm test` (single file: `pnpm exec vitest run src/app/page.test.tsx`)
- E2E: `pnpm test:e2e` (Playwright, starts its own server on port 3100)
- Build: `pnpm build`
- Desktop shell (Windows only):
  - `pnpm desktop:dev`: Electron against `PLANNER_DEV_URL` (run `pnpm dev` first). A key saved
    there stays in Electron and does not reach the separate `pnpm dev` server. It skips the
    Electron-binary check that `desktop:package` runs. 隨時問 (the agent tab) cannot start under
    `PLANNER_DEV_URL`, because there is no server handle; for the agent use the packaged-style
    run below or `pnpm test:desktop`.
  - Packaged-style local run (Electron starts the staged server itself):
    `pnpm build && pnpm desktop:stage-server && PLANNER_DESKTOP_PROD=1 pnpm desktop:dev`.
    Main and server output go to `<userData>/logs/main.log`.
  - `pnpm desktop:package`: build, stage the server and dsh, fetch Node, run the internals check,
    compile the shell and write the NSIS installer and `win-unpacked` to `desktop/release/`.
  - `pnpm desktop:stage-dsh` / `pnpm desktop:fetch-node`: stage the pinned dsh into
    `desktop/build/dsh` and its Node into `desktop/build/node` (both run by `desktop:package`).
  - `pnpm desktop:internals`: checks every row of `desktop/resources/dsh/INTERNALS.md` against
    the staged dsh and runs `gen-zh-tw.mjs --check` and `gen-dsh-overlay.mjs --check`; a failure
    stops `desktop:package`. Run it first after a dsh upgrade.
  - `pnpm desktop:contract`: the dsh contract in dev (mock model, `next dev`, staged dsh); needs
    the two staging steps, and no other `next dev` may run.
  - `pnpm test:desktop`: Playwright specs of `desktop/release/win-unpacked` (package first):
    the smoke test and the embedded agent end to end (`e2e-desktop/agent.spec.ts`, mock model).
  - pnpm may install `electron` without its binary; `desktop:package` then stops with a message.
    Fix it with `node node_modules/electron/install.js`.
  - No Windows Developer Mode is needed: staging copies real files instead of symlinks, and the
    exe keeps Electron's version info because editing it needs the symlinked winCodeSign tools.
- Add a dependency: `pnpm add <pkg>` / `pnpm add -D <pkg>`. Ask before adding any, and say why.

## Language rules

- Code, identifiers, comments, commit messages, docs and ADRs: **English**.
- Anything an end user reads (UI copy, metadata, error messages shown in the UI): **Traditional
  Chinese (zh-Hant-TW)**. `<html lang="zh-Hant-TW">` stays set in `src/app/layout.tsx`.
- Replies to the user in chat: Traditional Chinese.

## How to work here

- Follow the `karpathy-guidelines` skill on every code change: surface assumptions, minimum
  code, surgical diffs (every changed line traces to the request), verifiable success criteria.
- Before using a Next.js API, read the matching guide in `node_modules/next/dist/docs/`
  (see AGENTS.md) or query context7; do not rely on memory for Next 16 behavior.
- Server Components by default; add `"use client"` only for interactivity, as low in the tree
  as possible. Never import server-only code or secrets into client modules.
- Validate all input that crosses a trust boundary (route handlers, server actions, forms).
- Tests: unit/component tests sit next to the code as `*.test.ts(x)` (Vitest + Testing
  Library); user flows go in `e2e/*.spec.ts` (Playwright). Bug fixes are test-first: show the
  failing test, then fix.
- Report real command output as evidence; run the `verify` skill before calling work done.
- Record any significant technical decision as a new ADR in `docs/adr/`.

## Git

- Branch per change (`feat/…`, `fix/…`, `chore/…`); do not commit straight to `main`.
- Conventional Commits, enforced by commitlint: `feat: add sign-in form`. One concern each.
- Hooks: pre-commit runs Prettier + ESLint on staged files; pre-push runs typecheck + tests.
  Fix failures, never bypass with `--no-verify`.

## Gotchas

- This is a Windows machine; repo files use LF (`.gitattributes`). Hook scripts are Node
  (`.claude/hooks/*.mjs`) so they need nothing beyond the project toolchain.
- Claude hooks: edits are auto-formatted; the Stop hook runs `lint`, `format:check`,
  `typecheck` and `test` when files were edited, and a failure must be fixed, not bypassed.
- `pnpm-lock.yaml`, `next-env.d.ts` and `.env*` are protected from direct edits.
- pnpm enforces a minimum release age for new packages (supply-chain policy); a freshly
  published version may be refused on purpose.
