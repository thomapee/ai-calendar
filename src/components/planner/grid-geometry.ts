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
