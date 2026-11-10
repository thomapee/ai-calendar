import {
  checkCandidate,
  toBusy,
  type Busy,
  type Check,
  type CheckStatus,
} from "@/lib/slots";
import { localToUtcMs } from "@/lib/time";
import type { WeekData } from "@/lib/week-types";
import { GRID_END_HOUR, GRID_START_HOUR, SNAP_MINUTES } from "./grid-geometry";
import type { DragPayload } from "./inbox";

const MS_PER_MINUTE = 60_000;
const MINUTES_PER_DAY = 24 * 60;

export function minutesToTime(minutes: number): string {
  const h = String(Math.floor(minutes / 60)).padStart(2, "0");
  const m = String(minutes % 60).padStart(2, "0");
  return `${h}:${m}`;
}

/** Start instant of a local `startMin` on `day` (must be below 24:00). */
export function startMs(day: string, startMin: number, tz: string): number {
  return localToUtcMs(day, minutesToTime(startMin), tz);
}

/**
 * Checks one candidate start; `ignoreId` is the block being moved. `busy` lets a
 * caller that checks many starts build the busy list once.
 */
export function checkAt(
  day: string,
  startMin: number,
  payload: DragPayload,
  week: WeekData,
  tz: string,
  ignoreId?: string,
  busy: Busy[] = toBusy(week.events),
): Check {
  if (startMin + payload.minutes > MINUTES_PER_DAY) {
    return { status: "crosses_midnight", clashes: [] };
  }
  const start = startMs(day, startMin, tz);
  return checkCandidate(
    { start, end: start + payload.minutes * MS_PER_MINUTE },
    {
      busy,
      windows: week.windows,
      deadline: payload.deadline,
      ignoreId,
    },
  );
}

/** Status of every 15-minute start on `day` that still ends by 24:00. */
export function shadeDay(
  day: string,
  payload: DragPayload,
  week: WeekData,
  tz: string,
  ignoreId?: string,
): Array<{ startMin: number; status: CheckStatus }> {
  const entries: Array<{ startMin: number; status: CheckStatus }> = [];
  const last = GRID_END_HOUR * 60 - payload.minutes;
  const busy = toBusy(week.events);
  for (let m = GRID_START_HOUR * 60; m <= last; m += SNAP_MINUTES) {
    entries.push({
      startMin: m,
      status: checkAt(day, m, payload, week, tz, ignoreId, busy).status,
    });
  }
  return entries;
}
