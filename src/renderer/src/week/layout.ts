import { toMinutes, type Occurrence } from "../../../shared/calendar";

export type Placed = {
  occ: Occurrence;
  top: number;
  height: number;
  /** Column within its overlap group, and the group's column count. */
  col: number;
  cols: number;
};

/**
 * Positions one day's occurrences: overlapping ones sit side by side, each group of transitively
 * overlapping occurrences sharing one column count. Occurrences outside the visible hours are
 * left out; partly visible ones are clipped.
 */
export function layoutDay(
  occs: Occurrence[],
  dayStart: string,
  dayEnd: string,
  pxPerMin: number,
): Placed[] {
  const lo = toMinutes(dayStart);
  const hi = toMinutes(dayEnd);
  const visible = occs
    .map((occ) => ({ occ, s: toMinutes(occ.start), e: toMinutes(occ.end) }))
    .filter((x) => x.e > lo && x.s < hi)
    .sort((a, b) => a.s - b.s || b.e - a.e);

  const placed: Placed[] = [];
  let group: Placed[] = [];
  let columnEnds: number[] = [];
  let groupEnd = -1;

  const closeGroup = () => {
    for (const p of group) p.cols = columnEnds.length;
    group = [];
    columnEnds = [];
  };

  for (const x of visible) {
    if (x.s >= groupEnd) closeGroup();
    let col = columnEnds.findIndex((end) => end <= x.s);
    if (col === -1) col = columnEnds.push(x.e) - 1;
    else columnEnds[col] = x.e;
    groupEnd = Math.max(groupEnd, x.e);
    const top = (Math.max(x.s, lo) - lo) * pxPerMin;
    const height = (Math.min(x.e, hi) - Math.max(x.s, lo)) * pxPerMin;
    const p: Placed = { occ: x.occ, top, height, col, cols: 1 };
    group.push(p);
    placed.push(p);
  }
  closeGroup();
  return placed;
}
