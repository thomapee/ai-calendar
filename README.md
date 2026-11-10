# Student Planner (學習排程)

Windows desktop planner for Taiwanese university students: a weekly timetable, AI capture and
splitting of work, and an embedded agent. Next.js 16, React 19, TypeScript and Tailwind CSS 4
in an Electron shell with SQLite. Product spec:
[docs/superpowers/specs/2026-11-04-student-planner-design.md](docs/superpowers/specs/2026-11-04-student-planner-design.md);
decisions: [docs/adr/](docs/adr/). Commands, including the desktop shell, are in
[CLAUDE.md](CLAUDE.md).

## Requirements

- Node.js 24 (see `.nvmrc`)
- pnpm 12 (`npm install -g pnpm@12`)

## Getting started

```bash
pnpm install                          # dependencies + git hooks
pnpm exec playwright install chromium # once, for E2E tests
pnpm dev                              # http://localhost:3000
```

## Quality gate

```bash
pnpm check      # lint, format check, typecheck, unit tests
pnpm build      # production build
pnpm test:e2e   # Playwright end-to-end tests
```

The same gate runs in GitHub Actions (`.github/workflows/ci.yml`), in git hooks
(`lefthook.yml`) and in the Claude Code Stop hook (`.claude/hooks/stop-checks.mjs`).

## Project layout

```
src/app/            routes, layouts, server actions, API route handlers
src/components/     UI components (with co-located *.test.tsx)
src/lib/            pure shared logic
src/server/         server-only domain code (db, planner, AI, calendar, MCP)
desktop/            Electron shell, packaging scripts, dsh agent resources
drizzle/            SQLite migrations
e2e/                Playwright specs for the web app
e2e-desktop/        Playwright specs for the packaged desktop app
eval/               fixed inputs and labels for the live AI evals
docs/adr/           architecture decision records
docs/superpowers/   product specs and implementation plans
.claude/            Claude Code settings, hooks, skills and agents
```

## Claude Code setup

- `CLAUDE.md`: project rules Claude reads every session.
- `.claude/settings.json`: shared permissions, hooks and enabled plugins
  (superpowers, frontend-design, context7, typescript-lsp, andrej-karpathy-skills,
  pr-review-toolkit, claude-md-management).
- `/verify` skill: runs the full gate including build and E2E.
- `code-reviewer` agent: independent read-only review of a diff.
- `product-critic` agent: challenges the product direction at design milestones.
- The typescript-lsp plugin needs `npm install -g typescript-language-server typescript@5`.
