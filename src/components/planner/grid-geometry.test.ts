import type { WeekEvent } from "@/lib/week-types";
import {
  GRID_END_HOUR,
  GRID_START_HOUR,
  SNAP_MINUTES,
  layoutDay,
  resizeMinutes,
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

describe("layoutDay", () => {
  const H = 3_600_000;
  const ev = (id: string, start: number, end: number): WeekEvent => ({
    id,
    kind: "commitment",
    title: id,
    start,
    end,
    color: null,
  });
  const byId = (events: WeekEvent[]) =>
    Object.fromEntries(layoutDay(events).map((l) => [l.event.id, l]));

  it("puts overlapping events side by side and leaves a lone event full width", () => {
    const by = byId([
      ev("c", 5 * H, 6 * H),
      ev("b", 1.5 * H, 3 * H),
      ev("a", 1 * H, 2 * H),
    ]);
    expect(by.a).toMatchObject({ col: 0, cols: 2 });
    expect(by.b).toMatchObject({ col: 1, cols: 2 });
    expect(by.c).toMatchObject({ col: 0, cols: 1 });
  });

  it("reuses a freed column within a cluster", () => {
    const by = byId([
      ev("a", 0, 2 * H),
      ev("b", 1 * H, 3 * H),
      ev("c", 2 * H, 4 * H),
    ]);
    expect(by.c).toMatchObject({ col: 0, cols: 2 });
  });

  it("does not treat back-to-back events as overlapping", () => {
    const by = byId([ev("a", 0, H), ev("b", H, 2 * H)]);
    expect(by.a).toMatchObject({ col: 0, cols: 1 });
    expect(by.b).toMatchObject({ col: 0, cols: 1 });
  });

  it("orders identical spans by id", () => {
    const out = layoutDay([ev("z", 0, H), ev("a", 0, H)]);
    expect(out.map((l) => [l.event.id, l.col])).toEqual([
      ["a", 0],
      ["z", 1],
    ]);
  });
});

describe("resizeMinutes", () => {
  const start = 19 * 60;
  it("snaps the dragged length to 15 minutes", () => {
    // 24px = 30 minutes at 48px per hour; 5px is about 6 minutes and rounds away.
    expect(
      resizeMinutes({ baseMin: 60, deltaY: 24, startMinOfDay: start }),
    ).toBe(90);
    expect(
      resizeMinutes({ baseMin: 60, deltaY: 5, startMinOfDay: start }),
    ).toBe(60);
    expect(
      resizeMinutes({ baseMin: 60, deltaY: 7, startMinOfDay: start }),
    ).toBe(75);
  });
  it("never goes below 15 minutes", () => {
    expect(
      resizeMinutes({ baseMin: 60, deltaY: -500, startMinOfDay: start }),
    ).toBe(15);
  });
  it("never ends after 24:00", () => {
    expect(
      resizeMinutes({ baseMin: 60, deltaY: 900, startMinOfDay: start }),
    ).toBe(5 * 60);
  });
});
