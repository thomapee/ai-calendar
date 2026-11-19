---
name: verify
description: Run the full quality gate (ESLint, Prettier check, typecheck, unit tests with coverage, production build, Playwright E2E) and report real results. Use before committing, before saying a change is done, or when asked to verify a change.
allowed-tools: Bash(pnpm *), Bash(git diff *), Bash(git status *)
---

# Verify the current change

Changed files right now:
!`git status --short`

1. Run each gate in order and keep its real output:
   - `pnpm lint`
   - `pnpm format:check`
   - `pnpm typecheck`
   - `pnpm test:coverage`
   - `pnpm build`
   - `pnpm test:e2e` (starts its own dev server on port 3100)
2. If the change touches UI, also look at it: start the dev server with the `run` skill or
   the browser pane and check the affected page renders at a desktop window size, and that
   the copy uses `docs/glossary.md` terms.
3. If the change touches `desktop/` or packaging, also run `pnpm desktop:package` and
   `pnpm test:desktop` (see `docs/desktop.md`); if you cannot, say so.
4. Report a short table: gate, pass/fail, and the key line of output. Quote failures
   verbatim. If a gate fails, say so plainly and propose the fix; do not call the change
   verified.
