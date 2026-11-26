# AI日曆

A Windows app for NCUE students: a calendar with a built-in AI agent that reads course files, helps
finish assignments, and syncs materials and assignments with TronClass. What it must do:
[docs/vision.md](docs/vision.md) and [docs/spec.md](docs/spec.md).

Electron + electron-vite, React, Tailwind, TypeScript. The agent runs on Pi (`@earendil-works/pi-*`)
with Google Gemini.

## Develop

Needs Node 24 and pnpm (version pinned in `package.json`).

```sh
pnpm install
pnpm dev       # run the app
pnpm check     # typecheck, lint, format check, tests
pnpm python    # build the private Python the agent runs code with
pnpm package   # Windows installer in dist/
```
