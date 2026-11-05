import { nextCourseColor } from "@/lib/course-colors";
import { appTimeZone, todayIn, utcMsToLocal } from "@/lib/time";
import { bumpRevision, type Db } from "../db/client";
import type { DraftSource } from "../db/schema";
import {
  insertClassSkip,
  insertCourse,
  insertSession,
  listCourses,
} from "../planner/courses";
import {
  createDraft,
  discardDraft,
  getDraft,
  markDraft,
  updateDraftPayload,
  type Draft,
} from "../planner/drafts";
import { insertItem, insertStep, listInbox } from "../planner/items";
import { getSettings } from "../planner/settings";
import type {
  ActionResult,
  CaptureRequest,
  ItemInput,
  StepInput,
  TimetableRow,
} from "../planner/validation";
import {
  extractCapture,
  type CaptureCall,
  type CaptureContext,
  type ItemCard,
} from "./capture";
import { callJson, type AiFailure } from "./deepseek";
import { normalizeName } from "./zh";

export const ALREADY_HANDLED = "這張卡片已經處理過了";
const AI_BUDGET_MS = 45_000;

export type Duplicate = { itemId: string; title: string } | null;
export type DraftItemCard = ItemCard & { duplicate: Duplicate };

export function captureContext(
  db: Db,
  now: number,
  tz: string,
): CaptureContext {
  return {
    today: todayIn(tz, now),
    semesterStart: getSettings(db).semesterStart,
    tz,
    courses: listCourses(db).map((c) => ({
      id: c.id,
      name: c.name,
      sessions: c.sessions.map((s) => ({
        id: s.id,
        weekday: s.weekday,
        startTime: s.startTime,
      })),
    })),
  };
}

/** An open item with the card's course and due day, or the same normalised title. */
export function duplicateOf(
  db: Db,
  card: Pick<ItemCard, "title" | "courseId" | "due">,
  tz: string = appTimeZone(),
  open: Array<{
    id: string;
    title: string;
    courseId: string | null;
    due: string | null;
  }> = listInbox(db),
): Duplicate {
  const key = normalizeName(card.title);
  const day = card.due ? utcMsToLocal(Date.parse(card.due), tz).date : null;
  const hit = open.find(
    (i) =>
      normalizeName(i.title) === key ||
      (card.courseId !== null &&
        day !== null &&
        i.courseId === card.courseId &&
        i.due !== null &&
        utcMsToLocal(Date.parse(i.due), tz).date === day),
  );
  return hit ? { itemId: hit.id, title: hit.title } : null;
}

type Deps = { now: number; tz: string; fetchImpl?: typeof fetch };
type DraftOutcome = { ok: true; data: Draft | null } | AiFailure;

/** Runs the model on `input` and stores the cards as a pending draft; null when nothing was found. */
export async function captureToDraft(
  db: Db,
  input: CaptureRequest,
  deps: Deps,
): Promise<DraftOutcome> {
  const signal = AbortSignal.timeout(AI_BUDGET_MS);
  const call: CaptureCall = (o) =>
    callJson({
      db,
      kind: "capture",
      fetchImpl: deps.fetchImpl,
      signal,
      ...o,
    });
  const r = await extractCapture(
    input,
    captureContext(db, deps.now, deps.tz),
    call,
  );
  if (!r.ok) return r;
  const result = r.data;
  if (result.kind === "empty") return { ok: true, data: null };
  const source: DraftSource = input;
  if (result.kind === "timetable") {
    return {
      ok: true,
      data: createDraft(
        db,
        { kind: "timetable", payload: { sessions: result.sessions }, source },
        deps.now,
      ),
    };
  }
  const open = listInbox(db);
  const items: DraftItemCard[] = result.items.map((c) => ({
    ...c,
    duplicate: duplicateOf(db, c, deps.tz, open),
  }));
  return {
    ok: true,
    data: createDraft(
      db,
      { kind: "item", payload: { items }, source },
      deps.now,
    ),
  };
}

/** Re-runs a pending draft's stored source; on success the old draft is discarded. */
export async function retryDraftCapture(
  db: Db,
  draftId: string,
  deps: Deps,
): Promise<DraftOutcome | { ok: false; error: string }> {
  const old = getDraft(db, draftId);
  if (!old || old.status !== "pending" || old.source === null) {
    return { ok: false, error: ALREADY_HANDLED };
  }
  const source = old.source;
  const input: CaptureRequest =
    "text" in source
      ? { text: source.text }
      : {
          image: {
            base64: source.image.base64,
            mediaType: source.image.mediaType as "image/png",
          },
        };
  const r = await captureToDraft(db, input, deps);
  if (r.ok && r.data !== null) discardDraft(db, draftId);
  return r;
}

class ConfirmAbort extends Error {}

/**
 * Confirms the cards the student kept: each becomes an item, or (when it carries a
 * skip pair) a class skip. One transaction, one revision bump, none when nothing changed.
 */
export function confirmItemDraft(
  db: Db,
  input: {
    draftId: string;
    items: Array<ItemInput & { skipSessionId?: string; skipDate?: string }>;
  },
): ActionResult<number> {
  try {
    return db.transaction((tx) => {
      if (
        getDraft(tx, input.draftId)?.kind !== "item" ||
        !markDraft(tx, input.draftId, "confirmed")
      ) {
        throw new ConfirmAbort(ALREADY_HANDLED);
      }
      let changed = false;
      for (const { skipSessionId, skipDate, ...item } of input.items) {
        if (skipSessionId !== undefined && skipDate !== undefined) {
          const r = insertClassSkip(tx, skipSessionId, skipDate);
          if (!r.ok) throw new ConfirmAbort(r.error);
          changed ||= r.data.changed;
        } else {
          insertItem(tx, item, "capture");
          changed = true;
        }
      }
      if (changed) bumpRevision(tx);
      return { ok: true as const, data: input.items.length };
    });
  } catch (e) {
    if (e instanceof ConfirmAbort) return { ok: false, error: e.message };
    throw e;
  }
}

/**
 * Adds the reviewed timetable rows: a course is reused when its normalised name
 * matches, otherwise created with the next palette colour; a session identical to
 * an existing one is skipped. `courses` counts the distinct courses created or given a new
 * session, `sessions` the sessions actually added. One transaction, one bump,
 * none when nothing was added.
 */
export function confirmTimetableDraft(
  db: Db,
  input: { draftId: string; rows: TimetableRow[] },
): ActionResult<{ courses: number; sessions: number }> {
  try {
    return db.transaction((tx) => {
      if (
        getDraft(tx, input.draftId)?.kind !== "timetable" ||
        !markDraft(tx, input.draftId, "confirmed")
      ) {
        throw new ConfirmAbort(ALREADY_HANDLED);
      }
      const existing = listCourses(tx);
      const byName = new Map(
        existing.map((c) => [normalizeName(c.name), c.id]),
      );
      const seen = new Set(
        existing.flatMap((c) =>
          c.sessions.map(
            (s) => `${c.id}|${s.weekday}|${s.startTime}|${s.endTime}`,
          ),
        ),
      );
      let courseCount = existing.length;
      let created = false;
      let sessions = 0;
      const touched = new Set<string>();
      for (const row of input.rows) {
        const key = normalizeName(row.courseName);
        let courseId = byName.get(key);
        if (courseId === undefined) {
          courseId = insertCourse(tx, {
            name: row.courseName,
            color: nextCourseColor(courseCount),
          });
          courseCount += 1;
          created = true;
          byName.set(key, courseId);
          touched.add(courseId);
        }
        const sig = `${courseId}|${row.weekday}|${row.start}|${row.end}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        touched.add(courseId);
        insertSession(tx, {
          courseId,
          weekday: row.weekday,
          startTime: row.start,
          endTime: row.end,
          location: row.location ?? undefined,
        });
        sessions += 1;
      }
      if (created || sessions > 0) bumpRevision(tx);
      return { ok: true as const, data: { courses: touched.size, sessions } };
    });
  } catch (e) {
    if (e instanceof ConfirmAbort) return { ok: false, error: e.message };
    throw e;
  }
}

/**
 * Appends the reviewed steps after the item's existing ones. One transaction, one
 * revision bump. A draft whose item is gone no longer exists (it cascades), so it
 * reads as already handled.
 */
export function confirmSplitDraft(
  db: Db,
  input: { draftId: string; steps: Array<Omit<StepInput, "itemId">> },
): ActionResult<number> {
  try {
    return db.transaction((tx) => {
      const draft = getDraft(tx, input.draftId);
      if (
        draft?.kind !== "split" ||
        draft.itemId === null ||
        !markDraft(tx, input.draftId, "confirmed")
      ) {
        throw new ConfirmAbort(ALREADY_HANDLED);
      }
      for (const step of input.steps) {
        insertStep(tx, { itemId: draft.itemId, ...step });
      }
      bumpRevision(tx);
      return { ok: true as const, data: input.steps.length };
    });
  } catch (e) {
    if (e instanceof ConfirmAbort) return { ok: false, error: e.message };
    throw e;
  }
}

/** Removes one card; removing the last one discards the draft. */
export function removeDraftCard(
  db: Db,
  draftId: string,
  index: number,
): ActionResult {
  return db.transaction((tx) => {
    const draft = getDraft(tx, draftId);
    if (!draft || draft.status !== "pending") {
      return { ok: false, error: ALREADY_HANDLED };
    }
    const payload = draft.payload as Record<string, unknown[] | undefined>;
    const key = draft.kind === "timetable" ? "sessions" : "items";
    const cards = payload[key];
    if (!Array.isArray(cards) || index < 0 || index >= cards.length) {
      return { ok: false, error: ALREADY_HANDLED };
    }
    if (cards.length === 1) return discardDraft(tx, draftId);
    updateDraftPayload(tx, draftId, {
      ...payload,
      [key]: cards.filter((_, i) => i !== index),
    });
    return { ok: true, data: undefined };
  });
}
