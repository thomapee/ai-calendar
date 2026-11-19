# AI日曆

A Windows desktop planner for Taiwanese university students: a weekly calendar the student
arranges themself, AI that turns announcements, LINE messages and screenshots into 事項 and
splits work into 步驟, and an embedded AI 代理 that does coursework and proposes calendar
changes the student applies. Single user, local only.

Next.js 16, React 19, TypeScript and Tailwind CSS 4 in an Electron shell with SQLite.

## Docs

- [docs/product.md](docs/product.md): what the product does and the rules it follows
- [docs/architecture.md](docs/architecture.md): how it is built and the decisions in force
- [docs/glossary.md](docs/glossary.md): the UI terms and their code names
- [docs/desktop.md](docs/desktop.md): the desktop shell, packaging and the agent runtime
- [CLAUDE.md](CLAUDE.md): working rules and every command

## Requirements

- Node.js 24 (see `.nvmrc`)
- pnpm 12 (`npm install -g pnpm@12`)
- Windows 10/11 for the desktop shell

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

The same checks run in the git hooks (`lefthook.yml`) and the Claude Code Stop hook.

## Project layout

```
src/app/            routes, layouts, server actions, route handlers (/mcp, /llm, /api)
src/components/     UI components (with co-located *.test.tsx)
src/lib/            pure shared logic
src/server/         server-only domain code (db, planner, AI, calendar, MCP, previews)
desktop/            Electron shell, packaging scripts, agent runtime resources
drizzle/            SQLite migrations
e2e/                Playwright specs for the web app
e2e-desktop/        Playwright specs for the packaged desktop app
eval/               fixed inputs and labels for the live AI evals
docs/               product, architecture, glossary, desktop
.claude/            Claude Code settings, hooks, skills and agents
```
