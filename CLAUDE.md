# AI日曆

Windows desktop calendar for Taiwanese university students: a weekly calendar the student
arranges themself, AI that turns pasted messages into work and splits it into steps, and an
embedded agent (AI 代理). Next.js 16 (App Router, Cache Components), React 19, TypeScript
strict, Tailwind CSS 4, SQLite (Drizzle), Electron shell. **pnpm** only. Local git only (no
remote).

## Where things are

- `docs/product.md`: what the product does (binding). `docs/architecture.md`: how it is built
  and the decisions in force. `docs/glossary.md`: the only allowed terms (binding for UI copy).
  `docs/desktop.md`: desktop shell commands.
- `docs/adr/`: one file per new significant decision. `docs/plans/`: active plans only. Both
  are created with their first file.
- Code: pure shared logic in `src/lib/`; server-only domain code in `src/server/`; UI in
  `src/app/`, `src/components/`; Electron in `desktop/`.

## Workflow

1. Feature: brainstorm → plan in `docs/plans/` (owner approves) → branch `feat/<name>` →
   implement (subagents welcome) → one whole-branch review with the `code-reviewer` agent →
   `verify` skill → merge to `main` with `--no-ff` → update `docs/product.md` and
   `docs/architecture.md`, delete the plan.
2. Fix: `fix/<name>` branch, failing test first, `verify`, merge.
3. `product-critic` once per new plan, before the owner approves it.
4. Ask the owner only what is theirs to decide (product, naming, privacy, spending); decide
   technical matters yourself and record significant ones as an ADR.
5. Scratch files go in `.superpowers/` (ignored); delete them when the work merges.

Skill overrides (these rules win over the superpowers defaults):

- `brainstorming`: the design is an edit to `docs/product.md` (and `docs/architecture.md`) on
  the feature branch, not a file in `docs/superpowers/specs/`.
- `writing-plans`: save to `docs/plans/<name>.md`, not `docs/superpowers/plans/`.
- Execute with `executing-plans` (one final review). Large independent tasks may go to
  subagents, but without a reviewer per task; skip `subagent-driven-development`'s task reviews.
- No worktrees: work on a branch in this checkout. Use one only for parallel sessions, and
  remove it when its branch merges.
- Reviews use the project's `code-reviewer` agent.

@AGENTS.md

## Commands

- `pnpm install` (also installs git hooks), `pnpm dev` (http://localhost:3000)
- `pnpm check`: lint, format check, typecheck, unit tests. `pnpm build`. `pnpm test:e2e`
  (Playwright, own server on port 3100). Single test file: `pnpm exec vitest run <path>`.
- `pnpm eval`: live AI evals (needs a key in `.env.local`).
- Desktop: see `docs/desktop.md`.
- Add a dependency: ask the owner first and say why.

## Rules

- Language: code, comments, commits and docs in English. Everything a student reads in
  Traditional Chinese (zh-Hant-TW), using `docs/glossary.md` terms. Chat replies to the owner
  in Traditional Chinese.
- Follow the `karpathy-guidelines` skill: surface assumptions, minimum code, surgical diffs.
- Next 16 differs from memory: read `node_modules/next/dist/docs/` before using an API.
- Server Components by default; `"use client"` only for interactivity, low in the tree. No
  server-only code or secrets in client modules. Validate every input that crosses a trust
  boundary.
- Tests sit next to the code as `*.test.ts(x)` (Vitest + Testing Library); user flows in
  `e2e/*.spec.ts`. Report real command output as evidence.
- Git: branch per change (`feat/`, `fix/`, `chore/`), never commit to `main` directly.
  Conventional Commits (commitlint), one concern each. Never `--no-verify`.

## Gotchas

- Windows machine; repo files are LF. Hooks are Node scripts in `.claude/hooks/`.
- Edits are auto-formatted and lint-fixed; the Stop hook runs `lint`, `typecheck` and `test`
  after a turn with edits, and a failure must be fixed.
- `pnpm-lock.yaml`, `next-env.d.ts` and `.env*` are protected from direct edits.
- pnpm refuses freshly published versions (minimum release age) on purpose.
