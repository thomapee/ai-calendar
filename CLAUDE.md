# webapp

Full-stack web app: Next.js 16 (App Router, Cache Components) + React 19 + TypeScript strict +
Tailwind CSS 4, managed with **pnpm** (never npm or yarn). Product scope is not defined yet;
stack decisions and their reasons live in `docs/adr/`.

@AGENTS.md

## Commands

- Install: `pnpm install` (also installs git hooks via lefthook)
- Dev server: `pnpm dev` (http://localhost:3000)
- Full gate: `pnpm check` (lint + format check + typecheck + unit tests)
- Unit tests: `pnpm test` (single file: `pnpm exec vitest run src/app/page.test.tsx`)
- E2E: `pnpm test:e2e` (Playwright, starts its own server on port 3100)
- Build: `pnpm build`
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
