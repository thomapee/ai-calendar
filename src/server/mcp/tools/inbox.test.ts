// @vitest-environment node
import { openDb } from "../../db/client";
import { seedFromG0 } from "../g0-seed";
import { listInbox } from "./inbox";
import { SMALL_NOW, SMALL_TZ, smallWeek } from "./small-week";

const db = openDb(":memory:");
seedFromG0(db, smallWeek);
const call = (args: unknown) =>
  listInbox.run(db, listInbox.input.parse(args), {
    tz: SMALL_TZ,
    now: SMALL_NOW,
  }) as { items: { id: string }[] };

describe("list_inbox", () => {
  it("lists open items by due date with planned and done minutes", () => {
    expect(call({})).toEqual({
      items: [
        {
          id: "itm_b",
          kind: "exam",
          title: "小考",
          course: null,
          due: "2026-11-13T15:00:00+08:00",
          estimateMin: 90,
          status: "open",
          notes: null,
          steps: [],
          plannedMinutes: 0,
          doneMinutes: 0,
        },
        {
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
        },
        {
          id: "itm_c",
          kind: "other",
          title: "整理筆記",
          course: null,
          due: null,
          estimateMin: null,
          status: "open",
          notes: null,
          steps: [],
          plannedMinutes: 0,
          doneMinutes: 0,
        },
      ],
    });
  });

  it("filters by kind", () => {
    expect(call({ kind: "exam" }).items.map((i) => i.id)).toEqual(["itm_b"]);
  });

  it("filters by course id, name part or code", () => {
    for (const course of ["crs_a", "微積", "math1101"]) {
      expect(call({ course }).items.map((i) => i.id)).toEqual(["itm_a"]);
    }
    expect(call({ course: "不存在" }).items).toEqual([]);
  });

  it("treats an empty or blank course as no filter", () => {
    for (const course of ["", "  "]) {
      expect(call({ course }).items).toHaveLength(3);
    }
  });
});
