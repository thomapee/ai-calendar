// @vitest-environment node
import { describe, expect, it } from "vitest";
import { openDb } from "../db/client";
import { createDraft } from "../planner/drafts";
import { addStep, createItem, setStepStatus } from "../planner/items";
import { createPreview } from "../previews/previews";
import { agentStamp } from "./stamp";

const TZ = "Asia/Taipei";
const NOW = Date.parse("2026-11-09T02:00:00Z");

function seeded() {
  const db = openDb(":memory:");
  const itemId = createItem(db, { kind: "assignment", title: "期末報告" });
  const stepId = addStep(db, { itemId, title: "找資料", minutes: 30 });
  return { db, itemId, stepId };
}

describe("agentStamp", () => {
  it("is stable while nothing the agent can change has changed", () => {
    const { db, itemId } = seeded();
    const first = agentStamp(db);
    // Writes the agent cannot make (a new item, a new step) leave it alone.
    addStep(db, { itemId, title: "寫大綱", minutes: 20 });
    expect(agentStamp(db)).toEqual(first);
    expect(first.previewId).toBeNull();
    expect(first.stamp).toMatch(/^[0-9a-f]{16}$/);
  });

  it("changes on a new pending draft", () => {
    const { db } = seeded();
    const before = agentStamp(db).stamp;
    createDraft(
      db,
      { kind: "item", payload: { items: [] }, source: { agent: true } },
      NOW,
    );
    const after = agentStamp(db).stamp;
    expect(after).not.toBe(before);
    expect(agentStamp(db).stamp).toBe(after);
  });

  it("changes when a step is completed without a revision bump", () => {
    const { db, stepId } = seeded();
    const before = agentStamp(db).stamp;
    expect(setStepStatus(db, stepId, "done", { bump: false }).ok).toBe(true);
    expect(agentStamp(db).stamp).not.toBe(before);
  });

  it("changes on a new preview and reports its id", () => {
    const { db } = seeded();
    const before = agentStamp(db);
    const { previewId } = createPreview(
      db,
      { summary: "排進週二", changes: [] },
      TZ,
      NOW,
    );
    const after = agentStamp(db);
    expect(after.previewId).toBe(previewId);
    expect(after.stamp).not.toBe(before.stamp);
  });
});
