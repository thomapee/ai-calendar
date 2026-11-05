# ADR 0003: Calendar import and export

- Status: accepted
- Date: 2026-11-05
- Context documents: [Student Planner MVP design](../superpowers/specs/2026-11-04-student-planner-design.md),
  [planner-intake plan](../superpowers/plans/2026-11-05-planner-intake.md)

## Context

Students already keep obligations elsewhere: NTU COOL (Canvas) publishes assignment deadlines
as an iCalendar feed, and Google Calendar holds club meetings, jobs and other busy time. The
planner must bring both in without retyping, keep them current, and hand the finished plan back
to any calendar app. Feeds are untrusted input of any size and shape, and the student edits
what was imported.

## Decisions

1. **Parse with ical.js** (2.x), the only new dependency of this subsystem. It handles RRULE,
   EXDATE, RECURRENCE-ID overrides and VTIMEZONE; a VTIMEZONE is registered only for the
   duration of one parse. Times without a usable zone are read in the app time zone.
2. **Import window: local today − 7 days through today + 180 days.** Only occurrences inside it
   are stored; deadline items due before it are never touched by a refresh. Export uses the
   same window for recurring commitments.
3. **Bounded expansion.** At most 500 occurrences per recurring event, plus a budget shared by
   the whole file: 200 000 recurrence iterations and 20 000 emitted occurrences. When the
   budget runs out the import fails with 「行事曆太複雜，無法匯入」 and writes nothing.
   ical.js cannot skip a rule ahead safely (restarting the iterator from a later start breaks
   COUNT and INTERVAL alignment), so iteration starts at DTSTART and the budget bounds the
   damage; an hourly rule from six years back still reaches the window. A malformed event is
   skipped; the rest of the file imports.
4. **Event keys.** A non-recurring event is keyed by its UID. An occurrence of a recurring
   event is keyed `uid#original-start`, the original start being its RECURRENCE-ID (UTC ISO),
   also for an override whose master is missing. An override that moves an occurrence
   therefore updates the same row or item instead of creating a new one.
5. **Two source roles.**
   - **Busy** sources fill `imported_events`, shown read-only on the grid and counted by the
     placement check. A refresh replaces the source's rows and always bumps the revision.
   - **Deadline** sources create one `assignment` item per event, `origin = "ics"`. Imported
     data never deletes items: an event that disappears upstream sets `sourceRemoved` (UI
     「來源已移除」) and clears it if the event returns. Deleting the source keeps its items,
     detached. A refresh that changes nothing does not bump the revision.
6. **The student's edits win.** Fields changed through the edit form are recorded in
   `editedFields`; a refresh never overwrites them. The form sends only the fields the
   student changed, so saving notes does not pin an imported due.
7. **Subscriptions and uploads.** URLs may be `http`, `https` or `webcal` (fetched as
   `https`), with a 15 s timeout and a 5 MB cap; uploads are capped at 5 MB on the client and
   the server, and server actions accept 6 MB bodies to leave room for the payload. URL sources
   older than 6 h refresh when the planner opens; the client asks every 30 min and when the
   window becomes visible, and the server applies the 6 h rule.
8. **Subscription URLs are stored in plaintext** in the local SQLite file. They are private
   feed tokens, but the database never leaves the student's machine (ADR 0002), and the
   student can remove a source at any time.
9. **Export** is one `.ics` download (`學習排程.ics`, ASCII fallback `study-planner.ics`) of
   class sessions, recurring commitments, open deadlines and planned or done study blocks.
   UIDs are stable per object and occurrence (`class-<session>-<date>`, `commit-<id>-<date>`,
   `due-<item>`, `block-<id>`, all `@student-planner`), so re-importing into another calendar
   updates instead of duplicating. A deadline is exported as an instant: DTSTART without
   DTEND.
10. **SSRF: no host restriction for now.** Only the student types subscription URLs, into an
    app bound to 127.0.0.1, so a URL pointing at a local service gains them nothing they could
    not already open in a browser. This changes once the dsh agent gets a tool that adds or
    refreshes sources: a URL could then come from a web page the agent read. Before that tool
    ships, fetches must refuse loopback, link-local and RFC 1918 addresses and the app's own
    port, resolve the host before connecting, and follow redirects manually
    (`redirect: "manual"`), re-checking every hop.

## Consequences

- A very large or pathological calendar fails as a whole with a clear message instead of
  importing partially; the student can export a narrower range from the source.
- Keys changed once during development (moved overrides used to be keyed by their new start);
  no released data exists, so there is no migration.
- Busy rows are rewritten on every refresh, so their row ids are not stable; nothing refers to
  them. Upserting them by key is deferred.
- Re-adding a deleted deadline source creates new items; adopting the detached ones is
  deferred.
- The SSRF guard is a hard prerequisite for any agent tool that touches calendar sources.
