import type { WeekEvent } from "@/lib/week-types";

export const GRID_START_HOUR = 7;
export const GRID_END_HOUR = 24;
export const SNAP_MINUTES = 15;
export const PX_PER_HOUR = 48;

export function localMinutesToY(minutesSinceMidnight: number): number {
  return ((minutesSinceMidnight - GRID_START_HOUR * 60) / 60) * PX_PER_HOUR;
}

/** Inverse of `localMinutesToY`, snapped to `SNAP_MINUTES` and clamped to the grid. */
export function yToLocalMinutes(y: number): number {
  const raw = (y / PX_PER_HOUR) * 60 + GRID_START_HOUR * 60;
  const snapped = Math.round(raw / SNAP_MINUTES) * SNAP_MINUTES;
  return Math.min(GRID_END_HOUR * 60, Math.max(GRID_START_HOUR * 60, snapped));
}

export type LaidOut = { event: WeekEvent; col: number; cols: number };

/**
 * Side-by-side columns for one day's timed events. Events that overlap, directly
 * or through a chain, form a cluster; each takes the first free column and the
 * cluster's events all share its column count. Back-to-back events don't overlap.
 */
export function layoutDay(events: WeekEvent[]): LaidOut[] {
  const sorted = [...events].sort(
    (a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id),
  );
  const out: LaidOut[] = [];
  let cluster: { event: WeekEvent; col: number }[] = [];
  let colEnds: number[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    for (const c of cluster) out.push({ ...c, cols: colEnds.length });
    cluster = [];
    colEnds = [];
  };
  for (const event of sorted) {
    if (event.start >= clusterEnd) {
      flush();
      clusterEnd = -Infinity;
    }
    let col = colEnds.findIndex((end) => end <= event.start);
    if (col === -1) col = colEnds.length;
    colEnds[col] = event.end;
    cluster.push({ event, col });
    clusterEnd = Math.max(clusterEnd, event.end);
  }
  flush();
  return out;
}

/**
 * Length in minutes of a block resized from its bottom edge: `baseMin` plus the
 * pointer travel `deltaY`, snapped to `SNAP_MINUTES`, at least one snap long and
 * ending no later than 24:00 given the block starts `startMinOfDay` minutes in.
 */
export function resizeMinutes({
  baseMin,
  deltaY,
  startMinOfDay,
}: {
  baseMin: number;
  deltaY: number;
  startMinOfDay: number;
}): number {
  const wanted = baseMin + (deltaY / PX_PER_HOUR) * 60;
  const snapped = Math.round(wanted / SNAP_MINUTES) * SNAP_MINUTES;
  return Math.min(
    GRID_END_HOUR * 60 - startMinOfDay,
    Math.max(SNAP_MINUTES, snapped),
  );
}
