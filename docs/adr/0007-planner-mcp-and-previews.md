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
   official SDK was not used: its server transports are built around Node `IncomingMessage` and
   stateful sessions, which do not fit an App Router handler, and it would add a dependency (with
   its own transitive set) for about 150 lines of protocol that dsh needs only four methods of.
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
   new conflict, and only then a fresh tick applies it.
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
   the only ways out of the panel would discard the proposal.
8. **Ghosts on the grid.** An open preview is drawn on the week grid itself, so the student judges it
   against the real week rather than a list. A ghost sits where a block would appear (an added
   block, the new place of a moved one). Blocks the proposal touches are marked in place: a removed
   block shows 刪除 with a line through its title, and a moved block shows 移動前 where it stands
   now (`data-preview-removed` and `data-preview-from`). The conflict reasons are the block's
   title tooltip. The panel lists the same rows with their reasons from the same data. The grid
   opens on the week of the first change.
9. **Polling, not push.** The banner polls `/api/previews/current` every 5 s while the window is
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

- The agent can read everything and change nothing without the student; the endpoint is closed
  unless the desktop shell (or a test) sets the token.
- The tool output shapes are frozen by the G0 parity test, so improving them means a new gate.
- The 5 s poll means a banner can lag a proposal by up to 5 s; reopening the window or the tab
  checks at once.
- Only one proposal is reviewable at a time; a large rework has to arrive as one set of at most
  20 changes.
