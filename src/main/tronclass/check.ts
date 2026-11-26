import { nextColor } from "../../shared/palette";
import type {
  TronClassCheckResult,
  TronClassProgress,
} from "../../shared/tronclass";
import type { Data } from "../../shared/types";
import { ActionError, assignmentFolder, newFolder } from "../actions";
import { STOPPED } from "../browser";
import { folderName, workspaceRoot, type Disk } from "../courses";
import type { Changes } from "../store";
import type { TronClass } from "./client";
import { lookupMeetings, type Fetch } from "./ncue";
import { changesData, parseSnapshot, planSync, type SyncPlan } from "./sync";

export type TronClassCheck = (
  signal?: AbortSignal,
) => Promise<TronClassCheckResult>;

const LABEL = "TronClass 同步";

/** Ends a store change whose plan changes nothing, carrying that plan out. */
class Unchanged extends Error {
  constructor(readonly plan: SyncPlan) {
    super("unchanged");
  }
}

/**
 * Applies a plan made on `d` itself: new 課程 and 作業 get a colour and a folder. A folder on disk
 * named as theirs would be and used by no other is taken as it is, so one deleted here and brought
 * back finds its files; otherwise the name is numbered.
 */
function applyPlan(d: Data, plan: SyncPlan, disk: Disk): void {
  const root = workspaceRoot(d, disk.defaultRoot);
  for (const c of plan.newCourses) {
    d.courses.push({
      ...c,
      color: nextColor(d.courses.map((x) => x.color)),
      folder: newFolder(
        c.name,
        d.courses.map((x) => x.folder),
        disk.entries(root),
        folderName(c.name),
      ),
    });
  }
  for (const link of plan.links) {
    const c = d.courses.find((x) => x.id === link.courseId);
    if (c) c.tronclassId = link.tronclassId;
  }
  for (const { courseId, name } of plan.renames) {
    const c = d.courses.find((x) => x.id === courseId);
    if (!c) continue;
    // Class 行程 still named after the 課程 follow, as when the student renames it.
    for (const e of d.events)
      if (
        e.courseId === courseId &&
        e.assignmentId === null &&
        e.title === c.name
      )
        e.title = name;
    c.name = name;
  }
  d.tronclassSync = plan.sync;
  for (const a of plan.newAssignments) {
    d.assignments.push({
      ...a,
      folder: assignmentFolder(d, disk, a.courseId, a.title, null, true),
    });
  }
  for (const { id, patch } of plan.updates) {
    const a = d.assignments.find((x) => x.id === id);
    if (!a) continue;
    // 讀書時段 still named after the 作業 follow a new title, as when the student renames it.
    if (patch.title !== undefined)
      for (const e of d.events)
        if (e.assignmentId === id && e.title === a.title) e.title = patch.title;
    Object.assign(a, patch);
  }
  d.events.push(...plan.newEvents);
  for (const { id, repeat } of plan.eventUpdates) {
    const e = d.events.find((x) => x.id === id);
    if (e) e.repeat = repeat;
  }
}

/**
 * 重新整理作業: brings the current semester's courses and 作業 into the app, without AI. All
 * 課程 and 作業 changes are one undo entry. A check asked for while one runs gets that one's
 * result. Files come with 下載 (`download.ts`).
 */
export function createTronClassCheck({
  tronclass,
  store,
  disk,
  publicFetch = (url, init) => fetch(url, init),
  onProgress,
}: {
  tronclass: Pick<TronClass, "snapshot">;
  store: Changes;
  disk: Disk;
  /** For the school's public class-time query: a plain request, never with the TronClass session. */
  publicFetch?: Fetch;
  /** How many courses a running check has read, whoever started it (the student or the AI). */
  onProgress?: (progress: TronClassProgress) => void;
}): TronClassCheck {
  let running: Promise<TronClassCheckResult> | null = null;

  async function run(signal?: AbortSignal): Promise<TronClassCheckResult> {
    const remote = parseSnapshot(
      await tronclass.snapshot(signal, (done, total) =>
        onProgress?.({ done, total }),
      ),
    );
    // Class times are looked up one course at a time, only for courses about to be scheduled,
    // which takes a plan of its own; only NCUE courses have a semester to look up.
    const lookupErrors: TronClassCheckResult["errors"] = [];
    const lookups = remote.courses.some((c) => c.term)
      ? planSync(remote, store.data).lookups
      : [];
    for (const { tronclassId, course, term } of lookups) {
      const rc = remote.courses.find((c) => c.id === tronclassId)!;
      try {
        rc.meetings = await lookupMeetings(term, publicFetch, signal);
      } catch {
        if (signal?.aborted) throw new ActionError(STOPPED);
        lookupErrors.push({ course, message: "查不到上課時間" });
      }
    }
    // Planned on the data the change gets, so nothing done meanwhile is lost; a plan that
    // changes nothing is thrown out of the change, which then saves nothing and records no entry.
    const plan = await store
      .change(LABEL, (d) => {
        const p = planSync(remote, d);
        if (!changesData(p, d)) throw new Unchanged(p);
        applyPlan(d, p, disk);
        return p;
      })
      .catch((err: unknown) => {
        if (err instanceof Unchanged) return err.plan;
        throw err;
      });

    return { ...plan.summary, errors: [...plan.errors, ...lookupErrors] };
  }

  return (signal) =>
    (running ??= run(signal).finally(() => {
      running = null;
    }));
}
