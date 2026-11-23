# Hardening after the external review (plan 7)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix what an external architecture review found that is real, at the layer it belongs
to, and enforce the module rule so the structure stays clean.

**Source:** an external review (pasted by the owner, 2026-11-23), each claim verified against
`main` at `b4884e2` by two read-only agents. Item ids below (1.1, 4.5, …) are the review's.

**Spec:** [vision.md](../vision.md), [architecture.md](../architecture.md) "Modules" (the module
rule), [product.md](../product.md) "Rules". Deleted after the merge.

## Triage

**Fix** (verified true, and a student, the installer or the codebase gains):

| Area                   | Items                                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Data layer             | 1.1 lost updates and raw TypeErrors; 1.2 disk renamed when the data save fails; 1.3 an undone relink moving an outside folder; 1.4 save retry; 2.1/8.2 invalid dates; 5.4 step rename; 5.8 |
| Main process           | 3.7 a failed start leaves an invisible process, quit doesn't wait for the AI to stop; 3.3 abort gaps and ERR_ABORTED; 3.4                                                                  |
| Renderer               | 4.1 the AI panel remounts on 週曆/課程 switch and loses the draft; 4.3; 4.4; EventEditor double submit (4.6); 8.1 (three spots)                                                            |
| Structure, build, size | 5.1 module rule enforced by lint; 5.2; 5.3 (patch schema only); 5.5; 5.7; 7.1; 6.1 renderer-only packages out of app.asar, zod bundled; 6.2 minify                                         |
| Docs                   | every Markdown file: outdated, unused or overweighted text removed or corrected (owner's request)                                                                                          |

**Not fixing** (reason):

- 3.1, 3.2 (read_webpage may reach localhost; PDF HTML may load remote images): the AI already
  runs PowerShell with the student's rights, so these add no new reach.
- 3.5, 4.2: traced, the races cannot happen (state only moves one way; replies precede pushes).
- 6.3, 6.4, 6.6, 6.8: real but microseconds at this data size.
- 6.9 / 8.6: measured, `vmThreads` saves about 3 % and `isolate: false` breaks tests.
- 7.2, 7.3 / 8.5: `composite` backs the project references; test helpers never ship.
- 7.4 / 8.3 wholesale: the hand-written abort helpers tell 已停止 from 逾時; only 3.4 changes.
- 7.5, `senderFrame`, the asar integrity fuse: no threat for a local, single-user, unsigned app.
- 5.6: dev-only label. 5.3 load schema: tightening it could refuse existing `data.json` files.
- Dropped by the owner as too minor: 2.2, 2.3, 3.6, the user-agent string, 4.6 except the
  double submit, 4.7, 5.9, 6.5, 7.6.
- 4.5 (colour pickers flood 復原): moot, the owner removes recolouring altogether (Task D).

## Rulings

- **One rule for changes:** `store.change(fn)` gets the current draft; actions look up, validate
  and compute inside `fn`, throwing `ActionError` (「找不到…」) when the target is gone. Work that
  must happen before (a folder rename) is undone if the change fails. The tool layer's
  `executionMode: "sequential"` stays (it also orders the AI's own steps) but is no longer the
  only guard.
- **Dates:** `z.iso.date()` for input; existing `data.json` files still load (load schema
  unchanged, a migration test with an impossible date proves nothing crashes).
- **One AI panel:** App renders the page and the panel side by side in one layout, so switching
  pages never remounts the panel.
- **Module rule:** every module folder has an `index.ts`; ESLint `no-restricted-imports` forbids
  reaching into another module's files. `src/shared/` stays a flat set of files, imported
  directly (documented as the exception). Test files may import internals.
- **Packaging:** renderer-only packages move to `devDependencies` (Vite bundles them); zod is
  bundled into main. No package is added or removed. `pnpm package:check` must still pass.

## Review focus

1. A student and the AI changing the same 作業 at once; the AI deleting what the student edits.
2. Switching 週曆/課程 while the AI streams: the reply, the draft and the scroll survive.
3. An existing `data.json` (from 0.1.0) loads unchanged after the schema and module changes.
4. The packaged app after the dependency move: Pi loads, Python runs, Markdown renders.
5. 停止 during read_webpage / export_pdf / web_search: stops at once, no window left behind.

---

### Task A: Data layer (main/store, main/actions, main/courses, shared/schema)

- [ ] 1.1: `change(fn)` contract as ruled; every action reads inside `fn`; the `find(...)!` sites
      become `ActionError`. Tests: a change queued behind another sees its result; editing a 作業
      deleted meanwhile gives 「找不到作業」.
- [ ] 1.2: rename back when the change after a folder rename fails. Test with a failing store.
- [ ] 1.3: `syncFolders` never uses an absolute (relinked) path as a rename source. Test.
- [ ] 1.4: `writeAtomic` retries EPERM/EBUSY/EACCES a few times and removes its temp file on
      failure; `keys.ts` uses the same helper. Tests with an injected rename.
- [ ] 2.1/8.2: input `dateSchema` = `z.iso.date()`; 5.4 step rename renames its
      scheduled 行程; 5.8 `updateEvent` returns the new event id and `change.ts` uses it.
- [ ] Commit `fix: make every change read the data it changes`.

### Task B: Main process lifecycle and the browser tools

- [ ] 3.7: `start()` failure shows an error dialog (Chinese) and exits; `second-instance` and the
      single-instance lock set before `whenReady`; `before-quit` waits for `agent.dispose()` once
      (re-entry flag), then quits.
- [ ] 3.3: check `signal.aborted` after the session-clearing awaits; ignore `did-fail-load` -3.
      3.4: `realUrl` uses `AbortSignal.any([outer, AbortSignal.timeout(5000)])`. Tests where pure.
- [ ] Commit `fix: start, quit and stop cleanly`.

### Task C: Renderer

- [ ] 4.1: App's layout renders `{page}{aiPanel}` once; pages stop taking `aiPanel`. Test: switch
      pages with a draft typed; the draft is still there.
- [ ] 4.3: `useFiles` seeds `running` from `agentView()`, guards stale replies, and depends on a
      stable `onError`; App's message callback is stable.
- [ ] 4.4: failed blur saves restore the field (AssignmentDetail, StepList); the system prompt
      draft is cleared only after a successful save.
- [ ] 4.6 (part): EventEditor ignores submit while busy (Enter twice must not add two 行程).
- [ ] 8.1: `useEffectEvent` replaces the ref-sync effects in App and AgentPanel (not the drag
      handlers, which need refs).
- [ ] Commit `fix: keep the ai panel and forms steady`.

### Task D: Structure, build and size (after A–C)

- [ ] 5.1: `index.ts` for `main/ipc`, renderer `courses`, `settings`, `ui`, `week`; imports go
      through them; `parse` exported from `actions`; ESLint `no-restricted-imports` enforces it
      (shared exempt, tests exempt). 5.7: one home each for weekday names, `dueLabel`,
      `LAST_MINUTE`, `DEFAULT_STEP_MINUTES`, the palette, the absolute-path check. 7.1 delete
      `CHANNELS`. 5.3 patch schema uses `providerSchema`. 5.5 教材 read-only set recursively on
      add and on sync, not on every list. 5.2 `relinkFolder` validates before the dialog.
- [ ] Remove recolouring completely (owner, 2026-11-23): no colour input for 課程 or 類別 in the
      UI; `color` leaves the add/update inputs of courses and categories in actions, schema, Api,
      IPC and the AI tools (`add_course`/`update_course` descriptions and params). Colours stay
      in the data and on the week: a new 課程 or 類別 gets the next colour from the one shared
      palette (the first one not in use, cycling), existing colours are kept. Tests.
- [ ] 6.1/6.2: renderer-only packages to `devDependencies`, zod bundled
      (`externalizeDeps.exclude`), renderer `minify: true`; measure app.asar and the installer
      before/after.
- [ ] Commit `refactor: enforce module boundaries and slim the package`.

### Task E: Docs (after D)

- [ ] Every Markdown file in the repo except `vision.md` (owner-only): README, CLAUDE.md,
      product.md, architecture.md, install.zh-TW.md. Remove what is outdated (e.g. the
      calendar's location, the old-code and repository-history sections), unused, or given more
      weight than it deserves; correct what drifted; add the module rule's lint and the
      `shared/` exception. Keep each file to what a reader of it needs.
- [ ] Commit `docs: prune and correct the docs`.

### Final

- [ ] Whole-branch review; fixes test-first. `pnpm package`, `pnpm package:check`, install over
      a copy of a 0.1.0 `data.json` and check it loads. Merge on the owner's word.
