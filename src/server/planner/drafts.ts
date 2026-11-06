import { and, asc, eq } from "drizzle-orm";
import { ulid } from "ulid";
import type { Db } from "../db/client";
import { drafts, type DraftSource } from "../db/schema";
import type { ActionResult } from "./validation";

export type Draft = Omit<typeof drafts.$inferSelect, "payload" | "source"> & {
  payload: unknown;
  source: DraftSource;
};

export const ALREADY_HANDLED = "這張卡片已經處理過了";

function parse(row: typeof drafts.$inferSelect): Draft {
  return {
    ...row,
    payload: JSON.parse(row.payload) as unknown,
    source:
      row.source === null ? null : (JSON.parse(row.source) as DraftSource),
  };
}

/** Drafts never bump the calendar revision. */
export function createDraft(
  db: Db,
  d: {
    kind: Draft["kind"];
    itemId?: string;
    payload: unknown;
    source: DraftSource;
  },
  now: number,
): Draft {
  const row = db
    .insert(drafts)
    .values({
      id: ulid(now),
      kind: d.kind,
      itemId: d.itemId ?? null,
      payload: JSON.stringify(d.payload),
      source: d.source === null ? null : JSON.stringify(d.source),
      createdAt: new Date(now).toISOString(),
    })
    .returning()
    .get();
  return parse(row);
}

export function getDraft(db: Db, id: string): Draft | null {
  const row = db.select().from(drafts).where(eq(drafts.id, id)).get();
  return row ? parse(row) : null;
}

/** Pending drafts of one kind, oldest first. */
export function listPendingDrafts(db: Db, kind: "item" | "timetable"): Draft[] {
  return db
    .select()
    .from(drafts)
    .where(and(eq(drafts.kind, kind), eq(drafts.status, "pending")))
    .orderBy(asc(drafts.createdAt), asc(drafts.id))
    .all()
    .map(parse);
}

export function pendingSplitDraft(db: Db, itemId: string): Draft | null {
  const row = db
    .select()
    .from(drafts)
    .where(
      and(
        eq(drafts.kind, "split"),
        eq(drafts.itemId, itemId),
        eq(drafts.status, "pending"),
      ),
    )
    .orderBy(asc(drafts.createdAt))
    .get();
  return row ? parse(row) : null;
}

/** False when the draft does not exist or is not pending. */
export function markDraft(
  tx: Db,
  id: string,
  status: "confirmed" | "discarded",
): boolean {
  const { changes } = tx
    .update(drafts)
    .set({ status })
    .where(and(eq(drafts.id, id), eq(drafts.status, "pending")))
    .run();
  return changes > 0;
}

export function discardDraft(db: Db, id: string): ActionResult {
  return db.transaction((tx) =>
    markDraft(tx, id, "discarded")
      ? { ok: true, data: undefined }
      : { ok: false, error: ALREADY_HANDLED },
  );
}

/** False when the draft does not exist or is not pending. */
export function updateDraftPayload(
  db: Db,
  id: string,
  payload: unknown,
): boolean {
  const { changes } = db
    .update(drafts)
    .set({ payload: JSON.stringify(payload) })
    .where(and(eq(drafts.id, id), eq(drafts.status, "pending")))
    .run();
  return changes > 0;
}
