import { asc, eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import * as s from "../../db/schema";
import { toIso } from "../iso";

type Block = typeof s.blocks.$inferSelect;

const MS_PER_MINUTE = 60_000;

/**
 * "<item title>：<step title>", or just the item title for a block without a step.
 * Not the calendar's `blockTitle` (course first): this is the G0 reference stub's format.
 */
export function agentBlockTitle(itemTitle: string, stepTitle: string | null) {
  return stepTitle === null ? itemTitle : `${itemTitle}：${stepTitle}`;
}

/** Titles of every item and step, to label blocks without a join per block. */
export function titleLookup(db: Db) {
  const itemTitles = new Map(
    db
      .select({ id: s.items.id, title: s.items.title })
      .from(s.items)
      .all()
      .map((r) => [r.id, r.title]),
  );
  const stepTitles = new Map(
    db
      .select({ id: s.steps.id, title: s.steps.title })
      .from(s.steps)
      .all()
      .map((r) => [r.id, r.title]),
  );
  return (itemId: string, stepId: string | null): string =>
    agentBlockTitle(
      itemTitles.get(itemId) ?? itemId,
      stepId === null ? null : (stepTitles.get(stepId) ?? null),
    );
}

export function blockView(
  b: {
    id: string;
    itemId: string;
    stepId: string | null;
    start: number;
    end: number;
    status: string;
  },
  title: string,
  tz: string,
) {
  return {
    id: b.id,
    itemId: b.itemId,
    stepId: b.stepId,
    title,
    start: toIso(b.start, tz),
    end: toIso(b.end, tz),
    status: b.status,
  };
}

export function blockViews(db: Db, rows: Block[], tz: string) {
  const title = titleLookup(db);
  return [...rows]
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .map((b) =>
      blockView(
        { ...b, start: Date.parse(b.start), end: Date.parse(b.end) },
        title(b.itemId, b.stepId),
        tz,
      ),
    );
}

/** An item as the agent sees it: course, steps in order, and minutes already planned or done. */
export function itemView(
  item: typeof s.items.$inferSelect,
  course: { id: string; name: string } | null,
  steps: (typeof s.steps.$inferSelect)[],
  blocks: Block[],
  tz: string,
) {
  const minutes = (status: Block["status"]) =>
    blocks
      .filter((b) => b.status === status)
      .reduce(
        (n, b) => n + (Date.parse(b.end) - Date.parse(b.start)) / MS_PER_MINUTE,
        0,
      );
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    course,
    due: item.due === null ? null : toIso(Date.parse(item.due), tz),
    estimateMin: item.estimateMinutes,
    status: item.status,
    notes: item.notes || null,
    steps: [...steps]
      .sort((a, b) => a.position - b.position)
      .map((st) => ({
        id: st.id,
        title: st.title,
        minutes: st.minutes,
        status: st.status,
      })),
    plannedMinutes: minutes("planned"),
    doneMinutes: minutes("done"),
  };
}

export function blocksOfItem(db: Db, itemId: string): Block[] {
  return db
    .select()
    .from(s.blocks)
    .where(eq(s.blocks.itemId, itemId))
    .orderBy(asc(s.blocks.start))
    .all();
}
