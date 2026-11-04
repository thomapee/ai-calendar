// @vitest-environment node
import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { openDb, type Db } from "../db/client";
import { placeBlock } from "./blocks";
import {
  addStep,
  createItem,
  deleteStep,
  listInbox,
  setItemStatus,
  setStepStatus,
  updateItem,
} from "./items";

const TZ = "Asia/Taipei";
const at = (time: string) => `2026-11-04T${time}+08:00`;

function seed(db: Db) {
  const late = createItem(db, {
    kind: "assignment",
    title: "晚交",
    due: "2026-11-20T15:59:00.000Z",
  });
  const none = createItem(db, { kind: "other", title: "沒有期限" });
  const early = createItem(db, {
    kind: "exam",
    title: "早交",
    due: "2026-11-18T15:59:00.000Z",
  });
  return { late, none, early };
}

describe("listInbox", () => {
  it("lists open items by due date with undated last", () => {
    const db = openDb(":memory:");
    const { late, none, early } = seed(db);
    const done = createItem(db, { kind: "other", title: "完成的" });
    const dropped = createItem(db, { kind: "other", title: "放棄的" });
    setItemStatus(db, done, "done");
    setItemStatus(db, dropped, "dropped");
    expect(listInbox(db).map((i) => i.id)).toEqual([early, late, none]);
  });

  it("flags steps that have a planned or done block", () => {
    const db = openDb(":memory:");
    const { early } = seed(db);
    const a = addStep(db, { itemId: early, title: "A", minutes: 30 });
    addStep(db, { itemId: early, title: "B", minutes: 30 });
    const placed = placeBlock(
      db,
      {
        itemId: early,
        stepId: a,
        start: at("14:00"),
        end: at("14:30"),
        confirmed: false,
      },
      TZ,
    );
    expect(placed.ok).toBe(true);
    const flags = listInbox(db)[0]?.steps.map((s) => [s.title, s.scheduled]);
    expect(flags).toEqual([
      ["A", true],
      ["B", false],
    ]);
  });

  it("keeps the item open when every step is done", () => {
    const db = openDb(":memory:");
    const { early } = seed(db);
    const a = addStep(db, { itemId: early, title: "A", minutes: 30 });
    setStepStatus(db, a, "done");
    expect(listInbox(db).map((i) => i.id)).toContain(early);
    deleteStep(db, a);
    expect(listInbox(db)[0]?.steps).toEqual([]);
  });
});

const revision = (db: Db) =>
  Number(
    db.get<{ value: string }>(
      sql`SELECT value FROM meta WHERE key = 'calendar_revision'`,
    ).value,
  );

describe("writes on a missing id", () => {
  it("report not found and do not bump the revision", () => {
    const db = openDb(":memory:");
    const before = revision(db);
    expect(updateItem(db, "nope", { title: "x" })).toEqual({
      ok: false,
      error: "找不到這個項目",
    });
    expect(setItemStatus(db, "nope", "done")).toEqual({
      ok: false,
      error: "找不到這個項目",
    });
    expect(setStepStatus(db, "nope", "done")).toEqual({
      ok: false,
      error: "找不到這個步驟",
    });
    expect(deleteStep(db, "nope")).toEqual({
      ok: false,
      error: "找不到這個步驟",
    });
    expect(revision(db)).toBe(before);
  });

  it("updates only the given fields and bumps once", () => {
    const db = openDb(":memory:");
    const { early } = seed(db);
    const before = revision(db);
    expect(updateItem(db, early, { title: "改名" }).ok).toBe(true);
    const item = listInbox(db).find((i) => i.id === early);
    expect(item?.title).toBe("改名");
    expect(item?.due).toBe("2026-11-18T15:59:00.000Z");
    expect(updateItem(db, early, { due: "2026-11-19T08:00:00+08:00" }).ok).toBe(
      true,
    );
    expect(listInbox(db).find((i) => i.id === early)?.due).toBe(
      "2026-11-19T00:00:00.000Z",
    );
    expect(revision(db)).toBe(before + 2);
  });
});
