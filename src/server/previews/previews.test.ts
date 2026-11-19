// @vitest-environment node
import { sql } from "drizzle-orm";
import { ulid } from "ulid";
import { describe, expect, it } from "vitest";
import { getRevision, openDb, type Db } from "../db/client";
import { blocks, previews } from "../db/schema";
import { deleteBlock, moveBlock } from "../planner/blocks";
import { addSession, createCourse } from "../planner/courses";
import {
  addStep,
  createItem,
  setItemStatus,
  setStepStatus,
} from "../planner/items";
import { updateSettings } from "../planner/settings";
import {
  ackToken,
  ALREADY_DECIDED,
  applyPreview,
  cancelPreview,
  ChangeError,
  CONFLICTS_CHANGED,
  createPreview,
  currentPreview,
  getPreview,
  NEEDS_ACK,
  NOT_FOUND_PREVIEW,
  REPLACED,
  validateChanges,
  type Change,
} from "./previews";
import { changeSetInput } from "./validation";

const TZ = "Asia/Taipei";
const at = (date: string, time: string) => `${date}T${time}:00+08:00`;
// Sunday 2026-11-08 12:00 in Taipei; the week under test starts Monday 11/09.
const NOW = Date.parse(at("2026-11-08", "12:00"));
const TUE = "2026-11-10";
const WED = "2026-11-11";
const THU = "2026-11-12";

function addBlock(
  db: Db,
  itemId: string,
  start: string,
  end: string,
  opts: { stepId?: string; status?: "planned" | "done" } = {},
): string {
  const id = ulid();
  db.insert(blocks)
    .values({
      id,
      itemId,
      stepId: opts.stepId ?? null,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      status: opts.status ?? "planned",
    })
    .run();
  return id;
}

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
  const sessionId = addSession(db, {
    courseId,
    weekday: 3,
    startTime: "10:20",
    endTime: "12:10",
  });
  const hw = createItem(db, {
    kind: "assignment",
    title: "作業",
    courseId,
    due: at("2026-11-13", "23:59"),
  });
  const step = addStep(db, { itemId: hw, title: "讀第三章", minutes: 60 });
  const free = createItem(db, { kind: "other", title: "自由" });
  const a = addBlock(db, hw, at(TUE, "14:00"), at(TUE, "15:00"));
  const b = addBlock(db, hw, at(TUE, "16:00"), at(TUE, "17:00"), {
    stepId: step,
  });
  return { db, hw, step, free, a, b, sessionId };
}

const blockRows = (db: Db) => db.select().from(blocks).orderBy(blocks.id).all();
const previewCount = (db: Db) => db.select().from(previews).all().length;
const statusOf = (db: Db, id: string) => getPreview(db, id)?.status;
const propose = (db: Db, changes: Change[]) =>
  createPreview(db, { summary: "調整讀書時間", changes }, TZ, NOW);

describe("createPreview storage", () => {
  it("stores a pending preview at the current revision without touching the calendar", () => {
    const { db, a, free } = setup();
    const revision = getRevision(db);
    const before = blockRows(db);

    const changes: Change[] = [
      {
        op: "move",
        blockId: a,
        start: at(THU, "14:00"),
        end: at(THU, "15:00"),
      },
      {
        op: "add",
        itemId: free,
        start: at(THU, "09:00"),
        end: at(THU, "10:00"),
      },
    ];
    const { previewId, conflicts } = propose(db, changes);

    expect(conflicts).toEqual([]);
    expect(getPreview(db, previewId)).toEqual({
      id: previewId,
      summary: "調整讀書時間",
      changes,
      baseRevision: revision,
      conflicts: [],
      status: "pending",
      createdAt: new Date(NOW).toISOString(),
      decidedAt: null,
    });
    expect(currentPreview(db)?.id).toBe(previewId);
    expect(getRevision(db)).toBe(revision);
    expect(blockRows(db)).toEqual(before);
  });

  it("stores the conflicts with the preview", () => {
    const { db, free } = setup();
    const { previewId, conflicts } = propose(db, [
      {
        op: "add",
        itemId: free,
        start: at("2026-11-08", "09:00"),
        end: at("2026-11-08", "10:00"),
      },
    ]);
    expect(conflicts).toEqual([
      {
        index: 0,
        reasons: [{ status: "in_the_past", message: "這個時段已經過去了" }],
      },
    ]);
    expect(getPreview(db, previewId)?.conflicts).toEqual(conflicts);
  });

  it("marks the older pending preview stale", () => {
    const { db, free } = setup();
    const add: Change = {
      op: "add",
      itemId: free,
      start: at(THU, "09:00"),
      end: at(THU, "10:00"),
    };
    const first = propose(db, [add]).previewId;
    const second = propose(db, [add]).previewId;
    expect(statusOf(db, first)).toBe("stale");
    expect(statusOf(db, second)).toBe("pending");
    expect(currentPreview(db)?.id).toBe(second);
  });

  it("returns null when nothing is pending", () => {
    const { db } = setup();
    expect(currentPreview(db)).toBeNull();
    expect(getPreview(db, "nope")).toBeNull();
  });
});

describe("createPreview rejects bad input", () => {
  type Ctx = ReturnType<typeof setup>;
  const slot = { start: at(THU, "09:00"), end: at(THU, "10:00") };
  const cases: Array<[string, (c: Ctx) => Change[], string]> = [
    [
      "an unknown item",
      () => [{ op: "add", itemId: "nope", ...slot }],
      "第 1 項變更：找不到這個事項",
    ],
    [
      "an unknown step",
      (c) => [{ op: "add", itemId: c.hw, stepId: "nope", ...slot }],
      "第 1 項變更：找不到這個步驟",
    ],
    [
      "an unknown block",
      (c) => [
        { op: "add", itemId: c.free, ...slot },
        { op: "remove", blockId: "nope" },
      ],
      "第 2 項變更：找不到這個時段",
    ],
    [
      "a step of another item",
      (c) => [{ op: "add", itemId: c.free, stepId: c.step, ...slot }],
      "第 1 項變更：這個步驟不屬於這個事項",
    ],
    [
      "end not after start",
      (c) => [
        { op: "add", itemId: c.free, start: slot.start, end: slot.start },
      ],
      "第 1 項變更：結束時間必須晚於開始時間",
    ],
    [
      "a block crossing midnight",
      (c) => [
        {
          op: "move",
          blockId: c.a,
          start: at(THU, "23:30"),
          end: at("2026-11-13", "00:30"),
        },
      ],
      "第 1 項變更：時段不能跨過午夜",
    ],
    [
      "the same block twice",
      (c) => [
        { op: "move", blockId: c.a, ...slot },
        { op: "remove", blockId: c.a },
      ],
      "第 2 項變更：同一個時段不能出現在兩項變更中",
    ],
    [
      "moving a done block",
      (c) => [
        {
          op: "move",
          blockId: addBlock(c.db, c.hw, at(TUE, "08:00"), at(TUE, "09:00"), {
            status: "done",
          }),
          ...slot,
        },
      ],
      "第 1 項變更：只能變更排定中的時段",
    ],
    [
      "removing a done block",
      (c) => [
        {
          op: "remove",
          blockId: addBlock(c.db, c.hw, at(TUE, "08:00"), at(TUE, "09:00"), {
            status: "done",
          }),
        },
      ],
      "第 1 項變更：只能變更排定中的時段",
    ],
    [
      "adding to an item that is not open",
      (c) => {
        setItemStatus(c.db, c.free, "done", NOW);
        return [{ op: "add", itemId: c.free, ...slot }];
      },
      "第 1 項變更：這個事項已經完成或不做了",
    ],
    [
      "adding to a step that is not todo",
      (c) => {
        setStepStatus(c.db, c.step, "done");
        return [{ op: "add", itemId: c.hw, stepId: c.step, ...slot }];
      },
      "第 1 項變更：這個步驟已經完成或不做了",
    ],
  ];

  it.each(cases)("throws for %s and writes nothing", (_, build, message) => {
    const ctx = setup();
    const kept = propose(ctx.db, [
      { op: "add", itemId: ctx.free, ...slot },
    ]).previewId;
    const changes = build(ctx);
    const before = blockRows(ctx.db);
    const revision = getRevision(ctx.db);

    let error: unknown;
    try {
      propose(ctx.db, changes);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ChangeError);
    expect((error as Error).message).toBe(message);
    expect(previewCount(ctx.db)).toBe(1);
    expect(statusOf(ctx.db, kept)).toBe("pending");
    expect(blockRows(ctx.db)).toEqual(before);
    expect(getRevision(ctx.db)).toBe(revision);
  });
});

describe("validateChanges judges the set as a whole", () => {
  it("lets A move into B's slot while B moves away", () => {
    const { db, a, b } = setup();
    expect(
      validateChanges(
        db,
        [
          {
            op: "move",
            blockId: a,
            start: at(TUE, "16:00"),
            end: at(TUE, "17:00"),
          },
          {
            op: "move",
            blockId: b,
            start: at(TUE, "18:00"),
            end: at(TUE, "19:00"),
          },
        ],
        TZ,
        NOW,
      ),
    ).toEqual([]);
    // Control: without B moving away, A clashes with B.
    expect(
      validateChanges(
        db,
        [
          {
            op: "move",
            blockId: a,
            start: at(TUE, "16:00"),
            end: at(TUE, "17:00"),
          },
        ],
        TZ,
        NOW,
      ),
    ).toEqual([
      {
        index: 0,
        reasons: [
          {
            status: "clash",
            message: "會撞到 統計學：讀第三章（16:00–17:00）",
            with: { kind: "block", id: b, title: "統計學：讀第三章" },
          },
        ],
      },
    ]);
  });

  it("flags two overlapping adds on the later one, pointing at the earlier", () => {
    const { db, free } = setup();
    expect(
      validateChanges(
        db,
        [
          {
            op: "add",
            itemId: free,
            start: at(THU, "14:00"),
            end: at(THU, "15:00"),
          },
          {
            op: "add",
            itemId: free,
            start: at(THU, "14:30"),
            end: at(THU, "15:30"),
          },
        ],
        TZ,
        NOW,
      ),
    ).toEqual([
      {
        index: 1,
        reasons: [
          {
            status: "clash",
            message: "會撞到 自由（14:00–15:00）",
            with: { kind: "block", id: "change:0", title: "自由" },
          },
        ],
      },
    ]);
  });

  it("lets an add use the slot a remove frees", () => {
    const { db, a, free } = setup();
    const add: Change = {
      op: "add",
      itemId: free,
      start: at(TUE, "14:00"),
      end: at(TUE, "15:00"),
    };
    expect(
      validateChanges(db, [{ op: "remove", blockId: a }, add], TZ, NOW),
    ).toEqual([]);
    expect(validateChanges(db, [add], TZ, NOW)).toEqual([
      {
        index: 0,
        reasons: [
          {
            status: "clash",
            message: "會撞到 統計學：作業（14:00–15:00）",
            with: { kind: "block", id: a, title: "統計學：作業" },
          },
        ],
      },
    ]);
  });
});

describe("applyPreview", () => {
  it("applies a conflict-free set in one transaction and bumps the revision once", () => {
    const { db, a, b, free } = setup();
    const { previewId } = propose(db, [
      {
        op: "add",
        itemId: free,
        start: at(THU, "09:00"),
        end: at(THU, "10:00"),
      },
      {
        op: "move",
        blockId: a,
        start: at(THU, "14:00"),
        end: at(THU, "15:00"),
      },
      { op: "remove", blockId: b },
    ]);
    const revision = getRevision(db);

    expect(
      applyPreview(db, { previewId, acknowledged: "" }, TZ, NOW + 60_000),
    ).toEqual({ ok: true });

    expect(getRevision(db)).toBe(revision + 1);
    const rows = blockRows(db);
    expect(rows.find((r) => r.id === b)).toBeUndefined();
    expect(rows.find((r) => r.id === a)).toMatchObject({
      start: new Date(at(THU, "14:00")).toISOString(),
      end: new Date(at(THU, "15:00")).toISOString(),
    });
    expect(rows.filter((r) => r.itemId === free)).toMatchObject([
      {
        stepId: null,
        start: new Date(at(THU, "09:00")).toISOString(),
        end: new Date(at(THU, "10:00")).toISOString(),
        status: "planned",
      },
    ]);
    expect(getPreview(db, previewId)).toMatchObject({
      status: "applied",
      decidedAt: new Date(NOW + 60_000).toISOString(),
    });
    expect(currentPreview(db)).toBeNull();
  });

  it("asks for acknowledgement of conflicts and changes nothing", () => {
    const { db, free, sessionId } = setup();
    const { previewId, conflicts } = propose(db, [
      {
        op: "add",
        itemId: free,
        start: at(WED, "11:00"),
        end: at(WED, "12:00"),
      },
    ]);
    expect(conflicts).toEqual([
      {
        index: 0,
        reasons: [
          {
            status: "clash",
            message: "會撞到 統計學（10:20–12:10）",
            with: { kind: "class", id: `${sessionId}:${WED}`, title: "統計學" },
          },
        ],
      },
    ]);
    const before = blockRows(db);
    const revision = getRevision(db);
    const token = ackToken(conflicts);
    expect(token).toMatch(/^[0-9a-f]{64}$/);

    expect(
      applyPreview(db, { previewId, acknowledged: null }, TZ, NOW),
    ).toEqual({ ok: false, error: NEEDS_ACK, conflicts, needsAck: token });
    expect(
      applyPreview(db, { previewId, acknowledged: "0".repeat(64) }, TZ, NOW),
    ).toEqual({
      ok: false,
      error: CONFLICTS_CHANGED,
      conflicts,
      needsAck: token,
    });
    expect(blockRows(db)).toEqual(before);
    expect(getRevision(db)).toBe(revision);
    expect(statusOf(db, previewId)).toBe("pending");

    expect(
      applyPreview(db, { previewId, acknowledged: token }, TZ, NOW),
    ).toEqual({ ok: true });
    expect(blockRows(db)).toHaveLength(before.length + 1);
    expect(getRevision(db)).toBe(revision + 1);
  });

  it("re-validates after the student moved a block and needs a new acknowledgement", () => {
    const { db, a, b } = setup();
    const { previewId, conflicts } = propose(db, [
      {
        op: "move",
        blockId: a,
        start: at(THU, "14:00"),
        end: at(THU, "15:00"),
      },
    ]);
    expect(conflicts).toEqual([]);

    const moved = moveBlock(
      db,
      {
        blockId: b,
        start: at(THU, "14:30"),
        end: at(THU, "15:30"),
        confirmed: true,
      },
      TZ,
    );
    expect(moved.ok).toBe(true);
    const before = blockRows(db);
    const revision = getRevision(db);

    const fresh = [
      {
        index: 0,
        reasons: [
          {
            status: "clash" as const,
            message: "會撞到 統計學：讀第三章（14:30–15:30）",
            with: { kind: "block" as const, id: b, title: "統計學：讀第三章" },
          },
        ],
      },
    ];
    expect(applyPreview(db, { previewId, acknowledged: "" }, TZ, NOW)).toEqual({
      ok: false,
      error: CONFLICTS_CHANGED,
      conflicts: fresh,
      needsAck: ackToken(fresh),
    });
    expect(blockRows(db)).toEqual(before);
    expect(getRevision(db)).toBe(revision);

    expect(
      applyPreview(db, { previewId, acknowledged: ackToken(fresh) }, TZ, NOW),
    ).toEqual({ ok: true });
    expect(blockRows(db).find((r) => r.id === a)?.start).toBe(
      new Date(at(THU, "14:00")).toISOString(),
    );
  });

  it("reports a target deleted after proposing as missing and skips it once acknowledged", () => {
    const { db, a, free } = setup();
    const { previewId } = propose(db, [
      { op: "remove", blockId: a },
      {
        op: "add",
        itemId: free,
        start: at(THU, "09:00"),
        end: at(THU, "10:00"),
      },
    ]);
    expect(deleteBlock(db, a).ok).toBe(true);
    const revision = getRevision(db);

    const missing = [
      {
        index: 0,
        reasons: [
          { status: "missing" as const, message: "這個時段已經不存在" },
        ],
      },
    ];
    expect(applyPreview(db, { previewId, acknowledged: "" }, TZ, NOW)).toEqual({
      ok: false,
      error: CONFLICTS_CHANGED,
      conflicts: missing,
      needsAck: ackToken(missing),
    });
    expect(
      applyPreview(db, { previewId, acknowledged: ackToken(missing) }, TZ, NOW),
    ).toEqual({ ok: true });
    expect(blockRows(db).filter((r) => r.itemId === free)).toHaveLength(1);
    expect(getRevision(db)).toBe(revision + 1);
  });

  it("refuses decided, replaced and unknown previews", () => {
    const { db, free } = setup();
    const add: Change = {
      op: "add",
      itemId: free,
      start: at(THU, "09:00"),
      end: at(THU, "10:00"),
    };
    const ack = { acknowledged: "" };

    const stale = propose(db, [add]).previewId;
    const applied = propose(db, [add]).previewId;
    expect(applyPreview(db, { previewId: applied, ...ack }, TZ, NOW)).toEqual({
      ok: true,
    });
    const revision = getRevision(db);

    expect(applyPreview(db, { previewId: applied, ...ack }, TZ, NOW)).toEqual({
      ok: false,
      error: ALREADY_DECIDED,
    });
    expect(cancelPreview(db, applied, NOW)).toEqual({
      ok: false,
      error: ALREADY_DECIDED,
    });
    expect(applyPreview(db, { previewId: stale, ...ack }, TZ, NOW)).toEqual({
      ok: false,
      error: REPLACED,
    });
    expect(cancelPreview(db, stale, NOW)).toEqual({
      ok: false,
      error: REPLACED,
    });
    expect(applyPreview(db, { previewId: "nope", ...ack }, TZ, NOW)).toEqual({
      ok: false,
      error: NOT_FOUND_PREVIEW,
    });

    const cancelled = propose(db, [add]).previewId;
    expect(cancelPreview(db, cancelled, NOW)).toEqual({
      ok: true,
      data: undefined,
    });
    expect(getPreview(db, cancelled)).toMatchObject({
      status: "cancelled",
      decidedAt: new Date(NOW).toISOString(),
    });
    expect(applyPreview(db, { previewId: cancelled, ...ack }, TZ, NOW)).toEqual(
      { ok: false, error: ALREADY_DECIDED },
    );
    expect(getRevision(db)).toBe(revision);
  });

  it("lets only one of two applies succeed", () => {
    const { db, free } = setup();
    const { previewId } = propose(db, [
      {
        op: "add",
        itemId: free,
        start: at(THU, "09:00"),
        end: at(THU, "10:00"),
      },
    ]);
    const revision = getRevision(db);
    const results = [
      applyPreview(db, { previewId, acknowledged: "" }, TZ, NOW),
      applyPreview(db, { previewId, acknowledged: "" }, TZ, NOW),
    ];
    expect(results).toEqual([
      { ok: true },
      { ok: false, error: ALREADY_DECIDED },
    ]);
    expect(getRevision(db)).toBe(revision + 1);
    expect(blockRows(db).filter((r) => r.itemId === free)).toHaveLength(1);
  });

  it("rolls back the whole set when a write fails mid-apply", () => {
    const { db, a, b, free } = setup();
    const { previewId } = propose(db, [
      {
        op: "add",
        itemId: free,
        start: at(THU, "09:00"),
        end: at(THU, "10:00"),
      },
      {
        op: "move",
        blockId: a,
        start: at(THU, "14:00"),
        end: at(THU, "15:00"),
      },
      { op: "remove", blockId: b },
    ]);
    db.run(
      sql.raw(
        `CREATE TRIGGER fail_remove BEFORE DELETE ON blocks WHEN old.id = '${b}' BEGIN SELECT RAISE(ABORT, 'boom'); END`,
      ),
    );
    const before = blockRows(db);
    const revision = getRevision(db);

    expect(() =>
      applyPreview(db, { previewId, acknowledged: "" }, TZ, NOW),
    ).toThrow("boom");
    expect(blockRows(db)).toEqual(before);
    expect(getRevision(db)).toBe(revision);
    expect(statusOf(db, previewId)).toBe("pending");
  });
});

describe("ackToken", () => {
  it("is empty for no conflicts and stable across key order", () => {
    expect(ackToken([])).toBe("");
    const r = {
      status: "outside_window" as const,
      message: "不在可安排時間內",
    };
    expect(ackToken([{ index: 2, reasons: [r] }])).toBe(
      ackToken([
        { reasons: [{ message: r.message, status: r.status }], index: 2 },
      ]),
    );
    expect(ackToken([{ index: 2, reasons: [r] }])).not.toBe(
      ackToken([{ index: 1, reasons: [r] }]),
    );
  });
});

describe("changeSetInput", () => {
  const add = {
    op: "add",
    itemId: "i1",
    start: "2026-11-12T09:00:00+08:00",
    end: "2026-11-12T10:00:00+08:00",
  };
  const ok = (v: unknown) => changeSetInput.safeParse(v).success;

  it("accepts 1–20 changes with a 1–200 character summary", () => {
    expect(ok({ summary: "s", changes: [add] })).toBe(true);
    expect(
      ok({
        summary: "s".repeat(200),
        changes: [
          ...Array<unknown>(18).fill(add),
          { op: "move", blockId: "b1", start: add.start, end: add.end },
          { op: "remove", blockId: "b2" },
        ],
      }),
    ).toBe(true);
  });

  it("rejects out-of-range input", () => {
    expect(ok({ summary: "s", changes: [] })).toBe(false);
    expect(ok({ summary: "s", changes: Array<unknown>(21).fill(add) })).toBe(
      false,
    );
    expect(ok({ summary: "", changes: [add] })).toBe(false);
    expect(ok({ summary: "s".repeat(201), changes: [add] })).toBe(false);
    expect(
      ok({ summary: "s", changes: [{ ...add, itemId: "x".repeat(41) }] }),
    ).toBe(false);
    expect(
      ok({ summary: "s", changes: [{ ...add, start: "2026-11-12T09:00:00" }] }),
    ).toBe(false);
    expect(ok({ summary: "s", changes: [{ op: "swap", blockId: "b1" }] })).toBe(
      false,
    );
  });
});
