import { and, asc, eq, gt, max } from "drizzle-orm";
import { ulid } from "ulid";
import { bumpRevision, type Db } from "../db/client";
import { blocks, courses, items, steps } from "../db/schema";
import type {
  ActionResult,
  ItemInput,
  ItemPatch,
  StepInput,
} from "./validation";

export type Item = typeof items.$inferSelect;
export type Step = typeof steps.$inferSelect;
export type InboxItem = Item & {
  courseName: string | null;
  courseColor: string | null;
  steps: Array<Step & { scheduled: boolean }>;
};

export const NOT_FOUND_ITEM = "找不到這個項目";
export const NOT_FOUND_STEP = "找不到這個步驟";
const normalizeDue = (due: string) => new Date(due).toISOString();

/** Inserts an item inside the caller's transaction; does not bump the revision. */
export function insertItem(
  tx: Db,
  input: ItemInput,
  origin: Item["origin"],
): string {
  const id = ulid();
  tx.insert(items)
    .values({
      id,
      kind: input.kind,
      title: input.title,
      courseId: input.courseId ?? null,
      due: input.due === undefined ? null : normalizeDue(input.due),
      notes: input.notes ?? null,
      estimateMinutes: input.estimateMinutes ?? null,
      origin,
      createdAt: new Date().toISOString(),
    })
    .run();
  return id;
}

export function createItem(db: Db, input: ItemInput): string {
  return db.transaction((tx) => {
    const id = insertItem(tx, input, "manual");
    bumpRevision(tx);
    return id;
  });
}

/** Planned blocks of the item that end after `dueIso`. */
export function countBlocksAfter(
  tx: Db,
  itemId: string,
  dueIso: string,
): number {
  const dueMs = Date.parse(dueIso);
  return tx
    .select({ end: blocks.end })
    .from(blocks)
    .where(and(eq(blocks.itemId, itemId), eq(blocks.status, "planned")))
    .all()
    .filter((b) => Date.parse(b.end) > dueMs).length;
}

/** The field names stored in an item's `editedFields` JSON; [] when malformed. */
export function parseEditedFields(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

const PATCH_FIELDS = [
  "kind",
  "title",
  "courseId",
  "due",
  "notes",
  "estimateMinutes",
] as const;

/**
 * Applies a patch (`null` clears due, notes, courseId and estimateMinutes).
 * On calendar-imported items the changed fields are recorded in `editedFields`
 * so a refresh keeps them. Warns when planned blocks end after the new due.
 */
export function updateItem(
  db: Db,
  id: string,
  patch: ItemPatch,
): ActionResult<{ warning?: string }> {
  const { due, ...rest } = patch;
  const changes =
    due == null ? { ...rest, due } : { ...rest, due: normalizeDue(due) };
  return db.transaction((tx) => {
    const old = tx.select().from(items).where(eq(items.id, id)).get();
    if (!old) return { ok: false, error: NOT_FOUND_ITEM };
    const changed = PATCH_FIELDS.filter(
      (f) => changes[f] !== undefined && changes[f] !== old[f],
    );
    if (changed.length === 0) return { ok: true, data: {} };
    tx.update(items)
      .set({
        ...changes,
        ...(old.origin === "ics" && changed.length > 0
          ? {
              editedFields: JSON.stringify([
                ...new Set([
                  ...parseEditedFields(old.editedFields),
                  ...changed,
                ]),
              ]),
            }
          : {}),
      })
      .where(eq(items.id, id))
      .run();
    bumpRevision(tx);
    const stranded =
      changed.includes("due") && typeof changes.due === "string"
        ? countBlocksAfter(tx, id, changes.due)
        : 0;
    return {
      ok: true,
      data:
        stranded > 0
          ? { warning: `有 ${stranded} 個已排時段在新的截止時間之後` }
          : {},
    };
  });
}

/**
 * Sets an item's status and, for done or dropped, cancels its future planned
 * blocks so abandoned work does not keep occupying the week. Runs inside the
 * caller's transaction and does not bump the revision. False when not found.
 */
export function applyItemStatus(
  tx: Db,
  id: string,
  status: Item["status"],
  now: number,
): boolean {
  const { changes } = tx
    .update(items)
    .set({ status })
    .where(eq(items.id, id))
    .run();
  if (changes === 0) return false;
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
  return true;
}

export function setItemStatus(
  db: Db,
  id: string,
  status: Item["status"],
  now: number = Date.now(),
): ActionResult {
  return db.transaction((tx) => {
    if (!applyItemStatus(tx, id, status, now)) {
      return { ok: false, error: NOT_FOUND_ITEM };
    }
    bumpRevision(tx);
    return { ok: true, data: undefined };
  });
}

/** Appends a step after the item's existing ones inside the caller's transaction; does not bump. */
export function insertStep(tx: Db, input: StepInput): string {
  const id = ulid();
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
  return id;
}

export function addStep(db: Db, input: StepInput): string {
  return db.transaction((tx) => {
    const id = insertStep(tx, input);
    bumpRevision(tx);
    return id;
  });
}

export function setStepStatus(
  db: Db,
  id: string,
  status: Step["status"],
  opts: { bump?: boolean } = {},
): ActionResult {
  return db.transaction((tx) => {
    const { changes } = tx
      .update(steps)
      .set({ status, updatedAt: new Date().toISOString() })
      .where(eq(steps.id, id))
      .run();
    if (changes === 0) return { ok: false, error: NOT_FOUND_STEP };
    if (opts.bump !== false) bumpRevision(tx);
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

/** One open item with its course name, or undefined. */
export function getOpenItem(
  db: Db,
  id: string,
): (Item & { courseName: string | null }) | undefined {
  const row = db
    .select({ item: items, courseName: courses.name })
    .from(items)
    .leftJoin(courses, eq(items.courseId, courses.id))
    .where(and(eq(items.id, id), eq(items.status, "open")))
    .get();
  return row && { ...row.item, courseName: row.courseName };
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
  const stepsByItem = new Map<string, Step[]>();
  for (const s of db.select().from(steps).orderBy(asc(steps.position)).all()) {
    const list = stepsByItem.get(s.itemId);
    if (list) list.push(s);
    else stepsByItem.set(s.itemId, [s]);
  }

  return rows
    .map(({ item, courseName, courseColor }) => ({
      ...item,
      courseName,
      courseColor,
      steps: (stepsByItem.get(item.id) ?? []).map((s) => ({
        ...s,
        scheduled: scheduledStepIds.has(s.id),
      })),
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
