// @vitest-environment node
import { eq } from "drizzle-orm";
import { ulid } from "ulid";
import { getRevision, openDb, type Db } from "../../db/client";
import * as s from "../../db/schema";
import { getDraft } from "../../planner/drafts";
import { seedFromG0 } from "../g0-seed";
import { handleMcp, type McpDeps } from "../protocol";
import { tools } from "../tools";
import { SMALL_NOW, SMALL_TZ, smallWeek } from "./small-week";

function setup(): { db: Db; deps: McpDeps } {
  const db = openDb(":memory:");
  seedFromG0(db, smallWeek);
  return { db, deps: { db, tz: SMALL_TZ, now: SMALL_NOW, tools } };
}

type Result = { isError?: boolean; content: { text: string }[] };
function call(deps: McpDeps, name: string, args: unknown) {
  const res = handleMcp(
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    },
    deps,
  ) as { result: Result };
  const { isError, content } = res.result;
  const text = content[0]?.text ?? "";
  return {
    isError: isError === true,
    text,
    json: () =>
      JSON.parse(text) as {
        draftId: string;
        previewId: string;
        replaced: boolean;
        status: string;
        conflicts: unknown[];
        rows: unknown[];
      },
  };
}

const counts = (db: Db) => ({
  revision: getRevision(db),
  blocks: db.select().from(s.blocks).all(),
  previews: db.select().from(s.previews).all().length,
  drafts: db.select().from(s.drafts).all().length,
});

describe("create_item_draft", () => {
  it("stores one agent item card without touching the calendar", () => {
    const { db, deps } = setup();
    const before = counts(db);
    const r = call(deps, "create_item_draft", {
      kind: "assignment",
      title: "報告",
      course: "微積",
      due: "2026-11-20T23:59:00+08:00",
      estimateMin: 90,
      notes: "第二章",
    });
    expect(r.isError).toBe(false);
    expect(r.json().status).toBe("pending-confirmation");
    const draft = getDraft(db, r.json().draftId)!;
    expect(draft.kind).toBe("item");
    expect(draft.status).toBe("pending");
    expect(draft.source).toEqual({ agent: true });
    expect(draft.payload).toEqual({
      items: [
        {
          kind: "assignment",
          title: "報告",
          courseId: "crs_a",
          courseName: "微積分",
          due: "2026-11-20T15:59:00.000Z",
          needsConfirm: true,
          notes: "第二章",
          cancelsClass: false,
          skipSessionId: null,
          duplicate: null,
          estimateMinutes: 90,
        },
      ],
    });
    expect(counts(db)).toEqual({ ...before, drafts: before.drafts + 1 });
  });

  it("leaves course, due and estimate empty when not given", () => {
    const { db, deps } = setup();
    const r = call(deps, "create_item_draft", {
      kind: "other",
      title: "x",
      course: "不存在",
    });
    const payload = getDraft(db, r.json().draftId)!.payload as {
      items: unknown[];
    };
    expect(payload.items[0]).toMatchObject({
      courseId: null,
      courseName: null,
      due: null,
      needsConfirm: false,
      notes: null,
      estimateMinutes: null,
    });
  });

  describe("course", () => {
    const courseOf = (db: Db, course: string) => {
      const r = call(setupDeps(db), "create_item_draft", {
        kind: "other",
        title: "x",
        course,
      });
      const payload = getDraft(db, r.json().draftId)!.payload as {
        items: { courseId: string | null }[];
      };
      return payload.items[0]!.courseId;
    };
    const setupDeps = (db: Db): McpDeps => ({
      db,
      tz: SMALL_TZ,
      now: SMALL_NOW,
      tools,
    });
    const withCourses = () => {
      const { db } = setup();
      for (const [id, name, code] of [
        ["crs_stat_long", "統計學", "STAT2001"],
        ["crs_stat", "統計", null],
        ["crs_a2", "微積分（二）", "MATH1102"],
      ] as const)
        db.insert(s.courses).values({ id, name, code, color: "#000" }).run();
      return db;
    };

    it("prefers an exact name over an earlier partial match", () => {
      expect(courseOf(withCourses(), "統計")).toBe("crs_stat");
    });

    it("matches an exact id or code", () => {
      const db = withCourses();
      expect(courseOf(db, "crs_a2")).toBe("crs_a2");
      expect(courseOf(db, "math1101")).toBe("crs_a");
    });

    it("takes the only partial match", () => {
      expect(courseOf(withCourses(), "（二）")).toBe("crs_a2");
    });

    it("leaves an ambiguous partial match empty", () => {
      expect(courseOf(withCourses(), "微積")).toBeNull();
    });
  });

  it.each([
    ["empty title", { kind: "other", title: "" }],
    ["long title", { kind: "other", title: "x".repeat(121) }],
    ["long notes", { kind: "other", title: "x", notes: "x".repeat(2001) }],
    ["small estimate", { kind: "other", title: "x", estimateMin: 4 }],
    ["big estimate", { kind: "other", title: "x", estimateMin: 6001 }],
    ["bad kind", { kind: "quiz", title: "x" }],
    [
      "due without offset",
      { kind: "other", title: "x", due: "2026-11-20T10:00" },
    ],
  ])("rejects %s and writes nothing", (_n, args) => {
    const { db, deps } = setup();
    const before = counts(db);
    expect(call(deps, "create_item_draft", args).isError).toBe(true);
    expect(counts(db)).toEqual(before);
  });

  it("accepts the largest estimate the item form accepts", () => {
    const { deps } = setup();
    const args = { kind: "other", title: "x", estimateMin: 6000 };
    expect(call(deps, "create_item_draft", args).isError).toBe(false);
  });
});

describe("split_item_draft", () => {
  const steps = [
    { title: "讀", minutes: 30 },
    { title: "寫", minutes: 60 },
  ];

  it("stores a pending split draft and does not touch steps or revision", () => {
    const { db, deps } = setup();
    const before = counts(db);
    const r = call(deps, "split_item_draft", { itemId: "itm_c", steps });
    expect(r.isError).toBe(false);
    expect(r.json().replaced).toBe(false);
    expect(r.json().status).toBe("pending-confirmation");
    const draft = getDraft(db, r.json().draftId)!;
    expect(draft).toMatchObject({
      kind: "split",
      itemId: "itm_c",
      status: "pending",
      source: null,
      payload: { steps },
    });
    expect(counts(db)).toEqual({ ...before, drafts: before.drafts + 1 });
  });

  it("replaces a pending split draft for the same item and says so", () => {
    const { db, deps } = setup();
    const first = call(deps, "split_item_draft", { itemId: "itm_c", steps });
    const second = call(deps, "split_item_draft", { itemId: "itm_c", steps });
    expect(second.json().replaced).toBe(true);
    expect(getDraft(db, first.json().draftId)!.status).toBe("discarded");
    expect(getDraft(db, second.json().draftId)!.status).toBe("pending");
  });

  it("rejects an unknown item", () => {
    const { db, deps } = setup();
    const before = counts(db);
    const r = call(deps, "split_item_draft", { itemId: "nope", steps });
    expect(r.isError).toBe(true);
    expect(counts(db)).toEqual(before);
  });

  it.each([
    ["1 step", [{ title: "a", minutes: 30 }]],
    [
      "9 steps",
      Array.from({ length: 9 }, (_, i) => ({ title: `s${i}`, minutes: 30 })),
    ],
    ["empty title", [{ title: "", minutes: 30 }, steps[1]]],
    ["long title", [{ title: "x".repeat(81), minutes: 30 }, steps[1]]],
    ["4 minutes", [{ title: "a", minutes: 4 }, steps[1]]],
    ["601 minutes", [{ title: "a", minutes: 601 }, steps[1]]],
  ])("rejects %s", (_n, bad) => {
    const { db, deps } = setup();
    const before = counts(db);
    const r = call(deps, "split_item_draft", { itemId: "itm_c", steps: bad });
    expect(r.isError).toBe(true);
    expect(counts(db)).toEqual(before);
  });
});

describe("complete_step", () => {
  it("marks the step done and leaves revision and blocks alone", () => {
    const { db, deps } = setup();
    const before = counts(db);
    const r = call(deps, "complete_step", { stepId: "s2" });
    expect(r.json()).toEqual({ ok: true, stepId: "s2" });
    expect(
      db.select().from(s.steps).where(eq(s.steps.id, "s2")).get()!.status,
    ).toBe("done");
    expect(counts(db)).toEqual(before);
  });

  it("reports an unknown step as an error", () => {
    const { deps } = setup();
    expect(call(deps, "complete_step", { stepId: "nope" }).isError).toBe(true);
  });

  it("refuses a step that is already done or dropped, as the stub did", () => {
    const { db, deps } = setup();
    db.update(s.steps)
      .set({ status: "dropped" })
      .where(eq(s.steps.id, "s2"))
      .run();
    const before = counts(db);
    for (const stepId of ["s1", "s2"]) {
      const r = call(deps, "complete_step", { stepId });
      expect(r).toMatchObject({
        isError: true,
        text: "這個步驟已經完成或不做了",
      });
    }
    const status = (id: string) =>
      db.select().from(s.steps).where(eq(s.steps.id, id)).get()!.status;
    expect([status("s1"), status("s2")]).toEqual(["done", "dropped"]);
    expect(counts(db)).toEqual(before);
  });
});

describe("propose_changes", () => {
  const add = (start: string, end: string) => ({
    op: "add",
    itemId: "itm_a",
    stepId: "s2",
    start,
    end,
  });
  const good = {
    summary: "排一小時",
    changes: [add("2026-11-13T14:00:00+08:00", "2026-11-13T15:00:00+08:00")],
  };

  it("writes one pending preview, returns rows and leaves the calendar alone", () => {
    const { db, deps } = setup();
    const before = counts(db);
    const r = call(deps, "propose_changes", good);
    expect(r.isError).toBe(false);
    const out = r.json();
    expect(out.status).toBe("pending");
    expect(out.conflicts).toEqual([]);
    expect(out.rows).toHaveLength(1);
    expect(counts(db)).toEqual({ ...before, previews: before.previews + 1 });
    const row = db.select().from(s.previews).get()!;
    expect(row.id).toBe(out.previewId);
    expect(row.status).toBe("pending");
  });

  it("treats stepId null as no step, as the stub did", () => {
    const { db, deps } = setup();
    const r = call(deps, "propose_changes", {
      summary: "排一小時",
      changes: [{ ...good.changes[0], itemId: "itm_c", stepId: null }],
    });
    expect(r.isError).toBe(false);
    expect(r.json().conflicts).toEqual([]);
    expect(db.select().from(s.previews).all()).toHaveLength(1);
  });

  it("names the field of an invalid change", () => {
    const { deps } = setup();
    const r = call(deps, "propose_changes", {
      summary: "x",
      changes: [good.changes[0], { ...good.changes[0], stepId: "" }],
    });
    expect(r.isError).toBe(true);
    expect(r.text).toBe("changes.1.stepId：編號需為 1–40 個字");
  });

  it("returns conflicts without failing", () => {
    const { deps } = setup();
    const r = call(deps, "propose_changes", {
      summary: "撞課",
      changes: [add("2026-11-13T09:00:00+08:00", "2026-11-13T10:00:00+08:00")],
    });
    expect(r.isError).toBe(false);
    expect(r.json().conflicts).toHaveLength(1);
  });

  it("makes an older pending preview stale", () => {
    const { db, deps } = setup();
    const first = call(deps, "propose_changes", good).json();
    const second = call(deps, "propose_changes", good).json();
    const status = (id: string) =>
      db.select().from(s.previews).where(eq(s.previews.id, id)).get()!.status;
    expect(status(first.previewId)).toBe("stale");
    expect(status(second.previewId)).toBe("pending");
  });

  it("describes the rules to the agent", () => {
    const d = tools.find((t) => t.name === "propose_changes")!.description;
    expect(d).toMatch(/never applies/i);
    expect(d).toMatch(/replaces the previous/i);
    expect(d).toMatch(/conflicts/);
  });

  it.each([
    ["no changes", { summary: "x", changes: [] }],
    ["empty summary", { summary: "", changes: good.changes }],
    [
      "21 changes",
      {
        summary: "x",
        changes: Array.from({ length: 21 }, () => good.changes[0]),
      },
    ],
    [
      "end before start",
      {
        summary: "x",
        changes: [
          add("2026-11-13T10:00:00+08:00", "2026-11-13T09:00:00+08:00"),
        ],
      },
    ],
    [
      "unknown item",
      {
        summary: "x",
        changes: [
          {
            ...add("2026-11-13T09:00:00+08:00", "2026-11-13T10:00:00+08:00"),
            itemId: "nope",
          },
        ],
      },
    ],
    [
      "unknown block",
      { summary: "x", changes: [{ op: "remove", blockId: ulid() }] },
    ],
    [
      "unknown step",
      {
        summary: "x",
        changes: [
          {
            ...add("2026-11-13T09:00:00+08:00", "2026-11-13T10:00:00+08:00"),
            stepId: "nope",
          },
        ],
      },
    ],
  ])("rejects %s and writes nothing", (_n, args) => {
    const { db, deps } = setup();
    call(deps, "propose_changes", good);
    const before = counts(db);
    const pending = db.select().from(s.previews).all();
    expect(call(deps, "propose_changes", args).isError).toBe(true);
    expect(counts(db)).toEqual(before);
    expect(db.select().from(s.previews).all()).toEqual(pending);
  });
});
