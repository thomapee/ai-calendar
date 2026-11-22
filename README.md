# AI日曆

Windows desktop app for Taiwanese university students: a weekly calendar for classes, clubs,
work and anything else, courses with materials and assignments, and an AI agent that edits files
and runs programs. Electron + React + TypeScript, pnpm only.

Requires Node.js 24 (see `.nvmrc`).

```
pnpm install
pnpm dev
```

`pnpm package` builds the Windows installer in `dist/`; `pnpm package:check` checks the packaged
app.

Docs: [vision](docs/vision.md), [product](docs/product.md), [architecture](docs/architecture.md),
[install guide](docs/install.zh-TW.md) (for students).
