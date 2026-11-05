// @vitest-environment node
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type Db } from "../db/client";
import { classSkips, items } from "../db/schema";
import { addSession, createCourse } from "../planner/courses";
import { getDraft, listPendingDrafts } from "../planner/drafts";
import { createItem } from "../planner/items";
import {
  captureToDraft,
  confirmItemDraft,
  duplicateOf,
  removeDraftCard,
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
