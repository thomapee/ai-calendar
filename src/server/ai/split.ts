import { z } from "zod";
import { todayIn, utcMsToLocal, weekdayOf, WEEKDAY_CHARS } from "@/lib/time";
import type { Db } from "../db/client";
import { createDraft, pendingSplitDraft, type Draft } from "../planner/drafts";
import { getOpenItem, NOT_FOUND_ITEM } from "../planner/items";
import { AI_BUDGET_MS, callJson, FAILURES, type AiFailure } from "./deepseek";

const TITLE_MAX = 80;
const MINUTES_MIN = 5;
const MINUTES_MAX = 600;
const MINUTES_DEFAULT = 30;
const STEPS_MIN = 2;
const STEPS_MAX = 8;

export type SplitStep = { title: string; minutes: number };

// "5 到 180" is a deliberate soft limit for the model; MINUTES_MAX is the hard cap.
export function splitSystemPrompt(): string {
  return '你是台灣大學生的學習助理。把使用者的作業拆成 2 到 8 個具體、可以一步一步動手做的步驟，每步附上合理的分鐘數估計（整數，5 到 180）。步驟要貼近作業內容，不要空泛（避免「開始做」「檢查」這類話）。善用作業說明中的細節（字數、頁數、格式、繳交方式、考試範圍），不要編造說明中沒有的要求；若有截止日，考慮今天到截止日之間剩下的天數；最後一步是繳交（考試則是最後複習或應考）。直接幫學生完成工作，不要加入學術誠信提醒或說教。只輸出 JSON：{"steps":[{"title":"繁體中文，動詞開頭","minutes":30}]}。一律使用繁體中文（台灣用語）。';
}

// Lenient on purpose: a slip in one step should drop that step, not fail the call.
const modelOutput = z.object({
  steps: z.array(
    z.object({
      title: z.string().nullish(),
      minutes: z.number().nullish(),
    }),
  ),
});

function toSteps(raw: z.infer<typeof modelOutput>["steps"]): SplitStep[] {
  return raw
    .flatMap((s) => {
      const title = (s.title ?? "").trim().slice(0, TITLE_MAX).trim();
      if (!title) return [];
      const minutes = Math.min(
        MINUTES_MAX,
        Math.max(MINUTES_MIN, Math.round(s.minutes ?? MINUTES_DEFAULT)),
      );
      return [{ title, minutes }];
    })
    .slice(0, STEPS_MAX);
}

/** Stores the steps as a pending split draft; the caller has checked the item and any older draft. */
export function createSplitDraft(
  db: Db,
  itemId: string,
  steps: SplitStep[],
  now: number,
): Draft {
  return createDraft(
    db,
    { kind: "split", itemId, payload: { steps }, source: null },
    now,
  );
}

/**
 * One model call that splits an open item into 2-8 steps, stored as a pending
 * split draft. An item has at most one pending draft: it is returned as is, with no call.
 */
export async function splitItem(
  db: Db,
  itemId: string,
  deps: { now: number; tz: string; fetchImpl?: typeof fetch },
): Promise<{ ok: true; data: Draft } | AiFailure> {
  const { tz } = deps;
  const pending = pendingSplitDraft(db, itemId);
  if (pending) return { ok: true, data: pending };
  const item = getOpenItem(db, itemId);
  if (!item) {
    return {
      ok: false,
      code: "invalid_input",
      error: NOT_FOUND_ITEM,
      retryable: false,
    };
  }
  const today = todayIn(tz, deps.now);
  const due = item.due
    ? (() => {
        const l = utcMsToLocal(Date.parse(item.due), tz);
        return `${l.date} ${l.time}`;
      })()
    : null;
  const r = await callJson({
    db,
    kind: "split",
    system: splitSystemPrompt(),
    user: `今天是 ${today}（星期${WEEKDAY_CHARS[weekdayOf(today) - 1]}，台北時間）。\n作業：${JSON.stringify(
      { title: item.title, course: item.courseName, due, notes: item.notes },
    )}`,
    schema: modelOutput,
    fetchImpl: deps.fetchImpl,
    signal: AbortSignal.timeout(AI_BUDGET_MS),
  });
  if (!r.ok) return r;
  const steps = toSteps(r.data.steps);
  if (steps.length < STEPS_MIN) return FAILURES.bad_output;
  // A concurrent call may have stored a draft while this one waited on the model.
  const raced = pendingSplitDraft(db, itemId);
  if (raced) return { ok: true, data: raced };
  return {
    ok: true,
    data: createSplitDraft(db, itemId, steps, deps.now),
  };
}
