// @vitest-environment node
import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { openDb, type Db } from "../db/client";
import { items } from "../db/schema";
import {
  createDraft,
  discardDraft,
  getDraft,
  listPendingDrafts,
  markDraft,
  pendingSplitDraft,
  updateDraftPayload,
} from "./drafts";
import { createItem, insertItem } from "./items";

const revision = (db: Db) =>
  Number(
    db.get<{ value: string }>(
      sql`SELECT value FROM meta WHERE key = 'calendar_revision'`,
    ).value,
  );

const NOW = Date.parse("2026-11-05T00:00:00.000Z");

describe("drafts", () => {
  it("creates, lists pending (oldest first, by kind) and marks confirmed", () => {
    const db = openDb(":memory:");
    const a = createDraft(
      db,
      { kind: "item", payload: { title: "a" }, source: { text: "a" } },
      NOW,
    );
    const b = createDraft(
      db,
      { kind: "item", payload: { title: "b" }, source: null },
      NOW + 1000,
    );
    createDraft(
      db,
      { kind: "timetable", payload: { courses: [] }, source: null },
      NOW + 2000,
    );
    expect(getDraft(db, a.id)).toEqual(a);
    expect(a.payload).toEqual({ title: "a" });
    expect(a.source).toEqual({ text: "a" });
    expect(a.status).toBe("pending");
    expect(listPendingDrafts(db, "item").map((d) => d.id)).toEqual([
      a.id,
      b.id,
    ]);
    expect(listPendingDrafts(db, "timetable")).toHaveLength(1);
    expect(db.transaction((tx) => markDraft(tx, a.id, "confirmed"))).toBe(true);
    expect(listPendingDrafts(db, "item").map((d) => d.id)).toEqual([b.id]);
    expect(getDraft(db, "missing")).toBeNull();
  });

  it("returns false on a second mark and the exact error on discard", () => {
    const db = openDb(":memory:");
    const d = createDraft(db, { kind: "item", payload: {}, source: null }, NOW);
    expect(db.transaction((tx) => markDraft(tx, d.id, "confirmed"))).toBe(true);
    expect(db.transaction((tx) => markDraft(tx, d.id, "confirmed"))).toBe(
      false,
    );
    expect(discardDraft(db, d.id)).toEqual({
      ok: false,
      error: "這份草稿已經處理過了",
    });
    const e = createDraft(db, { kind: "item", payload: {}, source: null }, NOW);
    expect(discardDraft(db, e.id)).toEqual({ ok: true, data: undefined });
    expect(getDraft(db, e.id)?.status).toBe("discarded");
  });

  it("never bumps the revision", () => {
    const db = openDb(":memory:");
    const before = revision(db);
    const d = createDraft(db, { kind: "item", payload: {}, source: null }, NOW);
    updateDraftPayload(db, d.id, { x: 1 });
    db.transaction((tx) => markDraft(tx, d.id, "confirmed"));
    const e = createDraft(db, { kind: "item", payload: {}, source: null }, NOW);
    discardDraft(db, e.id);
    expect(revision(db)).toBe(before);
  });

  it("updates the payload of pending drafts only", () => {
    const db = openDb(":memory:");
    const d = createDraft(db, { kind: "item", payload: {}, source: null }, NOW);
    expect(updateDraftPayload(db, d.id, { cards: [1] })).toBe(true);
    expect(getDraft(db, d.id)?.payload).toEqual({ cards: [1] });
    db.transaction((tx) => markDraft(tx, d.id, "discarded"));
    expect(updateDraftPayload(db, d.id, { cards: [] })).toBe(false);
    expect(updateDraftPayload(db, "missing", {})).toBe(false);
  });

  it("cascades a split draft when its item is deleted", () => {
    const db = openDb(":memory:");
    const itemId = createItem(db, { kind: "assignment", title: "報告" });
    const d = createDraft(
      db,
      { kind: "split", itemId, payload: { steps: [] }, source: null },
      NOW,
    );
    expect(pendingSplitDraft(db, itemId)?.id).toBe(d.id);
    db.delete(items).where(eq(items.id, itemId)).run();
    expect(getDraft(db, d.id)).toBeNull();
    expect(pendingSplitDraft(db, itemId)).toBeNull();
  });
});

describe("insertItem", () => {
  it("stores the origin without bumping the revision", () => {
    const db = openDb(":memory:");
    const before = revision(db);
    const id = db.transaction((tx) =>
      insertItem(tx, { kind: "other", title: "捕捉" }, "capture"),
    );
    expect(db.select().from(items).where(eq(items.id, id)).get()?.origin).toBe(
      "capture",
    );
    expect(revision(db)).toBe(before);
  });

  it("keeps createItem bumping once with manual origin", () => {
    const db = openDb(":memory:");
    const before = revision(db);
    const id = createItem(db, { kind: "other", title: "手動" });
    expect(revision(db)).toBe(before + 1);
    expect(db.select().from(items).where(eq(items.id, id)).get()?.origin).toBe(
      "manual",
    );
  });
});
