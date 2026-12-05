import { addDays } from "../../shared/calendar";
import type { TronClassCheckResult } from "../../shared/tronclass";
import type { Data } from "../../shared/types";
import { folderName, workspaceRoot, type Disk } from "../courses";
import type { Changes } from "../store";
import { assignmentFolder, newFolder } from "../actions";
import type { ClassTerm, Meeting } from "./ncue";
import {
  changesData,
  classEvents,
  hasClasses,
  planSync,
  type RemoteSnapshot,
  type SyncPlan,
} from "./sync";

/** How long into the semester class times are still looked up before the student is told. */
const LOOKUP_DAYS = 14;

/** Ends a store change that would change nothing, carrying its result out. */
class Unchanged<T> extends Error {
  constructor(readonly result: T) {
    super("unchanged");
  }
}

/**
 * A store change run only when `changed` says its result changes something: otherwise nothing is
 * saved and no undo entry is recorded.
 */
function changeIf<T>(
  store: Changes,
  label: string,
  fn: (d: Data) => T,
  changed: (result: T) => boolean,
): Promise<T> {
  return store
    .change(label, (d) => {
      const result = fn(d);
      if (!changed(result)) throw new Unchanged(result);
      return result;
    })
    .catch((err: unknown) => {
      if (err instanceof Unchanged) return err.result as T;
      throw err;
    });
}

/**
 * Applies a plan made on `d` itself. New 課程 and 作業 get a folder: one on disk named as theirs and
 * used by no other is taken as it is, so one brought back after 復原 finds its files.
 */
function applyPlan(d: Data, plan: SyncPlan, disk: Disk): void {
  const root = workspaceRoot(d, disk.defaultRoot);
  for (const c of plan.newCourses) {
    d.courses.push({
      ...c,
      folder: newFolder(
        c.name,
        d.courses.map((x) => x.folder),
        disk.entries(root),
        folderName(c.name),
      ),
    });
  }
  d.tronclassSync.classTimesPending.push(...plan.pending);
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
}

/**
 * 重新整理作業's courses and 作業, as one undo entry. Planned on the data the change gets, so
 * nothing done meanwhile is lost.
 */
export function syncTronClass(
  store: Changes,
  disk: Disk,
  remote: RemoteSnapshot,
): Promise<SyncPlan> {
  return changeIf(
    store,
    "TronClass 同步",
    (d) => {
      const plan = planSync(remote, d);
      if (changesData(plan)) applyPlan(d, plan, disk);
      return plan;
    },
    changesData,
  );
}

type ClassTimesResult = Pick<
  TronClassCheckResult,
  "scheduledCourses" | "errors"
>;

/**
 * Puts the class times looked up for new TronClass 課程 on the calendar, as one undo entry; it
 * only adds 行程. A pending 課程 is done with once scheduled, found to have none, gone, past its
 * semester, or given class times by the student. A lookup still failing (`null`) two weeks into
 * the semester is reported once and given up.
 */
export function addTronClassClassTimes(
  store: Changes,
  terms: ReadonlyMap<number, ClassTerm>,
  found: ReadonlyMap<number, Meeting[] | null>,
  today: string,
): Promise<ClassTimesResult> {
  let changed = false;
  return changeIf(
    store,
    "TronClass 上課時間",
    (d) => {
      const result: ClassTimesResult = { scheduledCourses: [], errors: [] };
      const pending = d.tronclassSync.classTimesPending;
      const keep: number[] = [];
      for (const id of pending) {
        const course = d.courses.find((c) => c.tronclassId === id);
        const term = terms.get(id);
        if (!course || !term || hasClasses(d, course.id)) continue;
        if (!found.has(id)) {
          keep.push(id);
          continue;
        }
        const meetings = found.get(id);
        if (!meetings) {
          if (today < addDays(term.start, LOOKUP_DAYS)) keep.push(id);
          else
            result.errors.push({
              course: course.name,
              message: "查不到上課時間，請自己加進日曆",
            });
          continue;
        }
        d.events.push(...classEvents(course, term, meetings));
        if (meetings.length > 0) result.scheduledCourses.push(course.name);
      }
      changed = keep.length !== pending.length;
      d.tronclassSync.classTimesPending = keep;
      return result;
    },
    () => changed,
  );
}
