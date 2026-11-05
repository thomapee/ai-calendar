import { formatDue, utcMsToLocal } from "./time";
import type { WeekEvent } from "./week-types";

/** Epoch ms, `end` exclusive. */
export type Interval = { start: number; end: number };
export type Busy = Interval & {
  id: string;
  kind: "class" | "commitment" | "block" | "imported";
  title: string;
};
export type CheckStatus =
  "ok" | "after_deadline" | "clash" | "outside_window" | "crosses_midnight";
export type Check = { status: CheckStatus; clashes: Busy[] };

const MS_PER_MINUTE = 60_000;

const overlaps = (a: Interval, b: Interval): boolean =>
  a.start < b.end && b.start < a.end;

/** Priority: after_deadline > clash > outside_window > ok. */
export function checkCandidate(
  c: Interval,
  ctx: {
    busy: Busy[];
    windows: Interval[];
    deadline?: number | null;
    ignoreId?: string;
  },
): Check {
  const clashes = ctx.busy.filter(
    (b) => b.id !== ctx.ignoreId && overlaps(c, b),
  );
  if (ctx.deadline != null && c.end > ctx.deadline) {
    return { status: "after_deadline", clashes };
  }
  if (clashes.length > 0) return { status: "clash", clashes };
  const inWindow = ctx.windows.some(
    (w) => w.start <= c.start && c.end <= w.end,
  );
  return { status: inWindow ? "ok" : "outside_window", clashes };
}

/** Merges overlapping (not merely touching) intervals; sorted output. */
function mergeOverlapping(list: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const i of [...list].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && i.start < last.end) last.end = Math.max(last.end, i.end);
    else out.push({ start: i.start, end: i.end });
  }
  return out;
}

/** (windows ∩ range) minus busy, without pieces shorter than `minMinutes`. */
export function freeIntervals(
  range: Interval,
  busy: Interval[],
  windows: Interval[],
  minMinutes = 15,
): Interval[] {
  const clipped = windows
    .map((w) => ({
      start: Math.max(w.start, range.start),
      end: Math.min(w.end, range.end),
    }))
    .filter((w) => w.start < w.end);
  const blocked = mergeOverlapping(busy);
  const free: Interval[] = [];
  for (const w of mergeOverlapping(clipped)) {
    let cursor = w.start;
    for (const b of blocked) {
      if (b.end <= cursor) continue;
      if (b.start >= w.end) break;
      if (b.start > cursor) free.push({ start: cursor, end: b.start });
      cursor = Math.max(cursor, b.end);
    }
    if (cursor < w.end) free.push({ start: cursor, end: w.end });
  }
  return free.filter((f) => f.end - f.start >= minMinutes * MS_PER_MINUTE);
}

export function describeCheck(
  check: Check,
  opts: { tz: string; deadline?: number | null },
): string {
  switch (check.status) {
    case "ok":
      return "可以放";
    case "after_deadline":
      return opts.deadline == null
        ? "已超過截止"
        : `已超過截止（${formatDue(opts.deadline, opts.tz)}）`;
    case "clash": {
      const first = check.clashes[0];
      if (!first) return "會撞到其他行程";
      const from = utcMsToLocal(first.start, opts.tz).time;
      const to = utcMsToLocal(first.end, opts.tz).time;
      return `會撞到 ${first.title}（${from}–${to}）`;
    }
    case "outside_window":
      return "不在可讀書時段";
    case "crosses_midnight":
      return "時段不能跨過午夜";
  }
}

/** Everything occupies time except finished blocks and all-day imported events. */
export function toBusy(events: WeekEvent[]): Busy[] {
  return events
    .filter(
      (e) =>
        !(e.kind === "block" && e.blockStatus === "done") &&
        !(e.kind === "imported" && e.allDay),
    )
    .map(({ id, kind, title, start, end }) => ({
      id,
      kind,
      title,
      start,
      end,
    }));
}
