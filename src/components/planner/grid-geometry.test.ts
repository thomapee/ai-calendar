import {
  GRID_END_HOUR,
  GRID_START_HOUR,
  SNAP_MINUTES,
  localMinutesToY,
  yToLocalMinutes,
} from "./grid-geometry";

describe("grid geometry", () => {
  it("round-trips a snapped time", () => {
    expect(yToLocalMinutes(localMinutesToY(19 * 60 + 30))).toBe(19 * 60 + 30);
  });

  it("snaps and clamps to the grid range", () => {
    const m = yToLocalMinutes(5);
    expect(m % SNAP_MINUTES).toBe(0);
    expect(m).toBeGreaterThanOrEqual(GRID_START_HOUR * 60);
    expect(yToLocalMinutes(-100)).toBe(GRID_START_HOUR * 60);
    expect(yToLocalMinutes(100_000)).toBe(GRID_END_HOUR * 60);
  });
});
