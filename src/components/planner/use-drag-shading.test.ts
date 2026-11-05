import { localToUtcMs } from "@/lib/time";
import type { WeekData } from "@/lib/week-types";
import type { DragPayload } from "./inbox";
import { describeCheck } from "@/lib/slots";
import { checkAt, shadeDay } from "./use-drag-shading";

const tz = "Asia/Taipei";
const days = [
  "2026-11-16",
  "2026-11-17",
  "2026-11-18",
  "2026-11-19",
  "2026-11-20",
  "2026-11-21",
  "2026-11-22",
];

const week: WeekData = {
  weekStart: "2026-11-16",
  days,
  semesterSet: true,
  semesterWeek: 10,
  windows: days.map((d) => ({
    start: localToUtcMs(d, "07:00", tz),
    end: localToUtcMs(d, "23:59", tz),
  })),
  events: [
    {
      id: "c1",
      kind: "class",
      title: "統計學",
      start: localToUtcMs("2026-11-16", "10:20", tz),
      end: localToUtcMs("2026-11-16", "12:10", tz),
      color: null,
    },
  ],
};

const payload: DragPayload = {
  itemId: "i1",
  minutes: 60,
  deadline: null,
  title: "作業",
};

const statusAt = (
  entries: ReturnType<typeof shadeDay>,
  hour: number,
  min: number,
) => entries.find((e) => e.startMin === hour * 60 + min)?.status;

describe("shadeDay", () => {
  it("covers every 15-minute start from 07:00 until the block would pass 24:00", () => {
    const entries = shadeDay("2026-11-16", payload, week, tz);
    expect(entries[0]?.startMin).toBe(420);
    expect(entries.at(-1)?.startMin).toBe(1440 - 60);
  });

  it("marks starts that overlap a class as clash and later ones as ok", () => {
    const entries = shadeDay("2026-11-16", payload, week, tz);
    expect(statusAt(entries, 9, 30)).toBe("clash");
    expect(statusAt(entries, 12, 15)).toBe("ok");
  });

  it("ignores the block being moved", () => {
    const entries = shadeDay("2026-11-16", payload, week, tz, "c1");
    expect(statusAt(entries, 9, 30)).toBe("ok");
  });

  it("marks everything after the deadline day as after_deadline", () => {
    const deadline = localToUtcMs("2026-11-18", "23:59", tz);
    const thursday = shadeDay("2026-11-19", { ...payload, deadline }, week, tz);
    expect(thursday.every((e) => e.status === "after_deadline")).toBe(true);
  });

  it("marks starts outside the study windows as outside_window", () => {
    const narrow: WeekData = {
      ...week,
      windows: [
        {
          start: localToUtcMs("2026-11-17", "09:00", tz),
          end: localToUtcMs("2026-11-17", "18:00", tz),
        },
      ],
    };
    const entries = shadeDay("2026-11-17", payload, narrow, tz);
    expect(statusAt(entries, 7, 0)).toBe("outside_window");
    expect(statusAt(entries, 9, 0)).toBe("ok");
    expect(statusAt(entries, 17, 15)).toBe("outside_window");
  });

  it("never reports after_deadline without a deadline", () => {
    const entries = shadeDay("2026-11-19", payload, week, tz);
    expect(entries.some((e) => e.status === "after_deadline")).toBe(false);
  });
});

describe("checkAt past midnight", () => {
  it("reports a block that would pass 24:00 instead of a window problem", () => {
    const check = checkAt("2026-11-16", 23 * 60 + 30, payload, week, tz);
    expect(check.status).toBe("crosses_midnight");
    expect(describeCheck(check, { tz })).toBe("時段不能跨過午夜");
  });

  it("does not treat a block ending exactly at 24:00 as crossing", () => {
    const check = checkAt("2026-11-16", 23 * 60, payload, week, tz);
    expect(check.status).toBe("outside_window");
  });
});
