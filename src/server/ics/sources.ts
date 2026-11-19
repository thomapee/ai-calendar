import { asc, eq, inArray } from "drizzle-orm";
import { ulid } from "ulid";
import {
  SOURCE_STALE_MS,
  WINDOW_FUTURE_DAYS,
  WINDOW_PAST_DAYS,
} from "@/lib/calendar";
import {
  addDays,
  formatDue,
  localToUtcMs,
  todayIn,
  utcMsToLocal,
} from "@/lib/time";
import { bumpRevision, type Db } from "../db/client";
import { calendarSources, importedEvents, items } from "../db/schema";
import { countBlocksAfter, parseEditedFields } from "../planner/items";
import type { ActionResult, SourceInput } from "../planner/validation";
import { fetchIcs } from "./fetch";
import { IcsError, parseIcs, type ParsedEvent } from "./parse";

export type Source = typeof calendarSources.$inferSelect;
export type RefreshSummary = {
  added: number;
  updated: number;
  removed: number;
  warnings: string[];
};

const NOT_FOUND = "找不到這個外部行事曆";
const FILE_CANNOT_REFRESH = "檔案匯入的外部行事曆請重新上傳";
const URL_CANNOT_REUPLOAD = "網址匯入的外部行事曆請使用「立即更新」";

type Range = { from: number; to: number };

/** Local today − 7 days 00:00 through today + 180 days end of day. */
function importRange(tz: string, now: number): Range {
  const today = todayIn(tz, now);
  return {
    from: localToUtcMs(addDays(today, -WINDOW_PAST_DAYS), "00:00", tz),
    to: localToUtcMs(addDays(today, WINDOW_FUTURE_DAYS + 1), "00:00", tz),
  };
}

const iso = (ms: number) => new Date(ms).toISOString();

function dedupe(events: ParsedEvent[]): ParsedEvent[] {
  return [...new Map(events.map((e) => [e.key, e])).values()];
}

function replaceBusy(
  tx: Db,
  sourceId: string,
  events: ParsedEvent[],
): { summary: RefreshSummary; changed: boolean } {
  const existing = new Map(
    tx
      .select()
      .from(importedEvents)
      .where(eq(importedEvents.sourceId, sourceId))
      .all()
      .map((e) => [e.eventKey, e]),
  );
  const summary: RefreshSummary = {
    added: 0,
    updated: 0,
    removed: 0,
    warnings: [],
  };
  const incoming = new Set(events.map((e) => e.key));
  for (const e of events) {
    const old = existing.get(e.key);
    if (!old) summary.added++;
    else if (
      old.title !== e.title ||
      old.start !== iso(e.start) ||
      old.end !== iso(e.end) ||
      old.allDay !== e.allDay
    ) {
      summary.updated++;
    }
  }
  summary.removed = [...existing.keys()].filter((k) => !incoming.has(k)).length;
  // The comparison above covers every stored field, so nothing to rewrite.
  if (summary.added + summary.updated + summary.removed === 0) {
    return { summary, changed: false };
  }

  tx.delete(importedEvents).where(eq(importedEvents.sourceId, sourceId)).run();
  for (const e of events) {
    tx.insert(importedEvents)
      .values({
        id: ulid(),
        sourceId,
        eventKey: e.key,
        title: e.title,
        start: iso(e.start),
        end: iso(e.end),
        allDay: e.allDay,
      })
      .run();
  }
  return { summary, changed: true };
}

/** Local 23:59 of the start date for all-day events, otherwise the end. */
function dueOf(e: ParsedEvent, tz: string): number {
  return e.allDay
    ? localToUtcMs(utcMsToLocal(e.start, tz).date, "23:59", tz)
    : e.end;
}

function syncDeadlines(
  tx: Db,
  sourceId: string,
  events: ParsedEvent[],
  range: Range,
  tz: string,
  now: number,
): { summary: RefreshSummary; changed: boolean } {
  const existing = new Map(
    tx
      .select()
      .from(items)
      .where(eq(items.sourceId, sourceId))
      .all()
      .flatMap((i) => (i.eventKey === null ? [] : [[i.eventKey, i] as const])),
  );
  const summary: RefreshSummary = {
    added: 0,
    updated: 0,
    removed: 0,
    warnings: [],
  };
  let restored = 0;

  for (const e of events) {
    const due = iso(dueOf(e, tz));
    const old = existing.get(e.key);
    if (!old) {
      tx.insert(items)
        .values({
          id: ulid(),
          kind: "assignment",
          title: e.title,
          due,
          origin: "ics",
          createdAt: iso(now),
          sourceId,
          eventKey: e.key,
        })
        .run();
      summary.added++;
      continue;
    }
    const edited = new Set(parseEditedFields(old.editedFields));
    const title = edited.has("title") ? old.title : e.title;
    const newDue = edited.has("due") ? old.due : due;
    if (title !== old.title || newDue !== old.due || old.sourceRemoved) {
      tx.update(items)
        .set({ title, due: newDue, sourceRemoved: false })
        .where(eq(items.id, old.id))
        .run();
    }
    if (title !== old.title || newDue !== old.due) summary.updated++;
    else if (old.sourceRemoved) restored++;
    if (
      newDue !== null &&
      old.due !== null &&
      newDue < old.due &&
      countBlocksAfter(tx, old.id, newDue) > 0
    ) {
      summary.warnings.push(
        `「${title}」的截止提前到 ${formatDue(Date.parse(newDue), tz)}，有已排時段在截止之後`,
      );
    }
  }

  const incoming = new Set(events.map((e) => e.key));
  const gone = [...existing.values()].filter(
    (i) =>
      !incoming.has(i.eventKey ?? "") &&
      !i.sourceRemoved &&
      i.due !== null &&
      Date.parse(i.due) >= range.from,
  );
  if (gone.length > 0) {
    tx.update(items)
      .set({ sourceRemoved: true })
      .where(
        inArray(
          items.id,
          gone.map((i) => i.id),
        ),
      )
      .run();
  }
  summary.removed = gone.length;
  return {
    summary,
    changed: summary.added + summary.updated + summary.removed + restored > 0,
  };
}

/**
 * Writes parsed events for `source` and stamps it fresh. `changed` tells the
 * caller whether planner data changed and the revision must be bumped; a
 * refresh may change nothing.
 */
function writeImport(
  tx: Db,
  source: Pick<Source, "id" | "role">,
  events: ParsedEvent[],
  tz: string,
  now: number,
): { summary: RefreshSummary; changed: boolean } {
  const unique = dedupe(events);
  const result =
    source.role === "busy"
      ? replaceBusy(tx, source.id, unique)
      : syncDeadlines(tx, source.id, unique, importRange(tz, now), tz, now);
  tx.update(calendarSources)
    .set({ lastRefreshed: iso(now), lastError: null })
    .where(eq(calendarSources.id, source.id))
    .run();
  return result;
}

function commit(
  db: Db,
  source: Pick<Source, "id" | "role">,
  events: ParsedEvent[],
  tz: string,
  now: number,
): RefreshSummary {
  return db.transaction((tx) => {
    const { summary, changed } = writeImport(tx, source, events, tz, now);
    if (changed) bumpRevision(tx);
    return summary;
  });
}

function getSource(db: Db, id: string): Source | undefined {
  return db
    .select()
    .from(calendarSources)
    .where(eq(calendarSources.id, id))
    .get();
}

/** Records why a refresh failed; data and revision stay untouched. */
function recordError(db: Db, id: string, error: string): void {
  db.update(calendarSources)
    .set({ lastError: error })
    .where(eq(calendarSources.id, id))
    .run();
}

/**
 * Parses `text` and applies it to the source in one transaction, bumping the
 * revision once when planner data changed. Throws `IcsError` (before writing anything) for bad input.
 */
export function applyIcs(
  db: Db,
  sourceId: string,
  text: string,
  tz: string,
  now: number,
): RefreshSummary {
  const source = getSource(db, sourceId);
  if (!source) throw new Error(`Unknown calendar source: ${sourceId}`);
  const events = parseIcs(text, importRange(tz, now), tz);
  return commit(db, source, events, tz, now);
}

export async function addSource(
  db: Db,
  input: SourceInput,
  tz: string,
  now: number,
  fetchImpl?: typeof fetch,
): Promise<ActionResult<{ id: string; summary: RefreshSummary }>> {
  try {
    // Import first so a bad URL or file leaves no half-created source behind.
    const text =
      input.url !== undefined
        ? await fetchIcs(input.url, fetchImpl)
        : (input.fileText ?? "");
    const events = parseIcs(text, importRange(tz, now), tz);
    const id = ulid();
    const summary = db.transaction((tx) => {
      tx.insert(calendarSources)
        .values({
          id,
          label: input.label,
          kind: input.url !== undefined ? "ics_url" : "ics_file",
          role: input.role,
          url: input.url ?? null,
          createdAt: iso(now),
        })
        .run();
      const { summary } = writeImport(
        tx,
        { id, role: input.role },
        events,
        tz,
        now,
      );
      // A new source is always a change, even with nothing to import.
      bumpRevision(tx);
      return summary;
    });
    return { ok: true, data: { id, summary } };
  } catch (error) {
    if (error instanceof IcsError) return { ok: false, error: error.message };
    throw error;
  }
}

export async function refreshSource(
  db: Db,
  id: string,
  tz: string,
  now: number,
  fetchImpl?: typeof fetch,
): Promise<ActionResult<RefreshSummary>> {
  const source = getSource(db, id);
  if (!source) return { ok: false, error: NOT_FOUND };
  if (source.kind !== "ics_url" || source.url === null) {
    return { ok: false, error: FILE_CANNOT_REFRESH };
  }
  try {
    const text = await fetchIcs(source.url, fetchImpl);
    const events = parseIcs(text, importRange(tz, now), tz);
    // The source may have been deleted while the download was in flight.
    const summary = db.transaction((tx) =>
      getSource(tx, id) ? commit(tx, source, events, tz, now) : null,
    );
    if (!summary) return { ok: false, error: NOT_FOUND };
    return { ok: true, data: summary };
  } catch (error) {
    if (!(error instanceof IcsError)) throw error;
    recordError(db, id, error.message);
    return { ok: false, error: error.message };
  }
}

export function reuploadSource(
  db: Db,
  id: string,
  fileText: string,
  tz: string,
  now: number,
): ActionResult<RefreshSummary> {
  const source = getSource(db, id);
  if (!source) return { ok: false, error: NOT_FOUND };
  if (source.kind !== "ics_file") {
    return { ok: false, error: URL_CANNOT_REUPLOAD };
  }
  try {
    return { ok: true, data: applyIcs(db, id, fileText, tz, now) };
  } catch (error) {
    if (!(error instanceof IcsError)) throw error;
    recordError(db, id, error.message);
    return { ok: false, error: error.message };
  }
}

/** Refreshes every URL source never refreshed or older than 6 h; returns how many succeeded. */
export async function refreshStaleSources(
  db: Db,
  tz: string,
  now: number,
  fetchImpl?: typeof fetch,
): Promise<number> {
  const stale = listSources(db).filter(
    (s) =>
      s.kind === "ics_url" &&
      (s.lastRefreshed === null ||
        Date.parse(s.lastRefreshed) < now - SOURCE_STALE_MS),
  );
  let refreshed = 0;
  for (const s of stale) {
    try {
      const result = await refreshSource(db, s.id, tz, now, fetchImpl);
      if (result.ok) refreshed++;
    } catch (error) {
      // One broken source must not stop the others from refreshing.
      console.error(error);
    }
  }
  return refreshed;
}

export function listSources(db: Db): Source[] {
  return db
    .select()
    .from(calendarSources)
    .orderBy(asc(calendarSources.createdAt), asc(calendarSources.id))
    .all();
}

/** Imported events go with the source; items it created stay, detached. */
export function deleteSource(db: Db, id: string): ActionResult {
  return db.transaction((tx) => {
    const { changes } = tx
      .delete(calendarSources)
      .where(eq(calendarSources.id, id))
      .run();
    if (changes === 0) return { ok: false, error: NOT_FOUND };
    bumpRevision(tx);
    return { ok: true, data: undefined };
  });
}
