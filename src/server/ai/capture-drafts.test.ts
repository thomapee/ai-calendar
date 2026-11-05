// @vitest-environment node
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type Db } from "../db/client";
import { classSkips, items } from "../db/schema";
import { addSession, createCourse, listCourses } from "../planner/courses";
import { createDraft, getDraft, listPendingDrafts } from "../planner/drafts";
import { createItem } from "../planner/items";
import {
  confirmTimetableInput,
  timetableRowInput,
  type TimetableRow,
} from "../planner/validation";
import { COURSE_PALETTE } from "@/lib/course-colors";
import { confirmItemsInput } from "../planner/validation";
import {
  captureToDraft,
  confirmItemDraft,
  confirmTimetableDraft,
  duplicateOf,
  removeDraftCard,
  retryDraftCapture,
  type DraftItemCard,
} from "./capture-drafts";

const TZ = "Asia/Taipei";
const NOW = Date.parse("2026-11-05T04:00:00.000Z");
const MSG = "這張卡片已經處理過了";

const revision = (db: Db) =>
  Number(
    db.get<{ value: string }>(
      sql`SELECT value FROM meta WHERE key = 'calendar_revision'`,
    ).value,
  );

function modelReply(output: unknown) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(output) } }],
        }),
        { status: 200 },
      ),
    ),
  );
}

let db: Db;
beforeEach(() => {
  vi.stubEnv("DEEPSEEK_API_KEY", "sk-test-key");
  db = openDb(":memory:");
});
afterEach(() => vi.unstubAllEnvs());

describe("captureToDraft", () => {
  it("stores the cards with their source and a duplicate hint", async () => {
    createItem(db, { kind: "assignment", title: "期中報告" });
    const fetchImpl = modelReply({
      items: [{ kind: "assignment", title: "期中報告", due: { dayOffset: 1 } }],
    });
    const r = await captureToDraft(
      db,
      { text: "明天交期中報告" },
      { now: NOW, tz: TZ, fetchImpl },
    );
    expect(r.ok).toBe(true);
    if (!r.ok || !r.data) throw new Error("expected a draft");
    expect(r.data.kind).toBe("item");
    expect(r.data.source).toEqual({ text: "明天交期中報告" });
    const cards = (r.data.payload as { items: DraftItemCard[] }).items;
    expect(cards[0]?.duplicate?.title).toBe("期中報告");
    expect(listPendingDrafts(db, "item")).toHaveLength(1);
  });

  it("stores no draft when nothing was found", async () => {
    const r = await captureToDraft(
      db,
      { text: "訂便當" },
      { now: NOW, tz: TZ, fetchImpl: modelReply({ items: [] }) },
    );
    expect(r).toEqual({ ok: true, data: null });
    expect(listPendingDrafts(db, "item")).toHaveLength(0);
  });

  it("stores a timetable draft for a schedule image", async () => {
    const image = { mediaType: "image/png" as const, base64: "AAAA" };
    const r = await captureToDraft(
      db,
      { image },
      {
        now: NOW,
        tz: TZ,
        fetchImpl: modelReply({
          sessions: [
            { weekday: 1, start: "08:10", end: "10:00", course: "微積分" },
          ],
        }),
      },
    );
    expect(r.ok && r.data?.kind).toBe("timetable");
    expect(listPendingDrafts(db, "timetable")).toHaveLength(1);
  });
});

async function draftWith(cards: unknown[]) {
  const r = await captureToDraft(
    db,
    { text: "x" },
    { now: NOW, tz: TZ, fetchImpl: modelReply({ items: cards }) },
  );
  if (!r.ok || !r.data) throw new Error("expected a draft");
  return r.data;
}
const card = (title: string) => ({ kind: "assignment", title });

describe("confirmItemDraft", () => {
  it("creates the items once and bumps once; a second confirm is refused", async () => {
    const draft = await draftWith([card("甲"), card("乙")]);
    const before = revision(db);
    const input = {
      draftId: draft.id,
      items: [
        { kind: "assignment" as const, title: "甲" },
        { kind: "exam" as const, title: "乙" },
      ],
    };
    expect(confirmItemDraft(db, input)).toEqual({ ok: true, data: 2 });
    expect(revision(db)).toBe(before + 1);
    expect(confirmItemDraft(db, input)).toEqual({ ok: false, error: MSG });
    expect(db.select().from(items).all()).toHaveLength(2);
    expect(revision(db)).toBe(before + 1);
    expect(db.select().from(items).all()[0]?.origin).toBe("capture");
  });

  it("marks a class skip instead of creating an item, and tolerates an existing skip", async () => {
    const courseId = createCourse(db, { name: "微積分", color: "#112233" });
    const sessionId = addSession(db, {
      courseId,
      weekday: 1,
      startTime: "08:10",
      endTime: "10:00",
    });
    const skip = {
      kind: "other" as const,
      title: "微積分停課",
      skipSessionId: sessionId,
      skipDate: "2026-11-09",
    };
    const d1 = await draftWith([card("停課")]);
    const before = revision(db);
    expect(confirmItemDraft(db, { draftId: d1.id, items: [skip] })).toEqual({
      ok: true,
      data: 1,
    });
    expect(db.select().from(items).all()).toHaveLength(0);
    expect(db.select().from(classSkips).all()).toHaveLength(1);
    expect(revision(db)).toBe(before + 1);

    const d2 = await draftWith([card("停課")]);
    expect(confirmItemDraft(db, { draftId: d2.id, items: [skip] })).toEqual({
      ok: true,
      data: 1,
    });
    expect(db.select().from(classSkips).all()).toHaveLength(1);
    expect(revision(db)).toBe(before + 1);
    expect(getDraft(db, d2.id)?.status).toBe("confirmed");
  });

  it("rolls everything back when a skip points at a missing session", async () => {
    const draft = await draftWith([card("停課")]);
    const before = revision(db);
    const r = confirmItemDraft(db, {
      draftId: draft.id,
      items: [
        { kind: "other", title: "甲" },
        {
          kind: "other",
          title: "停",
          skipSessionId: "nope",
          skipDate: "2026-11-09",
        },
      ],
    });
    expect(r.ok).toBe(false);
    expect(db.select().from(items).all()).toHaveLength(0);
    expect(getDraft(db, draft.id)?.status).toBe("pending");
    expect(revision(db)).toBe(before);
  });
});

describe("removeDraftCard", () => {
  it("removes one of two cards, then discards the draft with the last", async () => {
    const draft = await draftWith([card("甲"), card("乙")]);
    expect(removeDraftCard(db, draft.id, 0)).toEqual({
      ok: true,
      data: undefined,
    });
    const left = getDraft(db, draft.id);
    expect((left?.payload as { items: unknown[] }).items).toHaveLength(1);
    expect(left?.status).toBe("pending");

    expect(removeDraftCard(db, draft.id, 0).ok).toBe(true);
    expect(getDraft(db, draft.id)?.status).toBe("discarded");
    expect(removeDraftCard(db, draft.id, 0)).toEqual({ ok: false, error: MSG });
  });
});

describe("duplicateOf", () => {
  it("fires for the same course and due day", () => {
    const courseId = createCourse(db, { name: "微積分", color: "#112233" });
    const id = createItem(db, {
      kind: "assignment",
      title: "習題一",
      courseId,
      due: "2026-11-20T02:00:00.000Z",
    });
    expect(
      duplicateOf(
        db,
        { title: "完全不同", courseId, due: "2026-11-20T10:00:00.000Z" },
        TZ,
      ),
    ).toEqual({ itemId: id, title: "習題一" });
    expect(
      duplicateOf(
        db,
        { title: "完全不同", courseId, due: "2026-11-21T02:00:00.000Z" },
        TZ,
      ),
    ).toBeNull();
  });

  it("fires for the same normalised title", () => {
    const id = createItem(db, { kind: "other", title: "社團 迎新" });
    expect(
      duplicateOf(db, { title: "社團迎新", courseId: null, due: null }, TZ),
    ).toEqual({ itemId: id, title: "社團 迎新" });
    expect(
      duplicateOf(db, { title: "別的事", courseId: null, due: null }, TZ),
    ).toBeNull();
  });
});

describe("retryDraftCapture", () => {
  const deps = (fetchImpl: typeof fetch) => ({ now: NOW, tz: TZ, fetchImpl });

  it("discards the old draft and returns a new pending one on success", async () => {
    const old = await draftWith([card("甲")]);
    const r = await retryDraftCapture(
      db,
      old.id,
      deps(modelReply({ items: [card("乙")] })),
    );
    if (!r.ok || !r.data) throw new Error("expected a new draft");
    expect(r.data.id).not.toBe(old.id);
    expect(r.data.status).toBe("pending");
    expect(getDraft(db, old.id)?.status).toBe("discarded");
  });

  it("keeps the old draft and its source when the retry finds nothing", async () => {
    const old = await draftWith([card("甲")]);
    const r = await retryDraftCapture(
      db,
      old.id,
      deps(modelReply({ items: [] })),
    );
    expect(r).toEqual({ ok: true, data: null });
    const kept = getDraft(db, old.id);
    expect(kept?.status).toBe("pending");
    expect(kept?.source).toEqual({ text: "x" });
  });

  it("keeps the old draft and returns the AiFailure unchanged", async () => {
    const old = await draftWith([card("甲")]);
    const r = await retryDraftCapture(
      db,
      old.id,
      deps(modelReply({ nonsense: true })),
    );
    expect(r).toMatchObject({ ok: false, code: "bad_output", retryable: true });
    expect(getDraft(db, old.id)?.status).toBe("pending");
  });

  it("refuses a non-pending, source-less or unknown draft", async () => {
    const f = deps(modelReply({ items: [] }));
    const done = await draftWith([card("甲")]);
    removeDraftCard(db, done.id, 0);
    const noSource = createDraft(
      db,
      { kind: "item", payload: { items: [] }, source: null },
      NOW,
    );
    for (const id of [done.id, noSource.id, "missing"]) {
      expect(await retryDraftCapture(db, id, f)).toEqual({
        ok: false,
        error: MSG,
      });
    }
  });
});

describe("confirmItemDraft draft kind", () => {
  it("refuses a draft that is not an item draft", () => {
    const d = createDraft(
      db,
      { kind: "timetable", payload: { sessions: [] }, source: null },
      NOW,
    );
    expect(
      confirmItemDraft(db, {
        draftId: d.id,
        items: [{ kind: "other", title: "x" }],
      }),
    ).toEqual({ ok: false, error: MSG });
    expect(getDraft(db, d.id)?.status).toBe("pending");
    expect(db.select().from(items).all()).toHaveLength(0);
  });
});

describe("confirmItemsInput skip pair", () => {
  const base = { draftId: "d", items: [{ kind: "other", title: "x" }] };
  it("needs both skipSessionId and skipDate or neither", () => {
    const withItem = (extra: object) => ({
      ...base,
      items: [{ ...base.items[0], ...extra }],
    });
    expect(confirmItemsInput.safeParse(base).success).toBe(true);
    expect(
      confirmItemsInput.safeParse(
        withItem({ skipSessionId: "s", skipDate: "2026-11-09" }),
      ).success,
    ).toBe(true);
    for (const half of [{ skipSessionId: "s" }, { skipDate: "2026-11-09" }]) {
      const r = confirmItemsInput.safeParse(withItem(half));
      expect(r.success).toBe(false);
      expect(r.error?.issues[0]?.message).toBe("輸入無效");
    }
  });
});

describe("duplicateOf time zones", () => {
  it("compares local days in the given zone", () => {
    const courseId = createCourse(db, { name: "微積分", color: "#112233" });
    createItem(db, {
      kind: "assignment",
      title: "習題",
      courseId,
      due: "2026-11-19T17:00:00Z",
    });
    const other = (due: string) =>
      duplicateOf(db, { title: "不同", courseId, due }, TZ);
    // Different UTC days, same Taipei day (11-20).
    expect(other("2026-11-20T02:00:00Z")).not.toBeNull();
    // Same UTC day as the item (11-19), but 11-19 22:00 is a different Taipei day.
    expect(other("2026-11-19T14:00:00Z")).toBeNull();
  });
});

describe("confirmTimetableDraft", () => {
  const row = (over: Partial<TimetableRow> = {}): TimetableRow => ({
    courseName: "統計學",
    weekday: 1,
    start: "09:10",
    end: "10:00",
    location: null,
    ...over,
  });
  const draft = () =>
    createDraft(
      db,
      { kind: "timetable", payload: { sessions: [] }, source: null },
      NOW,
    );
  const tenRows = () =>
    Array.from({ length: 10 }, (_, i) =>
      row({
        courseName: `課程${i === 9 ? 0 : i}`,
        weekday: (i % 5) + 1,
        start: "10:10",
        end: "11:00",
      }),
    );

  it("creates the courses and sessions in one revision bump", () => {
    const d = draft();
    const before = revision(db);
    expect(
      confirmTimetableDraft(db, { draftId: d.id, rows: tenRows() }),
    ).toEqual({ ok: true, data: { courses: 9, sessions: 10 } });
    expect(revision(db)).toBe(before + 1);
    expect(getDraft(db, d.id)?.status).toBe("confirmed");
    expect(listCourses(db)).toHaveLength(9);
  });

  it("refuses a second confirm and adds nothing", () => {
    const d = draft();
    confirmTimetableDraft(db, { draftId: d.id, rows: [row()] });
    const before = revision(db);
    expect(confirmTimetableDraft(db, { draftId: d.id, rows: [row()] })).toEqual(
      { ok: false, error: MSG },
    );
    expect(listCourses(db)[0]?.sessions).toHaveLength(1);
    expect(revision(db)).toBe(before);
  });

  it("refuses an item draft", () => {
    const d = createDraft(
      db,
      { kind: "item", payload: { items: [] }, source: null },
      NOW,
    );
    expect(confirmTimetableDraft(db, { draftId: d.id, rows: [row()] })).toEqual(
      { ok: false, error: MSG },
    );
    expect(getDraft(db, d.id)?.status).toBe("pending");
  });

  it("rejects a row whose start is not before its end", () => {
    const parsed = confirmTimetableInput.safeParse({
      draftId: "d",
      rows: [row({ start: "10:00", end: "10:00" })],
    });
    expect(parsed.success ? null : parsed.error.issues[0]?.message).toBe(
      "節次時間不正確",
    );
    expect(listCourses(db)).toHaveLength(0);
  });

  it("trims and cuts the room, and nulls an empty one", () => {
    const p = (location: string | null) =>
      timetableRowInput.parse({ ...row(), location });
    expect(p("  A1  ").location).toBe("A1");
    expect(p("x".repeat(60)).location).toBe("x".repeat(40));
    expect(p("   ").location).toBeNull();
    expect(p(null).location).toBeNull();
  });

  it("reuses a course by normalised name and skips an identical session", () => {
    const id = createCourse(db, { name: "統計學", color: "#000000" });
    addSession(db, {
      courseId: id,
      weekday: 1,
      startTime: "09:10",
      endTime: "10:00",
    });
    const d = draft();
    const r = confirmTimetableDraft(db, {
      draftId: d.id,
      rows: [row(), row({ weekday: 3 }), row({ weekday: 3 })],
    });
    expect(r).toEqual({ ok: true, data: { courses: 1, sessions: 1 } });
    const courses = listCourses(db);
    expect(courses).toHaveLength(1);
    expect(courses[0]?.sessions.map((s) => s.weekday)).toEqual([1, 3]);
  });

  it("does not bump when every session already existed", () => {
    const id = createCourse(db, { name: "統計學", color: "#000000" });
    addSession(db, {
      courseId: id,
      weekday: 1,
      startTime: "09:10",
      endTime: "10:00",
    });
    const before = revision(db);
    const d = draft();
    expect(confirmTimetableDraft(db, { draftId: d.id, rows: [row()] })).toEqual(
      { ok: true, data: { courses: 0, sessions: 0 } },
    );
    expect(revision(db)).toBe(before);
  });

  it("colours new courses from the palette after the existing count", () => {
    createCourse(db, { name: "舊課", color: "#000000" });
    createCourse(db, { name: "舊課二", color: "#000000" });
    const d = draft();
    confirmTimetableDraft(db, {
      draftId: d.id,
      rows: [row({ courseName: "甲" }), row({ courseName: "乙" })],
    });
    const color = (n: string) =>
      listCourses(db).find((c) => c.name === n)?.color;
    expect(color("甲")).toBe(COURSE_PALETTE[2]);
    expect(color("乙")).toBe(COURSE_PALETTE[3]);
  });
});
