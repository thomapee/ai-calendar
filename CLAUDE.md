# AI日曆

Windows desktop app for Taiwanese university students: a weekly calendar for classes, clubs,
work and anything else, courses with materials and assignments, and an AI agent that edits files
and runs programs. Electron + React + TypeScript, pnpm only.

- The owner's core needs: `docs/vision.md` (only the owner changes it, by version).
- What it does: `docs/product.md`. How it is built: `docs/architecture.md`.
- Code, comments, commits and docs in English. Everything a student reads, and chat replies to
  the owner, in Traditional Chinese (zh-Hant-TW).
- `pnpm dev` runs the app. `pnpm check` runs typecheck, lint, format check and tests.
  One test file: `pnpm exec vitest run <path>`.
- Modules are used only through their `index.ts` (lint enforces it; `src/shared/` is flat files).
  Tests sit next to the code as `*.test.ts(x)`.
- One branch per change, merged into `main`. Ask the owner before adding a dependency.
- Before merging, run `/code-review` on the branch, and `/security-review` too when it touches
  `src/main/`, `src/preload/` or the agent's tools.
- When reporting work done, give the commands you ran and their real output.
- If the same fix fails twice, stop and look for the root cause before trying again.
