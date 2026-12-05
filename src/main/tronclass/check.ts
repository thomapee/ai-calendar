import type {
  TronClassCheckResult,
  TronClassProgress,
} from "../../shared/tronclass";
import { localToday } from "../../shared/calendar";
import { ActionError } from "../actions";
import { STOPPED } from "../browser";
import type { Disk } from "../courses";
import type { Changes } from "../store";
import { addTronClassClassTimes, syncTronClass } from "./apply";
import type { TronClass } from "./client";
import { mapLimit } from "./limit";
import {
  lookupMeetings,
  type ClassTerm,
  type Fetch,
  type Meeting,
} from "./ncue";
import { hasClasses, parseSnapshot, type RemoteSnapshot } from "./sync";

export type TronClassCheck = (
  signal?: AbortSignal,
) => Promise<TronClassCheckResult>;

/** The longest a 重新整理作業 may take: it never waits on the student, so longer is a hang. */
const CHECK_TIMEOUT_MS = 5 * 60 * 1000;
const TIMED_OUT = "TronClass 太久沒有回應，請稍後再試";

/**
 * 重新整理作業: brings the current semester's courses and 作業 into the app, without AI, as one
 * undo entry; then the class times of new 課程, as another. A check asked for while one runs gets
 * that one's result; it stops only when all of them have stopped. Files come with 下載
 * (`download.ts`).
 */
export function createTronClassCheck({
  tronclass,
  store,
  disk,
  publicFetch = (url, init) => fetch(url, init),
  today = () => localToday(),
  onProgress,
}: {
  tronclass: Pick<TronClass, "snapshot">;
  store: Changes;
  disk: Disk;
  /** For the school's public class-time query: a plain request, never with the TronClass session. */
  publicFetch?: Fetch;
  today?: () => string;
  /** How many courses a running check has read, whoever started it (the student or the AI). */
  onProgress?: (progress: TronClassProgress) => void;
}): TronClassCheck {
  /**
   * Looks up the class times of new 課程 still pending, a few at a time; once the school's query
   * fails it is not asked again this check, so a site that is down costs one wait.
   */
  async function scheduleClasses(
    remote: RemoteSnapshot,
    signal?: AbortSignal,
  ): Promise<Pick<TronClassCheckResult, "scheduledCourses" | "errors">> {
    const pending = store.data.tronclassSync.classTimesPending;
    if (pending.length === 0) return { scheduledCourses: [], errors: [] };
    const terms = new Map<number, ClassTerm>();
    for (const rc of remote.courses) if (rc.term) terms.set(rc.id, rc.term);
    const todo = pending.filter((id) => {
      const course = store.data.courses.find((c) => c.tronclassId === id);
      return terms.has(id) && course && !hasClasses(store.data, course.id);
    });
    const found = new Map<number, Meeting[] | null>();
    let down = false;
    await mapLimit(todo, 4, async (id) => {
      try {
        if (down) throw new Error("query down");
        found.set(
          id,
          await lookupMeetings(terms.get(id)!, publicFetch, signal),
        );
      } catch {
        if (signal?.aborted) throw new ActionError(STOPPED);
        down = true;
        found.set(id, null);
      }
    });
    return addTronClassClassTimes(store, terms, found, today());
  }

  async function run(signal?: AbortSignal): Promise<TronClassCheckResult> {
    const remote = parseSnapshot(
      await tronclass.snapshot(signal, (done, total) =>
        onProgress?.({ done, total }),
      ),
    );
    const plan = await syncTronClass(store, disk, remote);
    const classes = await scheduleClasses(remote, signal);
    return {
      ...plan.summary,
      scheduledCourses: classes.scheduledCourses,
      errors: [...plan.errors, ...classes.errors],
    };
  }

  /** Stops the shared run once every caller that could stop has; null when none is running. */
  let shared: {
    result: Promise<TronClassCheckResult>;
    leave: () => void;
    join: () => void;
  } | null = null;

  function start() {
    const stop = new AbortController();
    const timeout = AbortSignal.timeout(CHECK_TIMEOUT_MS);
    let waiting = 0;
    const result = run(AbortSignal.any([stop.signal, timeout]))
      .catch((err: unknown) => {
        throw timeout.aborted ? new ActionError(TIMED_OUT) : err;
      })
      .finally(() => {
        shared = null;
      });
    return {
      result,
      join: () => void waiting++,
      leave: () => {
        if (--waiting === 0) stop.abort();
      },
    };
  }

  return (signal) => {
    if (signal?.aborted) return Promise.reject(new ActionError(STOPPED));
    const s = (shared ??= start());
    // A caller that cannot stop (the check on launch) keeps the run going for everyone.
    if (!signal) {
      s.join();
      return s.result;
    }
    s.join();
    return new Promise((resolve, reject) => {
      const leave = () => {
        reject(new ActionError(STOPPED));
        s.leave();
      };
      signal.addEventListener("abort", leave, { once: true });
      s.result
        .then(resolve, reject)
        .finally(() => signal.removeEventListener("abort", leave));
    });
  };
}
