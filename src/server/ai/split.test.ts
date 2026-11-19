// @vitest-environment node
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type Db } from "../db/client";
import { drafts, items } from "../db/schema";
import { createDraft, getDraft, pendingSplitDraft } from "../planner/drafts";
import { addStep, createItem, listInbox } from "../planner/items";
import { confirmSplitDraft } from "./capture-drafts";
import { splitItem, splitSystemPrompt } from "./split";

const TZ = "Asia/Taipei";
// 2026-11-05 12:00 in Taipei, a Thursday.
const NOW = Date.parse("2026-11-05T04:00:00.000Z");
const MSG = "這份草稿已經處理過了";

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

const steps = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ title: `步驟${i + 1}`, minutes: 30 }));

let db: Db;
let itemId: string;
beforeEach(() => {
  vi.stubEnv("DEEPSEEK_API_KEY", "sk-test-key");
  db = openDb(":memory:");
  itemId = createItem(db, {
    kind: "assignment",
    title: "期中報告",
    due: "2026-11-12T15:59:00.000Z",
    notes: "5 頁",
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("splitItem", () => {
  it("stores the steps as a pending split draft and sends the item", async () => {
    const fetchImpl = modelReply({ steps: steps(3) });
    const r = await splitItem(db, itemId, { now: NOW, tz: TZ, fetchImpl });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.kind).toBe("split");
    expect(r.data.itemId).toBe(itemId);
    expect(r.data.payload).toEqual({ steps: steps(3) });
    expect(pendingSplitDraft(db, itemId)?.id).toBe(r.data.id);

    const body = JSON.parse(fetchImpl.mock.calls[0]?.[1]?.body as string) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.messages[0]?.content).toBe(splitSystemPrompt());
    expect(body.messages[1]?.content).toBe(
      `今天是 2026-11-05（星期四，台北時間）。\n作業：${JSON.stringify({
        title: "期中報告",
        course: null,
        due: "2026-11-12 23:59",
        notes: "5 頁",
      })}`,
    );
  });

  it("clamps the steps: 8 at most, titles to 80, minutes to 5-600", async () => {
    const fetchImpl = modelReply({
      steps: [
        { title: "字".repeat(100), minutes: 0 },
        { title: "b", minutes: 900 },
        { title: "c", minutes: 12.6 },
        ...steps(7),
      ],
    });
    const r = await splitItem(db, itemId, { now: NOW, tz: TZ, fetchImpl });
    if (!r.ok) throw new Error("expected a draft");
    const out = (
      r.data.payload as { steps: Array<{ title: string; minutes: number }> }
    ).steps;
    expect(out).toHaveLength(8);
    expect(out[0]).toEqual({ title: "字".repeat(80), minutes: 5 });
    expect(out[1]?.minutes).toBe(600);
    expect(out[2]?.minutes).toBe(13);
  });

  it("fails with bad_output on a single step and stores nothing", async () => {
    const r = await splitItem(db, itemId, {
      now: NOW,
      tz: TZ,
      fetchImpl: modelReply({ steps: steps(1) }),
    });
    expect(r).toMatchObject({
      ok: false,
      code: "bad_output",
      error: "AI 回應格式有誤",
      retryable: true,
    });
    expect(pendingSplitDraft(db, itemId)).toBeNull();
  });

  it("returns the pending draft on a second call without fetching", async () => {
    const first = await splitItem(db, itemId, {
      now: NOW,
      tz: TZ,
      fetchImpl: modelReply({ steps: steps(2) }),
    });
    const fetchImpl = modelReply({ steps: steps(4) });
    const second = await splitItem(db, itemId, { now: NOW, tz: TZ, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(first.ok && second.ok && second.data.id === first.data.id).toBe(
      true,
    );
  });

  it("rejects an unknown item without fetching", async () => {
    const fetchImpl = modelReply({ steps: steps(2) });
    const r = await splitItem(db, "nope", { now: NOW, tz: TZ, fetchImpl });
    expect(r).toMatchObject({ ok: false, code: "invalid_input" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not bump the revision", async () => {
    const before = revision(db);
    await splitItem(db, itemId, {
      now: NOW,
      tz: TZ,
      fetchImpl: modelReply({ steps: steps(2) }),
    });
    expect(revision(db)).toBe(before);
  });

  it("is removed with its item", async () => {
    await splitItem(db, itemId, {
      now: NOW,
      tz: TZ,
      fetchImpl: modelReply({ steps: steps(2) }),
    });
    db.delete(items).where(eq(items.id, itemId)).run();
    expect(db.select().from(drafts).all()).toHaveLength(0);
  });
});

describe("confirmSplitDraft", () => {
  const draftFor = (id: string) =>
    createDraft(
      db,
      { kind: "split", itemId: id, payload: { steps: [] }, source: null },
      NOW,
    );

  it("appends the steps after existing ones with one bump", () => {
    addStep(db, { itemId, title: "舊步驟", minutes: 20 });
    const draft = draftFor(itemId);
    const before = revision(db);
    const r = confirmSplitDraft(db, { draftId: draft.id, steps: steps(3) });
    expect(r).toEqual({ ok: true, data: 3 });
    expect(revision(db)).toBe(before + 1);
    const got = listInbox(db)[0]?.steps ?? [];
    expect(got.map((s) => [s.title, s.position])).toEqual([
      ["舊步驟", 0],
      ["步驟1", 1],
      ["步驟2", 2],
      ["步驟3", 3],
    ]);
    expect(getDraft(db, draft.id)?.status).toBe("confirmed");
  });

  it("confirming twice gives the exact error and adds the steps once", () => {
    const draft = draftFor(itemId);
    confirmSplitDraft(db, { draftId: draft.id, steps: steps(2) });
    const before = revision(db);
    expect(
      confirmSplitDraft(db, { draftId: draft.id, steps: steps(2) }),
    ).toEqual({
      ok: false,
      error: MSG,
    });
    expect(listInbox(db)[0]?.steps).toHaveLength(2);
    expect(revision(db)).toBe(before);
  });

  it("refuses a draft of another kind", () => {
    const d = createDraft(
      db,
      { kind: "item", payload: { items: [] }, source: null },
      NOW,
    );
    expect(confirmSplitDraft(db, { draftId: d.id, steps: steps(2) })).toEqual({
      ok: false,
      error: MSG,
    });
    expect(getDraft(db, d.id)?.status).toBe("pending");
  });
});

// Task 8 of the ai-capture plan, verbatim, on one line.
const SPLIT_PROMPT =
  '你是台灣大學生的學習助理。把使用者的作業拆成 2 到 8 個具體、可以一步一步動手做的步驟，每步附上合理的分鐘數估計（整數，5 到 180）。步驟要貼近作業內容，不要空泛（避免「開始做」「檢查」這類話）。善用作業說明中的細節（字數、頁數、格式、繳交方式、考試範圍），不要編造說明中沒有的要求；若有截止日，考慮今天到截止日之間剩下的天數；最後一步是繳交（考試則是最後複習或應考）。直接幫學生完成工作，不要加入學術誠信提醒或說教。只輸出 JSON：{"steps":[{"title":"繁體中文，動詞開頭","minutes":30}]}。一律使用繁體中文（台灣用語）。';

describe("splitSystemPrompt", () => {
  it("matches the plan's prompt exactly", () => {
    expect(splitSystemPrompt()).toBe(SPLIT_PROMPT);
  });
});
