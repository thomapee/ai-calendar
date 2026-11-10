# ADR 0002: Desktop shell, local data and AI runtime

- Status: accepted; packaging consequences amended by
  [ADR 0006](0006-desktop-shell-implementation.md)
- Date: 2026-11-04
- Amends: [ADR 0001](0001-web-stack-and-tooling.md) (its "Deferred: Database" note)
- Context document: [Student Planner MVP design](../superpowers/specs/2026-11-04-student-planner-design.md)

## Context

The product is a single-user, local-first planner for university students on Windows: the
student arranges their own week, while AI captures obligations, splits work and runs an agent
that can propose (never apply) calendar changes. Phase 1 is a closed trial; each
user brings their own model API key. Research on 2026-11-04 covered Electron integration with
Next.js 16, DeepSeek Harness (dsh) and DeepSeek-V4.1-Flash-1017.

## Decisions

1. **Electron desktop app** (electron 45, electron-builder 26, unsigned NSIS installer).
   Chosen over Tauri (would need a bundled Node runtime and a Rust shell for a TypeScript-only
   team) and over a local web app/PWA (no local file access, weaker desktop integration).
2. **Next.js runs as a standalone server inside an Electron `utilityProcess`**, bound to
   127.0.0.1 on a random port, gated by a per-launch token header checked in `proxy.ts`.
   Static export is not an option: it is incompatible with `cacheComponents` and drops server
   actions and route handlers.
3. **SQLite via better-sqlite3 13 + Drizzle ORM 0.45**, file in the Electron `userData`
   directory, WAL mode, migrations at server start, file backup before each migration. This
   replaces ADR 0001's tentative Postgres/PGlite plan; there is no server database.
4. **API key in Electron `safeStorage`** (async API, DPAPI on Windows), passed to the server
   process over a MessagePort; never in the renderer, argv, env vars or logs. dsh (which has
   shell and network access) never sees it: it calls a local model proxy in the Next server
   with a per-launch proxy token, and the proxy adds the real key.
5. **Single-shot AI calls (quick capture, split) go through the Vercel AI SDK** (superseded in
   part by ADR 0004: thin fetch client) with the
   DeepSeek provider (`deepseek-flash`); JSON validated with zod; output normalised to
   Traditional Chinese with OpenCC. They stay outside dsh for latency.
6. **The agent is DeepSeek Harness (dsh) with its own web UI embedded** (`dsh --profile web` as
   a child process on a bundled Node 24 runtime, shown in a `WebContentsView`). The owner wants
   a Claude-Code-like agent, so dsh's built-in file, shell, web and subagent tools stay on under
   `workspace-write` sandboxing with one-shot approvals. Our planner tools reach it as an HTTP
   MCP server. Rejected: building our own panel over ACP (no token streaming, no diff/terminal/
   todo data on the wire, ~2x the effort) and DeepSeek Desktop's in-host model (private
   unpublished packages, needs the RunAsNode fuse).
7. **The student places time; the AI never does.** Code computes free time and validates
   placements; the agent can only create drafts and change previews, applied from our UI.

## Consequences

- Installer is large (~100 MB+) and shows a SmartScreen "unknown publisher" warning until code
  signing is affordable; acceptable for a closed trial.
- (Superseded by ADR 0006: no Developer Mode is needed, staging copies real files.) Windows
  build needs Developer Mode (standalone output uses symlinks) and a clean-location
  install test; `electron` must be added to pnpm `allowBuilds`.
- better-sqlite3's N-API binary under Electron 45 is unverified; smoke-tested in the first
  desktop milestone with `@electron/rebuild` as fallback. (ADR 0006: the prebuilt binary loads
  unchanged; no rebuild.)
- dsh is a developer preview (every release rc/alpha, public issue tracker disabled, ~686
  packages with native addons). It is pinned, shipped pre-installed and upgraded only behind a
  contract test. Its Windows sandbox restricts writes only; reads and network are open, which
  the app discloses before the agent is first used.
- dsh's UI ships English and Simplified Chinese only; we maintain a zh-TW language pack.
