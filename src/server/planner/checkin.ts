import { and, eq, isNull, or } from "drizzle-orm";
import { addDays, localToUtcMs, mondayOf, todayIn } from "@/lib/time";
import type { WeekEvent } from "@/lib/week-types";
import { bumpRevision, type Db } from "../db/client";
import * as s from "../db/schema";
import { blockTitle, getWeek } from "../calendar/week";
import { applyItemStatus, listInbox, type InboxItem } from "./items";
import type { ActionResult } from "./validation";

export type OverdueBlock = {
  blockId: string;
  title: string;
  start: number;
  end: number;
  itemId: string;
  stepId: string | null;
};

export type Checkin = {
  today: string;
  tomorrow: string;
  autoOpen: boolean;
  tomorrowEvents: WeekEvent[];
  dueSoon: InboxItem[];
  overdue: OverdueBlock[];
};

const LAST_CHECKIN_KEY = "last_checkin_date";
const ALREADY_HANDLED = "這個時段已處理過";
const DUE_SOON_DAYS = 3;

/**
 * Planned, unreviewed blocks that ended before `now`, by start, whose item is
 * still open and whose step (if any) is still todo. The single definition of
 * "overdue": everything that asks or closes goes through it.
 */
function overdueBlocks(db: Db, now: number): OverdueBlock[] {
  return db
    .select({
      blockId: s.blocks.id,
      itemId: s.blocks.itemId,
      stepId: s.blocks.stepId,
      start: s.blocks.start,
      end: s.blocks.end,
      itemTitle: s.items.title,
      stepTitle: s.steps.title,
      courseName: s.courses.name,
    })
    .from(s.blocks)
    .innerJoin(s.items, eq(s.blocks.itemId, s.items.id))
    .leftJoin(s.steps, eq(s.blocks.stepId, s.steps.id))
    .leftJoin(s.courses, eq(s.items.courseId, s.courses.id))
    .where(
      and(
        eq(s.blocks.status, "planned"),
        isNull(s.blocks.reviewedAt),
        eq(s.items.status, "open"),
        or(isNull(s.steps.status), eq(s.steps.status, "todo")),
      ),
    )
    .all()
    .filter((b) => Date.parse(b.end) < now)
    .map((b) => ({
      blockId: b.blockId,
      title: blockTitle(b.stepTitle, b.itemTitle, b.courseName),
      start: Date.parse(b.start),
      end: Date.parse(b.end),
      itemId: b.itemId,
      stepId: b.stepId,
    }))
    .sort((a, b) => a.start - b.start || a.blockId.localeCompare(b.blockId));
}

export function getCheckin(db: Db, tz: string, now: number): Checkin {
  const today = todayIn(tz, now);
  const tomorrow = addDays(today, 1);
  const lastDate = db
    .select({ value: s.meta.value })
    .from(s.meta)
    .where(eq(s.meta.key, LAST_CHECKIN_KEY))
    .get()?.value;

  const dayStart = localToUtcMs(tomorrow, "00:00", tz);
  const dayEnd = localToUtcMs(addDays(tomorrow, 1), "00:00", tz);
  const tomorrowEvents = getWeek(db, mondayOf(tomorrow), tz).events.filter(
    (e) => e.start < dayEnd && e.end > dayStart,
  );

  const lastDueDate = addDays(today, DUE_SOON_DAYS);
  const dueSoon = listInbox(db).filter(
    (item) =>
      item.due !== null &&
      Date.parse(item.due) >= now &&
      todayIn(tz, Date.parse(item.due)) <= lastDueDate,
  );

  return {
    today,
    tomorrow,
    autoOpen: lastDate !== today,
    tomorrowEvents,
    dueSoon,
    overdue: overdueBlocks(db, now),
  };
}

/** Resolves one overdue block (and its step or item) in one transaction. */
export function resolveOverdue(
  db: Db,
  blockId: string,
  action: "reschedule" | "drop" | "done",
  now: number,
): ActionResult {
  return db.transaction((tx) => {
    const block = overdueBlocks(tx, now).find((b) => b.blockId === blockId);
    if (!block) return { ok: false, error: ALREADY_HANDLED };

    tx.update(s.blocks)
      .set({
        status: action === "done" ? "done" : "cancelled",
        reviewedAt: new Date(now).toISOString(),
      })
      .where(eq(s.blocks.id, blockId))
      .run();

    if (action !== "reschedule") {
      const status = action === "done" ? "done" : "dropped";
      if (block.stepId) {
        tx.update(s.steps)
          .set({ status, updatedAt: new Date(now).toISOString() })
          .where(eq(s.steps.id, block.stepId))
          .run();
      } else {
        applyItemStatus(tx, block.itemId, status, now);
      }
    }
    bumpRevision(tx);
    return { ok: true, data: undefined };
  });
}

function reviewBlocks(
  tx: Db,
  now: number,
  status: "cancelled" | "missed",
  only?: Set<string>,
): number {
  const targets = overdueBlocks(tx, now).filter(
    (b) => !only || only.has(b.blockId),
  );
  for (const b of targets) {
    tx.update(s.blocks)
      .set({ status, reviewedAt: new Date(now).toISOString() })
      .where(eq(s.blocks.id, b.blockId))
      .run();
  }
  return targets.length;
}

/** Cancels every overdue block so its work returns to the inbox. */
export function rescheduleAllOverdue(db: Db, now: number): number {
  return db.transaction((tx) => {
    const count = reviewBlocks(tx, now, "cancelled");
    if (count > 0) bumpRevision(tx);
    return count;
  });
}

/**
 * Marks today as checked in; of the blocks the student was shown (`blockIds`),
 * those still overdue become missed. Blocks that became overdue later wait.
 */
export function closeCheckin(
  db: Db,
  today: string,
  now: number,
  blockIds: string[],
): void {
  db.transaction((tx) => {
    const previous = tx
      .select({ value: s.meta.value })
      .from(s.meta)
      .where(eq(s.meta.key, LAST_CHECKIN_KEY))
      .get()?.value;
    tx.insert(s.meta)
      .values({ key: LAST_CHECKIN_KEY, value: today })
      .onConflictDoUpdate({ target: s.meta.key, set: { value: today } })
      .run();
    const count = reviewBlocks(tx, now, "missed", new Set(blockIds));
    if (previous !== today || count > 0) bumpRevision(tx);
  });
}
