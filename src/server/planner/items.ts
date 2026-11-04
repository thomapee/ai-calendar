import { and, asc, eq, gt, max } from "drizzle-orm";
import { ulid } from "ulid";
import { bumpRevision, type Db } from "../db/client";
import { blocks, courses, items, steps } from "../db/schema";
import type { ActionResult, ItemInput, StepInput } from "./validation";

export type Item = typeof items.$inferSelect;
export type Step = typeof steps.$inferSelect;
export type InboxItem = Item & {
  courseName: string | null;
  courseColor: string | null;
  steps: Array<Step & { scheduled: boolean }>;
};

const NOT_FOUND_ITEM = "找不到這個項目";
const NOT_FOUND_STEP = "找不到這個步驟";
const normalizeDue = (due: string) => new Date(due).toISOString();

export function createItem(db: Db, input: ItemInput): string {
  const id = ulid();
  db.transaction((tx) => {
    tx.insert(items)
      .values({
        id,
        kind: input.kind,
        title: input.title,
        courseId: input.courseId ?? null,
        due: input.due === undefined ? null : normalizeDue(input.due),
        notes: input.notes ?? null,
        estimateMinutes: input.estimateMinutes ?? null,
        createdAt: new Date().toISOString(),
      })
      .run();
    bumpRevision(tx);
  });
  return id;
}

export function updateItem(
  db: Db,
  id: string,
  patch: Partial<ItemInput>,
): ActionResult {
  const { due, ...rest } = patch;
  const changes =
    due === undefined ? rest : { ...rest, due: normalizeDue(due) };
  return db.transaction((tx) => {
    const { changes: n } = tx
      .update(items)
      .set(changes)
      .where(eq(items.id, id))
      .run();
    if (n === 0) return { ok: false, error: NOT_FOUND_ITEM };
    bumpRevision(tx);
    return { ok: true, data: undefined };
  });
}

export function setItemStatus(
  db: Db,
  id: string,
  status: Item["status"],
  now: number = Date.now(),
): ActionResult {
  return db.transaction((tx) => {
    const { changes } = tx
      .update(items)
      .set({ status })
      .where(eq(items.id, id))
      .run();
    if (changes === 0) return { ok: false, error: NOT_FOUND_ITEM };
    // Abandoned work must not keep occupying the week.
    if (status === "done" || status === "dropped") {
      tx.update(blocks)
        .set({ status: "cancelled" })
        .where(
          and(
            eq(blocks.itemId, id),
            eq(blocks.status, "planned"),
            gt(blocks.start, new Date(now).toISOString()),
          ),
        )
        .run();
    }
    bumpRevision(tx);
    return { ok: true, data: undefined };
  });
}

export function addStep(db: Db, input: StepInput): string {
  const id = ulid();
  db.transaction((tx) => {
    const last = tx
      .select({ value: max(steps.position) })
      .from(steps)
      .where(eq(steps.itemId, input.itemId))
      .get();
    tx.insert(steps)
      .values({
        id,
        itemId: input.itemId,
        title: input.title,
        minutes: input.minutes,
        position: (last?.value ?? -1) + 1,
      })
      .run();
    bumpRevision(tx);
  });
  return id;
}

export function setStepStatus(
  db: Db,
  id: string,
  status: Step["status"],
): ActionResult {
  return db.transaction((tx) => {
    const { changes } = tx
      .update(steps)
      .set({ status })
      .where(eq(steps.id, id))
      .run();
    if (changes === 0) return { ok: false, error: NOT_FOUND_STEP };
    bumpRevision(tx);
    return { ok: true, data: undefined };
  });
}

export function deleteStep(db: Db, id: string): ActionResult {
  return db.transaction((tx) => {
    const { changes } = tx.delete(steps).where(eq(steps.id, id)).run();
    if (changes === 0) return { ok: false, error: NOT_FOUND_STEP };
    bumpRevision(tx);
    return { ok: true, data: undefined };
  });
}

/** Open items by due date (undated last), then creation time. */
export function listInbox(db: Db): InboxItem[] {
  const rows = db
    .select({
      item: items,
      courseName: courses.name,
      courseColor: courses.color,
    })
    .from(items)
    .leftJoin(courses, eq(items.courseId, courses.id))
    .where(eq(items.status, "open"))
    .all();
  const scheduledStepIds = new Set(
    db
      .select({ stepId: blocks.stepId, status: blocks.status })
      .from(blocks)
      .all()
      .filter((b) => b.status === "planned" || b.status === "done")
      .map((b) => b.stepId),
  );
  const allSteps = db.select().from(steps).orderBy(asc(steps.position)).all();

  return rows
    .map(({ item, courseName, courseColor }) => ({
      ...item,
      courseName,
      courseColor,
      steps: allSteps
        .filter((s) => s.itemId === item.id)
        .map((s) => ({ ...s, scheduled: scheduledStepIds.has(s.id) })),
    }))
    .sort((a, b) => {
      if (a.due !== b.due) {
        if (a.due === null) return 1;
        if (b.due === null) return -1;
        return a.due < b.due ? -1 : 1;
      }
      return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
    });
}
