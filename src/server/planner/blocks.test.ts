// @vitest-environment node
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../db/client";
import { blocks } from "../db/schema";
import { deleteBlock, moveBlock, placeBlock, setBlockStatus } from "./blocks";
import { addSession, createCommitment, createCourse } from "./courses";
import { addStep, createItem, setItemStatus, setStepStatus } from "./items";
import { updateSettings } from "./settings";
import { blockInput } from "./validation";

const TZ = "Asia/Taipei";
// Wednesday 2026-11-04, Taipei (UTC+8).
const at = (time: string, date = "2026-11-04") => `${date}T${time}+08:00`;

const revision = (db: Db) =>
  Number(
    db.get<{ value: string }>(
      sql`SELECT value FROM meta WHERE key = 'calendar_revision'`,
    ).value,
  );
const blockCount = (db: Db) => db.select().from(blocks).all().length;

function setup() {
  const db = openDb(":memory:");
  const day = { start: "08:00", end: "23:00" };
  updateSettings(db, {
    semesterStart: "2026-09-01",
    semesterEnd: "2027-01-15",
    studyWindows: {
      "1": day,
      "2": day,
      "3": day,
      "4": day,
      "5": day,
      "6": day,
      "7": day,
    },
  });
  const courseId = createCourse(db, { name: "統計學", color: "#336699" });
  addSession(db, {
    courseId,
    weekday: 3,
    startTime: "10:20",
    endTime: "12:10",
  });
  const itemId = createItem(db, {
    kind: "assignment",
    title: "作業",
    courseId,
    due: "2026-11-04T10:00:00.000Z", // 18:00 local
  });
  const free = createItem(db, { kind: "other", title: "自由" });
  return { db, itemId, free };
}

describe("placeBlock", () => {
  it("asks for confirmation over a class and saves nothing", () => {
    const { db, free } = setup();
    const before = revision(db);
    const input = { itemId: free, start: at("11:00"), end: at("12:00") };
    expect(placeBlock(db, { ...input, confirmed: false }, TZ)).toEqual({
      ok: false,
      needsConfirm: true,
      error: "會撞到 統計學（10:20–12:10）",
    });
    expect(blockCount(db)).toBe(0);
    expect(revision(db)).toBe(before);

    const saved = placeBlock(db, { ...input, confirmed: true }, TZ);
    expect(saved.ok).toBe(true);
    expect(blockCount(db)).toBe(1);
    expect(revision(db)).toBe(before + 1);
  });

  it("flags a block that ends after the due date", () => {
    const { db, itemId } = setup();
    const r = placeBlock(
      db,
      { itemId, start: at("17:30"), end: at("18:30"), confirmed: false },
      TZ,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.needsConfirm).toBe(true);
      expect(r.error.startsWith("已過截止（")).toBe(true);
    }
    expect(blockCount(db)).toBe(0);
  });

  it("flags a block outside the study window", () => {
    const { db, free } = setup();
    const r = placeBlock(
      db,
      { itemId: free, start: at("06:00"), end: at("07:00"), confirmed: false },
      TZ,
    );
    expect(r).toEqual({
      ok: false,
      needsConfirm: true,
      error: "不在可安排時間內",
    });
  });

  it("refuses a block crossing midnight even when confirmed", () => {
    const { db, free } = setup();
    const before = revision(db);
    const r = placeBlock(
      db,
      {
        itemId: free,
        start: at("23:30"),
        end: at("00:30", "2026-11-05"),
        confirmed: true,
      },
      TZ,
    );
    expect(r).toEqual({ ok: false, error: "時段不能跨過午夜" });
    expect(blockCount(db)).toBe(0);
    expect(revision(db)).toBe(before);
  });

  it("allows a block ending exactly at 24:00", () => {
    const { db, free } = setup();
    const r = placeBlock(
      db,
      {
        itemId: free,
        start: at("23:00"),
        end: at("00:00", "2026-11-05"),
        confirmed: true,
      },
      TZ,
    );
    expect(r.ok).toBe(true);
  });

  it("refuses an end that is not after the start", () => {
    const { db, free } = setup();
    const r = placeBlock(
      db,
      { itemId: free, start: at("14:00"), end: at("14:00"), confirmed: true },
      TZ,
    );
    expect(r).toEqual({ ok: false, error: "結束時間必須晚於開始時間" });
  });

  it("places an item without a due date in free time", () => {
    const { db, free } = setup();
    const r = placeBlock(
      db,
      { itemId: free, start: at("14:00"), end: at("15:00"), confirmed: false },
      TZ,
    );
    expect(r.ok).toBe(true);
  });

  it("refuses an unknown item or a step of another item", () => {
    const { db, free, itemId } = setup();
    expect(
      placeBlock(
        db,
        {
          itemId: "nope",
          start: at("14:00"),
          end: at("15:00"),
          confirmed: true,
        },
        TZ,
      ),
    ).toEqual({ ok: false, error: "找不到這個事項" });
    expect(
      placeBlock(
        db,
        {
          itemId: free,
          stepId: itemId,
          start: at("14:00"),
          end: at("15:00"),
          confirmed: true,
        },
        TZ,
      ),
    ).toEqual({ ok: false, error: "找不到這個步驟" });
    expect(blockCount(db)).toBe(0);
  });

  it.each(["done", "dropped"] as const)(
    "refuses a new block on a %s item, like the agent's preview",
    (status) => {
      const { db, free } = setup();
      setItemStatus(db, free, status);
      expect(
        placeBlock(
          db,
          {
            itemId: free,
            start: at("14:00"),
            end: at("15:00"),
            confirmed: true,
          },
          TZ,
        ),
      ).toEqual({ ok: false, error: "這個事項已經完成或不做了" });
      expect(blockCount(db)).toBe(0);
    },
  );

  it.each(["done", "dropped"] as const)(
    "refuses a new block on a %s step, like the agent's preview",
    (status) => {
      const { db, free } = setup();
      const stepId = addStep(db, { itemId: free, title: "讀", minutes: 30 });
      setStepStatus(db, stepId, status);
      expect(
        placeBlock(
          db,
          {
            itemId: free,
            stepId,
            start: at("14:00"),
            end: at("15:00"),
            confirmed: true,
          },
          TZ,
        ),
      ).toEqual({ ok: false, error: "這個步驟已經完成或不做了" });
      expect(blockCount(db)).toBe(0);
    },
  );
});

describe("moveBlock", () => {
  it("accepts overlapping its own old position", () => {
    const { db, free } = setup();
    const placed = placeBlock(
      db,
      { itemId: free, start: at("14:00"), end: at("15:00"), confirmed: false },
      TZ,
    );
    if (!placed.ok) throw new Error("setup failed");
    const r = moveBlock(
      db,
      {
        blockId: placed.data.blockId,
        start: at("14:30"),
        end: at("15:30"),
        confirmed: false,
      },
      TZ,
    );
    expect(r.ok).toBe(true);
    const row = db
      .select()
      .from(blocks)
      .where(eq(blocks.id, placed.data.blockId))
      .get();
    expect(row?.start).toBe("2026-11-04T06:30:00.000Z");
  });

  it("asks for confirmation when moving onto a class and leaves the block", () => {
    const { db, free } = setup();
    const placed = placeBlock(
      db,
      { itemId: free, start: at("14:00"), end: at("15:00"), confirmed: false },
      TZ,
    );
    if (!placed.ok) throw new Error("setup failed");
    const before = revision(db);
    const r = moveBlock(
      db,
      {
        blockId: placed.data.blockId,
        start: at("11:00"),
        end: at("12:00"),
        confirmed: false,
      },
      TZ,
    );
    expect(r).toMatchObject({ ok: false, needsConfirm: true });
    expect(revision(db)).toBe(before);
    expect(
      db.select().from(blocks).where(eq(blocks.id, placed.data.blockId)).get()
        ?.start,
    ).toBe("2026-11-04T06:00:00.000Z");
  });

  it("refuses an unknown block", () => {
    const { db } = setup();
    expect(
      moveBlock(
        db,
        {
          blockId: "nope",
          start: at("11:00"),
          end: at("12:00"),
          confirmed: true,
        },
        TZ,
      ),
    ).toEqual({ ok: false, error: "找不到這個時段" });
  });

  it.each(["done", "missed", "cancelled"] as const)(
    "refuses to move a %s block and leaves it where it was",
    (status) => {
      const { db, free } = setup();
      const placed = placeBlock(
        db,
        {
          itemId: free,
          start: at("14:00"),
          end: at("15:00"),
          confirmed: false,
        },
        TZ,
      );
      if (!placed.ok) throw new Error("setup failed");
      setBlockStatus(db, placed.data.blockId, status);
      const before = revision(db);
      expect(
        moveBlock(
          db,
          {
            blockId: placed.data.blockId,
            start: at("15:00"),
            end: at("16:00"),
            confirmed: true,
          },
          TZ,
        ),
      ).toEqual({ ok: false, error: "只能變更排定中的時段" });
      expect(revision(db)).toBe(before);
      expect(
        db.select().from(blocks).where(eq(blocks.id, placed.data.blockId)).get()
          ?.start,
      ).toBe("2026-11-04T06:00:00.000Z");
    },
  );
});

describe("block status and delete", () => {
  it("report not found for a missing id without bumping the revision", () => {
    const { db } = setup();
    const before = revision(db);
    expect(setBlockStatus(db, "nope", "done")).toEqual({
      ok: false,
      error: "找不到這個時段",
    });
    expect(deleteBlock(db, "nope")).toEqual({
      ok: false,
      error: "找不到這個時段",
    });
    expect(revision(db)).toBe(before);
  });

  it("changes and deletes an existing block", () => {
    const { db, free } = setup();
    const placed = placeBlock(
      db,
      { itemId: free, start: at("14:00"), end: at("15:00"), confirmed: false },
      TZ,
    );
    if (!placed.ok) throw new Error("setup failed");
    const before = revision(db);
    expect(setBlockStatus(db, placed.data.blockId, "cancelled").ok).toBe(true);
    expect(deleteBlock(db, placed.data.blockId).ok).toBe(true);
    expect(blockCount(db)).toBe(0);
    expect(revision(db)).toBe(before + 2);
  });
});

describe("core placement rules, for placing and moving", () => {
  // `itemId` is due 18:00 on 2026-11-04 and the class runs 10:20-12:10.
  const scenarios = [
    { name: "a class", start: "11:00", end: "12:00" },
    { name: "a commitment", start: "09:00", end: "10:00" },
    { name: "another planned block", start: "16:30", end: "17:30" },
    { name: "the deadline", start: "17:30", end: "18:30" },
    { name: "the study window", start: "06:00", end: "07:00" },
  ];

  function world() {
    const w = setup();
    createCommitment(w.db, {
      title: "社團",
      kind: "club",
      weekday: 3,
      startTime: "08:30",
      endTime: "09:30",
    });
    const other = placeBlock(
      w.db,
      {
        itemId: w.free,
        start: at("16:00"),
        end: at("17:00"),
        confirmed: false,
      },
      TZ,
    );
    if (!other.ok) throw new Error("setup failed");
    return w;
  }

  describe.each(scenarios)("$name", ({ start, end }) => {
    it("placeBlock asks first, saves nothing, then saves when confirmed", () => {
      const { db, itemId } = world();
      const count = blockCount(db);
      const before = revision(db);
      const input = { itemId, start: at(start), end: at(end) };

      const refused = placeBlock(db, { ...input, confirmed: false }, TZ);
      expect(refused).toMatchObject({ ok: false, needsConfirm: true });
      expect(blockCount(db)).toBe(count);
      expect(revision(db)).toBe(before);

      expect(placeBlock(db, { ...input, confirmed: true }, TZ).ok).toBe(true);
      expect(blockCount(db)).toBe(count + 1);
      expect(revision(db)).toBe(before + 1);
    });

    it("moveBlock asks first, leaves the block, then moves it when confirmed", () => {
      const { db, itemId } = world();
      const placed = placeBlock(
        db,
        { itemId, start: at("14:00"), end: at("15:00"), confirmed: false },
        TZ,
      );
      if (!placed.ok) throw new Error("setup failed");
      const id = placed.data.blockId;
      const startOf = () =>
        db.select().from(blocks).where(eq(blocks.id, id)).get()?.start;
      const original = startOf();
      const before = revision(db);
      const input = { blockId: id, start: at(start), end: at(end) };

      const refused = moveBlock(db, { ...input, confirmed: false }, TZ);
      expect(refused).toMatchObject({ ok: false, needsConfirm: true });
      expect(startOf()).toBe(original);
      expect(revision(db)).toBe(before);

      expect(moveBlock(db, { ...input, confirmed: true }, TZ).ok).toBe(true);
      expect(startOf()).toBe(new Date(at(start)).toISOString());
      expect(revision(db)).toBe(before + 1);
    });
  });
});

describe("which blocks count as busy", () => {
  const slot = { start: at("14:00"), end: at("15:00"), confirmed: false };

  it("ignores a done block", () => {
    const { db, free } = setup();
    const first = placeBlock(db, { itemId: free, ...slot }, TZ);
    if (!first.ok) throw new Error("setup failed");
    setBlockStatus(db, first.data.blockId, "done");
    expect(placeBlock(db, { itemId: free, ...slot }, TZ).ok).toBe(true);
  });

  it("still counts a missed block", () => {
    const { db, free } = setup();
    const first = placeBlock(db, { itemId: free, ...slot }, TZ);
    if (!first.ok) throw new Error("setup failed");
    setBlockStatus(db, first.data.blockId, "missed");
    expect(placeBlock(db, { itemId: free, ...slot }, TZ)).toMatchObject({
      ok: false,
      needsConfirm: true,
    });
  });
});

describe("blockInput", () => {
  it("defaults confirmed to false", () => {
    const parsed = blockInput.parse({
      itemId: "i1",
      start: at("14:00"),
      end: at("15:00"),
    });
    expect(parsed.confirmed).toBe(false);
  });
});
