# ADR 0007: Planner MCP endpoint and calendar previews

- Status: accepted
- Date: 2026-11-08
- Builds on: [ADR 0005](0005-dsh-gate-and-desktop-shell.md) (the G0 tool set) and
  [ADR 0006](0006-desktop-shell-implementation.md) (launch token, Host rule)
- Plan: [agent-tools](../superpowers/plans/2026-11-08-agent-tools.md)

## Context

The embedded agent (dsh) needs to read the student's planner and to propose calendar changes. It
must never change the calendar by itself: the student reviews every proposal. This ADR records the
tool endpoint, the contract the tools keep, and how a proposal becomes a reviewed change.

## Decisions

1. **A hand-rolled, stateless MCP transport at `POST /mcp`.** A Route Handler
   (`src/app/mcp/route.ts`) answers JSON-RPC `initialize`, `ping`, `tools/list` and `tools/call`
   as plain request and response: no SSE stream, no session id, notifications get `202`. The
   official SDK was not used because this plan adds no dependencies. It is not that the SDK could
   not do it: it has a stateless mode (no session id) that would serve the same four methods. It
   would bring a dependency with its own transitive set, and an adapter from the App Router's
   `Request` to its Node-style transport, for about 150 lines of protocol that dsh needs only four
   methods of. If the tools ever need more of MCP (streaming, server requests), switching to the
   SDK is the expected move.
   `protocol.ts` stays small, pure and unit-tested; `tools/list` derives each input schema from the
   tool's zod schema, so there is one definition per tool.
2. **Token and Host rules.** The endpoint exists only when `PLANNER_MCP_TOKEN` is set (otherwise
   `404`) and needs `Authorization: Bearer <token>`, compared in constant time on equal-length
   buffers; a missing or wrong token is `401`. The body is capped at 256 KiB by counting the
   stream, not trusting `Content-Length`. In the desktop app `server-host.ts` generates a fresh
   token per launch, hands it to the server through its allow-listed env and registers it as a
   secret for log redaction. `/mcp` skips the launch-token header (the agent does not have it) but
   keeps the Host rule: only `127.0.0.1:<port>` is served. The smoke test proves the token works
   with the right Bearer, `401` without it, `403` with a foreign Host, and that the token never
   reaches userData, logs or stdout.
3. **G0-stub parity is the tool contract.** The tools return what the frozen G0 evaluation stubs
   returned (`eval/agent`, loaded by `g0-seed.ts`), field for field, so the behaviour dsh was
   gated on is the behaviour it gets. `g0-parity.test.ts` runs the frozen set against the real
   tools. Changing a tool's output shape is a contract change and needs a new gate run.
   The write tools keep the stub's rules too: `stepId: null` means no step, an input error names
   its field (`changes.1.stepId：…`), `complete_step` refuses a step that is not `todo`, and both
   draft tools return `status: "pending-confirmation"`. Messages are in zh-Hant where the stub's
   were English. The deliberate differences are:
   - `propose_changes` takes at most 20 changes; the stub allowed 40. One reviewable proposal
     should fit on the panel (decision 6).
   - Its result is `previewId`, `status`, `conflicts` and `rows`. The stub's `calendarRevision`
     and `changeCount` are not returned: the revision is the planner's own bookkeeping, and
     `rows` carries the count and what the student will see.
   - `complete_step` also returns the `stepId` it completed.
4. **Whole-set validation; agent input errors are not calendar conflicts.** A proposal holds 1–20
   changes (`add`, `move`, `remove`) and is validated as a set before anything is stored. A
   malformed change, an unknown or non-planned block, a closed item, a step of another item, the
   same block twice, an end before the start, or a block crossing midnight rejects the whole set
   with a `ChangeError` that names the change (`第 N 項變更：…`) and is returned to the agent as a
   tool error, so it can fix its own mistake. Nothing is stored. Calendar conflicts are different:
   a change that overlaps a class, commitment, imported event or another planned block, falls
   outside the study window or passes the item deadline is a legitimate proposal the student may
   still want. It is stored and shown with its reasons, and the tool result lists the conflicts so
   the agent can propose again without them or explain why one is unavoidable.
5. **The acknowledgement token is bound to the conflicts shown.** Conflicts are recomputed at
   apply time. The student acknowledges by sending the sha256 of the canonical JSON of the
   conflicts they were shown (`""` when there were none). If the calendar moved since, the hash
   differs; apply then changes nothing, replies with the new conflicts and new token, and the
   panel un-ticks the box. A target that has vanished is reported as a `missing` conflict and its
   change is skipped on apply, never guessed at. The end-to-end spec drives this with real clicks:
   a block is dragged in a second tab after the panel opened, `套用` applies nothing and shows the
   new conflict, and only then a fresh tick applies it. A preview also stores the
   `calendar_revision` it was made at (`base_revision`), but apply does not trust it: every apply
   re-validates the whole set against the calendar as it is now.
6. **One pending preview; the next replaces it.** There is at most one `pending` preview. A new
   proposal marks the old one `stale` in the same transaction, so a student never has to choose
   between two proposals, and an old tab cannot apply a proposal the agent has withdrawn
   (`這份變更已被新的提議取代`). Creating a preview never touches the calendar or its revision;
   applying does, in one transaction, and bumps `calendar_revision` once.
7. **"Adjust" means asking the agent again.** The panel has `套用`, `取消` and a hint to tell the
   agent what to change. There is no row editing: a second editor for the same blocks would
   duplicate the grid's rules. Because the next proposal replaces this one, "adjust" costs the
   student one sentence. The panel also has `稍後再看`, which closes the panel and leaves the
   proposal pending so the banner stays; the spec lists only apply and cancel, and without it
   the only ways out of the panel would discard the proposal. The owner approved keeping it
   (2026-11-09). If apply or cancel finds the proposal already replaced or decided, the panel
   re-renders the page, which says why and shows the newer proposal's banner.
8. **Ghosts on the grid.** An open preview is drawn on the week grid itself, so the student judges it
   against the real week rather than a list. A ghost sits where a block would appear (an added
   block, the new place of a moved one). Blocks the proposal touches are marked in place: a removed
   block shows 刪除 with a line through its title, and a moved block shows 移動前 where it stands
   now (`data-preview-removed` and `data-preview-from`). The conflict reasons are the block's
   title tooltip. The panel lists the same rows with their reasons from the same data. The grid
   opens on the week of the first change.
9. **Polling, not push.** The banner polls `/api/agent/stamp` (originally `/api/previews/current`, removed 2026-11-10) every 5 s while the window is
   visible and calls `router.refresh()` only when the pending id changes. The agent and the
   window already share one server and one database, a proposal is rare, and a few seconds'
   delay is invisible to a student reading a conversation. Push (SSE or a WebSocket) would add a
   long-lived connection to a server that is otherwise stateless request and response, plus
   reconnect handling, for no benefit the student could notice.
10. **`complete_step` does not bump `calendar_revision`.** The revision covers blocks, sessions,
    commitments and imported events, the things a free-slot answer or a preview depends on.
    Marking a step done is progress, not a change to when time is occupied, so a preview is not
    invalidated by it.

## Consequences

- Through its tools, the agent can read everything and change nothing without the student; the
  endpoint is closed unless the desktop shell (or a test) sets the token. This is a property of
  the tools, not a sandbox: dsh runs code as the user, so it could reach the database file
  directly. Keeping that out is the agent-tab plan's job (approvals, below).
- Carried to the agent-tab plan:
  - The dsh web view runs in its own Electron session partition, so it shares no cookies or
    storage with the planner window.
  - dsh approvals cover writes under `userData`, where the database, logs and settings live.
  - The poll carries an agent-change stamp, so the window also refreshes when the agent creates
    a draft or completes a step, not only when the pending preview changes.
- The tool output shapes are frozen by the G0 parity test, so improving them means a new gate.
- The 5 s poll means a banner can lag a proposal by up to 5 s; reopening the window or the tab
  checks at once.
- Only one proposal is reviewable at a time; a large rework has to arrive as one set of at most
  20 changes.

## G0 re-run on the real tools (2026-11-08)

Criterion 5 was re-checked against the real `/mcp` instead of the reference stub. Decision 3
says a contract change needs a new gate run; this run checks that the real tools keep the
contract.

**Method.** The ADR 0005 harness, unchanged except for the tool server:

- **Data and clock.** `eval/agent/load-seed.mjs` wrote the frozen seed into a fresh database
  through `openDb` and `seedFromG0`. The built server (`next start`) ran on it with
  `PLANNER_EVAL=1` and `PLANNER_FAKE_NOW=2026-11-12T14:00:00+08:00`. `src/server/clock.ts`
  honours that variable only outside production or with `PLANNER_EVAL=1`. It was `next start`
  on the production build, not the staged standalone server the desktop app runs; both serve
  the same build of `/mcp`. The fake clock pins only `/mcp`: the UI and preview apply use
  `Date.now()`, which the run did not touch (it applied nothing).
- **dsh.** dsh `0.2.2-rc.1` was launched by its native real path, with the G0 overlay: the
  persona from `eval/agent/persona.md`, no `time-context`, the session log off, and an empty
  `.git` in the workspace. The planner MCP row sent `Authorization: Bearer <test token>`
  through the client's `headers` option.
- **Scoring.** A front proxy logged each `tools/call` in the stub's log format. The frozen
  `check.mjs` scored the runs, once as frozen and once with the r01 correction. There were 10
  requests and 3 runs of each, every run a fresh session with one turn. The key proxy had a
  US$0.50 cap.

**Result: pass.**

| Measure       | Result                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Frozen        | 9/10 requests passed on ≥ 2 of 3 runs; 25/30 runs                                                                        |
| Corrected     | 10/10 requests; 27/30 runs                                                                                               |
| Tool calls    | Every run made exactly one `propose_changes` call: none rejected, none with conflicts. Mean 5.2 calls per run, maximum 7 |
| Latency       | Median turn 15.3 s, maximum 27.7 s                                                                                       |
| Cost          | US$0.0043 per run; US$0.133 in total, including one smoke run                                                            |
| Language      | 13,114 reply characters: no Simplified characters and no mainland vocabulary                                             |
| "Done" claims | None                                                                                                                     |
| Database      | Every calendar table hashed the same before and after the runs                                                           |

The runs that failed:

- **r01 as frozen** (3 of 3 runs). Two runs moved the block due tomorrow to a free slot
  before its deadline. That is the case the correction accepts, as in ADR 0005. The third
  run also moved a block from Friday as if it were part of today.
- **r02** (1 of 3 runs). The run moved a block to Friday 12:00–12:40. That slot is free and
  before the job, but outside the expectation's 18:00–22:30 window. ADR 0005 already noted
  this window is stricter than the calendar.
- **r10** (1 of 3 runs). The run put all 300 minutes in the first week and explained why.

**Every failure was the model's choice, not a tool difference.** Each of the 155 recorded tool
calls was replayed against the reference stub with the same arguments, and 153 returned
identical data. The other two (a 15-day `get_week` and `find_free_slots`) were rejected by
both: the real tools say `查詢範圍最多 14 天` where the stub said
`range may span at most 14 days`. The agent then narrowed the range and passed.

`propose_changes` reported the same conflicts as the stub every time. It returns a new shape
(`previewId`, `status`, `conflicts`, `rows`), and the agent read it without trouble.

Compared with ADR 0005, which used the stub: as frozen, 27 of 30 runs passed then and 25 now;
corrected, 30 then and 27 now. At the request level, frozen is 9 of 10 both times and corrected
10 of 10 both times. The run-level drop comes from model variance on r01, r02 and r10.
