import { fromMinutes, toMinutes } from "../../../shared/calendar";

export type GridMetrics = {
  dayStart: string;
  dayEnd: string;
  pxPerMin: number;
  slotMinutes: number;
};

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

/** Minutes from the top of the grid to clock time. */
function clock(m: GridMetrics, offset: number): string {
  return fromMinutes(toMinutes(m.dayStart) + offset);
}

function span(m: GridMetrics): number {
  return toMinutes(m.dayEnd) - toMinutes(m.dayStart);
}

/** The start of the last whole slot, which a grid ending at 23:59 must not cut short. */
function lastSlot(m: GridMetrics): number {
  return Math.max(0, Math.floor((span(m) - 1) / m.slotMinutes) * m.slotMinutes);
}

/** A drag between two y positions (either order) as a snapped range inside the visible day. */
export function rangeFromDrag(
  y1: number,
  y2: number,
  m: GridMetrics,
): { start: string; end: string } {
  const total = span(m);
  const slot = m.slotMinutes;
  const lo = clamp(Math.min(y1, y2) / m.pxPerMin, 0, total);
  const hi = clamp(Math.max(y1, y2) / m.pxPerMin, 0, total);
  let start = Math.floor(lo / slot) * slot;
  let end = Math.ceil(hi / slot) * slot;
  if (end <= start) end = start + slot;
  if (end > total) {
    end = total;
    start = Math.min(start, lastSlot(m));
  }
  return { start: clock(m, start), end: clock(m, end) };
}

/** A block dragged by `dy` pixels, moved in whole slots and kept inside the visible day. */
export function moveRange(
  start: string,
  end: string,
  dy: number,
  m: GridMetrics,
): { start: string; end: string } {
  const base = toMinutes(m.dayStart);
  const length = toMinutes(end) - toMinutes(start);
  const shift = Math.round(dy / m.pxPerMin / m.slotMinutes) * m.slotMinutes;
  if (shift === 0) return { start, end };
  const from = toMinutes(start) - base;
  // A block already partly outside the visible day may stay where it is, but not move further out.
  const s = clamp(
    from + shift,
    Math.min(0, from),
    Math.max(span(m) - length, from),
  );
  return { start: clock(m, s), end: clock(m, s + length) };
}

/** A block's bottom edge dragged by `dy` pixels: snapped, at least one slot, inside the day. */
export function resizeEnd(
  start: string,
  end: string,
  dy: number,
  m: GridMetrics,
): string {
  const base = toMinutes(m.dayStart);
  const slot = m.slotMinutes;
  const raw = toMinutes(end) - base + dy / m.pxPerMin;
  const snapped = Math.round(raw / slot) * slot;
  return clock(m, clamp(snapped, toMinutes(start) - base + slot, span(m)));
}

/** The snapped start time of the slot at `y` pixels, kept inside the visible day. */
export function slotAt(m: GridMetrics, y: number): string {
  const slot = m.slotMinutes;
  const offset = clamp(
    Math.floor(y / m.pxPerMin / slot) * slot,
    0,
    lastSlot(m),
  );
  return clock(m, offset);
}
