import ICAL from "ical.js";
import { localToUtcMs, addDays } from "@/lib/time";

export class IcsError extends Error {
  constructor(message = "不是有效的外部行事曆檔案") {
    super(message);
    this.name = "IcsError";
  }
}

export type ParsedEvent = {
  key: string;
  uid: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
};

const MAX_OCCURRENCES = 500;
/** Work budget for one whole parse, shared by every event in the file. */
const MAX_TOTAL_ITERATIONS = 200_000;
const MAX_TOTAL_OCCURRENCES = 20_000;
const TOO_COMPLEX = "外部行事曆太複雜，無法匯入";
const OVERRIDE_LOOKAHEAD_MS = 30 * 86_400_000;
const UNTITLED = "（無標題）";
/** Same cap as a hand-entered item title. */
const MAX_TITLE_CHARS = 120;
const pad = (n: number): string => String(n).padStart(2, "0");

const zoneCache = new Map<string, boolean>();

function isIanaZone(name: string): boolean {
  let ok = zoneCache.get(name);
  if (ok === undefined) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: name });
      ok = true;
    } catch {
      ok = false;
    }
    zoneCache.set(name, ok);
  }
  return ok;
}

/** Calendar date of an ical.js time as "YYYY-MM-DD". */
function dateOf(t: ICAL.Time): string {
  return `${t.year}-${pad(t.month)}-${pad(t.day)}`;
}

/**
 * Converts an ical.js time to a UTC instant. `tzid` is the TZID parameter of
 * the property it came from; it is only used when no VTIMEZONE was registered
 * for it (floating in ical.js), falling back to `tz` for unknown names.
 */
function toMs(t: ICAL.Time, tzid: string | null, tz: string): number {
  if (t.isDate) return localToUtcMs(dateOf(t), "00:00", tz);
  const zoneId = t.zone.tzid;
  if (zoneId === "UTC" || ICAL.TimezoneService.has(zoneId)) {
    return t.toUnixTime() * 1000;
  }
  const zone = tzid && isIanaZone(tzid) ? tzid : tz;
  return (
    localToUtcMs(dateOf(t), `${pad(t.hour)}:${pad(t.minute)}`, zone) +
    t.second * 1000
  );
}

function tzidOf(comp: ICAL.Component, prop: string): string | null {
  const v = comp.getFirstProperty(prop)?.getParameter("tzid");
  return typeof v === "string" ? v : null;
}

function titleOf(comp: ICAL.Component): string {
  const raw = comp.getFirstPropertyValue("summary");
  const s = typeof raw === "string" ? raw.trim() : "";
  // Cut by code point so a surrogate pair is never split.
  return Array.from(s).slice(0, MAX_TITLE_CHARS).join("") || UNTITLED;
}

/** Start and end instants of one VEVENT component (not expanded). */
function span(comp: ICAL.Component, tz: string) {
  const ev = new ICAL.Event(comp);
  const allDay = ev.startDate.isDate;
  const start = toMs(ev.startDate, tzidOf(comp, "dtstart"), tz);
  let end: number;
  if (allDay) {
    end = comp.hasProperty("dtend")
      ? toMs(ev.endDate, null, tz)
      : localToUtcMs(addDays(dateOf(ev.startDate), 1), "00:00", tz);
    if (end < start) end = start;
  } else if (comp.hasProperty("dtend")) {
    end = toMs(ev.endDate, tzidOf(comp, "dtend"), tz);
  } else if (comp.hasProperty("duration")) {
    end = start + ev.duration.toSeconds() * 1000;
  } else {
    end = start;
  }
  return { start, end, allDay };
}

function registerTimezones(root: ICAL.Component, ids: string[]): void {
  for (const vtz of root.getAllSubcomponents("vtimezone")) {
    const id = vtz.getFirstPropertyValue("tzid");
    if (typeof id !== "string") continue;
    ICAL.TimezoneService.register(vtz);
    ids.push(id);
  }
}

export function parseIcs(
  text: string,
  range: { from: number; to: number },
  tz: string,
): ParsedEvent[] {
  let root: ICAL.Component;
  try {
    root = new ICAL.Component(ICAL.parse(text) as unknown[]);
  } catch {
    throw new IcsError();
  }
  if (root.name !== "vcalendar") throw new IcsError();
  if (!isIanaZone(tz)) throw new RangeError(`Unknown time zone: ${tz}`);

  const registered: string[] = [];
  try {
    try {
      registerTimezones(root, registered);
    } catch {
      throw new IcsError();
    }
    return collect(root, range, tz);
  } finally {
    for (const id of registered) ICAL.TimezoneService.remove(id);
  }
}

/**
 * One occurrence of a recurring event is keyed by its original start
 * (RECURRENCE-ID), so an override that moves it keeps the same key.
 */
const occurrenceKey = (uid: string, original: number): string =>
  `${uid}#${new Date(original).toISOString()}`;

type Group = { master?: ICAL.Component; overrides: ICAL.Component[] };
type Budget = { iterations: number; occurrences: number };

function spendIteration(budget: Budget): void {
  if (--budget.iterations < 0) throw new IcsError(TOO_COMPLEX);
}

function spendOccurrence(budget: Budget): void {
  if (--budget.occurrences < 0) throw new IcsError(TOO_COMPLEX);
}

const isCancelled = (c: ICAL.Component): boolean =>
  c.getFirstPropertyValue("status") === "CANCELLED";

function collect(
  root: ICAL.Component,
  range: { from: number; to: number },
  tz: string,
): ParsedEvent[] {
  const byUid = new Map<string, Group>();
  for (const comp of root.getAllSubcomponents("vevent")) {
    const uid = comp.getFirstPropertyValue("uid");
    if (typeof uid !== "string" || !comp.hasProperty("dtstart")) continue;
    const entry = byUid.get(uid) ?? { overrides: [] };
    if (comp.hasProperty("recurrence-id")) entry.overrides.push(comp);
    else entry.master = comp;
    byUid.set(uid, entry);
  }

  const budget: Budget = {
    iterations: MAX_TOTAL_ITERATIONS,
    occurrences: MAX_TOTAL_OCCURRENCES,
  };
  const out: ParsedEvent[] = [];
  for (const [uid, group] of byUid) {
    try {
      out.push(...expandGroup(uid, group, range, tz, budget));
    } catch (error) {
      // The work budget ran out: the whole calendar is refused.
      if (error instanceof IcsError) throw error;
      // A malformed event is skipped; the rest of the calendar still imports.
    }
  }
  return out.sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));
}

function expandGroup(
  uid: string,
  { master, overrides }: Group,
  range: { from: number; to: number },
  tz: string,
  budget: Budget,
): ParsedEvent[] {
  const inRange = (start: number, end: number) =>
    start < range.to && (end > range.from || start >= range.from);
  const out: ParsedEvent[] = [];

  if (!master) {
    // Override without its master: treat each as a standalone occurrence.
    for (const comp of overrides) {
      if (isCancelled(comp)) continue;
      const s = span(comp, tz);
      if (!inRange(s.start, s.end)) continue;
      const recurrenceId: unknown = comp.getFirstPropertyValue("recurrence-id");
      const original =
        recurrenceId instanceof ICAL.Time
          ? toMs(recurrenceId, tzidOf(comp, "recurrence-id"), tz)
          : s.start;
      spendOccurrence(budget);
      out.push({
        key: occurrenceKey(uid, original),
        uid,
        title: titleOf(comp),
        ...s,
      });
    }
    return out;
  }
  if (isCancelled(master)) return out;

  const event = new ICAL.Event(master, { exceptions: overrides });
  if (!event.isRecurring()) {
    const s = span(master, tz);
    if (inRange(s.start, s.end)) {
      spendOccurrence(budget);
      out.push({ key: uid, uid, title: titleOf(master), ...s });
    }
    return out;
  }

  const base = span(master, tz);
  const length = base.end - base.start;
  const masterTzid = tzidOf(master, "dtstart");
  const iter = event.iterator();
  let emitted = 0;
  for (let next = iter.next(); next; next = iter.next()) {
    spendIteration(budget);
    const original = toMs(next, masterTzid, tz);
    // Small look-ahead so an override moved into the range is still found.
    if (original >= range.to + OVERRIDE_LOOKAHEAD_MS) break;
    // Only overrides can change an occurrence; skip the lookup without them.
    const item =
      overrides.length > 0 ? event.getOccurrenceDetails(next).item : event;
    // A cancelled override removes that occurrence of the master.
    if (item.component !== master && isCancelled(item.component)) continue;
    const s =
      item.component === master
        ? { start: original, end: original + length, allDay: base.allDay }
        : span(item.component, tz);
    if (!inRange(s.start, s.end)) continue;
    spendOccurrence(budget);
    out.push({
      key: occurrenceKey(uid, original),
      uid,
      title: titleOf(item.component),
      ...s,
    });
    if (++emitted >= MAX_OCCURRENCES) break;
  }
  return out;
}
