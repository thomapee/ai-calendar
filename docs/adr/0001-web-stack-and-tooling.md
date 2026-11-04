# ADR 0001: Web stack and tooling

- Status: accepted
- Date: 2026-11-04

## Context

The project restarts as a full-stack web app on a Windows machine without Docker. The product
is not defined yet, so the baseline must be general, low on clutter, and enforce quality from
the first commit. The previous Python `todo-cli` reference project was removed; its Claude Code
workflow ideas (CLAUDE.md, protect/format/stop hooks, `verify` skill, reviewer agent, CI) carry
over, rewritten for Node.

## Decision

| Concern         | Choice                                                      | Why                                                                                                  |
| --------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Runtime         | Node.js 24 LTS (`.nvmrc`)                                   | Current LTS, already installed.                                                                      |
| Package manager | pnpm 12                                                     | Fast, strict dependency graph, built-in supply-chain policies (build-script allowlist, release age). |
| Framework       | Next.js 16, App Router, Cache Components                    | One codebase for UI, API routes and server actions; default of `create-next-app`.                    |
| Language        | TypeScript 5.9, strict + `noUncheckedIndexedAccess`         | TS 7 (native) is out, but Next and typescript-eslint target 5.x today.                               |
| Styling         | Tailwind CSS 4                                              | Framework default; no runtime CSS cost.                                                              |
| Lint / format   | ESLint 9 (next + typescript-eslint type-checked) + Prettier | Type-aware rules (floating promises, exhaustive switch) that Biome does not yet match.               |
| Unit tests      | Vitest 5 + Testing Library + jsdom                          | Fast, ESM-native, Jest-compatible API.                                                               |
| E2E tests       | Playwright (Chromium)                                       | Real browser, runs against dev locally and the production build in CI.                               |
| Git hooks       | lefthook + commitlint (Conventional Commits)                | Single Go binary, cross-platform, no shell assumptions.                                              |
| CI              | GitHub Actions: check job, then e2e job                     | Ready for when a remote exists; mirrors `pnpm check`.                                                |

UI copy is Traditional Chinese (`zh-Hant-TW`); everything else in the repo is English.

## Deferred (decide with the first feature that needs it)

- **Database**: lean towards Drizzle ORM with PostgreSQL in production and PGlite (in-process
  Postgres) for local dev and tests, which avoids needing Docker on this machine.
- **Auth**, **env validation** (zod schema over `process.env`), **i18n library** (only if a
  second locale appears), **deployment target**.

## Consequences

- `pnpm check` and the Claude Stop hook are the same gate, so local, agent and CI results agree.
- Adding a dependency is a deliberate act (permission prompt, pnpm release-age policy).
