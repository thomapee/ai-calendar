import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { ulid } from "ulid";
import { ALREADY_DECIDED, REPLACED } from "@/lib/messages";
import {
  checkCandidateAll,
  crossesMidnight,
  toBusy,
  type Busy,
  type Reason,
} from "@/lib/slots";
import { mondayOf, utcMsToLocal } from "@/lib/time";
import type { WeekData } from "@/lib/week-types";
import { blockTitle, getWeek } from "../calendar/week";
import { bumpRevision, getRevision, type Db } from "../db/client";
import { blocks, courses, items, previews, steps } from "../db/schema";
import { NOT_FOUND_BLOCK } from "../planner/blocks";
import { NOT_FOUND_ITEM, NOT_FOUND_STEP } from "../planner/items";
import type { ActionResult } from "../planner/validation";
import type { Change } from "./validation";

export type { Change };

/** A slot reason, or a target that no longer exists (or is no longer changeable) at apply time. */
export type ConflictReason = Reason | { status: "missing"; message: string };
export type Conflict = { index: number; reasons: ConflictReason[] };

export type Preview = Omit<
  typeof previews.$inferSelect,
  "changes" | "conflicts"
> & { changes: Change[]; conflicts: Conflict[] };

export type ApplyResult =
  | { ok: true }
  | { ok: false; error: string; conflicts?: Conflict[]; needsAck?: string };

export { ALREADY_DECIDED, REPLACED };
export const CONFLICTS_CHANGED = "行事曆已經變動，請重新確認衝突";
export const NEEDS_ACK = "這份變更有衝突，請確認後再套用";
export const NOT_FOUND_PREVIEW = "找不到這份變更";

const BLOCK_GONE = "這個時段已經不存在";
const ITEM_GONE = "這個項目已經不存在";
const STEP_GONE = "這個步驟已經不存在";
const BLOCK_NOT_PLANNED = "只能變更排定中的時段";
const ITEM_CLOSED = "這個項目已經完成或放棄";
const STEP_CLOSED = "這個步驟已經完成或放棄";
const STEP_OF_OTHER_ITEM = "這個步驟不屬於這個項目";
const DUPLICATE_BLOCK = "同一個時段不能出現在兩項變更中";
const END_BEFORE_START = "結束時間必須晚於開始時間";
const CROSSES_MIDNIGHT = "時段不能跨過午夜";

/** The agent's own mistake in a change set; never stored. */
export class ChangeError extends Error {
  constructor(
    readonly index: number,
    reason: string,
  ) {
    super(`第 ${index + 1} 項變更：${reason}`);
    this.name = "ChangeError";
  }
}

const iso = (ms: number) => new Date(ms).toISOString();

/** Calendar title of a block of this item and step; null when the item is gone. */
export function titleOf(
  db: Db,
  itemId: string,
  stepId: string | null,
): string | null {
  const item = db
    .select({ title: items.title, courseName: courses.name })
    .from(items)
    .leftJoin(courses, eq(items.courseId, courses.id))
    .where(eq(items.id, itemId))
    .get();
  if (!item) return null;
  const step = stepId
    ? db
        .select({ title: steps.title })
        .from(steps)
        .where(eq(steps.id, stepId))
        .get()
    : undefined;
  return blockTitle(step?.title ?? null, item.title, item.courseName);
}

type Placed = {
  index: number;
  start: number;
  end: number;
  title: string;
  deadline: number | null;
};

/**
 * Whole-set check. Strict mode throws `ChangeError` for any bad target;
 * lenient mode (apply time) turns state-dependent problems into `missing`.
 * Busy = calendar − moved/removed blocks + earlier added/moved changes, so a
 * clash between two changes is reported once, on the later one.
 */
function checkSet(
  db: Db,
  changes: Change[],
  tz: string,
  now: number,
  lenient: boolean,
): Conflict[] {
  const seen = new Set<string>();
  changes.forEach((c, i) => {
    if (c.op !== "add") {
      if (seen.has(c.blockId)) throw new ChangeError(i, DUPLICATE_BLOCK);
      seen.add(c.blockId);
    }
    if (c.op !== "remove") {
      const start = Date.parse(c.start);
      const end = Date.parse(c.end);
      if (!(end > start)) throw new ChangeError(i, END_BEFORE_START);
      if (crossesMidnight(start, end, tz)) {
        throw new ChangeError(i, CROSSES_MIDNIGHT);
      }
    }
  });

  const missing = new Map<number, string>();
  const refuse = (i: number, error: string, gone: string = error) => {
    if (!lenient) throw new ChangeError(i, error);
    missing.set(i, gone);
  };
  const freed = new Set<string>();
  const placed: Placed[] = [];
  changes.forEach((c, i) => {
    let itemId: string;
    let stepId: string | null;
    if (c.op === "add") {
      itemId = c.itemId;
      stepId = c.stepId ?? null;
    } else {
      const block = db
        .select()
        .from(blocks)
        .where(eq(blocks.id, c.blockId))
        .get();
      if (!block) return refuse(i, NOT_FOUND_BLOCK, BLOCK_GONE);
      if (block.status !== "planned") return refuse(i, BLOCK_NOT_PLANNED);
      freed.add(block.id);
      if (c.op === "remove") return;
      itemId = block.itemId;
      stepId = block.stepId;
    }
    const item = db.select().from(items).where(eq(items.id, itemId)).get();
    if (!item) return refuse(i, NOT_FOUND_ITEM, ITEM_GONE);
    if (c.op === "add") {
      if (item.status !== "open") return refuse(i, ITEM_CLOSED);
      if (stepId) {
        const step = db.select().from(steps).where(eq(steps.id, stepId)).get();
        if (!step) return refuse(i, NOT_FOUND_STEP, STEP_GONE);
        if (step.itemId !== itemId) {
          throw new ChangeError(i, STEP_OF_OTHER_ITEM);
        }
        if (step.status !== "todo") return refuse(i, STEP_CLOSED);
      }
    }
    placed.push({
      index: i,
      start: Date.parse(c.start),
      end: Date.parse(c.end),
      title: titleOf(db, itemId, stepId) ?? item.title,
      deadline: item.due === null ? null : Date.parse(item.due),
    });
  });

  const byIndex = new Map<number, ConflictReason[]>();
  for (const [i, message] of missing) {
    byIndex.set(i, [{ status: "missing", message }]);
  }
  const weeks = new Map<string, WeekData>();
  placed.forEach((p, k) => {
    const monday = mondayOf(utcMsToLocal(p.start, tz).date);
    let week = weeks.get(monday);
    if (!week) {
      week = getWeek(db, monday, tz);
      weeks.set(monday, week);
    }
    const busy: Busy[] = [
      ...toBusy(week.events).filter(
        (b) => !(b.kind === "block" && freed.has(b.id)),
      ),
      ...placed.slice(0, k).map((q) => ({
        id: `change:${q.index}`,
        kind: "block" as const,
        title: q.title,
        start: q.start,
        end: q.end,
      })),
    ];
    const reasons = checkCandidateAll(p, {
      busy,
      windows: week.windows,
      deadline: p.deadline,
      now,
      tz,
    });
    if (reasons.length > 0) byIndex.set(p.index, reasons);
  });
  return [...byIndex]
    .sort(([a], [b]) => a - b)
    .map(([index, reasons]) => ({ index, reasons }));
}

/** Conflicts of the set against the current calendar; throws `ChangeError` for bad input. */
export function validateChanges(
  db: Db,
  changes: Change[],
  tz: string,
  now: number,
): Conflict[] {
  return checkSet(db, changes, tz, now, false);
}

/**
 * Conflicts of a stored preview against the calendar right now, found the way
 * `applyPreview` finds them, so `ackToken` of the result is the token it accepts.
 */
export function currentConflicts(
  db: Db,
  preview: Preview,
  tz: string,
  now: number,
): Conflict[] {
  return checkSet(db, preview.changes, tz, now, true);
}

/** JSON with object keys sorted and undefined members dropped. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v !== null && typeof v === "object") {
    const entries = Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(v);
}

/** What the student acknowledges: sha256 of the conflicts shown, or "" for none. */
export function ackToken(conflicts: Conflict[]): string {
  if (conflicts.length === 0) return "";
  return createHash("sha256").update(canonical(conflicts)).digest("hex");
}

function parse(row: typeof previews.$inferSelect): Preview {
  return {
    ...row,
    changes: JSON.parse(row.changes) as Change[],
    conflicts: JSON.parse(row.conflicts) as Conflict[],
  };
}

export function getPreview(db: Db, id: string): Preview | null {
  const row = db.select().from(previews).where(eq(previews.id, id)).get();
  return row ? parse(row) : null;
}

/** The single pending preview, or null. */
export function currentPreview(db: Db): Preview | null {
  const row = db
    .select()
    .from(previews)
    .where(eq(previews.status, "pending"))
    .orderBy(desc(previews.createdAt), desc(previews.id))
    .get();
  return row ? parse(row) : null;
}

/** Stores the set as the only pending preview; never touches the calendar or the revision. */
export function createPreview(
  db: Db,
  input: { summary: string; changes: Change[] },
  tz: string,
  now: number,
): { previewId: string; conflicts: Conflict[] } {
  return db.transaction((tx) => {
    const conflicts = validateChanges(tx, input.changes, tz, now);
    const previewId = ulid(now);
    tx.update(previews)
      .set({ status: "stale" })
      .where(eq(previews.status, "pending"))
      .run();
    tx.insert(previews)
      .values({
        id: previewId,
        summary: input.summary,
        changes: JSON.stringify(input.changes),
        baseRevision: getRevision(tx),
        conflicts: JSON.stringify(conflicts),
        createdAt: iso(now),
      })
      .run();
    return { previewId, conflicts };
  });
}

export function notPending(status: Preview["status"] | undefined): string {
  if (status === undefined) return NOT_FOUND_PREVIEW;
  return status === "stale" ? REPLACED : ALREADY_DECIDED;
}

/** Atomically leaves `pending`; false when the preview was already decided or replaced. */
function decide(
  tx: Db,
  id: string,
  status: "applied" | "cancelled",
  now: number,
): boolean {
  const { changes } = tx
    .update(previews)
    .set({ status, decidedAt: iso(now) })
    .where(and(eq(previews.id, id), eq(previews.status, "pending")))
    .run();
  return changes > 0;
}

/**
 * Re-validates against the current calendar, then applies the whole set in one
 * transaction only when `acknowledged` equals the token of the conflicts now
 * found ("" or null when there are none). Acknowledged `missing` changes are skipped.
 */
export function applyPreview(
  db: Db,
  input: { previewId: string; acknowledged: string | null },
  tz: string,
  now: number,
): ApplyResult {
  return db.transaction((tx): ApplyResult => {
    const preview = getPreview(tx, input.previewId);
    if (preview?.status !== "pending") {
      return { ok: false, error: notPending(preview?.status) };
    }
    const conflicts = checkSet(tx, preview.changes, tz, now, true);
    const needsAck = ackToken(conflicts);
    if ((input.acknowledged ?? "") !== needsAck) {
      const error = input.acknowledged === null ? NEEDS_ACK : CONFLICTS_CHANGED;
      return { ok: false, error, conflicts, needsAck };
    }
    if (!decide(tx, preview.id, "applied", now)) {
      return { ok: false, error: ALREADY_DECIDED };
    }
    const skip = new Set(
      conflicts
        .filter((c) => c.reasons.some((r) => r.status === "missing"))
        .map((c) => c.index),
    );
    preview.changes.forEach((c, i) => {
      if (skip.has(i)) return;
      switch (c.op) {
        case "add":
          tx.insert(blocks)
            .values({
              id: ulid(),
              itemId: c.itemId,
              stepId: c.stepId ?? null,
              start: iso(Date.parse(c.start)),
              end: iso(Date.parse(c.end)),
            })
            .run();
          break;
        case "move":
          tx.update(blocks)
            .set({
              start: iso(Date.parse(c.start)),
              end: iso(Date.parse(c.end)),
            })
            .where(eq(blocks.id, c.blockId))
            .run();
          break;
        case "remove":
          tx.delete(blocks).where(eq(blocks.id, c.blockId)).run();
          break;
      }
    });
    bumpRevision(tx);
    return { ok: true };
  });
}

export function cancelPreview(db: Db, id: string, now: number): ActionResult {
  return db.transaction((tx): ActionResult => {
    if (decide(tx, id, "cancelled", now)) return { ok: true, data: undefined };
    return { ok: false, error: notPending(getPreview(tx, id)?.status) };
  });
}
