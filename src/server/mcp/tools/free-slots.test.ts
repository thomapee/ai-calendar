// @vitest-environment node
import { openDb } from "../../db/client";
import { seedFromG0 } from "../g0-seed";
import { ToolError } from "../protocol";
import { findFreeSlots } from "./free-slots";
import { SMALL_NOW, SMALL_TZ, smallWeek } from "./small-week";

const db = openDb(":memory:");
seedFromG0(db, smallWeek);
const call = (args: unknown) =>
  findFreeSlots.run(db, findFreeSlots.input.parse(args), {
    tz: SMALL_TZ,
    now: SMALL_NOW,
  }) as {
    studyWindow: unknown;
    itemDue: string | null;
    slots: Record<string, unknown>[];
  };

const TODAY_SLOTS = [
  {
    start: "2026-11-12T14:00:00+08:00",
    end: "2026-11-12T15:10:00+08:00",
    minutes: 70,
  },
  {
    start: "2026-11-12T17:00:00+08:00",
    end: "2026-11-12T18:00:00+08:00",
    minutes: 60,
  },
];

describe("find_free_slots", () => {
  it("returns free time inside the window, minus classes, starting at now", () => {
    expect(call({ from: "2026-11-12", to: "2026-11-12" })).toEqual({
      studyWindow: { start: "09:00", end: "18:00" },
      itemDue: null,
      slots: TODAY_SLOTS,
    });
  });

  it("never returns time before now, even for a start in the past", () => {
    const out = call({
      from: "2026-11-01T00:00:00+08:00",
      to: "2026-11-12",
    });
    expect(out.slots).toEqual(TODAY_SLOTS);
  });

  it("drops intervals shorter than minMinutes", () => {
    const out = call({ from: "2026-11-12", to: "2026-11-12", minMinutes: 65 });
    expect(out.slots).toEqual([TODAY_SLOTS[0]]);
  });

  it("treats a skipped class as free time", () => {
    const out = call({ from: "2026-11-19", to: "2026-11-19" });
    expect(out.slots).toEqual([
      {
        start: "2026-11-19T09:00:00+08:00",
        end: "2026-11-19T18:00:00+08:00",
        minutes: 540,
      },
    ]);
  });

  it("removes planned blocks, classes and imported events", () => {
    const out = call({ from: "2026-11-13", to: "2026-11-14", minMinutes: 5 });
    expect(out.slots.map((s) => `${String(s.start)}→${String(s.end)}`)).toEqual(
      [
        "2026-11-13T10:00:00+08:00→2026-11-13T10:10:00+08:00",
        "2026-11-13T12:00:00+08:00→2026-11-13T18:00:00+08:00",
        "2026-11-14T09:00:00+08:00→2026-11-14T10:00:00+08:00",
        "2026-11-14T11:00:00+08:00→2026-11-14T18:00:00+08:00",
      ],
    );
  });

  it("flags intervals after the item's due and splits at it", () => {
    const out = call({
      from: "2026-11-13",
      to: "2026-11-13",
      itemId: "itm_b",
      minMinutes: 60,
    });
    expect(out.itemDue).toBe("2026-11-13T15:00:00+08:00");
    expect(out.slots).toEqual([
      {
        start: "2026-11-13T12:00:00+08:00",
        end: "2026-11-13T15:00:00+08:00",
        minutes: 180,
        afterDeadline: false,
      },
      {
        start: "2026-11-13T15:00:00+08:00",
        end: "2026-11-13T18:00:00+08:00",
        minutes: 180,
        afterDeadline: true,
      },
    ]);
  });

  it("accepts an ISO range and an item without a due", () => {
    const out = call({
      from: "2026-11-12T16:00:00+08:00",
      to: "2026-11-12T18:00:00+08:00",
      itemId: "itm_c",
    });
    expect(out.itemDue).toBeNull();
    expect(out.slots).toEqual([
      {
        start: "2026-11-12T17:00:00+08:00",
        end: "2026-11-12T18:00:00+08:00",
        minutes: 60,
        afterDeadline: false,
      },
    ]);
  });

  it("caps the range at 14 days", () => {
    expect(() => call({ from: "2026-11-12", to: "2026-11-26" })).toThrow(
      new ToolError("查詢範圍最多 14 天"),
    );
    expect(
      call({ from: "2026-11-12", to: "2026-11-25" }).slots.length,
    ).toBeGreaterThan(0);
  });

  it("rejects an ISO time without an offset, an unknown item and a backwards range", () => {
    expect(() =>
      call({ from: "2026-11-12T09:00:00", to: "2026-11-13" }),
    ).toThrow(new ToolError("時間需包含時區，例如 +08:00"));
    expect(() =>
      call({ from: "2026-11-12", to: "2026-11-13", itemId: "nope" }),
    ).toThrow(new ToolError("找不到事項「nope」"));
    expect(() => call({ from: "2026-11-13", to: "2026-11-12" })).toThrow(
      ToolError,
    );
  });
});
