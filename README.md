# webapp

Full-stack web app built with Next.js 16, React 19, TypeScript and Tailwind CSS 4.
Stack decisions: [docs/adr/0001-web-stack-and-tooling.md](docs/adr/0001-web-stack-and-tooling.md).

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
src/app/            routes, layouts, API route handlers (with co-located *.test.tsx)
e2e/                Playwright specs
docs/adr/           architecture decision records
.claude/            Claude Code settings, hooks, skills and agents
```

## Claude Code setup

- `CLAUDE.md`: project rules Claude reads every session.
- `.claude/settings.json`: shared permissions, hooks and enabled plugins
  (superpowers, frontend-design, context7, typescript-lsp, andrej-karpathy-skills,
  pr-review-toolkit, claude-md-management).
- `/verify` skill: runs the full gate including build and E2E.
- `code-reviewer` agent: independent read-only review of a diff.
- The typescript-lsp plugin needs `npm install -g typescript-language-server typescript@5`.
