// @vitest-environment node
import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { openDb, type Db } from "../db/client";
import { blocks, items } from "../db/schema";
import { placeBlock, setBlockStatus } from "./blocks";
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
    expect(listInbox(db)[0]?.steps[0]?.updatedAt).toBeNull();
    setStepStatus(db, a, "done");
    // The agent tab's change stamp reads the newest step status change.
    expect(listInbox(db)[0]?.steps[0]?.updatedAt).toEqual(expect.any(String));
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

  it("does not bump the revision when nothing changes", () => {
    const db = openDb(":memory:");
    const { early } = seed(db);
    const before = revision(db);
    expect(
      updateItem(db, early, {
        title: listInbox(db).find((i) => i.id === early)?.title,
        due: "2026-11-18T23:59:00+08:00",
      }),
    ).toEqual({ ok: true, data: {} });
    expect(revision(db)).toBe(before);
  });
});

describe("updateItem clearing and provenance", () => {
  const rowOf = (db: Db, id: string) =>
    db.select().from(items).where(eq(items.id, id)).get();
  const makeIcs = (db: Db) => {
    const id = createItem(db, {
      kind: "assignment",
      title: "匯入",
      due: "2026-11-20T15:59:00.000Z",
    });
    db.update(items).set({ origin: "ics" }).where(eq(items.id, id)).run();
    return id;
  };

  it("clears due, notes, course and estimate with null", () => {
    const db = openDb(":memory:");
    const id = createItem(db, {
      kind: "assignment",
      title: "有全部",
      due: "2026-11-20T15:59:00.000Z",
      notes: "筆記",
      estimateMinutes: 30,
    });
    expect(
      updateItem(db, id, {
        due: null,
        notes: null,
        courseId: null,
        estimateMinutes: null,
      }),
    ).toEqual({ ok: true, data: {} });
    expect(rowOf(db, id)).toMatchObject({
      due: null,
      notes: null,
      courseId: null,
      estimateMinutes: null,
    });
  });

  it("records only changed fields, deduplicated, for ics items", () => {
    const db = openDb(":memory:");
    const id = makeIcs(db);
    updateItem(db, id, {
      title: "匯入",
      notes: "新備註",
      due: "2026-11-20T15:59:00.000Z",
    });
    expect(JSON.parse(rowOf(db, id)!.editedFields)).toEqual(["notes"]);
    updateItem(db, id, { notes: "再改", title: "新名稱", due: null });
    expect(JSON.parse(rowOf(db, id)!.editedFields)).toEqual([
      "notes",
      "title",
      "due",
    ]);
  });

  it("leaves editedFields empty for non-ics items", () => {
    const db = openDb(":memory:");
    const { early } = seed(db);
    updateItem(db, early, { title: "改名" });
    expect(rowOf(db, early)!.editedFields).toBe("[]");
  });

  it("warns when the new due is before planned blocks, only if due changed", () => {
    const db = openDb(":memory:");
    const { early } = seed(db);
    const r = placeBlock(
      db,
      { itemId: early, start: at("14:00"), end: at("15:00"), confirmed: true },
      TZ,
    );
    expect(r.ok).toBe(true);
    expect(updateItem(db, early, { due: at("14:30") })).toEqual({
      ok: true,
      data: { warning: "有 1 個已排時段在新的截止時間之後" },
    });
    // Unchanged due: no warning even though a block is still after it.
    expect(updateItem(db, early, { due: at("14:30"), title: "x" })).toEqual({
      ok: true,
      data: {},
    });
    expect(updateItem(db, early, { due: at("16:00") })).toEqual({
      ok: true,
      data: {},
    });
  });
});

describe("setItemStatus and planned blocks", () => {
  const NOW = Date.parse(at("12:00"));
  const place = (db: Db, itemId: string, start: string, end: string) => {
    const r = placeBlock(db, { itemId, start, end, confirmed: true }, TZ);
    if (!r.ok) throw new Error("setup failed");
    return r.data.blockId;
  };
  const statusOf = (db: Db, id: string) =>
    db.select().from(blocks).where(eq(blocks.id, id)).get()?.status;

  it.each(["dropped", "done"] as const)(
    "cancels future planned blocks when the item becomes %s",
    (status) => {
      const db = openDb(":memory:");
      const { early } = seed(db);
      const future = place(db, early, at("14:00"), at("15:00"));
      const past = place(db, early, at("08:00"), at("09:00"));
      const doneBlock = place(db, early, at("16:00"), at("17:00"));
      setBlockStatus(db, doneBlock, "done");
      const before = revision(db);

      expect(setItemStatus(db, early, status, NOW).ok).toBe(true);

      expect(statusOf(db, future)).toBe("cancelled");
      expect(statusOf(db, past)).toBe("planned");
      expect(statusOf(db, doneBlock)).toBe("done");
      expect(revision(db)).toBe(before + 1);

      const other = createItem(db, { kind: "other", title: "別的" });
      const again = placeBlock(
        db,
        {
          itemId: other,
          start: at("14:00"),
          end: at("15:00"),
          confirmed: false,
        },
        TZ,
      );
      expect(again.ok).toBe(true);
    },
  );

  it("leaves planned blocks alone when the item is reopened", () => {
    const db = openDb(":memory:");
    const { early } = seed(db);
    const future = place(db, early, at("14:00"), at("15:00"));
    setItemStatus(db, early, "open", NOW);
    expect(statusOf(db, future)).toBe("planned");
  });
});
