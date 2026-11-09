// @vitest-environment node
import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { ulid } from "ulid";
import { openDb, type Db } from "../db/client";
import { blocks, items, steps } from "../db/schema";
import { createCourse } from "./courses";
import {
  closeCheckin,
  getCheckin,
  rescheduleAllOverdue,
  resolveOverdue,
} from "./checkin";
import { addStep, createItem, listInbox } from "./items";

const TZ = "Asia/Taipei";
const NOW = Date.parse("2026-11-04T12:00:00+08:00");
const at = (day: string, time: string) => `2026-11-${day}T${time}+08:00`;
const iso = (s: string) => new Date(s).toISOString();

const revision = (db: Db) =>
  Number(
    db.get<{ value: string }>(
      sql`SELECT value FROM meta WHERE key = 'calendar_revision'`,
    ).value,
  );

function addBlock(
  db: Db,
  itemId: string,
  stepId: string | null,
  start: string,
  end: string,
): string {
  const id = ulid();
  db.insert(blocks)
    .values({ id, itemId, stepId, start: iso(start), end: iso(end) })
    .run();
  return id;
}

const blockRow = (db: Db, id: string) =>
  db.select().from(blocks).where(eq(blocks.id, id)).get();

function seed(db: Db) {
  const item = createItem(db, { kind: "assignment", title: "報告" });
  const step = addStep(db, { itemId: item, title: "找資料", minutes: 60 });
  const stepBlock = addBlock(
    db,
    item,
    step,
    at("04", "09:00"),
    at("04", "10:00"),
  );
  return { item, step, stepBlock };
}

describe("autoOpen", () => {
  it("is true until the check-in is closed for the day", () => {
    const db = openDb(":memory:");
    const before = getCheckin(db, TZ, NOW);
    expect(before.today).toBe("2026-11-04");
    expect(before.tomorrow).toBe("2026-11-05");
    expect(before.autoOpen).toBe(true);
    closeCheckin(db, "2026-11-04", NOW, []);
    expect(getCheckin(db, TZ, NOW).autoOpen).toBe(false);
    expect(getCheckin(db, TZ, NOW + 24 * 3600_000).autoOpen).toBe(true);
  });
});

describe("overdue", () => {
  it("lists planned blocks that ended before now, titled like the grid", () => {
    const db = openDb(":memory:");
    const course = createCourse(db, { name: "統計", color: "#336699" });
    const item = createItem(db, {
      kind: "assignment",
      title: "作業",
      courseId: course,
    });
    const step = addStep(db, { itemId: item, title: "第一題", minutes: 30 });
    const ended = addBlock(
      db,
      item,
      step,
      at("04", "10:00"),
      at("04", "11:59"),
    );
    addBlock(db, item, null, at("04", "11:00"), at("04", "12:30"));
    addBlock(db, item, null, at("04", "13:00"), at("04", "14:00"));
    const { overdue } = getCheckin(db, TZ, NOW);
    expect(overdue).toEqual([
      {
        blockId: ended,
        title: "統計：第一題",
        start: Date.parse(at("04", "10:00")),
        end: Date.parse(at("04", "11:59")),
        itemId: item,
        stepId: step,
      },
    ]);
  });

  it("orders by start", () => {
    const db = openDb(":memory:");
    const item = createItem(db, { kind: "other", title: "雜事" });
    const later = addBlock(
      db,
      item,
      null,
      at("04", "10:00"),
      at("04", "11:00"),
    );
    const earlier = addBlock(
      db,
      item,
      null,
      at("03", "10:00"),
      at("03", "11:00"),
    );
    expect(getCheckin(db, TZ, NOW).overdue.map((b) => b.blockId)).toEqual([
      earlier,
      later,
    ]);
  });
});

describe("resolveOverdue", () => {
  it("reschedule cancels the block and the step returns to the inbox", () => {
    const db = openDb(":memory:");
    const { item, step, stepBlock } = seed(db);
    expect(listInbox(db)[0]?.steps[0]?.scheduled).toBe(true);
    const before = revision(db);
    expect(resolveOverdue(db, stepBlock, "reschedule", NOW).ok).toBe(true);
    expect(revision(db)).toBe(before + 1);
    const row = blockRow(db, stepBlock);
    expect(row?.status).toBe("cancelled");
    expect(row?.reviewedAt).toBe(new Date(NOW).toISOString());
    expect(listInbox(db)[0]?.steps[0]?.scheduled).toBe(false);
    expect(listInbox(db)[0]?.id).toBe(item);
    expect(
      db.select().from(steps).where(eq(steps.id, step)).get()?.status,
    ).toBe("todo");
  });

  it("drop with a step drops only the step", () => {
    const db = openDb(":memory:");
    const { item, step, stepBlock } = seed(db);
    expect(resolveOverdue(db, stepBlock, "drop", NOW).ok).toBe(true);
    expect(blockRow(db, stepBlock)?.status).toBe("cancelled");
    expect(
      db.select().from(steps).where(eq(steps.id, step)).get()?.status,
    ).toBe("dropped");
    expect(
      db.select().from(items).where(eq(items.id, item)).get()?.status,
    ).toBe("open");
  });

  it("done with a step completes only the step", () => {
    const db = openDb(":memory:");
    const { item, step, stepBlock } = seed(db);
    expect(resolveOverdue(db, stepBlock, "done", NOW).ok).toBe(true);
    expect(blockRow(db, stepBlock)?.status).toBe("done");
    const row = db.select().from(steps).where(eq(steps.id, step)).get();
    expect(row?.status).toBe("done");
    // The app's clock, like reviewedAt (PLANNER_FAKE_NOW in evals).
    expect(row?.updatedAt).toBe(new Date(NOW).toISOString());
    expect(
      db.select().from(items).where(eq(items.id, item)).get()?.status,
    ).toBe("open");
  });

  it("drop without a step drops the item and cancels its future blocks", () => {
    const db = openDb(":memory:");
    const item = createItem(db, { kind: "other", title: "雜事" });
    const past = addBlock(db, item, null, at("04", "09:00"), at("04", "10:00"));
    const future = addBlock(
      db,
      item,
      null,
      at("06", "09:00"),
      at("06", "10:00"),
    );
    const before = revision(db);
    expect(resolveOverdue(db, past, "drop", NOW).ok).toBe(true);
    expect(revision(db)).toBe(before + 1);
    expect(
      db.select().from(items).where(eq(items.id, item)).get()?.status,
    ).toBe("dropped");
    expect(blockRow(db, future)?.status).toBe("cancelled");
  });

  it("done without a step completes the item", () => {
    const db = openDb(":memory:");
    const item = createItem(db, { kind: "other", title: "雜事" });
    const past = addBlock(db, item, null, at("04", "09:00"), at("04", "10:00"));
    expect(resolveOverdue(db, past, "done", NOW).ok).toBe(true);
    expect(blockRow(db, past)?.status).toBe("done");
    expect(
      db.select().from(items).where(eq(items.id, item)).get()?.status,
    ).toBe("done");
    expect(listInbox(db)).toEqual([]);
  });

  it("refuses a second resolve, an unknown id and a block not yet over", () => {
    const db = openDb(":memory:");
    const { item, stepBlock } = seed(db);
    const notOver = addBlock(
      db,
      item,
      null,
      at("04", "13:00"),
      at("04", "14:00"),
    );
    expect(resolveOverdue(db, stepBlock, "done", NOW).ok).toBe(true);
    const before = revision(db);
    const failure = { ok: false, error: "這個時段已處理過" };
    expect(resolveOverdue(db, stepBlock, "done", NOW)).toEqual(failure);
    expect(resolveOverdue(db, "nope", "drop", NOW)).toEqual(failure);
    expect(resolveOverdue(db, notOver, "drop", NOW)).toEqual(failure);
    expect(revision(db)).toBe(before);
  });
});

describe("rescheduleAllOverdue", () => {
  it("cancels every overdue block and returns the count", () => {
    const db = openDb(":memory:");
    const { stepBlock } = seed(db);
    const item = createItem(db, { kind: "other", title: "雜事" });
    const other = addBlock(
      db,
      item,
      null,
      at("03", "09:00"),
      at("03", "10:00"),
    );
    const future = addBlock(
      db,
      item,
      null,
      at("05", "09:00"),
      at("05", "10:00"),
    );
    const before = revision(db);
    expect(rescheduleAllOverdue(db, NOW)).toBe(2);
    expect(revision(db)).toBe(before + 1);
    expect(blockRow(db, stepBlock)?.status).toBe("cancelled");
    expect(blockRow(db, other)?.status).toBe("cancelled");
    expect(blockRow(db, other)?.reviewedAt).not.toBeNull();
    expect(blockRow(db, future)?.status).toBe("planned");
    expect(getCheckin(db, TZ, NOW).overdue).toEqual([]);
  });

  it("returns 0 without bumping when nothing is overdue", () => {
    const db = openDb(":memory:");
    const before = revision(db);
    expect(rescheduleAllOverdue(db, NOW)).toBe(0);
    expect(revision(db)).toBe(before);
  });
});

describe("closeCheckin", () => {
  it("marks the remaining overdue blocks missed so they are never asked again", () => {
    const db = openDb(":memory:");
    const { stepBlock } = seed(db);
    const before = revision(db);
    closeCheckin(db, "2026-11-04", NOW, [stepBlock]);
    expect(revision(db)).toBe(before + 1);
    expect(blockRow(db, stepBlock)?.status).toBe("missed");
    expect(blockRow(db, stepBlock)?.reviewedAt).not.toBeNull();
    expect(getCheckin(db, TZ, NOW).overdue).toEqual([]);
    expect(getCheckin(db, TZ, NOW + 24 * 3600_000).overdue).toEqual([]);
  });
});

describe("tomorrow and dueSoon", () => {
  it("lists tomorrow's events of every kind, sorted, in the local day", () => {
    const db = openDb(":memory:");
    const item = createItem(db, { kind: "other", title: "雜事" });
    const mid = addBlock(db, item, null, at("05", "10:00"), at("05", "11:00"));
    const first = addBlock(
      db,
      item,
      null,
      at("05", "08:00"),
      at("05", "09:00"),
    );
    addBlock(db, item, null, at("04", "23:00"), at("04", "23:30"));
    addBlock(db, item, null, at("06", "00:00"), at("06", "01:00"));
    expect(getCheckin(db, TZ, NOW).tomorrowEvents.map((e) => e.id)).toEqual([
      first,
      mid,
    ]);
  });

  it("includes open items due from now through today + 3 only", () => {
    const db = openDb(":memory:");
    const make = (title: string, due: string) =>
      createItem(db, { kind: "assignment", title, due: iso(due) });
    make("過期", at("04", "11:59"));
    const now = make("現在", at("04", "12:00"));
    const edge = make("第三天", at("07", "23:59"));
    make("第四天", at("08", "00:00"));
    createItem(db, { kind: "other", title: "沒期限" });
    expect(getCheckin(db, TZ, NOW).dueSoon.map((i) => i.id)).toEqual([
      now,
      edge,
    ]);
  });
});

describe("asked exactly once", () => {
  it("drops the item's other overdue blocks from the list once it is dropped", () => {
    const db = openDb(":memory:");
    const item = createItem(db, { kind: "other", title: "雜事" });
    const a = addBlock(db, item, null, at("04", "08:00"), at("04", "09:00"));
    const b = addBlock(db, item, null, at("04", "10:00"), at("04", "11:00"));
    expect(resolveOverdue(db, a, "drop", NOW).ok).toBe(true);
    expect(getCheckin(db, TZ, NOW).overdue).toEqual([]);
    const before = revision(db);
    expect(resolveOverdue(db, b, "done", NOW)).toEqual({
      ok: false,
      error: "這個時段已處理過",
    });
    expect(revision(db)).toBe(before);
    expect(
      db.select().from(items).where(eq(items.id, item)).get()?.status,
    ).toBe("dropped");
  });

  it("does the same for two overdue blocks of one dropped step", () => {
    const db = openDb(":memory:");
    const item = createItem(db, { kind: "other", title: "雜事" });
    const step = addStep(db, { itemId: item, title: "步驟", minutes: 60 });
    const a = addBlock(db, item, step, at("04", "08:00"), at("04", "09:00"));
    const b = addBlock(db, item, step, at("04", "10:00"), at("04", "11:00"));
    expect(resolveOverdue(db, a, "drop", NOW).ok).toBe(true);
    expect(getCheckin(db, TZ, NOW).overdue).toEqual([]);
    expect(resolveOverdue(db, b, "done", NOW).ok).toBe(false);
    expect(
      db.select().from(steps).where(eq(steps.id, step)).get()?.status,
    ).toBe("dropped");
  });

  it("does not ask about blocks of a done item in rescheduleAll or close", () => {
    const db = openDb(":memory:");
    const item = createItem(db, { kind: "other", title: "雜事" });
    const a = addBlock(db, item, null, at("04", "08:00"), at("04", "09:00"));
    const b = addBlock(db, item, null, at("04", "10:00"), at("04", "11:00"));
    resolveOverdue(db, a, "done", NOW);
    expect(rescheduleAllOverdue(db, NOW)).toBe(0);
    closeCheckin(db, "2026-11-04", NOW, [b]);
    expect(blockRow(db, b)?.status).toBe("planned");
  });

  it("sets reviewedAt on drop and done", () => {
    const db = openDb(":memory:");
    const item = createItem(db, { kind: "other", title: "雜事" });
    const step = addStep(db, { itemId: item, title: "步驟", minutes: 60 });
    const a = addBlock(db, item, step, at("04", "08:00"), at("04", "09:00"));
    const b = addBlock(db, item, null, at("04", "10:00"), at("04", "11:00"));
    resolveOverdue(db, a, "drop", NOW);
    resolveOverdue(db, b, "done", NOW);
    expect(blockRow(db, a)?.reviewedAt).toBe(new Date(NOW).toISOString());
    expect(blockRow(db, b)?.reviewedAt).toBe(new Date(NOW).toISOString());
  });

  it("treats a block ending exactly at now as not overdue", () => {
    const db = openDb(":memory:");
    const item = createItem(db, { kind: "other", title: "雜事" });
    addBlock(db, item, null, at("04", "11:00"), at("04", "12:00"));
    expect(getCheckin(db, TZ, NOW).overdue).toEqual([]);
  });
});

describe("closeCheckin scope", () => {
  it("leaves blocks the student was not shown for next time", () => {
    const db = openDb(":memory:");
    const item = createItem(db, { kind: "other", title: "雜事" });
    const shown = addBlock(
      db,
      item,
      null,
      at("04", "08:00"),
      at("04", "09:00"),
    );
    const late = addBlock(db, item, null, at("04", "10:00"), at("04", "11:00"));
    closeCheckin(db, "2026-11-04", NOW, [shown]);
    expect(blockRow(db, shown)?.status).toBe("missed");
    expect(blockRow(db, late)?.status).toBe("planned");
    expect(blockRow(db, late)?.reviewedAt).toBeNull();
    const checkin = getCheckin(db, TZ, NOW);
    expect(checkin.autoOpen).toBe(false);
    expect(checkin.overdue.map((b) => b.blockId)).toEqual([late]);
  });

  it("bumps only when the date changes or a block is marked", () => {
    const db = openDb(":memory:");
    closeCheckin(db, "2026-11-04", NOW, []);
    const before = revision(db);
    closeCheckin(db, "2026-11-04", NOW, []);
    expect(revision(db)).toBe(before);
    const item = createItem(db, { kind: "other", title: "雜事" });
    const id = addBlock(db, item, null, at("04", "08:00"), at("04", "09:00"));
    const mid = revision(db);
    closeCheckin(db, "2026-11-04", NOW, [id]);
    expect(revision(db)).toBe(mid + 1);
    closeCheckin(db, "2026-11-05", NOW, []);
    expect(revision(db)).toBe(mid + 2);
  });
});

describe("tomorrow across a week boundary", () => {
  it("reads next week's Monday when today is Sunday", () => {
    const db = openDb(":memory:");
    const item = createItem(db, { kind: "other", title: "雜事" });
    const monday = addBlock(
      db,
      item,
      null,
      at("09", "09:00"),
      at("09", "10:00"),
    );
    addBlock(db, item, null, at("08", "09:00"), at("08", "10:00"));
    const sunday = Date.parse(at("08", "12:00"));
    const checkin = getCheckin(db, TZ, sunday);
    expect(checkin.tomorrow).toBe("2026-11-09");
    expect(checkin.tomorrowEvents.map((e) => e.id)).toEqual([monday]);
  });
});
