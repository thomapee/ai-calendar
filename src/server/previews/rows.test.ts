// @vitest-environment node
import { ulid } from "ulid";
import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../db/client";
import { blocks } from "../db/schema";
import { deleteBlock } from "../planner/blocks";
import { createCourse } from "../planner/courses";
import { addStep, createItem } from "../planner/items";
import { createPreview, getPreview } from "./previews";
import { OP_LABEL, previewRows } from "./rows";

const TZ = "Asia/Taipei";
const at = (date: string, time: string) => `${date}T${time}:00+08:00`;
const NOW = Date.parse(at("2026-11-08", "12:00"));

function addBlock(
  db: Db,
  itemId: string,
  start: string,
  end: string,
  stepId: string | null = null,
): string {
  const id = ulid();
  db.insert(blocks)
    .values({
      id,
      itemId,
      stepId,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
    })
    .run();
  return id;
}

function setup() {
  const db = openDb(":memory:");
  const courseId = createCourse(db, { name: "統計學", color: "#336699" });
  const hw = createItem(db, {
    kind: "assignment",
    title: "作業",
    courseId,
    due: at("2026-11-13", "23:59"),
  });
  const step = addStep(db, { itemId: hw, title: "讀第三章", minutes: 60 });
  const free = createItem(db, { kind: "other", title: "自由" });
  // Friday and Sunday of the week of 11/09; the move lands on Monday 11/16.
  const moved = addBlock(
    db,
    hw,
    at("2026-11-13", "19:00"),
    at("2026-11-13", "20:00"),
    step,
  );
  const removed = addBlock(
    db,
    free,
    at("2026-11-15", "15:00"),
    at("2026-11-15", "16:00"),
  );
  const { previewId } = createPreview(
    db,
    {
      summary: "把讀書移到下週",
      changes: [
        {
          op: "add",
          itemId: free,
          start: at("2026-11-14", "09:30"),
          end: at("2026-11-14", "10:30"),
        },
        {
          op: "move",
          blockId: moved,
          start: at("2026-11-16", "09:30"),
          end: at("2026-11-16", "10:30"),
        },
        { op: "remove", blockId: removed },
      ],
    },
    TZ,
    NOW,
  );
  const preview = getPreview(db, previewId);
  if (!preview) throw new Error("preview not stored");
  return { db, preview, removed };
}

describe("previewRows", () => {
  it("describes an add, a move and a remove across a week boundary", () => {
    const { db, preview } = setup();
    expect(previewRows(db, preview, TZ)).toEqual([
      {
        index: 0,
        op: "add",
        title: "自由",
        toText: "11/14（六）09:30–10:30",
        to: {
          start: "2026-11-14T09:30:00.000+08:00",
          end: "2026-11-14T10:30:00.000+08:00",
        },
        reasons: [],
      },
      {
        index: 1,
        op: "move",
        title: "統計學：讀第三章",
        fromText: "11/13（五）19:00–20:00",
        from: {
          start: "2026-11-13T19:00:00.000+08:00",
          end: "2026-11-13T20:00:00.000+08:00",
        },
        toText: "11/16（一）09:30–10:30",
        to: {
          start: "2026-11-16T09:30:00.000+08:00",
          end: "2026-11-16T10:30:00.000+08:00",
        },
        reasons: [
          {
            status: "after_deadline",
            message: "已超過截止（11/13（五）23:59）",
          },
        ],
      },
      {
        index: 2,
        op: "remove",
        title: "自由",
        fromText: "11/15（日）15:00–16:00",
        from: {
          start: "2026-11-15T15:00:00.000+08:00",
          end: "2026-11-15T16:00:00.000+08:00",
        },
        reasons: [],
      },
    ]);
  });

  it("still renders a row whose block no longer exists", () => {
    const { db, preview, removed } = setup();
    deleteBlock(db, removed);
    expect(previewRows(db, preview, TZ)[2]).toEqual({
      index: 2,
      op: "remove",
      title: "已不存在的時段",
      reasons: [],
    });
  });

  it("labels the operations in zh-Hant", () => {
    expect(OP_LABEL).toEqual({ add: "新增", move: "移動", remove: "刪除" });
  });
});
