import { eq } from "drizzle-orm";
import { ulid } from "ulid";
import { checkCandidate, describeCheck, toBusy } from "@/lib/slots";
import { mondayOf, utcMsToLocal } from "@/lib/time";
import { getWeek } from "../calendar/week";
import { bumpRevision, type Db } from "../db/client";
import { blocks, items, steps } from "../db/schema";
import { NOT_FOUND_ITEM } from "./items";
import type { ActionResult, BlockInput, MoveBlockInput } from "./validation";

export type PlaceResult =
  | { ok: true; data: { blockId: string } }
  | { ok: false; error: string; needsConfirm?: boolean };

const NOT_FOUND_BLOCK = "找不到這個時段";

type Block = typeof blocks.$inferSelect;

type Slot = {
  itemId: string;
  start: string;
  end: string;
  confirmed: boolean;
  /** Block being moved; it does not clash with itself. */
  ignoreId?: string;
};

/**
 * Applies the placement rules: end after start, no midnight crossing, and
 * clash / deadline / study window unless `confirmed`. Returns a refusal, or
 * the instants (epoch ms) to save.
 */
function validateSlot(
  db: Db,
  slot: Slot,
  tz: string,
): PlaceResult | { ok: "valid"; start: number; end: number } {
  const start = Date.parse(slot.start);
  const end = Date.parse(slot.end);
  if (!(end > start)) return { ok: false, error: "結束時間必須晚於開始時間" };

  // A block may end exactly at 24:00, so compare with the last instant it uses.
  const first = utcMsToLocal(start, tz);
  if (first.date !== utcMsToLocal(end - 1, tz).date) {
    return { ok: false, error: "時段不能跨過午夜" };
  }

  const item = db.select().from(items).where(eq(items.id, slot.itemId)).get();
  if (!item) return { ok: false, error: NOT_FOUND_ITEM };
  const deadline = item.due === null ? null : Date.parse(item.due);

  const week = getWeek(db, mondayOf(first.date), tz);
  const check = checkCandidate(
    { start, end },
    {
      busy: toBusy(week.events),
      windows: week.windows,
      deadline,
      ...(slot.ignoreId ? { ignoreId: slot.ignoreId } : {}),
    },
  );
  if (check.status !== "ok" && !slot.confirmed) {
    return {
      ok: false,
      needsConfirm: true,
      error: describeCheck(check, { tz, deadline }),
    };
  }
  return { ok: "valid", start, end };
}

export function placeBlock(db: Db, input: BlockInput, tz: string): PlaceResult {
  const slot = validateSlot(db, input, tz);
  if (slot.ok !== "valid") return slot;

  if (input.stepId) {
    const step = db
      .select()
      .from(steps)
      .where(eq(steps.id, input.stepId))
      .get();
    if (step?.itemId !== input.itemId) {
      return { ok: false, error: "找不到這個步驟" };
    }
  }

  const blockId = ulid();
  db.transaction((tx) => {
    tx.insert(blocks)
      .values({
        id: blockId,
        itemId: input.itemId,
        stepId: input.stepId ?? null,
        start: new Date(slot.start).toISOString(),
        end: new Date(slot.end).toISOString(),
      })
      .run();
    bumpRevision(tx);
  });
  return { ok: true, data: { blockId } };
}

export function moveBlock(
  db: Db,
  input: MoveBlockInput,
  tz: string,
): PlaceResult {
  const block = db
    .select()
    .from(blocks)
    .where(eq(blocks.id, input.blockId))
    .get();
  if (!block) return { ok: false, error: NOT_FOUND_BLOCK };

  const slot = validateSlot(
    db,
    { ...input, itemId: block.itemId, ignoreId: block.id },
    tz,
  );
  if (slot.ok !== "valid") return slot;

  db.transaction((tx) => {
    tx.update(blocks)
      .set({
        start: new Date(slot.start).toISOString(),
        end: new Date(slot.end).toISOString(),
      })
      .where(eq(blocks.id, block.id))
      .run();
    bumpRevision(tx);
  });
  return { ok: true, data: { blockId: block.id } };
}

export function setBlockStatus(
  db: Db,
  id: string,
  status: Exclude<Block["status"], "planned">,
): ActionResult {
  return db.transaction((tx) => {
    const { changes } = tx
      .update(blocks)
      .set({ status })
      .where(eq(blocks.id, id))
      .run();
    if (changes === 0) return { ok: false, error: NOT_FOUND_BLOCK };
    bumpRevision(tx);
    return { ok: true, data: undefined };
  });
}

export function deleteBlock(db: Db, id: string): ActionResult {
  return db.transaction((tx) => {
    const { changes } = tx.delete(blocks).where(eq(blocks.id, id)).run();
    if (changes === 0) return { ok: false, error: NOT_FOUND_BLOCK };
    bumpRevision(tx);
    return { ok: true, data: undefined };
  });
}
