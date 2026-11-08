// @vitest-environment node
import { openDb } from "../../db/client";
import { seedFromG0 } from "../g0-seed";
import { ToolError } from "../protocol";
import { getItem } from "./item";
import { SMALL_NOW, SMALL_TZ, smallWeek } from "./small-week";

const db = openDb(":memory:");
seedFromG0(db, smallWeek);
const call = (args: unknown) =>
  getItem.run(db, getItem.input.parse(args), { tz: SMALL_TZ, now: SMALL_NOW });

describe("get_item", () => {
  it("returns the item with notes, course, steps and every block", () => {
    expect(call({ itemId: "itm_a" })).toEqual({
      id: "itm_a",
      kind: "assignment",
      title: "作業四",
      course: { id: "crs_a", name: "微積分" },
      due: "2026-11-13T23:59:00+08:00",
      estimateMin: 120,
      status: "open",
      notes: "第1章",
      steps: [
        { id: "s1", title: "第1至5題", minutes: 60, status: "done" },
        { id: "s2", title: "第6至10題", minutes: 60, status: "todo" },
      ],
      plannedMinutes: 60,
      doneMinutes: 60,
      blocks: [
        {
          id: "b1",
          itemId: "itm_a",
          stepId: "s1",
          title: "作業四：第1至5題",
          start: "2026-11-11T19:00:00+08:00",
          end: "2026-11-11T20:00:00+08:00",
          status: "done",
        },
        {
          id: "b2",
          itemId: "itm_a",
          stepId: "s2",
          title: "作業四：第6至10題",
          start: "2026-11-13T09:00:00+08:00",
          end: "2026-11-13T10:00:00+08:00",
          status: "planned",
        },
      ],
    });
  });

  it("also returns items that are no longer open", () => {
    expect(call({ itemId: "itm_d" })).toMatchObject({
      id: "itm_d",
      status: "done",
      blocks: [],
    });
  });

  it("fails for an unknown item", () => {
    expect(() => call({ itemId: "nope" })).toThrow(
      new ToolError("找不到項目「nope」"),
    );
  });
});
