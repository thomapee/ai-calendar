// @vitest-environment node
import { ulid } from "ulid";
import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../db/client";
import { blocks, previews } from "../db/schema";
import { updateSettings } from "../planner/settings";
import { createItem } from "../planner/items";
import {
  ackToken,
  ALREADY_DECIDED,
  cancelPreview,
  createPreview,
  NOT_FOUND_PREVIEW,
  REPLACED,
  type Change,
} from "./previews";
import { previewView } from "./view";

const TZ = "Asia/Taipei";
const at = (date: string, time: string) => `${date}T${time}:00+08:00`;
const NOW = Date.parse(at("2026-11-08", "12:00"));
const THU = "2026-11-12";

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
  const item = createItem(db, { kind: "other", title: "自由" });
  return { db, item };
}

function addBlock(db: Db, itemId: string, start: string, end: string) {
  const id = ulid();
  db.insert(blocks)
    .values({
      id,
      itemId,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
    })
    .run();
  return id;
}

const addAt = (itemId: string): Change => ({
  op: "add",
  itemId,
  start: at(THU, "09:00"),
  end: at(THU, "10:00"),
});

describe("previewView", () => {
  it("returns the rows with the conflicts found now and their token", () => {
    const { db, item } = setup();
    const { previewId } = createPreview(
      db,
      { summary: "加一段", changes: [addAt(item)] },
      TZ,
      NOW,
    );
    const result = previewView(db, previewId, TZ, NOW);
    expect(result).toMatchObject({
      ok: true,
      view: { id: previewId, summary: "加一段", conflicts: [], token: "" },
    });
    expect(result.ok && result.view.rows).toHaveLength(1);
  });

  it("shows the conflicts of the calendar now, not the stored ones", () => {
    const { db, item } = setup();
    const { previewId, conflicts } = createPreview(
      db,
      { summary: "加一段", changes: [addAt(item)] },
      TZ,
      NOW,
    );
    expect(conflicts).toEqual([]);
    // The student fills the slot after the preview was stored.
    addBlock(db, item, at(THU, "09:30"), at(THU, "10:30"));

    const result = previewView(db, previewId, TZ, NOW);
    if (!result.ok) throw new Error(result.error);
    expect(result.view.conflicts).toHaveLength(1);
    expect(result.view.token).toBe(ackToken(result.view.conflicts));
    expect(result.view.token).not.toBe("");
    expect(result.view.rows[0]?.reasons).toEqual(
      result.view.conflicts[0]?.reasons,
    );
  });

  it("marks a change whose block is gone as missing instead of throwing", () => {
    const { db, item } = setup();
    const block = addBlock(db, item, at(THU, "14:00"), at(THU, "15:00"));
    const { previewId } = createPreview(
      db,
      { summary: "刪掉", changes: [{ op: "remove", blockId: block }] },
      TZ,
      NOW,
    );
    db.delete(blocks).run();
    const result = previewView(db, previewId, TZ, NOW);
    if (!result.ok) throw new Error(result.error);
    expect(result.view.rows[0]?.reasons[0]).toMatchObject({
      status: "missing",
    });
  });

  it("carries the block id of a remove change", () => {
    const { db, item } = setup();
    const block = addBlock(db, item, at(THU, "14:00"), at(THU, "15:00"));
    const { previewId } = createPreview(
      db,
      { summary: "刪掉", changes: [{ op: "remove", blockId: block }] },
      TZ,
      NOW,
    );
    const result = previewView(db, previewId, TZ, NOW);
    expect(result.ok && result.view.rows[0]?.blockId).toBe(block);
  });

  it("explains a preview that is not pending", () => {
    const { db, item } = setup();
    const first = createPreview(
      db,
      { summary: "一", changes: [addAt(item)] },
      TZ,
      NOW,
    );
    const second = createPreview(
      db,
      { summary: "二", changes: [addAt(item)] },
      TZ,
      NOW + 1,
    );
    expect(previewView(db, first.previewId, TZ, NOW)).toEqual({
      ok: false,
      error: REPLACED,
    });
    cancelPreview(db, second.previewId, NOW);
    expect(previewView(db, second.previewId, TZ, NOW)).toEqual({
      ok: false,
      error: ALREADY_DECIDED,
    });
    expect(previewView(db, "nope", TZ, NOW)).toEqual({
      ok: false,
      error: NOT_FOUND_PREVIEW,
    });
    expect(db.select().from(previews).all()).toHaveLength(2);
  });
});
